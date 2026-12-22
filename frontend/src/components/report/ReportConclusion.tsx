import { describeGateReasons } from '../buildGroups/buildGroupUtils';
import { ActionButton, ConclusionBanner, type ConclusionMetric } from '../ui';
import {
  countQuarantinedFailures,
  describeReportConclusion,
  formatRate,
  isCiUpload,
  type RunReport,
} from './reportUtils';

function buildMetrics(report: RunReport): ConclusionMetric[] {
  const { overview, repairs, results } = report;
  const { total, failed, skipped, flaky, healed } = overview;
  const quarantined = countQuarantinedFailures(results);
  const isCi = isCiUpload(report);
  const metrics: ConclusionMetric[] = [
    {
      label: '通过率',
      value:
        total > 0 ? formatRate(isCi ? overview.pass_rate : overview.pass_rate_after_heal) : '未知',
      hint: !isCi && healed > 0 ? `修复前 ${formatRate(overview.pass_rate)}` : undefined,
    },
    {
      label: '失败',
      value: total > 0 ? failed : '未知',
      hint: quarantined > 0 ? `含 ${quarantined} 条已隔离` : undefined,
    },
    {
      label: '用例总数',
      value: total,
      hint: skipped > 0 ? `跳过 ${skipped} 条` : undefined,
    },
  ];
  if (flaky > 0) metrics.push({ label: '重试后通过', value: flaky });
  if (healed > 0) metrics.push({ label: '修复后通过', value: healed });
  if (repairs.length > 0) {
    metrics.push({
      label: '验证通过的修复',
      value: repairs.filter((item) => item.status === 'verified' || item.status === 'pr_opened').length,
      hint: '不改变本次结论',
    });
  }
  return metrics;
}

/** 页面结论：能否放行、原因和主要数字 */
export function ReportConclusion({
  report,
  gateReasons,
  showRepairs,
  onShowFailures,
}: {
  report: RunReport;
  gateReasons: readonly string[];
  /** 页面下方有修复记录时提供跳转入口 */
  showRepairs: boolean;
  onShowFailures: () => void;
}) {
  const conclusion = describeReportConclusion(report, gateReasons);
  return (
    <div role="status" data-testid="report-conclusion">
      <ConclusionBanner
        {...conclusion}
        metrics={buildMetrics(report)}
        secondaryAction={
          showRepairs ? (
            <a className="btn" href="#ci-repair">
              查看修复记录
            </a>
          ) : undefined
        }
        primaryAction={
          report.overview.failed > 0 ? (
            <ActionButton onClick={onShowFailures}>查看失败项</ActionButton>
          ) : undefined
        }
        detailTriggerLabel="查看门禁原因说明"
        detailContent={
          gateReasons.length > 0 ? (
            <ul className="rp-plain-list">
              {describeGateReasons(gateReasons).map(({ label, desc }) => (
                <li key={label}>
                  {label}：{desc}
                </li>
              ))}
            </ul>
          ) : undefined
        }
      />
    </div>
  );
}
