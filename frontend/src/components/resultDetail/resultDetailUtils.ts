import type { ApiSchemas } from '../../api/client';
import {
  ERROR_TYPE_TERMS,
  RESULT_STATUS_TERMS,
  TRIAGE_CATEGORY_TERMS,
  describeTerm,
  translateTerm,
} from '../../i18n/terms';

export type ResultDetail = ApiSchemas['ResultDetail'];
export type ResultStep = NonNullable<ResultDetail['steps']>[number];
export type Trace = ApiSchemas['Trace'];
export type Heal = ApiSchemas['ReportHeal'];
export type RunReport = ApiSchemas['RunReport'];
export type RepairAttempt = ApiSchemas['AttemptInfo'];

export interface ExternalStep {
  name?: string;
  status?: string;
  error?: string;
  depth?: number;
  duration?: number;
  attachments?: string[];
}

export interface ExternalAttempt {
  name?: string;
  full_name?: string;
  status?: string;
  duration?: number;
  error?: string;
  parameters?: string[];
  network?: {
    statuses?: number[];
    slow?: boolean;
    failed?: boolean;
    target_present?: boolean;
  } | null;
  attachments?: string[];
  steps?: ExternalStep[];
  befores?: ExternalStep[];
  afters?: ExternalStep[];
}

export interface ExternalGitTest {
  test_id?: string | null;
  sid?: string;
  repository_id?: number;
  source_url?: string;
}

/** external_meta 在契约中是开放字典，这里只描述界面读取的字段。 */
export interface ExternalMeta {
  title?: string;
  file?: string;
  line?: number;
  project?: string;
  expected?: string;
  format?: string;
  root?: string;
  full_name?: string;
  failure_phase?: string | null;
  git_test?: ExternalGitTest | null;
  attempts?: ExternalAttempt[];
}

export function getExternalMeta(detail: ResultDetail): ExternalMeta | null {
  return (detail.external_meta ?? null) as ExternalMeta | null;
}

/* ---------- 视图选择 ---------- */

export type ResultView =
  | { kind: 'passed' }
  | { kind: 'skipped' }
  | { kind: 'failed'; latestRepair: RepairAttempt | null }
  /** 平台执行过程中自动修复并通过 */
  | { kind: 'healed'; source: 'heal' }
  /** 外部 CI 原始结果失败，修复方案已在 CI 中验证通过 */
  | { kind: 'healed'; source: 'repair'; repair: RepairAttempt };

const VERIFIED_REPAIR_STATUS: ReadonlySet<RepairAttempt['status']> = new Set([
  'verified',
  'pr_opened',
]);

/** 由结果状态与真实修复记录决定展示哪种详情；没有修复证据时不得展示「修复后通过」。 */
export function resolveResultView(
  detail: ResultDetail,
  repairs: readonly RepairAttempt[] = [],
): ResultView {
  if (detail.status === 'passed') return { kind: 'passed' };
  if (detail.status === 'skipped') return { kind: 'skipped' };
  if (detail.status === 'healed') return { kind: 'healed', source: 'heal' };

  const own = repairs
    .filter((item) => item.result_id === detail.id)
    .sort((a, b) => b.id - a.id);
  const verified =
    own.find((item) => item.status === 'pr_opened') ??
    own.find((item) => VERIFIED_REPAIR_STATUS.has(item.status));
  return verified
    ? { kind: 'healed', source: 'repair', repair: verified }
    : { kind: 'failed', latestRepair: own[0] ?? null };
}

/** 平台自动修复记录；`ambiguous` 表示存在记录，但无法确定属于哪条结果。 */
export interface HealMatch {
  heals: Heal[];
  ambiguous: boolean;
}

/**
 * 从报告中取出某条结果的自动修复记录。
 * 报告里的记录只带 case_id，同一用例有多条结果（数据行）时无法对应，不做猜测。
 */
export function pickResultHeals(
  report: Pick<RunReport, 'results' | 'heals'> | null | undefined,
  resultId: number | null,
): HealMatch {
  const none: HealMatch = { heals: [], ambiguous: false };
  const caseId = report?.results.find((item) => item.id === resultId)?.case_id ?? null;
  if (!report || caseId === null) return none;
  const heals = report.heals.filter((item) => item.case_id === caseId);
  if (heals.length === 0) return none;
  return report.results.filter((item) => item.case_id === caseId).length === 1
    ? { heals, ambiguous: false }
    : { heals: [], ambiguous: true };
}

/* ---------- 基础信息 ---------- */

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} 毫秒`;
  if (ms < 59_995) return `${(ms / 1000).toFixed(2)} 秒`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

export function getTestTypeLabel(detail: ResultDetail): string {
  if (detail.case_type === 'api') return '接口测试';
  if (detail.case_type === 'ui') return 'UI 自动化';
  return '外部 CI 用例';
}

export function formatRunCount(retryCount: number): string {
  return retryCount > 0 ? `${retryCount + 1} 次（重试 ${retryCount} 次）` : '1 次';
}

/* ---------- 跳过原因 ---------- */

export interface SkipInfo {
  note: string;
  /** pytest 的 xfail 会真实执行，但结果记为 skipped */
  executed: boolean;
}

export function describeSkip(detail: ResultDetail): SkipInfo {
  // 原因通常只记录在执行明细中，形如 `Skipped: 原因` 或 `XFAIL 原因`
  const raw = detail.error_message || getExternalMeta(detail)?.attempts?.at(-1)?.error || '';
  const line = raw.trim().split('\n')[0].trim();
  const expectedFailure = line.match(/^XFAIL\b\s*(?:reason:\s*)?(.*)$/);
  if (expectedFailure && !expectedFailure[1].startsWith('[NOTRUN]')) {
    const reason = expectedFailure[1];
    return {
      note: `该用例被标记为预期失败，本次结果符合标记。${reason ? `标记原因：${reason}` : ''}`,
      executed: true,
    };
  }
  const reason = line.replace(/^Skipped:\s*/, '').replace(/^XFAIL\s+(?:reason:\s*)?\[NOTRUN\]\s*/, '');
  return { note: reason ? `跳过原因：${reason}` : '本次运行没有执行该用例。', executed: false };
}

/* ---------- 失败原因 ---------- */

export interface FailureReason {
  title: string;
  /** 面向测试人员的解释 */
  description: string | null;
  /** 原始错误信息摘要（最多 3 行） */
  excerpt: string | null;
  /** 摘要没有覆盖完整内容时的原始日志 */
  fullLog: string | null;
  /** 与标题不重复的分诊结论 */
  triageLabel: string | null;
}

/** 这些分诊结果不构成「初步判断」 */
const SILENT_TRIAGE: ReadonlySet<string> = new Set([
  'unknown',
  'unexpected',
  'passed',
  'skipped',
]);

const EXCERPT_MAX_LINES = 3;
const EXCERPT_MAX_CHARS = 280;

/** 分类依据是观察到的 HTTP 500，而不是断言结果。 */
function isServerErrorOnly(meta: ExternalMeta | null, message: string | null): boolean {
  if (meta?.format === 'allure') return false;
  if (message && /^\s*(?:Expected|Received)\b/im.test(message)) return false;
  return (
    (meta?.attempts ?? []).some((attempt) => attempt.network?.statuses?.includes(500)) ||
    /\b500 Internal Server Error/i.test(message ?? '')
  );
}

export function describeFailure(detail: ResultDetail): FailureReason {
  const meta = getExternalMeta(detail);
  const raw = detail.error_message?.trim() || null;
  // 敏感项目只回传错误码，避免把内部枚举当作错误信息展示。
  const message = raw && raw !== detail.error_type ? raw : null;

  let title = detail.error_type
    ? translateTerm(ERROR_TYPE_TERMS, detail.error_type, '执行失败')
    : translateTerm(RESULT_STATUS_TERMS, detail.status);
  let description = describeTerm(ERROR_TYPE_TERMS, detail.error_type) ?? null;
  const triage = detail.triage?.category ?? null;
  if (meta?.failure_phase === 'teardown') {
    title = 'Fixture 后置清理（Teardown）失败';
    description = '即使用例主体通过，清理阶段异常仍会阻断构建门禁，避免残留数据影响后续执行。';
  } else if (triage === 'unexpected') {
    title = '与预期结果不符';
    description =
      meta?.expected === 'failed'
        ? '该用例被标记为预期失败，但本次执行结果与标记不一致。'
        : meta?.expected === 'skipped'
          ? '该用例被标记为跳过，但执行过程中出现了错误，可能来自前置或清理步骤。'
          : '本次执行结果与用例标记的预期状态不一致。';
  } else if (triage === 'env_timeout') {
    // CI 的 error_type 是粗分类：连接失败、502/503/504 与慢请求都记为 timeout。
    title = translateTerm(TRIAGE_CATEGORY_TERMS, triage);
    description = describeTerm(TRIAGE_CATEGORY_TERMS, triage) ?? null;
  } else if (
    detail.error_type === 'locator_not_found' &&
    /strict mode violation|locator resolved to/i.test(message ?? '')
  ) {
    // 元素其实找到了：匹配到多个，或存在但无法操作
    title = '页面元素定位或操作失败';
    description = '定位方式匹配到多个元素，或元素存在但无法操作，测试脚本可能需要更新。';
  } else if (triage === 'code_bug' && isServerErrorOnly(meta, message)) {
    title = translateTerm(ERROR_TYPE_TERMS, 'http_5xx');
    description = '执行期间观察到服务端返回 500 错误。';
  }
  const triageText =
    triage && !SILENT_TRIAGE.has(triage) ? translateTerm(TRIAGE_CATEGORY_TERMS, triage) : null;
  const triageLabel = triageText === title ? null : triageText;

  if (!message) return { title, description, excerpt: null, fullLog: null, triageLabel };

  const lines = message
    .split(/\n\s*Call log:/i)[0]
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
  let excerpt = lines.slice(0, EXCERPT_MAX_LINES).join('\n');
  if (excerpt.length > EXCERPT_MAX_CHARS) excerpt = `${excerpt.slice(0, EXCERPT_MAX_CHARS)}…`;
  return {
    title,
    description,
    excerpt: excerpt || null,
    fullLog: excerpt === message ? null : message,
    triageLabel,
  };
}

/* ---------- 预期 / 实际 ---------- */

export interface Expectation {
  subject: string;
  expected: string;
  /** 接口没有给出实际值时为 null，界面不渲染该行 */
  actual: string | null;
}

const OPERATOR_LABEL: Record<string, string> = {
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  gte: '大于或等于',
  lt: '小于',
  lte: '小于或等于',
  contains: '包含',
};

export const STEP_KIND_LABEL: Record<string, string> = {
  http: '接口请求',
  goto: '打开页面',
  fill: '填写内容',
  click: '点击元素',
  expect_text: '检查页面文字',
  expect_visible: '检查元素可见',
};

export function formatLocator(payload: Record<string, unknown>): string {
  const strategy = typeof payload.strategy === 'string' ? payload.strategy : '';
  const value = typeof payload.value === 'string' ? payload.value : '';
  if (strategy && value) return `${strategy}=${value}`;
  if (value) return value;
  if (typeof payload.expr === 'string' && payload.expr) return payload.expr;
  return JSON.stringify(payload);
}

export function getStepLabel(step: ResultStep): string {
  if (step.kind === 'http') {
    return `${step.name} · ${step.request.method} ${step.request.path}`;
  }
  const label = STEP_KIND_LABEL[step.kind] ?? step.kind;
  if ('intent' in step && step.intent) return `${label} · ${step.intent}`;
  if ('url' in step && step.url) return `${label} · ${step.url}`;
  if ('contains' in step && step.contains) return `${label} · ${step.contains}`;
  if ('locator' in step) return `${label} · ${formatLocator({ ...step.locator })}`;
  return label;
}

function matchLine(message: string, pattern: RegExp): string | null {
  return message.match(pattern)?.[1]?.trim() || null;
}

/** 只解析接口真实返回的断言信息、步骤与响应；解析不到时返回 null，不做推测。 */
export function parseExpectation(detail: ResultDetail): Expectation | null {
  const message = detail.error_message ?? '';

  // 平台断言：`status  expected eq 201, got 500` / `jsonpath $.data.id expected eq 1, got 2`
  const assertion = message.match(
    /^(status|jsonpath|latency_ms) (.*?)\s*expected (eq|ne|gte?|lte?|contains) ([\s\S]+), got ([\s\S]+)$/,
  );
  if (assertion) {
    const [, type, expr, op, expected, actual] = assertion;
    const unit = type === 'latency_ms' ? ' 毫秒' : '';
    return {
      subject:
        type === 'status' ? '状态码' : type === 'latency_ms' ? '响应耗时' : `响应字段 ${expr}`,
      expected: `${OPERATOR_LABEL[op]} ${expected}${unit}`,
      actual: `${actual}${unit}`,
    };
  }

  const received =
    matchLine(message, /^\s*Received(?! path\b)(?: [a-z ]+)?:\s*(.+)$/im) ??
    matchLine(message, /^\s*Actual value:\s*(.+)$/im);

  const step =
    detail.steps && detail.failed_step !== null
      ? (detail.steps[detail.failed_step - 1] ?? null)
      : null;
  if (step?.kind === 'http') {
    const status = step.assert.find((item) => item.type === 'status');
    const trace = detail.http_trace.find((item) => item.step === detail.failed_step);
    const actual = (trace?.resp as Record<string, unknown> | null | undefined)?.status;
    if (
      status?.type === 'status' &&
      /^\d+$/.test(String(status.eq)) &&
      typeof actual === 'number' &&
      actual !== Number(status.eq)
    ) {
      return { subject: '状态码', expected: `等于 ${status.eq}`, actual: String(actual) };
    }
  } else if (step?.kind === 'expect_text') {
    return { subject: '页面文字', expected: `包含「${step.contains}」`, actual: received };
  } else if (step?.kind === 'expect_visible') {
    return {
      subject: '页面元素',
      expected: `${formatLocator({ ...step.locator })} 可见`,
      actual: received,
    };
  } else if ((step?.kind === 'click' || step?.kind === 'fill') && detail.error_type === 'locator_not_found') {
    return {
      subject: '页面元素',
      expected: `找到 ${formatLocator({ ...step.locator })}`,
      actual: '没有匹配的元素',
    };
  }

  // Playwright 断言输出：Expected / Received 成对出现时才展示；「path」只是字段位置，不是预期值
  const expected = matchLine(message, /^\s*Expected(?! path\b)(?: [a-z ]+)?:\s*(.+)$/im);
  return expected && received ? { subject: '断言', expected, actual: received } : null;
}

/* ---------- 失败现场 ---------- */

export type ArtifactMatch =
  | { kind: 'found'; artifactId: string }
  /** 有同名文件，但可能属于其他用例或其他次执行 */
  | { kind: 'ambiguous' }
  | { kind: 'missing' };

/** Playwright 自动生成的附件名，每条失败用例都相同 */
const GENERATED_NAME = /^(?:test-(?:failed|finished)-\d+\.png|trace\.zip|error-context\.md)$/;
/** Playwright 的重试目录后缀：`用例目录-retry1`，可再带 `-repeat1` */
const RETRY_SUFFIX = /-retry(\d+)(?=(?:-repeat\d+)?(?:\/|$))/;

const baseName = (path: string) => path.split('/').pop() ?? path;
const dirName = (path: string) => path.split('/').slice(0, -1).join('/');
const testDir = (path: string) => dirName(path).replace(RETRY_SUFFIX, '');

function retryIndex(path: string): number | null {
  const match = dirName(path).match(RETRY_SUFFIX);
  return match ? Number(match[1]) : null;
}

/**
 * 执行记录里的附件只有文件名，需要与平台保存的完整路径对应。
 * 同名文件来自多个用例目录时不做猜测；只来自一个用例目录时，按 `-retryN` 对应到第几次执行。
 */
export function matchArtifact(
  fileName: string,
  attemptIndex: number,
  ciFiles?: Record<string, string>,
): ArtifactMatch {
  const stored = Object.entries(ciFiles ?? {});
  const name = fileName.trim();
  const base = baseName(name);
  if (name.includes('/')) {
    const exact = stored.find(([, path]) => path === name);
    if (exact) return { kind: 'found', artifactId: exact[0] };
  }

  const hits = stored.filter(([, path]) => baseName(path) === base);
  if (hits.length === 0) return { kind: 'missing' };

  // 超出上传上限的附件不会保存，因此自动生成的名称即使只剩一份，也可能属于其他用例。
  const generated = GENERATED_NAME.test(base);
  const related = generated
    ? stored.filter(([, path]) => GENERATED_NAME.test(baseName(path)))
    : hits;
  if (new Set(related.map(([, path]) => testDir(path))).size > 1) return { kind: 'ambiguous' };

  const own = hits.filter(([, path]) => (retryIndex(path) ?? 0) === attemptIndex);
  if (own.length === 1) return { kind: 'found', artifactId: own[0][0] };
  if (own.length > 1) return { kind: 'ambiguous' };
  // 自定义名称的文件不一定按重试分目录存放
  if (!generated && hits.length === 1 && retryIndex(hits[0][1]) === null) {
    return { kind: 'found', artifactId: hits[0][0] };
  }
  return { kind: 'missing' };
}

export interface SceneAttachment {
  artifactId: string;
  fileName: string;
  /** 来自第几次执行（从 1 开始） */
  attempt: number;
}

export interface SceneAttachments {
  /** 每个附件名只取最近一次保存的文件，不同附件可能来自不同次执行 */
  items: SceneAttachment[];
  /** 更早的执行还有同名附件，只在「执行详情」中列出 */
  hasEarlier: boolean;
  /** 无法确定归属的附件名 */
  ambiguous: string[];
}

/** 汇总所有执行与步骤中、平台确实保存了文件的附件。 */
export function collectSceneAttachments(
  meta: ExternalMeta | null,
  ciFiles?: Record<string, string>,
): SceneAttachments {
  const found = new Map<string, SceneAttachment>();
  const ambiguous = new Set<string>();
  let hasEarlier = false;
  (meta?.attempts ?? []).forEach((attempt, attemptIndex) => {
    const names = [
      attempt,
      ...(attempt.befores ?? []),
      ...(attempt.steps ?? []),
      ...(attempt.afters ?? []),
    ].flatMap((item) => item.attachments ?? []);
    for (const fileName of names) {
      const match = matchArtifact(fileName, attemptIndex, ciFiles);
      if (match.kind === 'ambiguous') ambiguous.add(fileName);
      if (match.kind !== 'found') continue;
      const previous = found.get(fileName);
      if (previous && previous.artifactId !== match.artifactId) hasEarlier = true;
      found.set(fileName, {
        artifactId: match.artifactId,
        fileName,
        attempt: attemptIndex + 1,
      });
    }
  });
  return { items: [...found.values()], hasEarlier, ambiguous: [...ambiguous] };
}

/* ---------- 修复内容 ---------- */

export interface CodeChange {
  before: string[];
  after: string[];
}

/** 从修复补丁中提取被替换与新增的代码行；没有补丁时返回 null。 */
export function parseCodeChange(diff: string | null | undefined): CodeChange | null {
  const before: string[] = [];
  const after: string[] = [];
  let inHunk = false;
  const lines = (diff ?? '').split('\n');
  lines.forEach((line, index) => {
    const isFileHeader = line.startsWith('--- ') && (lines[index + 1] ?? '').startsWith('+++ ');
    if (line.startsWith('@@')) inHunk = true;
    else if (line.startsWith('diff --git') || isFileHeader) inHunk = false;
    else if (inHunk) {
      const code = line.slice(1).trim();
      if (code && line.startsWith('-')) before.push(code);
      else if (code && line.startsWith('+')) after.push(code);
    }
  });
  return before.length > 0 || after.length > 0 ? { before, after } : null;
}
