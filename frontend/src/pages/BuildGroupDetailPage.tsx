import { Skeleton } from 'antd';
import { useEffect, useRef, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatShortDateTime, type GroupView } from '../components/buildGroups/buildGroupUtils';
import { GroupConclusion } from '../components/buildGroups/GroupConclusion';
import { JobSection } from '../components/buildGroups/JobSection';
import { ResultSection } from '../components/buildGroups/ResultSection';
import { useBuildGroup } from '../components/buildGroups/useBuildGroup';
import { StudioIcon } from '../components/StudioIcon';
import { ActionButton, EmptyState, PageHeader } from '../components/ui';
import { TASKS_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';

function parseId(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 页面标题和返回按钮，加载中和加载失败时也保持一致 */
function DetailLayout({
  groupId,
  description,
  actions,
  children,
}: {
  groupId: number | null;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="ds-page">
      <PageHeader
        title={groupId === null ? '测试任务' : `测试任务 · #${groupId}`}
        back={
          <button type="button" className="link" onClick={() => navigate(TASKS_PATH)}>
            <StudioIcon name="back" size={14} />
            返回测试任务列表
          </button>
        }
        description={description}
        secondaryActions={actions}
      />
      {children}
    </div>
  );
}

export function BuildGroupDetailPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { session, projectEpoch, loading } = useSession();
  const groupId = parseId(id);

  // 任务只属于原来的项目，切换项目后回到列表
  const epochRef = useRef(projectEpoch);
  const switched = epochRef.current !== projectEpoch;
  useEffect(() => {
    if (switched) navigate(TASKS_PATH, { replace: true });
  }, [switched, navigate]);

  if (loading || !session || switched) {
    return (
      <DetailLayout groupId={groupId}>
        <Skeleton active paragraph={{ rows: 8 }} />
      </DetailLayout>
    );
  }
  if (groupId === null) {
    return (
      <DetailLayout groupId={null}>
        <EmptyState title="无效的测试任务链接" reason="链接中的任务编号不正确，请从任务列表重新打开。" />
      </DetailLayout>
    );
  }
  return <TaskDetail key={groupId} groupId={groupId} />;
}

function describeFailure(status: number): string {
  if (status === 403) return '无权访问该测试任务';
  return status === 404 ? '未找到测试任务' : '测试任务加载失败';
}

function describeGroup(group: GroupView): string {
  return [
    group.repo,
    group.branch,
    group.pr_number ? `PR #${group.pr_number}` : '',
    `创建于 ${formatShortDateTime(group.created_at)}`,
    group.finalized_at ? `结束于 ${formatShortDateTime(group.finalized_at)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function TaskDetail({ groupId }: { groupId: number }) {
  const { isReadOnly } = useSession();
  const { group, failure, reports, refreshing, retry, refresh, reloadReport } =
    useBuildGroup(groupId);

  if (!group) {
    // 没有权限或任务不存在时，重试不会有不同的结果
    const retryable = failure !== null && failure.status !== 403 && failure.status !== 404;
    return (
      <DetailLayout groupId={groupId}>
        {failure ? (
          <div role="alert">
            <EmptyState
              title={describeFailure(failure.status)}
              reason={failure.message}
              action={retryable ? <ActionButton onClick={retry}>重试</ActionButton> : undefined}
            />
          </div>
        ) : (
          <Skeleton active paragraph={{ rows: 8 }} />
        )}
      </DetailLayout>
    );
  }

  const loaded = group.jobs.flatMap((job) => reports[job.run_id]?.data ?? []);
  const repairs = loaded.flatMap((report) => report.repairs ?? []);
  const quarantinedErrors = loaded
    .flatMap((report) => report.results)
    .filter((result) => result.quarantined && result.status === 'error').length;
  return (
    <DetailLayout
      groupId={groupId}
      description={describeGroup(group)}
      actions={
        <ActionButton
          icon={<StudioIcon name="refresh" size={15} />}
          loading={refreshing}
          onClick={refresh}
        >
          刷新
        </ActionButton>
      }
    >
      <GroupConclusion group={group} repairs={repairs} quarantinedErrors={quarantinedErrors} />
      <JobSection group={group} reports={reports} isReadOnly={isReadOnly} />
      <ResultSection group={group} reports={reports} onReloadReport={reloadReport} />
    </DetailLayout>
  );
}
