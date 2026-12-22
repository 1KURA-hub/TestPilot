import { useNavigate } from 'react-router-dom';
import { StudioIcon } from '../components/StudioIcon';
import { ActionButton, EmptyState, LoadError, PageHeader } from '../components/ui';
import { AttentionList } from '../components/workbench/AttentionList';
import { QuickActions } from '../components/workbench/QuickActions';
import { RecentTasks } from '../components/workbench/RecentTasks';
import { useWorkbench } from '../components/workbench/useWorkbench';
import '../components/workbench/workbench.css';
import { WorkbenchMetrics } from '../components/workbench/WorkbenchMetrics';
import { CASES_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';

/** 工作台：最近结果、需要处理的事项和常用功能。只显示现有接口能够真实计算的数据。 */
export function WorkbenchPage() {
  const { session } = useSession();
  const pid = session?.project_id ?? null;
  // 未登录和没有项目的情况由外层布局处理
  return pid === null ? null : <Workbench pid={pid} />;
}

function Workbench({ pid }: { pid: number }) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();
  const workbench = useWorkbench(pid, isReadOnly);
  const { repos, groups } = workbench;
  // 解绑仓库后，原来的任务仍然保留
  const nothingYet = repos.data?.length === 0 && groups.data?.length === 0;

  return (
    <div className="ds-page">
      <PageHeader
        title="项目工作台"
        description="最近的测试结果和需要处理的事项。"
        secondaryActions={
          <ActionButton
            icon={<StudioIcon name="refresh" size={15} />}
            loading={workbench.refreshing}
            onClick={workbench.refresh}
          >
            刷新
          </ActionButton>
        }
        primaryAction={
          isReadOnly || nothingYet ? undefined : (
            <ActionButton
              variant="primary"
              icon={<StudioIcon name="play" size={13} />}
              onClick={() => navigate(CASES_PATH)}
            >
              发起测试
            </ActionButton>
          )
        }
      />
      <LoadError message={repos.error} onRetry={repos.reload} />
      {nothingYet ? (
        <EmptyState
          title="还没有接入仓库"
          reason="接入仓库后，这里会显示测试用例、测试任务和需要处理的事项。"
          action={
            <ActionButton variant="primary" onClick={() => navigate('/settings?tab=repositories')}>
              去接入仓库
            </ActionButton>
          }
          readOnly={isReadOnly}
        />
      ) : (
        <WorkbenchMetrics workbench={workbench} />
      )}
      <div className="wb-columns">
        {nothingYet ? null : <AttentionList workbench={workbench} />}
        <QuickActions isReadOnly={isReadOnly} />
      </div>
      {nothingYet ? null : <RecentTasks workbench={workbench} isReadOnly={isReadOnly} />}
    </div>
  );
}
