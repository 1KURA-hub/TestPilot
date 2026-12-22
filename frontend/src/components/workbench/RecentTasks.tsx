import { Link } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import {
  formatPassRateOrUnknown,
  formatShortDateTime,
  hasGroupResults,
  type GroupView,
} from '../buildGroups/buildGroupUtils';
import { formatDuration } from '../resultDetail/resultDetailUtils';
import { EmptyState, HelpTip, LoadError, StatusBadge } from '../ui';
import type { Workbench } from './useWorkbench';
import { describeGroupResult, sumDuration } from './workbenchUtils';

const VISIBLE = 8;

/** 窄屏时改为上下排列，role 用于保留表格语义 */
function TaskRow({ group, runs }: { group: GroupView; runs: Workbench['runs'] }) {
  const result = describeGroupResult(group);
  const hasResults = hasGroupResults(group) && group.summary.total > 0;
  const duration = runs.data ? sumDuration(group, runs.data) : null;
  return (
    <tr role="row">
      <td role="cell" className="wb-cell-name">
        <Link to={`${TASKS_PATH}/${group.id}`}>
          {group.repo} #{group.id}
        </Link>
        <span className="ds-list-sub">
          {group.branch}
          {group.pr_number ? ` · PR #${group.pr_number}` : ''}
        </span>
      </td>
      <td role="cell">
        <StatusBadge status={result.kind} label={result.label} />
      </td>
      <td role="cell" data-label="通过率">
        {hasResults && group.status === 'collecting' ? (
          `已收到 ${group.summary.total} 条结果`
        ) : hasResults ? (
          <>
            {formatPassRateOrUnknown(group.summary, hasResults)}
            <span className="wb-count">
              {group.summary.passed ?? 0} / {group.summary.total}
            </span>
          </>
        ) : (
          '--'
        )}
      </td>
      <td role="cell" data-label="用例耗时">{duration === null ? '--' : formatDuration(duration)}</td>
      <td role="cell" data-label="时间">{formatShortDateTime(group.finalized_at ?? group.created_at)}</td>
    </tr>
  );
}

export function RecentTasks({ workbench, isReadOnly }: { workbench: Workbench; isReadOnly: boolean }) {
  const { groups, runs } = workbench;
  return (
    <section className="ds-field" aria-labelledby="wb-recent">
      <div className="ds-between">
        <h2 id="wb-recent" className="ds-heading">
          最近测试任务
        </h2>
        {groups.data && groups.data.length > 0 ? <Link to={TASKS_PATH}>查看全部任务</Link> : null}
      </div>
      <LoadError message={groups.error} onRetry={groups.reload} />
      {!groups.data ? (
        groups.error ? null : (
          <p className="ds-hint" role="status">
            正在加载测试任务…
          </p>
        )
      ) : groups.data.length === 0 ? (
        <EmptyState
          compact
          title="还没有测试任务"
          reason={
            isReadOnly
              ? undefined
              : '在「项目设置 → 仓库接入」中配置构建 Job 后，仓库 CI 上报的结果会显示在这里。'
          }
        />
      ) : (
        <table role="table" className="wb-table" aria-labelledby="wb-recent">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">名称</th>
              <th role="columnheader" scope="col">结果</th>
              <th role="columnheader" scope="col">通过率</th>
              <th role="columnheader" scope="col">
                <span className="ds-row wb-th-help">
                  用例耗时
                  <HelpTip label="用例耗时的计算方式">
                    所有用例执行时间之和。多个 Job 同时执行时，会大于实际等待的时间。
                  </HelpTip>
                </span>
              </th>
              <th role="columnheader" scope="col">时间</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {groups.data.slice(0, VISIBLE).map((group) => (
              <TaskRow key={group.id} group={group} runs={runs} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
