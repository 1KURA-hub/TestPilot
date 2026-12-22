import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { EXPANSION_REASON_TERMS, formatTechTerm } from '../../i18n/terms';
import { formatDateTime } from '../symbolUtils';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, EmptyState, MetaList, StatusBadge, TechDetails } from '../ui';
import {
  describeExpansionReason,
  describeTaskStatus,
  isManualOnly,
  isManualTask,
  type GitRegressionTask,
} from './gitRegressionUtils';
import { describeRoot } from './RegressionVersions';
import type { Regression } from './useRegression';

const VISIBLE_TASKS = 5;
/** 接口最多返回最近 30 条，且不提供总数 */
const HISTORY_LIMIT = 30;
const VISIBLE_TESTS = 50;

function describeScope(task: GitRegressionTask): string {
  if (isManualTask(task)) return '手动勾选';
  return task.selection.full ? '全量回归' : '部分回归';
}

function TaskScope({ task }: { task: GitRegressionTask }) {
  const { selection } = task;
  const [limit, setLimit] = useState(VISIBLE_TESTS);
  const reasons = selection.reasons.map((code) => describeExpansionReason(code).label);
  const manualCount = isManualTask(task) ? 0 : selection.tests.filter(isManualOnly).length;
  const picked =
    manualCount > 0
      ? `按代码变更选取 ${selection.tests.length - manualCount} 条，手动补选 ${manualCount} 条`
      : '按代码变更选取';
  return (
    <div className="ds-field" style={{ flex: '1 0 100%', gap: 12, paddingBottom: 6 }}>
      <MetaList
        dense
        columns={1}
        items={[
          {
            label: selection.full ? '扩大原因' : '选取方式',
            value: reasons.length > 0 ? reasons.join('、') : picked,
          },
          { label: '变更文件', value: selection.changes.join('、'), mono: true },
        ]}
      />
      <ul className="ds-list" aria-label={`回归任务 #${task.id} 的用例`} style={{ maxHeight: 320, overflowY: 'auto' }}>
        {selection.tests.slice(0, limit).map((test) => (
          <li key={test.sid} className="ds-list-item" style={{ minHeight: 0 }}>
            <div className="ds-list-main">
              <div className="ds-list-title">
                {test.name}
                {manualCount > 0 && isManualOnly(test) ? (
                  <span className="ds-list-sub"> · 手动补选</span>
                ) : null}
              </div>
              <div className="rg-path">
                {test.path}:{test.line} · {test.instances.length} 个执行实例
              </div>
            </div>
          </li>
        ))}
      </ul>
      {selection.tests.length > limit ? (
        <div className="ds-row">
          <ActionButton size="small" onClick={() => setLimit((prev) => prev + VISIBLE_TESTS)}>
            显示更多
          </ActionButton>
          <span className="ds-hint">
            已显示 {limit} / {selection.tests.length} 条
          </span>
        </div>
      ) : null}
      <TechDetails>
        <MetaList
          dense
          columns={2}
          items={[
            { label: '目标版本 SHA', value: selection.commit_sha, mono: true },
            { label: '对比版本 SHA', value: selection.baseline ?? '无', mono: true },
            {
              label: '原因代码',
              value: selection.reasons
                .map((code) => formatTechTerm(EXPANSION_REASON_TERMS, code))
                .join('、'),
              mono: true,
            },
            {
              label: 'Runner 租约至',
              value: task.expires_at ? formatDateTime(task.expires_at) : null,
              mono: true,
            },
          ]}
        />
      </TechDetails>
    </div>
  );
}

export function RegressionTaskHistory({
  regression,
  onViewTask,
}: {
  regression: Regression;
  onViewTask: (task: GitRegressionTask) => void;
}) {
  const navigate = useNavigate();
  const { tasks, tasksError, analysis } = regression;
  const [showAll, setShowAll] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const capped = (tasks?.length ?? 0) >= HISTORY_LIMIT;
  // 还没有成功加载过时数量未知，不能显示为 0
  const unknown =
    tasks === null || (tasks.length === 0 && (tasksError !== null || regression.loadingTasks));
  const visible = showAll ? (tasks ?? []) : (tasks ?? []).slice(0, VISIBLE_TASKS);

  return (
    <section className="ds-field" aria-label="历史回归任务">
      <div className="ds-between" style={{ alignItems: 'center' }}>
        <h2 className="ds-heading">
          历史回归任务{unknown ? '' : capped ? `（最近 ${tasks.length} 条）` : `（${tasks.length}）`}
        </h2>
        <ActionButton
          size="small"
          icon={<StudioIcon name="refresh" size={13} />}
          loading={regression.loadingTasks}
          onClick={regression.reloadTasks}
        >
          刷新任务
        </ActionButton>
      </div>
      {tasksError ? <p className="ds-error">{tasksError.message}</p> : null}
      {unknown ? (
        tasksError ? null : <p className="ds-hint">正在加载历史回归任务…</p>
      ) : tasks.length === 0 ? (
        <EmptyState compact title="还没有回归任务" />
      ) : (
        <ul className="ds-list">
          {visible.map((task) => {
            const status = describeTaskStatus(task, regression.isReadOnly);
            const open = openId === task.id;
            const viewing = analysis?.taskId === task.id && !regression.outdated;
            return (
              <li
                key={task.id}
                className="ds-list-item rg-row"
                data-testid={`git-regression-task-${task.id}`}
              >
                <div className="ds-list-main">
                  <div className="ds-row">
                    <span className="ds-list-title">回归任务 #{task.id}</span>
                    <StatusBadge compact status={status.kind} label={status.label} />
                  </div>
                  <div className="ds-list-sub">
                    {describeScope(task)} · {task.selection.tests.length} 条用例 ·{' '}
                    {describeRoot(task.selection.root, task.selection.framework)}
                  </div>
                  {status.hint ? <div className="ds-list-sub">{status.hint}</div> : null}
                </div>
                <div className="ds-row">
                  {task.group_id !== null ? (
                    <ActionButton size="small" onClick={() => navigate(`${TASKS_PATH}/${task.group_id}`)}>
                      查看执行结果
                    </ActionButton>
                  ) : null}
                  {['waiting', 'running', 'expired'].includes(task.status) ? (
                    <ActionButton
                      size="small"
                      loading={regression.refreshingTaskId === task.id}
                      disabled={regression.refreshingTaskId !== null}
                      onClick={() => void regression.refreshTask(task.id)}
                    >
                      刷新状态
                    </ActionButton>
                  ) : null}
                  {isManualTask(task) ? null : (
                    <ActionButton size="small" disabled={viewing} onClick={() => onViewTask(task)}>
                      {viewing ? '正在查看' : '查看当时的分析'}
                    </ActionButton>
                  )}
                  <ActionButton
                    size="small"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : task.id)}
                  >
                    {open ? '收起用例' : '查看用例'}
                  </ActionButton>
                </div>
                {open ? <TaskScope task={task} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      {(tasks?.length ?? 0) > VISIBLE_TASKS ? (
        <div>
          <ActionButton size="small" onClick={() => setShowAll((prev) => !prev)}>
            {showAll ? '收起' : `显示${capped ? '最近' : '全部'} ${tasks?.length} 条`}
          </ActionButton>
        </div>
      ) : null}
    </section>
  );
}
