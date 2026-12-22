import type { ReactNode } from 'react';
import {
  countUnpassed,
  formatCountOrUnknown,
  formatPassRateOrUnknown,
} from '../buildGroups/buildGroupUtils';
import type { Workbench } from './useWorkbench';
import { findLatestResult } from './workbenchUtils';
import { LoadError } from '../ui';

interface Metric {
  label: string;
  value: ReactNode;
  hint: string;
}

/** 指标行。没有数据可以计算的指标不显示，不用 0 代替。 */
export function WorkbenchMetrics({ workbench }: { workbench: Workbench }) {
  const { groups, testCounts, repos } = workbench;
  const metrics: Metric[] = [];
  // 仓库没有同步过时，接口同样返回空列表，不能当作没有用例
  const synced = (testCounts.data ?? []).filter((count) => count > 0);
  const unsynced = (testCounts.data?.length ?? 0) - synced.length;
  if (synced.length > 0) {
    metrics.push({
      label: '测试用例',
      value: synced.reduce((sum, count) => sum + count, 0),
      hint: `来自 ${synced.length} 个仓库的默认分支${
        unsynced > 0 ? `，另有 ${unsynced} 个仓库还没有同步到用例` : ''
      }`,
    });
  }
  const latest = findLatestResult(groups.data ?? []);
  if (latest) {
    metrics.push(
      {
        label: '最近一次通过率',
        value: formatPassRateOrUnknown(latest.summary, true),
        hint: `任务 #${latest.id}：共 ${formatCountOrUnknown(latest.summary, 'total', true)} 条，通过 ${formatCountOrUnknown(latest.summary, 'passed', true)} 条`,
      },
      {
        label: '最近一次失败用例',
        value: countUnpassed(latest.summary),
        hint: `任务 #${latest.id}：${
          latest.summary.quarantined_failed > 0
            ? `其中 ${latest.summary.quarantined_failed} 条已隔离`
            : '包括断言失败和执行异常'
        }`,
      },
    );
  }
  const finished = (groups.data ?? []).filter((group) => group.status !== 'collecting');
  if (finished.length > 0) {
    metrics.push({
      label: '最近未通过任务',
      value: finished.filter((group) => group.status === 'failed').length,
      hint: `最近完成的 ${finished.length} 个任务中`,
    });
  }
  const loading = groups.loading || repos.loading || testCounts.loading;

  return (
    <section aria-label="项目指标" className="ds-field">
      {metrics.length > 0 ? (
        <dl className="wb-metrics">
          {metrics.map((metric) => (
            <div key={metric.label}>
              <dt>{metric.label}</dt>
              <dd className="wb-metric-value">{metric.value}</dd>
              <dd className="wb-metric-hint">{metric.hint}</dd>
            </div>
          ))}
        </dl>
      ) : loading ? (
        <p className="ds-hint" role="status">
          正在加载指标…
        </p>
      ) : null}
      {testCounts.data && synced.length === 0 ? (
        <p className="ds-hint">还没有同步到测试用例，仓库 CI 完成同步后会显示用例总数。</p>
      ) : null}
      <LoadError message={testCounts.error} onRetry={testCounts.reload} />
    </section>
  );
}
