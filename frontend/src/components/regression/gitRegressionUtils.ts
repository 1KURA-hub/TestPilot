import type { ApiSchemas } from '../../api/client';

export type GitImpact = ApiSchemas['Impact'];
export type GitSelectedTest = ApiSchemas['Selected'];
export type GitRegressionSelection = ApiSchemas['Selection-Input'];
export type GitRegressionTask = ApiSchemas['Task'];
export type RepositoryView = ApiSchemas['RepositoryView'];
export type SyncProgress = ApiSchemas['Progress'];
export type GitEntry = ApiSchemas['Entry'];

export interface ExpansionReasonMeta {
  code: string;
  label: string;
  detail: string;
  severity: 'warn' | 'bad';
  cls: string;
}

export const IMPACT_EXPANSION_REASON_META: Record<
  string,
  Omit<ExpansionReasonMeta, 'code'>
> = {
  missing_baseline: {
    label: '缺少基线快照',
    detail: '未找到可用于 Diff 的基线提交或已归档快照，按保守策略扩大为全量回归。',
    severity: 'warn',
    cls: 'pill warn',
  },
  missing_diff: {
    label: '缺少变更文件清单',
    detail: '当前快照未上报有效 Git Diff 或基线 SHA 不匹配，按保守策略扩大为全量回归。',
    severity: 'warn',
    cls: 'pill warn',
  },
  stale_graph: {
    label: '依赖图过期或有告警',
    detail: '快照并非最新已发布状态，或静态解析存在告警/问题，扩大为全量回归以防漏测。',
    severity: 'bad',
    cls: 'pill bad',
  },
  dynamic_dependency: {
    label: '存在动态或待核查依赖',
    detail: '部分符号含有未解析依赖或待人工复核标记，无法保证精准闭包完备性，已扩大为全量回归。',
    severity: 'warn',
    cls: 'pill warn',
  },
  removed_symbol: {
    label: '存在已删除符号',
    detail: '相对基线快照有符号被移除，影响边界可能跨越现有反向依赖图，按保守策略扩大为全量回归。',
    severity: 'warn',
    cls: 'pill warn',
  },
  unmapped_change: {
    label: '存在未映射变更',
    detail: '至少一个变更文件未关联到现有测试（已列入推荐补测候选），同时扩大为全量回归防止遗漏。',
    severity: 'warn',
    cls: 'pill warn',
  },
};

export function describeExpansionReason(code: string): ExpansionReasonMeta {
  const known = IMPACT_EXPANSION_REASON_META[code];
  if (known) return { code, ...known };
  return {
    code,
    label: code,
    detail: '无法安全缩小回归范围，已按保守策略扩大回归。',
    severity: 'warn',
    cls: 'pill warn',
  };
}

export interface ParsedTestReason {
  kind: 'dependency' | 'git' | 'note' | 'manual' | 'expansion';
  label: string;
  detail: string;
  cls: string;
}

export function parseSelectedReason(raw: string): ParsedTestReason {
  if (raw === 'manual') {
    return {
      kind: 'manual',
      label: '人工保守补选',
      detail: '已由用户手动追加至本次回归范围',
      cls: 'pill warn',
    };
  }
  if (raw.startsWith('dependency:')) {
    return {
      kind: 'dependency',
      label: '依赖链命中',
      detail: raw.slice('dependency:'.length).trim(),
      cls: 'pill',
    };
  }
  if (raw.startsWith('git:')) {
    return {
      kind: 'git',
      label: '直接变更',
      detail: raw.slice('git:'.length).trim(),
      cls: 'pill',
    };
  }
  if (raw.startsWith('note:')) {
    return {
      kind: 'note',
      label: '业务备注关联',
      detail: raw,
      cls: 'pill',
    };
  }
  const expansion = describeExpansionReason(raw);
  return {
    kind: 'expansion',
    label: `扩大原因：${expansion.label}`,
    detail: expansion.detail,
    cls: expansion.cls,
  };
}

export interface TaskStatusMeta {
  label: string;
  cls: string;
  dot: 'ok' | 'warn' | 'bad' | '';
  detail: string;
  isPartialPassed?: boolean;
}

export function getTaskStatusMeta(task: GitRegressionTask): TaskStatusMeta {
  switch (task.status) {
    case 'waiting':
      return {
        label: '等待 Runner',
        cls: 'pill warn',
        dot: 'warn',
        detail: '任务已登记，等待项目侧受信 CI 工作流使用 ci:sync 凭证领取执行。平台不会直接运行仓库脚本。',
      };
    case 'running':
      return {
        label: 'CI 执行中',
        cls: 'pill',
        dot: 'warn',
        detail: '受信 CI 工作流已领取任务并持有短期租约，正在运行并等待构建组回传原始结果。',
      };
    case 'expired':
      return {
        label: '租约已过期',
        cls: 'pill warn',
        dot: 'warn',
        detail: '领取租约已超过有效期仍未收到最终结果上报，可由受信 CI 重新领取或重新发起选集任务。',
      };
    case 'failed':
      return {
        label: '回归失败',
        cls: 'pill bad',
        dot: 'bad',
        detail: '关联构建组存在失败或门禁阻断项，请前往构建组查看原始报告与失败明细。',
      };
    case 'incomplete':
      return {
        label: '覆盖不完整（阻断）',
        cls: 'pill bad',
        dot: 'bad',
        detail: '回传的构建组未完整覆盖所有应测用例或参数化实例，不能视作回归通过，亦不得用于证明无回归。',
      };
    case 'passed':
      if (task.selection.full) {
        return {
          label: '全量回归通过',
          cls: 'pill ok',
          dot: 'ok',
          detail: '本次任务按全量范围覆盖并由受信 CI 回报通过。',
          isPartialPassed: false,
        };
      }
      return {
        label: '部分回归通过（非全量）',
        cls: 'pill warn',
        dot: 'warn',
        detail: '本次仅验证受影响测试子集，不能等同于默认分支全量回归成功。',
        isPartialPassed: true,
      };
    default:
      return {
        label: String(task.status),
        cls: 'pill',
        dot: '',
        detail: '',
      };
  }
}

export function formatShortSha(sha: string | null | undefined): string {
  if (!sha) return '--';
  return sha.slice(0, 7);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function isSha40(value: string): boolean {
  return /^[a-f0-9]{40}$/.test(value.trim());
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

export async function extractApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return fallback;
    const payload = (await response.clone().json()) as {
      error?: { message?: unknown };
      detail?: unknown;
    };
    if (typeof payload?.error?.message === 'string' && payload.error.message.trim()) {
      return payload.error.message;
    }
    if (typeof payload?.detail === 'string' && payload.detail.trim()) {
      return payload.detail;
    }
    if (Array.isArray(payload?.detail) && payload.detail.length > 0) {
      const first = payload.detail[0] as { msg?: unknown };
      if (typeof first?.msg === 'string' && first.msg.trim()) {
        return first.msg;
      }
    }
  } catch {
    // Keep fallback message
  }
  return fallback;
}
