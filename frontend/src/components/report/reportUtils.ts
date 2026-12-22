import type { ApiSchemas } from '../../api/client';
import {
  ERROR_TYPE_TERMS,
  RESULT_STATUS_TERMS,
  TRIAGE_CATEGORY_TERMS,
  translateTerm,
} from '../../i18n/terms';
import { formatGateReasons, isUnpassed, sortFailuresFirst } from '../buildGroups/buildGroupUtils';
import type { ConclusionTone } from '../ui';

export type RunReport = ApiSchemas['RunReport'];
export type Result = ApiSchemas['Result-Output'];

export const formatRate = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;

/* ---------- 用例结果 ---------- */

export type ResultFilterKey =
  | 'all'
  | 'failed'
  | 'quarantined_failed'
  | 'flaky'
  | 'healed'
  | 'passed'
  | 'skipped';

type FilterFields = Pick<Result, 'status' | 'retry_count' | 'quarantined'>;

export const RESULT_FILTERS: ReadonlyArray<{
  key: ResultFilterKey;
  label: string;
  match: (result: FilterFields) => boolean;
}> = [
  { key: 'all', label: '全部', match: () => true },
  { key: 'failed', label: '失败', match: isUnpassed },
  {
    key: 'quarantined_failed',
    label: '隔离失败',
    match: (result) => result.quarantined && isUnpassed(result),
  },
  {
    key: 'flaky',
    label: '重试后通过',
    match: (result) => result.status === 'passed' && result.retry_count > 0,
  },
  { key: 'healed', label: '修复后通过', match: (result) => result.status === 'healed' },
  { key: 'passed', label: '通过', match: (result) => result.status === 'passed' },
  { key: 'skipped', label: '已跳过', match: (result) => result.status === 'skipped' },
];

/** 按状态筛选；任何筛选条件下失败的用例都排在最前 */
export function selectResults<T extends FilterFields>(
  results: readonly T[],
  key: ResultFilterKey,
): T[] {
  const match = RESULT_FILTERS.find((item) => item.key === key)?.match ?? (() => true);
  return sortFailuresFirst(results.filter(match), (item) => item);
}

/** 执行阶段的错误比分诊分类更具体 */
const PHASE_ERRORS: ReadonlySet<string> = new Set(['setup', 'teardown', 'environment']);
/** 这些分诊分类不说明失败原因 */
const SILENT_TRIAGE: ReadonlySet<string> = new Set(['unknown', 'passed', 'skipped', 'flaky']);

/**
 * 列表中显示的失败原因。CI 上报的断言、超时、定位失败只是粗分类，准确原因要结合详情中的执行记录判断，
 * 因此只显示分诊结论，避免列表与详情互相矛盾。
 */
export function describeResultReason(
  result: Pick<Result, 'status' | 'error_type' | 'triage'>,
): string | null {
  if (!isUnpassed(result)) return null;
  const { error_type: errorType, triage } = result;
  let label: string | null = null;
  if (triage && !(errorType && PHASE_ERRORS.has(errorType))) {
    label = SILENT_TRIAGE.has(triage.category)
      ? null
      : translateTerm(TRIAGE_CATEGORY_TERMS, triage.category, '');
  } else if (errorType && errorType !== 'unknown') {
    label = translateTerm(ERROR_TYPE_TERMS, errorType, '');
  }
  // 与主状态文字相同时不再重复
  return label && label !== translateTerm(RESULT_STATUS_TERMS, result.status) ? label : null;
}

/** 失败用例中已隔离的条数。接口的 quarantined_failed 不含执行异常，而页面上的「失败」包含，所以按明细统计。 */
export function countQuarantinedFailures(results: readonly FilterFields[]): number {
  return selectResults(results, 'quarantined_failed').length;
}

/* ---------- 结论 ---------- */

/**
 * 结果是否由外部 CI 上报。CI 以前也能触发平台执行用例，这些历史运行没有构建记录，按平台执行的规则显示。
 * 分享页不返回构建记录，再用用例类型区分：只有平台的用例才有类型。
 */
export function isCiUpload({ run, ci, results }: Pick<RunReport, 'run' | 'ci' | 'results'>): boolean {
  if (ci) return true;
  return run.trigger === 'ci' && results.every((item) => !item.case_type);
}

export interface ReportConclusionView {
  tone: ConclusionTone;
  headline: string;
  reason: string;
}

function describeFailures({
  overview,
  analysis,
  results,
}: Pick<RunReport, 'overview' | 'analysis' | 'results'>): string {
  const isolated = countQuarantinedFailures(results);
  const quarantined = isolated > 0 ? `（含 ${isolated} 条已隔离）` : '';
  const causes =
    analysis.status === 'done' && analysis.clusters.length > 0
      ? `，归为 ${analysis.clusters.length} 类原因`
      : '';
  return `${overview.failed} 条用例失败${quarantined}${causes}。`;
}

function describePassed(overview: RunReport['overview']): string {
  const base =
    overview.skipped > 0
      ? `${overview.total - overview.skipped} 条用例通过，${overview.skipped} 条跳过，没有失败。`
      : `全部 ${overview.total} 条用例通过。`;
  const notes = [
    overview.flaky > 0 ? `${overview.flaky} 条重试后才通过` : null,
    overview.healed > 0 ? `${overview.healed} 条修复后通过` : null,
  ].filter(Boolean);
  return notes.length > 0 ? `${base}其中 ${notes.join('，')}。` : base;
}

/** 由运行状态、门禁结论和统计数据得出页面结论；执行没有结束时不下结论。 */
export function describeReportConclusion(
  report: Pick<RunReport, 'run' | 'ci' | 'overview' | 'analysis' | 'results'>,
  gateReasons: readonly string[] = [],
): ReportConclusionView {
  const { run, ci, overview } = report;
  if (run.status === 'queued' || run.status === 'running') {
    return {
      tone: 'neutral',
      headline: run.status === 'queued' ? '等待执行' : '正在执行',
      reason:
        overview.total > 0
          ? `已有 ${overview.total} 条结果，执行结束后给出结论。`
          : '执行结束后给出结论。',
    };
  }

  // 分享页拿不到门禁详情，但运行状态由门禁结论得出，两者一致
  const blocked = ci ? ci.gate.should_fail : run.status !== 'passed';
  if (overview.total === 0 && !blocked) {
    return {
      tone: 'neutral',
      headline: '暂无测试结果',
      reason: '没有收到测试结果，无法给出结论。',
    };
  }

  const isCi = isCiUpload(report);
  if (!blocked) {
    return {
      tone: 'positive',
      headline: isCi ? 'CI 门禁放行' : '允许发布',
      reason:
        overview.failed > 0
          ? `${overview.failed} 条失败用例都已隔离，不影响结论。失败记录仍然保留。`
          : describePassed(overview),
    };
  }

  let reason = '没有用例失败，但执行没有正常完成，例如进程异常退出、数据清理失败或运行中断。';
  if (overview.total === 0) reason = '没有收到测试结果，按不通过处理。';
  else if (overview.failed > 0) reason = describeFailures(report);
  else if (overview.skipped === overview.total) {
    reason = `全部 ${overview.total} 条用例都被跳过，没有实际执行。`;
  } else if (!isCi && overview.skipped > 0) {
    // 平台执行要求全部用例都有结果，CI 门禁不因部分跳过而阻断
    reason = `没有用例失败，但有 ${overview.skipped} 条被跳过，没有全部执行。`;
  }
  return {
    tone: 'danger',
    headline: isCi ? 'CI 门禁阻断' : '建议阻断发布',
    reason:
      gateReasons.length > 0 ? `${reason}门禁原因：${formatGateReasons(gateReasons)}。` : reason,
  };
}

/* ---------- 运行信息 ---------- */

export const TRIGGER_LABEL: Record<RunReport['run']['trigger'], string> = {
  manual: '手动运行',
  regression: '智能回归',
  eval: '自动评测',
  ci: 'CI 执行',
  schedule: '定时任务',
};

/** 平台用例执行时开启的模拟故障，会直接影响失败原因的判断 */
export function describeFaults(faults: ApiSchemas['Faults']): string[] {
  return [
    faults.order_500 ? '创建订单返回 500' : null,
    faults.boundary_bug ? '数量上限错误' : null,
    faults.contract_v2 ? '接口字段变更' : null,
    faults.ui_v2 ? '页面定位变化' : null,
    faults.latency_ms > 0 ? `响应延迟 ${faults.latency_ms} 毫秒` : null,
  ].filter((item): item is string => item !== null);
}
