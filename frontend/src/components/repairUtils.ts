import type { ApiSchemas } from '../api/client';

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

export interface RefusalReasonMeta {
  code: string;
  label: string;
  detail: string;
  cls: string;
}

export const REPAIR_REFUSAL_META: Record<string, Omit<RefusalReasonMeta, 'code'>> = {
  missing_snapshot_or_cleanup: {
    label: '缺少快照或清理机制未知',
    detail: '当前构建未匹配到已发布的默认分支快照，或测试根清理机制为 unknown，已停止自动修复。',
    cls: 'pill warn',
  },
  unresolved_or_uncollected: {
    label: '存在未解析依赖或未收集用例',
    detail: '快照中存在未解析依赖、待人工复核项或空收集用例，无法保证修复影响范围完整，已阻断自动修复。',
    cls: 'pill warn',
  },
  no_unique_action_or_missing_callers: {
    label: '无唯一动作定位器或缺失调用方',
    detail: '未能定位到唯一的动作定位器（可能被多个方法/断言共用），或原构建未覆盖全部受影响调用方，已拒绝自动修改。',
    cls: 'pill bad',
  },
  ambiguous_locator: {
    label: '定位器歧义（拒修）',
    detail: '错误帧或快照对应多个候选定位器，无法唯一确定修改点，已拒绝自动修改。',
    cls: 'pill bad',
  },
  shared_assertion: {
    label: '断言共用（拒修）',
    detail: '该定位器被断言步骤共用，自动修改可能掩盖真实业务缺陷，已拒绝自动修改。',
    cls: 'pill bad',
  },
  dynamic_factory: {
    label: '动态工厂封装（拒修）',
    detail: '目标元素来自无法静态分析的动态工厂或运行时拼接，已停止自动修复。',
    cls: 'pill warn',
  },
  no_repair_permission: {
    label: '无修复权限（ci:repair 未授权）',
    detail: '项目 CI 凭证缺少 ci:repair 权限，或未启用自动修复工作流，平台保持只读诊断状态。',
    cls: 'pill warn',
  },
  model_unavailable: {
    label: '模型不可用（未执行修复）',
    detail: '未配置修复模型或模型调用不可用，未能生成候选补丁，保留原始失败记录。',
    cls: 'pill warn',
  },
  missing_cleanup_proof: {
    label: '缺少清理证明（阻断 PR）',
    detail: '验证阶段未提供有效的无残留清理证明（clean / cleanup_sha256），禁止进入 Draft PR 发布。',
    cls: 'pill bad',
  },
  cleanup_failed: {
    label: '清理失败或存在残留（阻断 PR）',
    detail: '修复验证后清理步骤失败或检测到资源残留，已阻断 Draft PR。',
    cls: 'pill bad',
  },
  incomplete_callers: {
    label: '漏跑应测调用方（阻断 PR）',
    detail: '验证报告未完整覆盖受影响 PO 的全部调用方或参数化实例，已阻断 Draft PR。',
    cls: 'pill bad',
  },
  not_repairable: {
    label: '不符合自动修复条件',
    detail: '仅通过 V3 分诊为 script_outdated 且未隔离的失败允许进入 L1/L2 修复；已知产品 Bug、网络故障与未知失败不会自动修改。',
    cls: 'pill warn',
  },
};

export function describeRepairRefusal(codeOrReason: string | null | undefined): RefusalReasonMeta {
  const raw = (codeOrReason ?? '').trim();
  if (!raw) {
    return { code: 'unknown', ...REPAIR_REFUSAL_META.not_repairable, label: '未说明原因' };
  }
  const exact = REPAIR_REFUSAL_META[raw];
  if (exact) return { code: raw, ...exact };

  const lower = raw.toLowerCase();
  if (lower.includes('no_repair_permission') || lower.includes('ci:repair') || lower.includes('permission')) {
    return { code: raw, ...REPAIR_REFUSAL_META.no_repair_permission };
  }
  if (lower.includes('model_unavailable') || lower.includes('no_model') || lower.includes('llm')) {
    return { code: raw, ...REPAIR_REFUSAL_META.model_unavailable };
  }
  if (lower.includes('ambiguous') || lower.includes('歧义')) {
    return { code: raw, ...REPAIR_REFUSAL_META.ambiguous_locator };
  }
  if (lower.includes('assertion') || lower.includes('断言共用')) {
    return { code: raw, ...REPAIR_REFUSAL_META.shared_assertion };
  }
  if (lower.includes('dynamic') || lower.includes('动态')) {
    return { code: raw, ...REPAIR_REFUSAL_META.dynamic_factory };
  }
  if (lower.includes('cleanup') || lower.includes('清理')) {
    return { code: raw, ...REPAIR_REFUSAL_META.missing_cleanup_proof };
  }
  if (lower.includes('caller') || lower.includes('漏跑')) {
    return { code: raw, ...REPAIR_REFUSAL_META.incomplete_callers };
  }

  return {
    code: raw,
    label: raw,
    detail: '自动修复已停止或被拒绝，原始失败构建记录保持不变。',
    cls: 'pill warn',
  };
}
