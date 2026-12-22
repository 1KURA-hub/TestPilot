import type { AttemptInfo } from '../repairUtils';
import { ConclusionBanner, type ConclusionMetric } from '../ui';
import {
  countUnpassed,
  describeConclusion,
  describeGateReasons,
  formatCountOrUnknown,
  formatPassRateOrUnknown,
  hasGroupResults,
  type GroupView,
} from './buildGroupUtils';
import { countRepairs } from './groupRepairs';
import './buildGroups.css';

function buildMetrics(
  group: GroupView,
  repairs: readonly AttemptInfo[],
  quarantinedErrors: number,
): ConclusionMetric[] {
  const { summary, jobs, missing } = group;
  const collecting = group.status === 'collecting';
  const count = (key: string) => formatCountOrUnknown(summary, key, true);
  const metrics: ConclusionMetric[] = [];

  if (hasGroupResults(group)) {
    const unpassed = countUnpassed(summary);
    metrics.push(
      {
        label: '未通过',
        value: <span className={unpassed > 0 ? 'tk-bad' : undefined}>{unpassed}</span>,
        hint: `失败 ${count('failed')} · 异常 ${count('error')}`,
      },
      {
        label: '通过率',
        value: formatPassRateOrUnknown(summary, true),
        hint: `${count('passed')} / ${count('total')}`,
      },
    );
    if (summary.teardown_failed > 0) {
      metrics.push({ label: '清理失败', value: summary.teardown_failed, hint: '请检查残留数据' });
    }
    if (summary.skipped > 0) metrics.push({ label: '跳过', value: summary.skipped });
    if (summary.flaky > 0) metrics.push({ label: '重试后通过', value: summary.flaky });
    // 包含重试后仍然失败的用例，不能写在「重试后通过」下面
    if (summary.retries > 0) {
      metrics.push({ label: '重试次数', value: summary.retries, hint: '全部用例合计' });
    }
    if (summary.quarantined > 0) {
      metrics.push({
        label: '已隔离',
        value: summary.quarantined,
        hint: `其中失败 ${summary.quarantined_failed ?? 0}${
          quarantinedErrors > 0 ? ` · 异常 ${quarantinedErrors}` : ''
        }`,
      });
    }
  } else {
    metrics.push({
      label: '用例结果',
      value: '未知',
      hint: collecting ? '等待 Job 上报（无结果时保留未知）' : '没有 Job 上报结果',
    });
  }

  metrics.push({
    label: 'Job',
    value: `${jobs.length}/${jobs.length + missing.length}`,
    hint:
      missing.length === 0
        ? '已全部上报'
        : `${collecting ? '等待' : '缺失'} ${missing.length} 个`,
  });
  if (repairs.length > 0) {
    metrics.push({ label: '修复记录', value: repairs.length, hint: countRepairs(repairs) });
  } else if (summary.repairable > 0) {
    metrics.push({ label: '可尝试自动修复', value: summary.repairable, hint: '不影响本次门禁' });
  }
  return metrics;
}

/** 任务的门禁结论：先说明能否放行和失败数量，再列出原因和次要指标 */
export function GroupConclusion({
  group,
  repairs,
  quarantinedErrors,
}: {
  group: GroupView;
  repairs: readonly AttemptInfo[];
  /** 已隔离但执行异常的用例数，来自已加载的 Job 结果；任务汇总中没有这一项 */
  quarantinedErrors: number;
}) {
  const conclusion = describeConclusion(
    group,
    repairs.length > 0 || group.summary.repairable > 0,
  );
  return (
    <div role="status">
      <ConclusionBanner
        {...conclusion}
        metrics={buildMetrics(group, repairs, quarantinedErrors)}
        detailContent={
          group.reasons.length > 0 ? (
            <ul className="tk-reasons">
              {describeGateReasons(group.reasons).map((reason) => (
                <li key={reason.label}>
                  <div className="ds-issue-title">{reason.label}</div>
                  <div className="ds-list-sub">{reason.desc}</div>
                </li>
              ))}
            </ul>
          ) : undefined
        }
      />
    </div>
  );
}
