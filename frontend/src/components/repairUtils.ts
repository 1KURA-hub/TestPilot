import type { ApiSchemas } from '../api/client';
import type { StatusView } from './ui';

export type AttemptInfo = ApiSchemas['AttemptInfo'];
export type RepairEvidence = ApiSchemas['RepairEvidence'];
export type RepairPublication = ApiSchemas['RepairPublication'];
export type RepairOp = ApiSchemas['Op'];
export type RepairScopedOp = ApiSchemas['ScopedOp'];

export type ParsedRepairScope =
  | {
      kind: 'blocked';
      blocked: string;
    }
  | {
      kind: 'scoped';
      repositoryId: number;
      root: string;
      workdir: string;
      cleanup: string;
      testPath: string;
      name: string;
      testId: string;
      symbol: string;
      path: string;
      line: number;
      fingerprint: string;
      method: string | null;
      callers: string[];
      files: string[];
      instances: string[];
    };

export function isScopedOp(op: RepairOp | RepairScopedOp): op is RepairScopedOp {
  return 'symbol' in op && typeof op.symbol === 'string';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

export function parseRepairScope(
  scope: Record<string, unknown> | null | undefined,
): ParsedRepairScope | null {
  if (!scope || typeof scope !== 'object') return null;

  if (typeof scope.blocked === 'string' && scope.blocked.trim()) {
    return { kind: 'blocked', blocked: scope.blocked.trim() };
  }

  const repositoryId = typeof scope.repository_id === 'number' ? scope.repository_id : null;
  const root = typeof scope.root === 'string' ? scope.root : null;
  const path = typeof scope.path === 'string' ? scope.path : null;
  const symbol = typeof scope.symbol === 'string' ? scope.symbol : null;
  const testPath = typeof scope.test_path === 'string' ? scope.test_path : null;
  const name = typeof scope.name === 'string' ? scope.name : null;

  if (
    repositoryId === null ||
    !root ||
    !path ||
    !symbol ||
    !testPath ||
    !name
  ) {
    return null;
  }

  return {
    kind: 'scoped',
    repositoryId,
    root,
    workdir: typeof scope.workdir === 'string' ? scope.workdir : root,
    cleanup: typeof scope.cleanup === 'string' ? scope.cleanup : 'unknown',
    testPath,
    name,
    testId: typeof scope.test_id === 'string' ? scope.test_id : '',
    symbol,
    path,
    line: typeof scope.line === 'number' ? scope.line : 0,
    fingerprint: typeof scope.fingerprint === 'string' ? scope.fingerprint : '',
    method: typeof scope.method === 'string' && scope.method.trim() ? scope.method : null,
    callers: asStringArray(scope.callers),
    files: asStringArray(scope.files),
    instances: asStringArray(scope.instances),
  };
}

export interface ParsedRepairVerify {
  passed: number | null;
  filePassed: boolean | null;
  invariant: boolean | null;
  covered: string[] | null;
  clean: boolean | null;
  cleanupSha256: string | null;
  candidateSha256: string | null;
}

export function parseRepairVerify(
  verify: AttemptInfo['verify'] | null | undefined,
): ParsedRepairVerify {
  const v = verify ?? {};
  return {
    passed: typeof v.passed === 'number' ? v.passed : null,
    filePassed: typeof v.file_passed === 'boolean' ? v.file_passed : null,
    invariant: typeof v.invariant === 'boolean' ? v.invariant : null,
    covered: Array.isArray(v.covered)
      ? v.covered.filter((x): x is string => typeof x === 'string')
      : null,
    clean: typeof v.clean === 'boolean' ? v.clean : null,
    cleanupSha256:
      typeof v.cleanup_sha256 === 'string' && v.cleanup_sha256.trim()
        ? v.cleanup_sha256
        : null,
    candidateSha256:
      typeof v.candidate_sha256 === 'string' && v.candidate_sha256.trim()
        ? v.candidate_sha256
        : null,
  };
}

/** 接口返回的外部链接只接受 https，避免执行脚本地址 */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** 自动修复记录的主状态 */
export const REPAIR_STATUS_VIEW: Record<AttemptInfo['status'], StatusView> = {
  proposed: { kind: 'pending_review', label: '候选已提出' },
  abandoned: { kind: 'skipped', label: '已放弃（拒修）' },
  verify_failed: { kind: 'failed', label: '验证失败' },
  verified: { kind: 'passed', label: '已验证（未开 PR）' },
  pr_opened: { kind: 'passed', label: '已开 PR' },
};

/** 第一轮只看失败时的页面内容；没有成功时，第二轮会打开预览环境继续查找 */
export const REPAIR_LAYER_LABEL: Record<AttemptInfo['layer'], string> = {
  L1: '第一轮修复',
  L2: '第二轮修复',
};

const STRATEGY_LABEL: Record<RepairOp['strategy'], string> = {
  button: '按钮名称',
  label: '表单标签',
  testid: '测试标识',
  text: '文字内容',
  placeholder: '输入提示',
  original: '原定位方式',
};

/** 用一句话说明改了什么 */
export function describeRepairOp(op: RepairOp | RepairScopedOp): string {
  if (op.op === 'wait_for_visible') return '操作前先等待元素出现，定位方式不变';
  const region = op.within ? `，只在「${op.within}」区域内查找` : '';
  return `改用${STRATEGY_LABEL[op.strategy]}「${op.value}」查找元素${region}`;
}

export interface RefusalReasonMeta {
  /** 接口返回的原始原因，只在技术信息中显示 */
  code: string;
  label: string;
  detail: string;
}

export const REPAIR_REFUSAL_META: Record<string, Omit<RefusalReasonMeta, 'code'>> = {
  missing_snapshot_or_cleanup: {
    label: '缺少快照或清理机制未知',
    detail:
      '这次构建没有对应的默认分支同步记录，或测试目录没有设置数据清理方式。请先同步仓库，并在项目设置中补充清理方式。',
  },
  unresolved_or_uncollected: {
    label: '部分用例或依赖无法识别',
    detail: '暂时不能确定修改会影响哪些用例。请先在知识库中处理需要确认的内容，再重新同步仓库。',
  },
  no_unique_action_or_missing_callers: {
    label: '无唯一动作定位器或缺失调用方',
    detail: '无法确定应该修改哪一处定位，或这次构建没有执行全部受影响的用例。请人工修改，或完整执行一次测试后再试。',
  },
  ambiguous_locator: {
    label: '有多个相似的定位，无法确定改哪一个',
    detail: '为避免改错元素，没有自动修改。请人工确认正确的元素。',
  },
  shared_assertion: {
    label: '这个定位也用于检查结果',
    detail: '自动修改可能掩盖真实的产品缺陷，请人工确认后再修改。',
  },
  dynamic_factory: {
    label: '定位方式在运行时生成',
    detail: '无法从代码中确定要修改的位置，请人工修改。',
  },
  no_repair_permission: {
    label: '无修复权限',
    detail: 'CI 使用的凭证不能执行自动修复。请在「项目设置 → CI 凭证」中新建包含修复权限的凭证。',
  },
  model_unavailable: {
    label: '模型不可用（未执行修复）',
    detail: 'CI 没有配置修复模型，或模型调用失败。请检查仓库 CI 中的模型配置后重新运行。',
  },
  missing_cleanup_proof: {
    label: '没有确认数据已清理，未创建 PR',
    detail: '验证时没有得到数据清理结果。请检查用例的清理步骤后重新运行。',
  },
  cleanup_failed: {
    label: '数据清理失败或有残留，未创建 PR',
    detail: '修改后的用例运行结束后，测试数据没有清理干净。请先修复清理步骤。',
  },
  incomplete_callers: {
    label: '受影响的用例没有全部执行，未创建 PR',
    detail: '验证没有覆盖所有用到这处代码的用例，请重新运行修复。',
  },
  not_repairable: {
    label: '不符合自动修复条件',
    detail: '只有元素定位过期造成的失败才会自动修复。产品缺陷、环境问题、原因不明和已隔离的失败需要人工处理。',
  },
  missing_evidence: {
    label: '无法确定失败位置',
    detail: '测试报告中的失败位置不唯一，或缺少需要的执行记录。请人工排查，或完整执行一次测试后再试。',
  },
  missing_page_snapshot: {
    label: '缺少失败时的页面内容',
    detail: '测试报告中没有失败时的页面内容，无法判断元素如何变化。请检查 CI 是否上传了测试附件。',
  },
  source_changed: {
    label: '测试代码已更新',
    detail: '失败位置的代码与同步时不一致。请重新同步仓库后再试。',
  },
  target_not_found: {
    label: '页面上没有找到可以替换的元素',
    detail: '建议的新定位在页面中不存在或不唯一，没有采用。请人工确认元素是否还在页面上。',
  },
  edit_rejected: {
    label: '修改超出允许范围',
    detail: '自动修复只能更换元素定位或增加等待，这次建议的修改没有采用。请人工修改。',
  },
  missing_toolchain: {
    label: 'CI 缺少 TypeScript 环境',
    detail: '修复程序无法解析测试代码。请检查仓库 CI 中的修复步骤配置。',
  },
  budget_exceeded: {
    label: '超出单次修复的时间或用量上限',
    detail: '限定范围内没有找到可靠的修改方式，请人工处理。',
  },
  repair_error: {
    label: '修复程序运行出错',
    detail: '这次没有修改任何代码。请在仓库 CI 的日志中查看原因。',
  },
};

/** CI 修复程序上报的英文原因，对应上面的说明 */
const REPORTED_REASONS: Record<string, string> = {
  'ambiguous frame or missing evidence': 'missing_evidence',
  'Repair stopped: Missing snapshot': 'missing_page_snapshot',
  'Repair stopped: Stale Git action': 'source_changed',
  'Repair stopped: No target evidence': 'target_not_found',
  'Repair stopped: AST policy rejected edit': 'edit_rejected',
  'Repair stopped: Expected trusted TypeScript installation': 'missing_toolchain',
  'Repair stopped: TimeoutError': 'budget_exceeded',
};

/**
 * 只识别已知的原因码和固定短语。原因也可能是 AI 写的一段说明，
 * 不能因为其中出现了「assertion」「cleanup」等词就归到某个原因。
 */
function findRefusalKey(raw: string): string | null {
  if (Object.hasOwn(REPORTED_REASONS, raw)) return REPORTED_REASONS[raw];
  if (raw.startsWith('Repair stopped:')) return 'repair_error';
  // 原因码后面可能带补充说明，例如「model_unavailable: ...」
  const code = /^[a-z][a-z0-9_]*/.exec(raw)?.[0];
  return code && Object.hasOwn(REPAIR_REFUSAL_META, code) ? code : null;
}

export function isKnownRefusal(raw: string): boolean {
  return findRefusalKey(raw) !== null;
}

export function describeRepairRefusal(codeOrReason: string | null | undefined): RefusalReasonMeta {
  const raw = (codeOrReason ?? '').trim();
  const key = findRefusalKey(raw);
  if (key !== null) return { code: raw, ...REPAIR_REFUSAL_META[key] };
  return {
    code: raw,
    label: '自动修复已停止',
    detail: raw
      ? 'CI 返回了平台还不能识别的原因，原始内容见「修复技术信息」。'
      : 'CI 没有说明原因，请在仓库 CI 的日志中查看。',
  };
}

export interface AttemptExplanation {
  /** AI 给出的修改说明；接口返回的是原因码时为空 */
  reason: string | null;
  /** 没有修复成功的原因 */
  refusal: RefusalReasonMeta | null;
}

/** 接口的 reason 字段有三种内容：AI 的修改说明、AI 放弃时的说明、原因码。按记录状态区分后再显示。 */
export function explainAttempt(
  attempt: Pick<AttemptInfo, 'status' | 'ops' | 'evidence'>,
): AttemptExplanation {
  const raw = (attempt.evidence.reason ?? '').trim();
  const known = isKnownRefusal(raw);
  const text = !known && /\s|[\u4e00-\u9fff]/.test(raw) ? raw : null;
  const scope = parseRepairScope(attempt.evidence.scope);

  if (scope?.kind === 'blocked') return { reason: text, refusal: describeRepairRefusal(scope.blocked) };
  if (attempt.status !== 'abandoned' && attempt.status !== 'verify_failed') {
    return { reason: text, refusal: null };
  }
  if (known) return { reason: null, refusal: describeRepairRefusal(raw) };
  if (attempt.status === 'verify_failed') return { reason: text, refusal: null };
  // 已经提出修改又放弃，说明是验证过程中断，reason 仍是当时的修改说明
  if (attempt.ops.length > 0) {
    return {
      reason: text,
      refusal: {
        code: raw,
        label: '验证没有完成',
        detail: '验证过程出错，这次修改没有采用。请在仓库 CI 的日志中查看原因。',
      },
    };
  }
  if (text) {
    return { reason: null, refusal: { code: raw, label: '没有找到可靠的修改方式', detail: text } };
  }
  return { reason: null, refusal: describeRepairRefusal(raw) };
}
