import type { ApiSchemas } from '../../api/client';
import { readApiErrorMessage, translateApiError, type ErrorMessages } from '../../api/requestErrors';
import {
  EXPANSION_REASON_TERMS,
  REGRESSION_TASK_STATUS_TERMS,
  describeTerm,
  translateTerm,
} from '../../i18n/terms';
import { symbolKey } from '../symbolUtils';
import type { StatusKind } from '../ui/StatusBadge';

export { symbolKey };

export type GitImpact = ApiSchemas['Impact'];
export type GitRegressionTask = ApiSchemas['Task'];
export type RepositoryView = ApiSchemas['RepositoryView'];
export type SyncProgress = ApiSchemas['Progress'];
export type GitEntry = ApiSchemas['Entry'];

/** 无法缩小执行范围的原因；文案统一来自 i18n/terms.ts。 */
export function describeExpansionReason(code: string): { code: string; label: string; detail: string } {
  return {
    code,
    label: translateTerm(EXPANSION_REASON_TERMS, code, '其他原因'),
    detail:
      describeTerm(EXPANSION_REASON_TERMS, code) ??
      '暂时无法安全缩小执行范围，为避免漏测建议执行全量。',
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

/** 用例总数 = 当前版本收录的用例与本次选中用例的并集。 */
export function countCatalogTests(impact: GitImpact, catalog: readonly GitEntry[]): number {
  const keys = new Set<string>();
  for (const entry of catalog) if (entry.kind === 'test') keys.add(symbolKey(entry.sid));
  for (const test of impact.tests) keys.add(symbolKey(test.sid));
  return keys.size;
}

/** 只因手动补选而入选的用例，与代码变更没有关系。历史任务会把它们和推荐的用例存在一起。 */
export function isManualOnly(test: GitImpact['tests'][number]): boolean {
  return test.reasons.length > 0 && test.reasons.every((reason) => reason === 'manual');
}

/**
 * 用例入选原因。依赖原因是逐层嵌套的，例如
 * `dependency:OrderPage.buy → dependency:fillForm → git:tests/e2e/pages/OrderPage.ts`，
 * 展示时去掉内部前缀，只留下依赖路径。
 */
export function parseSelectedReason(raw: string): { label: string; detail: string } {
  if (raw === 'manual') return { label: '手动补选', detail: '由用户加入本次回归' };
  const path = raw.replace(/\b(?:dependency:|git:|note:\d+\s*)/g, '').trim();
  // 约定可能出现在依赖路径的末端，此时代码本身没有直接依赖有改动的文件
  const note = /(?:^|→ )note:(\d+)/.exec(raw)?.[1];
  if (note) return { label: '团队约定关联了有改动的文件', detail: `${path}（团队约定 #${note}）` };
  if (raw.startsWith('dependency:')) return { label: '依赖了有改动的代码', detail: path };
  if (raw.startsWith('git:')) return { label: '所在文件有改动', detail: path };
  const { label, detail } = describeExpansionReason(raw);
  return { label, detail };
}

/** 手动勾选用例产生的任务没有经过变更分析，不能推导出回归结论。 */
export function isManualTask(task: GitRegressionTask): boolean {
  return task.selection.reasons.includes('exact');
}

/** 有有效基线的历史分析：找到了对比版本，并且拿到了变更清单。 */
export function hasUsableBaseline(task: GitRegressionTask): boolean {
  const { baseline, reasons } = task.selection;
  return (
    Boolean(baseline) &&
    !reasons.some((code) => ['exact', 'missing_baseline', 'missing_diff'].includes(code))
  );
}

const TASK_STATUS_KIND: Record<GitRegressionTask['status'], StatusKind> = {
  waiting: 'neutral',
  running: 'running',
  expired: 'flaky_passed',
  failed: 'failed',
  incomplete: 'failed',
  passed: 'passed',
};

/** 需要用户知道或处理的状态说明；通过时不再重复 */
const TASK_STATUS_HINT: Partial<Record<GitRegressionTask['status'], string>> = {
  waiting: '等待仓库 CI 领取执行，平台不直接运行仓库代码。',
  running: '仓库 CI 正在执行，完成后会回传结果。',
  expired: 'CI 没有在规定时间内返回结果，可以在仓库中重新运行工作流。',
  failed: '可能有用例失败，也可能是执行环境或同一次构建中的其他任务出错。请打开执行结果查看原因。',
  incomplete: '部分用例没有得到有效结果（没有执行、执行出错或已被隔离），不能当作通过。',
};

export function describeTaskStatus(
  task: GitRegressionTask,
  readOnly = false,
): {
  kind: StatusKind;
  label: string;
  hint?: string;
} {
  const partial = task.status === 'passed' && !task.selection.full;
  return {
    kind: TASK_STATUS_KIND[task.status],
    label:
      task.status === 'passed'
        ? partial
          ? '部分回归通过'
          : '全量回归通过'
        : translateTerm(REGRESSION_TASK_STATUS_TERMS, task.status),
    hint: partial
      ? '只验证了选中的用例，不能代替默认分支的完整回归。'
      : readOnly && task.status === 'expired'
        ? // 访客不能重新运行仓库的工作流
          'CI 没有在规定时间内返回结果。'
        : TASK_STATUS_HINT[task.status],
  };
}

export function isSha40(value: string): boolean {
  return /^[a-f0-9]{40}$/.test(value);
}

/** 回归接口返回的英文原因 → 用户可以处理的说明 */
const REGRESSION_ERROR_MESSAGES: ErrorMessages = [
  [/Sync target first/i, '目标版本还没有完成同步，请先在仓库 CI 中同步，或选择其他版本。'],
  [/Unknown root/i, '这个测试目录已不在仓库配置中，请刷新后重新选择。'],
  [/Unknown Git identity/i, '手动补选的用例已不在这个版本中，请重新分析后再选。'],
  [/Empty selection/i, '没有需要执行的用例，请先手动补选。'],
];

export function describeRegressionError(payload: unknown, fallback: string): string {
  return translateApiError(readApiErrorMessage(payload), fallback, REGRESSION_ERROR_MESSAGES);
}
