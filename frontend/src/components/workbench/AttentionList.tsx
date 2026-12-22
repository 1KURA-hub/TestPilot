import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { DESIGN_PATH, REGRESSION_PATH, TASKS_PATH } from '../../config/routes';
import { formatShortDateTime } from '../buildGroups/buildGroupUtils';
import { LoadError, StatusBadge, type StatusView } from '../ui';
import { GROUP_LIMIT, type Workbench } from './useWorkbench';
import {
  collectScopes,
  countBlocking,
  describeGroupFailure,
  findOpenFailure,
  findRegressionNotice,
} from './workbenchUtils';

interface AttentionItem {
  key: string;
  status: StatusView;
  title: string;
  detail: ReactNode;
  to: string;
  action: string;
}

/** 需要关注的事项，最多三条，全部由接口数据得出 */
export function AttentionList({ workbench }: { workbench: Workbench }) {
  const { repos, groups, regressions, pendingScenario } = workbench;
  const items: AttentionItem[] = [];

  const histories = regressions.data ?? [];
  const failure = findOpenFailure(groups.data ?? [], collectScopes(histories));
  if (failure) {
    items.push({
      key: 'failure',
      status: { kind: 'failed', label: '任务未通过' },
      title: `${failure.repo} · ${failure.branch}：${describeGroupFailure(failure)}`,
      detail: `任务 #${failure.id} · ${formatShortDateTime(failure.finalized_at ?? failure.created_at)}`,
      to: `${TASKS_PATH}/${failure.id}`,
      action: countBlocking(failure) > 0 ? '查看失败用例' : '查看任务',
    });
  }

  const scenario = pendingScenario.data;
  if (scenario) {
    items.push({
      key: 'scenario',
      status: { kind: 'pending_review', label: '场景待审核' },
      title: scenario.current.evidence.design?.goal || scenario.request.requirement,
      detail: `场景 #${scenario.id} · 第 ${scenario.current.version} 版`,
      to: `${DESIGN_PATH}/${scenario.id}`,
      action: '去审核',
    });
  }

  const regression = findRegressionNotice(
    histories,
    repos.data ?? [],
    groups.data ?? [],
    failure?.id ?? null,
  );
  if (regression) {
    const { task, repo } = regression;
    // 补测建议在智能回归页查看；其他情况有执行结果时直接打开结果
    const taskPath =
      task.group_id !== null && task.status !== 'passed' ? `${TASKS_PATH}/${task.group_id}` : null;
    items.push({
      key: 'regression',
      status: regression.status,
      title: regression.title,
      detail: `${repo.full_name} · ${task.selection.root} · 回归任务 #${task.id}`,
      to: taskPath ?? `${REGRESSION_PATH}?repoId=${repo.id}`,
      action: taskPath ? '查看执行结果' : '查看智能回归',
    });
  }

  const loading = groups.loading || repos.loading || regressions.loading || pendingScenario.loading;
  // 有一部分没有加载成功时，不能说没有需要处理的事项
  const complete =
    groups.data !== null &&
    repos.data !== null &&
    (repos.data.length === 0 || regressions.data !== null) &&
    pendingScenario.error === null;

  return (
    <section className="ds-field" aria-labelledby="wb-attention">
      <h2 id="wb-attention" className="ds-heading">
        需要关注
      </h2>
      {items.length > 0 ? (
        <ul className="ds-list">
          {items.map((item) => (
            <li key={item.key} className="ds-list-item wb-attention-item">
              <div className="ds-list-main">
                <StatusBadge compact status={item.status.kind} label={item.status.label} />
                <div className="ds-list-title">{item.title}</div>
                <div className="ds-list-sub">{item.detail}</div>
              </div>
              <Link className="btn mini" to={item.to}>
                {item.action}
              </Link>
            </li>
          ))}
        </ul>
      ) : loading ? (
        <p className="ds-hint" role="status">
          正在检查最近的任务…
        </p>
      ) : complete ? (
        <p className="ds-hint">
          {(groups.data?.length ?? 0) < GROUP_LIMIT
            ? '目前没有需要处理的事项。'
            : `最近 ${GROUP_LIMIT} 个任务和各测试目录最近一次智能回归中，没有需要处理的事项。`}
        </p>
      ) : null}
      <LoadError message={regressions.error} onRetry={regressions.reload} />
      <LoadError message={pendingScenario.error} onRetry={pendingScenario.reload} />
    </section>
  );
}
