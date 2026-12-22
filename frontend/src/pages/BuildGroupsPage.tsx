import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient } from '../api/client';
import { unwrap } from '../api/requestErrors';
import { useRequest } from '../api/useRequest';
import { BuildGroupRow } from '../components/buildGroups/BuildGroupRow';
import '../components/buildGroups/buildGroups.css';
import { StudioIcon } from '../components/StudioIcon';
import { ActionButton, EmptyState, LoadError, PageHeader } from '../components/ui';
import { useLast } from '../components/useLast';
import { CASES_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';

const PAGE_SIZE = 20;
const JOB_CONFIG_PATH = '/settings?tab=repositories';
const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

const HEADER = {
  title: '测试任务',
  description: '每次 CI 执行保留一条记录，打开后可以查看失败用例和修复记录。',
};

interface Filters {
  repository_id?: number;
  branch?: string;
  commit_sha?: string;
}

export function BuildGroupsPage() {
  const { session, projectEpoch, loading } = useSession();
  const pid = session?.project_id ?? null;
  // 未登录和没有项目的情况由外层布局处理
  if (loading || pid === null) {
    return (
      <div className="ds-page">
        <PageHeader {...HEADER} />
        <p className="ds-hint" role="status">
          正在加载测试任务…
        </p>
      </div>
    );
  }
  return <TaskList key={`${pid}-${projectEpoch}`} pid={pid} />;
}

function TaskList({ pid }: { pid: number }) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();
  const [repoId, setRepoId] = useState('');
  const [branch, setBranch] = useState('');
  const [sha, setSha] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [offset, setOffset] = useState(0);

  const repos = useRequest(`repositories-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/repositories', { params: { path: { pid } }, signal }),
      '仓库列表加载失败，暂时不能按仓库筛选。',
    ),
  );
  const keyOf = (nextFilters: Filters, nextOffset: number) =>
    `build-groups-${pid}-${nextOffset}-${JSON.stringify(nextFilters)}`;
  const request = useRequest(keyOf(filters, offset), (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/build-groups', {
        params: { path: { pid }, query: { ...filters, offset, limit: PAGE_SIZE } },
        signal,
      }),
      '测试任务加载失败，请稍后重试。',
    ),
  );
  // 翻页和筛选时保留原来的列表，直到新内容返回
  const last = useLast(request.data);
  const groups = request.data ?? (request.error ? null : last);

  const load = (nextFilters: Filters) => {
    // 条件没有变化时，再次点击查询用来重新加载
    if (keyOf(nextFilters, 0) === keyOf(filters, offset)) request.reload();
    setFilters(nextFilters);
    setOffset(0);
  };
  const search = (event: FormEvent) => {
    event.preventDefault();
    load({
      ...(repoId ? { repository_id: Number(repoId) } : {}),
      ...(branch.trim() ? { branch: branch.trim() } : {}),
      ...(sha.trim() ? { commit_sha: sha.trim().toLowerCase() } : {}),
    });
  };
  const reset = () => {
    setRepoId('');
    setBranch('');
    setSha('');
    load({});
  };
  const filtered = Object.keys(filters).length > 0;

  const renderEmpty = () => {
    if (offset > 0) return <EmptyState title="没有更多测试任务" />;
    if (filtered) {
      return (
        <EmptyState
          title="没有符合条件的测试任务"
          reason="可以修改仓库、分支或提交 SHA 后重新查询。"
          action={<ActionButton onClick={reset}>清空筛选</ActionButton>}
        />
      );
    }
    return (
      <EmptyState
        title="还没有测试任务"
        reason={
          isReadOnly
            ? undefined
            : '在「项目设置 → 仓库接入」中配置构建 Job 后，仓库 CI 上报的结果会显示在这里。'
        }
        action={<ActionButton onClick={() => navigate(JOB_CONFIG_PATH)}>去配置构建 Job</ActionButton>}
        readOnly={isReadOnly}
      />
    );
  };

  return (
    <div className="ds-page">
      <PageHeader
        {...HEADER}
        secondaryActions={
          <>
            {isReadOnly ? null : (
              <ActionButton
                icon={<StudioIcon name="settings" size={15} />}
                onClick={() => navigate(JOB_CONFIG_PATH)}
              >
                配置构建 Job
              </ActionButton>
            )}
            <ActionButton
              icon={<StudioIcon name="refresh" size={15} />}
              loading={request.loading}
              onClick={request.reload}
            >
              刷新
            </ActionButton>
          </>
        }
        primaryAction={
          isReadOnly ? undefined : (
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

      <form className="tk-filters" role="search" aria-label="筛选测试任务" onSubmit={search}>
        <select
          className="cx-select"
          aria-label="仓库筛选"
          value={repoId}
          onChange={(event) => setRepoId(event.target.value)}
        >
          <option value="">全部仓库</option>
          {repos.data?.map((repo) => (
            <option key={repo.id} value={String(repo.id)}>
              {repo.full_name}
            </option>
          ))}
        </select>
        <label className="input">
          <StudioIcon name="branch" size={14} />
          <input
            aria-label="分支筛选"
            placeholder="分支，如 main"
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
          />
        </label>
        <label className="input">
          <StudioIcon name="search" size={14} />
          <input
            aria-label="提交 SHA 前缀筛选"
            placeholder="提交 SHA 前缀，如 a1b2c3d"
            value={sha}
            onChange={(event) => setSha(event.target.value)}
          />
        </label>
        <ActionButton type="submit">查询</ActionButton>
        {filtered || repoId || branch || sha ? <ActionButton onClick={reset}>重置</ActionButton> : null}
      </form>

      <LoadError message={repos.error} onRetry={repos.reload} />
      <LoadError message={request.error} onRetry={request.reload} />

      {groups === null ? (
        request.error ? null : (
          <p className="ds-hint" role="status">
            正在加载测试任务…
          </p>
        )
      ) : groups.length === 0 ? (
        renderEmpty()
      ) : (
        <ul className="ds-list" aria-label="测试任务列表" aria-busy={request.loading}>
          {groups.map((group) => (
            <BuildGroupRow key={group.id} group={group} />
          ))}
        </ul>
      )}

      {groups !== null && (offset > 0 || groups.length >= PAGE_SIZE) ? (
        <div className="ds-between">
          <span className="ds-hint">
            第 {offset / PAGE_SIZE + 1} 页，每页 {PAGE_SIZE} 条
          </span>
          <div className="ds-row">
            <ActionButton
              size="small"
              disabled={offset === 0}
              loading={request.loading}
              onClick={() => setOffset(offset - PAGE_SIZE)}
            >
              上一页
            </ActionButton>
            <ActionButton
              size="small"
              disabled={groups.length < PAGE_SIZE}
              loading={request.loading}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              下一页
            </ActionButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
