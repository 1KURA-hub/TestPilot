import type { ApiSchemas } from '../../api/client';
import { EXPANSION_REASON_TERMS, describeTerm, translateTerm } from '../../i18n/terms';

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

/** 文案统一来自 i18n/terms.ts，这里只补充严重程度。 */
export function describeExpansionReason(code: string): ExpansionReasonMeta {
  const severity = code === 'stale_graph' ? 'bad' : 'warn';
  return {
    code,
    label: translateTerm(EXPANSION_REASON_TERMS, code, '其他原因'),
    detail:
      describeTerm(EXPANSION_REASON_TERMS, code) ??
      '暂时无法安全缩小执行范围，为避免漏测建议执行全量。',
    severity,
    cls: `pill ${severity}`,
  };
}

export type ImpactConclusionKind = 'precise' | 'no_change' | 'conservative_full';

/**
 * 「建议补测」指标：
 * - count：接口返回了未关联测试的变更文件，显示真实数量；
 * - covered：变更范围可信且全部已关联测试；
 * - unknown：变更范围不可信，不能推断是否需要补测；
 * - hidden：没有代码变更，指标无意义。
 */
export type SupplementState = 'count' | 'covered' | 'unknown' | 'hidden';

export interface ImpactConclusion {
  kind: ImpactConclusionKind;
  /** 本次建议执行的用例数（不含人工补选） */
  selected: number;
  /** 当前版本的用例总数；无法确认时为 null，界面不得展示推算值 */
  total: number | null;
  /** 相对全量减少的百分比（向下取整）；无法确认或不足 1% 时为 null */
  reductionPct: number | null;
  /** 变更文件清单是否可信；为 false 时不得把 0 当作「没有变更」 */
  changesKnown: boolean;
  supplement: SupplementState;
  headline: string;
  reason: string;
}

export const SUPPLEMENT_HINT: Record<Exclude<SupplementState, 'hidden'>, string> = {
  count: '变更文件尚未关联测试',
  covered: '变更均已关联测试',
  unknown: '无法判断',
};

/**
 * 从影响分析结果推导唯一的回归结论。
 *
 * @param catalogTotal 当前版本收录的用例总数，口径与全量回归一致；目录未加载完整时传 null。
 */
export function deriveImpactConclusion(
  impact: GitImpact,
  catalogTotal: number | null = null,
): ImpactConclusion {
  const selected = impact.tests.length;
  const changes = impact.changes.length;
  const candidates = impact.candidates.length;

  // 缺少对比版本时，即使接口没有标记 full，也不能给出精准结论。
  if (impact.full || !impact.baseline) {
    const total = impact.full ? selected : null;
    const empty = total === 0;
    return {
      kind: 'conservative_full',
      selected,
      total,
      reductionPct: null,
      changesKnown: changes > 0,
      // 变更范围不可信时，补测数量同样无法判断；接口返回的候选文件仍在下方列出。
      supplement: 'unknown',
      headline: empty
        ? '当前版本没有可执行的测试用例'
        : total === null
          ? '本次建议执行全部用例'
          : `本次建议执行全部 ${total} 条用例`,
      reason: empty
        ? '暂时无法准确判断变更范围，且当前版本未收录测试用例。'
        : '暂时无法准确判断变更范围，为避免漏测执行全量。',
    };
  }

  if (changes === 0) {
    return {
      kind: 'no_change',
      selected,
      total: catalogTotal,
      reductionPct: null,
      changesKnown: true,
      supplement: 'hidden',
      headline: '与对比版本相比没有代码变更',
      reason: '本次没有需要按变更执行的用例；如需验证，可手动补选用例。',
    };
  }

  const total = catalogTotal !== null && catalogTotal >= selected ? catalogTotal : null;
  const pct =
    total !== null && total > 0 && selected > 0
      ? Math.floor(((total - selected) * 100) / total)
      : 0;
  const reductionPct = pct > 0 ? pct : null;
  const scope =
    total === null
      ? ''
      : reductionPct === null
        ? `（共 ${total} 条）`
        : `（共 ${total} 条，减少 ${reductionPct}%）`;
  const reasonParts = [`依据 ${changes} 个变更文件及其依赖关系选出。`];
  if (candidates > 0) {
    reasonParts.push(`其中 ${candidates} 个变更文件尚未关联测试，建议补测。`);
  }

  return {
    kind: 'precise',
    selected,
    total,
    reductionPct,
    changesKnown: true,
    // 一条用例都没选中时，「均已关联」不成立。
    supplement: candidates > 0 ? 'count' : selected > 0 ? 'covered' : 'unknown',
    headline:
      selected > 0
        ? `本次建议执行 ${selected} 条测试用例${scope}`
        : '本次变更暂未关联到现有测试用例',
    reason:
      selected > 0
        ? reasonParts.join('')
        : `${changes} 个变更文件均未命中现有用例，建议补测或手动补选用例。`,
  };
}

/** 用例总数 = 当前版本收录的用例与本次选中用例的并集（按 sid 去重）。 */
export function countCatalogTests(impact: GitImpact, catalog: readonly GitEntry[]): number {
  const sids = new Set<string>();
  for (const entry of catalog) if (entry.kind === 'test') sids.add(entry.sid);
  for (const test of impact.tests) sids.add(test.sid);
  return sids.size;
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
        detail: '受信 CI 工作流已领取任务并持有短期租约，正在运行并等待测试任务回传原始结果。',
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
        detail: '关联的测试任务存在失败或门禁阻断项，请前往测试任务查看原始报告与失败明细。',
      };
    case 'incomplete':
      return {
        label: '覆盖不完整（阻断）',
        cls: 'pill bad',
        dot: 'bad',
        detail: '回传的测试任务未完整覆盖所有应测用例或参数化实例，不能视作回归通过，亦不得用于证明无回归。',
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
