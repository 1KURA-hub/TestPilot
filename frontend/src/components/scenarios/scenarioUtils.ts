import type { ApiSchemas } from '../../api/client';
import { DOC_TYPE_TERMS, SCENARIO_BLOCKER_TERMS, describeTerm, translateTerm } from '../../i18n/terms';

export type ScenarioDetail = ApiSchemas['ScenarioDetail'];
export type ScenarioCreate = ApiSchemas['ScenarioCreate'];
export type ScenarioReview = ApiSchemas['ScenarioReview'];
export type ScenarioDesign = ApiSchemas['ScenarioDesign'];
export type ScenarioRevision = ApiSchemas['ScenarioRevision'];
export type ScenarioAssessment = ApiSchemas['ScenarioAssessment'];
export type ScenarioInput = ApiSchemas['ScenarioInput'];
export type ScenarioReference = ApiSchemas['ScenarioReference'];
export type ScenarioReuse = ApiSchemas['ScenarioReuse'];
export type RepositoryView = ApiSchemas['RepositoryView'];
export type Progress = ApiSchemas['Progress'];
export type Entry = ApiSchemas['Entry'];
export type Annotation = ApiSchemas['Annotation'];
export type Document = ApiSchemas['Document'];

export type TestFramework = ScenarioInput['framework'];
export type TestRoot = RepositoryView['roots'][number];

export const TEST_TYPE_LABEL: Record<TestFramework, string> = {
  pytest: '接口测试',
  playwright: 'UI 自动化测试',
};

export function isSupportedFramework(value: string): value is TestFramework {
  return value === 'pytest' || value === 'playwright';
}

export const ACTION_LABEL: Record<ScenarioRevision['action'], string> = {
  create: '创建',
  edit: '修改',
  confirm: '确认',
  reject: '退回',
  duplicate: '标记重复',
};

export const DIMENSION_LABEL: Record<string, string> = {
  operation: '操作',
  condition: '条件',
  partition: '输入',
  expectations: '预期',
};

export const ALL_DIMENSIONS = ['operation', 'condition', 'partition', 'expectations'] as const;

export interface BlockerInfo {
  code: string;
  label: string;
  detail: string;
  targetId?: string;
}

/** 把问题码翻译成可读说明；`resolveTarget` 用于把内部 ID 换成名称。 */
export function describeBlocker(
  code: string,
  resolveTarget: (targetId: string) => string | null = () => null,
): BlockerInfo {
  const colon = code.indexOf(':');
  const key = colon > 0 ? code.slice(0, colon) : code;
  const targetId = colon > 0 ? code.slice(colon + 1) : undefined;
  if (!SCENARIO_BLOCKER_TERMS[key]) {
    return { code, targetId, label: '有一项检查未通过', detail: '详细信息见「技术信息」。' };
  }
  const target = (targetId && resolveTarget(targetId)) || '所选内容';
  const fill = (text: string) => text.replace('{target}', target);
  return {
    code,
    targetId,
    label: fill(translateTerm(SCENARIO_BLOCKER_TERMS, key)),
    detail: fill(describeTerm(SCENARIO_BLOCKER_TERMS, key) ?? ''),
  };
}

/** 依据来源的可读名称，界面不出现 chunk:12 这类内部编号。 */
export function describeSource(source: string, references: readonly ScenarioReference[]): string {
  if (source === 'request') return '需求描述';
  const ref = references.find((item) => item.ref === source);
  if (source.startsWith('note:')) return '团队约定';
  // 后端把资料来源写成「类型 / 标题」
  const [docType, ...title] = (ref?.origin ?? '').split(' / ');
  return title.length > 0
    ? `${title.join(' / ')}（${translateTerm(DOC_TYPE_TERMS, docType, '资料')}）`
    : '参考资料';
}

export const NEW_FILE_STEM = 'new_scenario';

// 与后端 app/schemas/scenarios.py 的 prose() 保持一致；Python 的 \w 包含中文，这里写成 \p{L}\p{N}_
const PROSE_FORBIDDEN_REGEX =
  /[`{}\x00-\x1f]|=>|[\p{L}\p{N}_]+\s*\([^)]*\)|(?:^|\s)(?:import|from \S+ import|def|class|assert|curl|function|const|let|return)\s|\$\(|(?:password|secret|token|api[_-]?key)\s*[:=]|bearer\s+|-----BEGIN|[\p{L}\p{N}_.+\-]+@[\p{L}\p{N}_.\-]+/iu;

export function validatePlainLanguageIntent(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return '内容不能为空';
  if (trimmed.length > 500) return '长度不能超过 500 字符';
  if (PROSE_FORBIDDEN_REGEX.test(trimmed)) {
    return '不能包含代码、命令、密钥、邮箱或花括号；半角括号会被当作代码，请改用全角括号（）。';
  }
  return null;
}

/** 后端只把每条资料的前 500 个字符发送给模型 */
export const MODEL_EXCERPT_CHARS = 500;

/** 后端拒绝把含代码、结构化或多行内容的资料发送给模型，提交前就要说明。 */
export function canSendToModel(text: string): boolean {
  return !PROSE_FORBIDDEN_REGEX.test(text.slice(0, MODEL_EXCERPT_CHARS));
}

/** 后端不接受换行和制表符（常见于从表格粘贴），提交前合并为一行。 */
export function toSingleLine(text: string): string {
  return text.trim().replace(/\s*[\t\n\v\f\r]+\s*/g, ' ');
}

/** 去掉末尾斜杠；仓库根目录（.）返回空字符串。 */
function normalizeDir(dir: string): string {
  const trimmed = dir.replace(/\/+$/, '');
  return trimmed === '.' ? '' : trimmed;
}

const RESERVED_PYTEST_FILES = ['conftest.py', '__init__.py', 'setup.py'];

/** 校验新测试文件的路径与文件名；规则与后端创建场景、授权生成时的检查一致。 */
export function validateTargetPath(
  targetPath: string,
  framework: TestFramework,
  root: Pick<TestRoot, 'case_paths' | 'discovery'>,
): string | null {
  const path = targetPath.trim();
  if (!path) return '请填写目标文件路径。';
  const parts = path.split('/');
  if (
    path.length > 240 ||
    !/^[\p{L}\p{N}_@./-]+$/u.test(path) ||
    parts.some((part) => ['', '.', '..'].includes(part) || /^\.(env|git|ssh)/i.test(part))
  ) {
    return '请填写从仓库根目录开始的相对路径，只能包含字母、数字和 _ - . @ /。';
  }
  if (root.case_paths.length === 0) return '该目录没有配置用例目录，请先在项目设置中补充。';
  const inside = root.case_paths.map(normalizeDir).some((dir) => !dir || path.startsWith(`${dir}/`));
  if (!inside) return `路径必须在用例目录内：${root.case_paths.join('、')}。`;

  const name = parts[parts.length - 1];
  if (framework === 'pytest') {
    if (!name.endsWith('.py')) return '接口测试文件必须以 .py 结尾。';
    if (RESERVED_PYTEST_FILES.includes(name)) return `${name} 有特殊用途，请换一个文件名。`;
    if (!/^[\p{L}_][\p{L}\p{N}_]*\.py$/u.test(name)) {
      return '文件名只能包含字母、数字和下划线，且不能以数字开头。';
    }
  } else if (!name.endsWith('.ts')) {
    return 'UI 测试文件必须以 .ts 结尾。';
  }
  if (!matchesDiscoveryPattern(name, root.discovery)) {
    return `文件名不符合该目录的命名规则（${root.discovery.join('、')}），生成的测试不会被执行。`;
  }
  return null;
}

/** 与后端使用的 Python fnmatch 一致：支持 *、? 和 [字符集] */
function globToRegExp(glob: string): RegExp {
  const source = glob.replace(/\[(!?)([^\]]+)\]|[\s\S]/g, (char, negate: string, set?: string) => {
    if (set) return `[${negate ? '^' : ''}${set.replace(/\\/g, '\\\\')}]`;
    if (char === '*') return '.*';
    if (char === '?') return '.';
    return char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  });
  return new RegExp(`^${source}$`);
}

export function matchesDiscoveryPattern(fileName: string, discovery: readonly string[]): boolean {
  return discovery.length === 0 || discovery.some((pattern) => globToRegExp(pattern).test(fileName));
}

function buildTargetPath(root: TestRoot, framework: TestFramework, name: string): string {
  const isPytest = framework === 'pytest';
  const baseDir = normalizeDir(root.case_paths[0] ?? (isPytest ? 'tests' : 'e2e'));
  // 只用能直接填入文件名的规则；[] 与 ? 无法推荐具体名称
  const patterns = root.discovery.filter(
    (item) => /^[^[\]?/]*\*[^[\]?/]*$/.test(item) && item.endsWith(isPytest ? '.py' : '.ts'),
  );
  const pattern =
    (isPytest ? patterns.find((item) => item === 'test_*.py') : undefined) ??
    patterns[0] ??
    (isPytest ? 'test_*.py' : '*.spec.ts');
  const fileName = pattern.replace(/\*+/, name).replace(/\*/g, '');
  return baseDir ? `${baseDir}/${fileName}` : fileName;
}

/** 推荐一个不与现有测试、也不与其他场景重名的路径（后端不允许覆盖已有文件）。 */
export function recommendTargetPath(
  root: TestRoot,
  framework: TestFramework,
  existing: ReadonlySet<string> = new Set(),
): string {
  for (let index = 1; index <= 99; index += 1) {
    const path = buildTargetPath(root, framework, index === 1 ? NEW_FILE_STEM : `${NEW_FILE_STEM}_${index}`);
    if (!existing.has(path)) return path;
  }
  return buildTargetPath(root, framework, NEW_FILE_STEM);
}

/** 默认使用最近一次设计所用的仓库，其次是最近同步过的仓库。 */
export function pickDefaultRepo(
  repos: readonly RepositoryView[],
  recent: readonly RecentScenarioEntry[] = [],
): RepositoryView | null {
  const usable = repos.filter((repo) => repo.roots.some((r) => isSupportedFramework(r.framework)));
  const lastUsed = recent
    .map((entry) => usable.find((repo) => repo.id === entry.repository_id))
    .find((repo) => repo !== undefined);
  if (lastUsed) return lastUsed;
  const bySync = [...usable].sort((a, b) => (b.synced_at ?? '').localeCompare(a.synced_at ?? ''));
  return bySync[0] ?? repos[0] ?? null;
}

/** 知识版本的可读名称：最新 · 12-20 */
export function formatSnapshotLabel(sync: Progress, isLatest: boolean): string {
  const date = new Date(sync.created_at);
  if (Number.isNaN(date.getTime())) return isLatest ? '最新' : `第 ${sync.run_number} 次同步`;
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return isLatest ? `最新 · ${day}` : `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 后端返回的英文原因 → 用户可以处理的说明。未收录的英文原因不直接显示，使用调用处的兜底文案。 */
const API_ERROR_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /Unknown or out of scope summary/i,
    '所选参考资料与需求描述的关联不够，未被接受。请在描述中写明资料里的关键词，或移除不相关的资料。',
  ],
  [
    /Only sanitized summaries may be shared/i,
    '所选参考资料中包含代码或敏感内容，不能发送给 AI 模型，请移除后重试。',
  ],
  [
    /Stale knowledge snapshot|Knowledge changed during design/i,
    '知识版本刚刚更新过，请刷新后重试。',
  ],
  [/Invalid test location/i, '测试目录的配置已变化，目标文件不再可用。请刷新后重新设计。'],
  [/target_path/i, '目标文件路径不可用，请检查路径和文件名。'],
  [
    /Only non-sensitive, plain language intent/i,
    '内容中有代码、命令、密钥、邮箱或花括号，请修改后重试。半角括号请改用全角括号（）。',
  ],
  [/Review version changed|Approval changed/i, '场景已被修改，请刷新后再试。'],
  [/Refresh and edit before reviewing/i, '场景或知识版本已变化，请刷新后编辑场景并重新检查。'],
  [/Unresolved evidence/i, '还有问题没有处理，请先处理「确认前需要处理」中的内容。'],
  [
    /Missing or ambiguous Playwright binding/i,
    '没有找到唯一匹配的页面操作，请重新选择页面方法和测试夹具。',
  ],
  [/Native intent does not match reviewed design/i, '所选内容与场景不一致，或目标文件名不可用。请核对后重新选择。'],
  [/Unknown test\b/i, '所选的关联测试不在当前知识版本中，请重新选择。'],
  [/Attempt cannot be retried/i, '这次验证不能重试，请刷新查看最新状态。'],
  [/Login required/i, '登录已过期，请重新登录。'],
  [/guest_forbidden|Project access denied/i, '当前账号没有权限执行此操作。'],
  [/Request rate exceeded/i, '请求过于频繁，请稍后再试。'],
];

export function describeApiError(message: string, fallback: string): string {
  const known = API_ERROR_MESSAGES.find(([pattern]) => pattern.test(message));
  if (known) return known[1];
  return /[\u4e00-\u9fff]/.test(message) ? message : fallback;
}

/** 读取接口错误内容。响应体已被 openapi-fetch 读取，只能使用它解析好的 error。 */
export function readApiErrorMessage(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { error, detail } = payload as { error?: { message?: unknown }; detail?: unknown };
  for (const value of [error?.message, detail]) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

export function extractScenarioApiError(payload: unknown, fallback: string): string {
  const message = readApiErrorMessage(payload);
  return message ? describeApiError(message, fallback) : fallback;
}

export interface RecentScenarioEntry {
  id: number;
  repository_id: number;
  goal: string;
  /** 早期保存的记录没有以下两个字段 */
  requirement?: string;
  target_path?: string;
  framework: ScenarioInput['framework'];
  root: string;
  commit_sha: string;
  status: ScenarioRevision['status'];
  coverage: ScenarioAssessment['coverage'];
  stale: boolean;
  version: number;
  updated_at: string;
}

const RECENT_MAX = 20;

function recentStorageKey(pid: number): string {
  return `aitp_v4_recent_scenarios_p_${pid}`;
}

export function loadRecentScenarios(pid: number | null): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(recentStorageKey(pid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentScenarioEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as RecentScenarioEntry).id === 'number' &&
        typeof (item as RecentScenarioEntry).repository_id === 'number',
    );
  } catch {
    return [];
  }
}

export function saveRecentScenario(
  pid: number | null,
  detail: ScenarioDetail,
): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  const entry: RecentScenarioEntry = {
    id: detail.id,
    repository_id: detail.repository_id,
    goal:
      detail.current.evidence.design?.goal ||
      detail.request.requirement.slice(0, 60),
    requirement: detail.request.requirement,
    target_path: detail.request.target_path,
    framework: detail.request.framework,
    root: detail.request.root,
    commit_sha: detail.request.commit_sha,
    status: detail.current.status,
    coverage: detail.current.evidence.coverage,
    stale: detail.stale,
    version: detail.current.version,
    updated_at: detail.current.created_at,
  };
  const prev = loadRecentScenarios(pid).filter((item) => item.id !== detail.id);
  const next = [entry, ...prev].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(recentStorageKey(pid), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function removeRecentScenario(
  pid: number | null,
  scenarioId: number,
): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  const next = loadRecentScenarios(pid).filter((item) => item.id !== scenarioId);
  try {
    window.localStorage.setItem(recentStorageKey(pid), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name?: unknown }).name === 'AbortError')
  );
}

/** 同一仓库、同一条需求下的其他场景（来自本机打开过的真实记录）。 */
export function findSiblingScenarios(
  recent: readonly RecentScenarioEntry[],
  detail: ScenarioDetail,
): RecentScenarioEntry[] {
  return recent.filter(
    (item) =>
      item.id !== detail.id &&
      item.repository_id === detail.repository_id &&
      item.requirement === detail.request.requirement,
  );
}

/** 场景选用的封装及其依赖；团队约定只有挂在这些封装上时才能作为依据。 */
function selectedSymbolClosure(evidence: ScenarioAssessment): Set<string> {
  const dependencies = new Map(evidence.symbols.map((item) => [item.sid, item.dependency_ids]));
  const found = new Set<string>();
  const queue = [...(evidence.design?.symbol_ids ?? [])];
  for (let sid = queue.pop(); sid !== undefined; sid = queue.pop()) {
    if (found.has(sid)) continue;
    found.add(sid);
    queue.push(...(dependencies.get(sid) ?? []));
  }
  return found;
}

/** 与后端相同的匹配规则：预期需要在原文中独立出现，401 不会匹配 4012 */
function appearsIn(expected: string, text: string): boolean {
  const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^0-9A-Za-z])${escaped}(?:$|[^0-9A-Za-z])`).test(text);
}

/**
 * 说明一条预期的依据为什么不成立；成立时返回 null。
 * 后端的问题码只包含来源，同一来源有多条预期时需要在这里逐条区分。
 */
export function explainInvalidSource(
  { expected, source }: ScenarioDesign['expectations'][number],
  evidence: ScenarioAssessment,
): { short: string; detail: string } | null {
  const ref = evidence.references.find((item) => item.ref === source);
  if (!ref) {
    return {
      short: '这条依据没有被采用',
      detail: `「${expected}」引用的资料与需求描述的关联不够，或已被移除。请在需求中写明资料里的关键词后重新设计，或更换依据。`,
    };
  }
  if (ref.sid && !selectedSymbolClosure(evidence).has(ref.sid)) {
    return {
      short: '不能作为这个场景的依据',
      detail: `「${expected}」引用的团队约定所属的用例或封装没有被本场景选用。请更换依据，或选用对应的测试封装。`,
    };
  }
  if (appearsIn(expected, ref.text)) return null;
  return {
    short: '原文中没有找到这项预期',
    detail: `在「${describeSource(source, evidence.references)}」中没有找到「${expected}」，请修改预期或更换依据。`,
  };
}

const UNDECIDED_CLEANUP = ['', '未知', '待定', 'unknown', '待补充'];

/** 一个版本中待处理的问题，已换成可读说明；「还缺少」的内容由调用处逐条列出。 */
export function listIssues(evidence: ScenarioAssessment): BlockerInfo[] {
  const { blockers, design, symbols, references } = evidence;
  const nameOf = (target: string) =>
    symbols.find((item) => item.sid === target)?.name ??
    (/^(request|note:|chunk:)/.test(target) ? describeSource(target, references) : null);
  const codes = blockers.filter(
    (code) =>
      !(code === 'open_gaps' && (design?.gaps.length ?? 0) > 0) &&
      // 场景区已经给出「手工补充」操作
      !(code === 'missing_design' && !design) &&
      // 其他问题处理完后，服务端会重新判断是否已有覆盖
      !(code === 'insufficient_evidence' && blockers.length > 1),
  );
  return codes.map((code) => {
    const info = describeBlocker(code, nameOf);
    if (code.startsWith('invalid_source:') && info.targetId) {
      const details = (design?.expectations ?? [])
        .filter((item) => item.source === info.targetId)
        .flatMap((item) => explainInvalidSource(item, evidence)?.detail ?? []);
      return details.length > 0 ? { ...info, detail: details.join('') } : info;
    }
    if (
      code === 'missing_cleanup' &&
      UNDECIDED_CLEANUP.includes((design?.cleanup ?? '').trim().toLowerCase())
    ) {
      return { ...info, detail: '清理方式还没有确定，请说明如何清理测试产生的数据。' };
    }
    return info;
  });
}

export function getAllRevisions(detail: ScenarioDetail): ScenarioRevision[] {
  return [detail.current, ...detail.history.slice().reverse()];
}

export { formatDateTime, formatShortSha, safeGithubUrl } from '../symbolUtils';
