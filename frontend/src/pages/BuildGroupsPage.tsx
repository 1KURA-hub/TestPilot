import { Alert, Tooltip } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient, type ApiSchemas } from '../api/client';
import {
  extractApiError,
  formatCountOrUnknown,
  formatPassRateOrUnknown,
  formatShortDateTime,
  getGateReasonMeta,
  GROUP_STATUS_META,
  hasGroupResults,
  type GroupView,
} from '../components/buildGroups/buildGroupUtils';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type RepositoryView = ApiSchemas['RepositoryView'];

const PAGE_SIZE = 20;
const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

interface AppliedFilters {
  repository_id?: number;
  branch?: string;
  commit_sha?: string;
}

export function BuildGroupsPage() {
  const navigate = useNavigate();
  const {
    session,
    isGuest,
    needsProject,
    projectEpoch,
    loading: sessionLoading,
  } = useSession();

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);

  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [branchInput, setBranchInput] = useState('');
  const [shaInput, setShaInput] = useState('');
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>({});
  const [offset, setOffset] = useState(0);

  const reposSeqRef = useRef(0);
  const groupsSeqRef = useRef(0);
  const reposAbortRef = useRef<AbortController | null>(null);
  const groupsAbortRef = useRef<AbortController | null>(null);

  const pid = session?.project_id ?? null;

  const cancelAll = useCallback(() => {
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
    groupsAbortRef.current?.abort();
    groupsAbortRef.current = null;
  }, []);

  const loadRepos = useCallback(async (projectId: number) => {
    const seq = ++reposSeqRef.current;
    reposAbortRef.current?.abort();
    const controller = new AbortController();
    reposAbortRef.current = controller;
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/projects/{pid}/repositories',
        {
          params: { path: { pid: projectId } },
          signal: controller.signal,
        },
      );
      if (seq !== reposSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos(data);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
    }
  }, []);

  const loadGroups = useCallback(
    async (projectId: number, filters: AppliedFilters, nextOffset: number) => {
      const seq = ++groupsSeqRef.current;
      groupsAbortRef.current?.abort();
      const controller = new AbortController();
      groupsAbortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const { data, response } = await scopedClient.GET(
          '/api/v1/projects/{pid}/build-groups',
          {
            params: {
              path: { pid: projectId },
              query: {
                ...(filters.repository_id ? { repository_id: filters.repository_id } : {}),
                ...(filters.branch ? { branch: filters.branch } : {}),
                ...(filters.commit_sha ? { commit_sha: filters.commit_sha } : {}),
                offset: nextOffset,
                limit: PAGE_SIZE,
              },
            },
            signal: controller.signal,
          },
        );
        if (seq !== groupsSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setGroups(data);
          setError(null);
        } else {
          setGroups([]);
          setError({
            status: response.status,
            message: await extractApiError(
              response,
              response.status === 403
                ? '无权限查看多任务构建报告，请确认使用正式账号并拥有当前项目访问权限。'
                : response.status === 401
                  ? '会话已过期，请重新登录后查看构建报告。'
                  : '加载构建报告列表失败，请稍后重试。',
            ),
          });
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === groupsSeqRef.current) {
          setGroups([]);
          setError({ message: '网络异常，无法加载构建报告列表' });
        }
      } finally {
        if (seq === groupsSeqRef.current) setLoading(false);
      }
    },
    [],
  );

  // Reset state & abort in-flight requests whenever project/session changes
  useEffect(() => {
    reposSeqRef.current += 1;
    groupsSeqRef.current += 1;
    cancelAll();
    setRepos([]);
    setGroups([]);
    setError(null);
    setSelectedRepoId('');
    setBranchInput('');
    setShaInput('');
    setAppliedFilters({});
    setOffset(0);

    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    void loadGroups(pid, {}, 0);

    return () => {
      cancelAll();
    };
  }, [pid, isGuest, projectEpoch, loadRepos, loadGroups, cancelAll]);

  const handleApplyFilters = () => {
    if (pid === null || isGuest) return;
    const nextFilters: AppliedFilters = {
      ...(selectedRepoId ? { repository_id: Number(selectedRepoId) } : {}),
      ...(branchInput.trim() ? { branch: branchInput.trim() } : {}),
      ...(shaInput.trim() ? { commit_sha: shaInput.trim().toLowerCase() } : {}),
    };
    setAppliedFilters(nextFilters);
    setOffset(0);
    void loadGroups(pid, nextFilters, 0);
  };

  const handleResetFilters = () => {
    if (pid === null || isGuest) return;
    setSelectedRepoId('');
    setBranchInput('');
    setShaInput('');
    setAppliedFilters({});
    setOffset(0);
    void loadGroups(pid, {}, 0);
  };

  const handlePage = (direction: 'prev' | 'next') => {
    if (pid === null || isGuest) return;
    const nextOffset =
      direction === 'prev' ? Math.max(0, offset - PAGE_SIZE) : offset + PAGE_SIZE;
    setOffset(nextOffset);
    void loadGroups(pid, appliedFilters, nextOffset);
  };

  const hasFilters = Boolean(
    appliedFilters.repository_id || appliedFilters.branch || appliedFilters.commit_sha,
  );

  if (sessionLoading) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>构建报告</h1>
          </div>
        </div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>构建报告</h1>
            <div className="lead">按项目、分支与提交查看多任务 CI 构建汇总</div>
          </div>
        </div>
        <div className="empty">请先登录正式账号以查看外部仓库构建报告</div>
      </>
    );
  }

  if (isGuest) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>构建报告</h1>
            <div className="lead">按项目、分支与提交查看多任务 CI 构建汇总</div>
          </div>
        </div>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="免登录演示模式不支持多任务外部构建组报告"
          description="正式账号接入 GitHub 仓库并配置预期 Job 后，每次提交的多任务 / Allure / Playwright JSON 结果将在此汇总展示。免登录模式可前往「执行中心」体验单次运行报告。"
        />
        <div className="row wrap" style={{ gap: 10 }}>
          <button type="button" className="btn primary" onClick={() => navigate('/settings')}>
            <StudioIcon name="user" size={15} />
            前往项目设置登录
          </button>
          <button type="button" className="btn" onClick={() => navigate('/runs')}>
            <StudioIcon name="runs" size={15} />
            前往执行中心
          </button>
        </div>
      </>
    );
  }

  if (needsProject || pid === null) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>构建报告</h1>
          </div>
        </div>
        <div className="empty">请先创建或选择一个项目</div>
      </>
    );
  }

  return (
    <>
      <div className="intro">
        <div>
          <h1>构建报告</h1>
          <div className="lead">
            每次云端运行单独保留。打开构建查看用例明细、失败分析和自愈证据。
          </div>
        </div>
        <div className="group">
          <button
            type="button"
            className="btn"
            onClick={() => navigate('/settings')}
          >
            <StudioIcon name="settings" size={15} />
            配置构建 Job
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => navigate('/cases')}
          >
            <StudioIcon name="runs" size={15} />
            勾选用例
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadGroups(pid, appliedFilters, offset)}
          >
            <StudioIcon name="refresh" size={15} />
            刷新
          </button>
        </div>
      </div>

      <div className="row wrap mb" style={{ gap: 8 }}>
        <select
          className="cx-select"
          aria-label="仓库筛选"
          value={selectedRepoId}
          onChange={(e) => setSelectedRepoId(e.target.value)}
        >
          <option value="">全部仓库</option>
          {repos.map((r) => (
            <option key={r.id} value={String(r.id)}>
              {r.full_name}
            </option>
          ))}
        </select>

        <label className="input" style={{ minWidth: 180 }}>
          <StudioIcon name="branch" size={14} />
          <input
            aria-label="分支筛选"
            placeholder="分支，如 main"
            value={branchInput}
            onChange={(e) => setBranchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleApplyFilters();
            }}
          />
        </label>

        <label className="input" style={{ minWidth: 210 }}>
          <StudioIcon name="search" size={14} />
          <input
            aria-label="提交 SHA 前缀筛选"
            placeholder="提交 SHA 前缀，如 a1b2c3d"
            value={shaInput}
            onChange={(e) => setShaInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleApplyFilters();
            }}
          />
        </label>

        <button
          type="button"
          className="btn primary"
          disabled={loading}
          onClick={handleApplyFilters}
        >
          查询
        </button>
        {hasFilters || selectedRepoId || branchInput || shaInput ? (
          <button type="button" className="btn" onClick={handleResetFilters}>
            重置
          </button>
        ) : null}
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={error.status === 403 ? '无权限访问' : '加载失败'}
          description={error.message}
          action={
            <button
              type="button"
              className="btn mini"
              onClick={() => void loadGroups(pid, appliedFilters, offset)}
            >
              重试
            </button>
          }
        />
      ) : null}

      {loading && groups.length === 0 ? (
        <div className="empty">正在加载构建报告...</div>
      ) : groups.length === 0 && !error ? (
        <div className="empty">
          <div className="mb">
            {hasFilters
              ? '未找到匹配筛选条件的构建组'
              : '当前项目暂无多任务构建组记录'}
          </div>
          <div className="sm muted mb">
            {hasFilters
              ? '可尝试清空仓库、分支或提交 SHA 条件后重新查询。'
              : '在「项目设置 → 仓库接入 → 构建 Job 配置」声明预期 Job 后，CI 上报会自动在此按提交聚合成一份报告。上一版单次 CI 报告仍在「执行中心」保留。'}
          </div>
          <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
            {hasFilters ? (
              <button type="button" className="btn" onClick={handleResetFilters}>
                清空筛选
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => navigate('/settings')}
                >
                  前往仓库接入配置
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => navigate('/cases')}
                >
                  勾选用例
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groups.map((group) => {
            const st = GROUP_STATUS_META[group.status] ?? GROUP_STATUS_META.collecting;
            const expectedTotal = group.jobs.length + group.missing.length;
            const hasResults = hasGroupResults(group);
            const totalText = formatCountOrUnknown(group.summary, 'total', hasResults);
            const passedText = formatCountOrUnknown(group.summary, 'passed', hasResults);
            const failedText = formatCountOrUnknown(group.summary, 'failed', hasResults);
            const errorText = formatCountOrUnknown(group.summary, 'error', hasResults);
            const skippedText = formatCountOrUnknown(group.summary, 'skipped', hasResults);
            const passRateText = formatPassRateOrUnknown(group.summary, hasResults);
            const teardownFailed = group.summary?.teardown_failed ?? 0;
            const flakyCount = group.summary?.flaky ?? 0;
            const retriesCount = group.summary?.retries ?? 0;
            const repairableCount = group.summary?.repairable ?? 0;
            const quarantinedFailed = group.summary?.quarantined_failed ?? 0;

            return (
              <button
                key={group.id}
                type="button"
                className="listrow"
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: '16px 18px',
                  background: 'var(--bg-card)',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 10,
                  boxShadow: 'none',
                }}
                onClick={() => navigate(`/build-groups/${group.id}`)}
              >
                {/* Row 1: Identity + Gate */}
                <div className="between wrap" style={{ gap: 10 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <i className={`dot ${st.dot}`} />
                    <span className="mono muted">#{group.id}</span>
                    <b style={{ fontSize: 14.5 }}>{group.repo}</b>
                    <span className="pill font-mono">{group.branch}</span>
                    <Tooltip title={group.commit_sha}>
                      <span className="pill font-mono">{group.commit_sha.slice(0, 7)}</span>
                    </Tooltip>
                    {group.pr_number ? (
                      <span className="pill font-mono">PR #{group.pr_number}</span>
                    ) : null}
                    <span className="mono muted sm">
                      Run {group.external_run_id} · Attempt #{group.attempt}
                    </span>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <span className={st.cls}>门禁：{st.label}</span>
                    <span className="pill font-mono">
                      Job {group.jobs.length}/{expectedTotal}
                    </span>
                    {group.missing.length > 0 ? (
                      <span className="pill warn">
                        缺失 {group.missing.length}
                      </span>
                    ) : null}
                    <StudioIcon name="right" size={14} />
                  </div>
                </div>

                {/* Row 2: Separated Raw Result vs Gate Reasons vs Repair State */}
                <div className="between wrap sm" style={{ gap: 10 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <span className="muted">原始结果：</span>
                    {hasResults ? (
                      <>
                        <span className="mono">
                          总计 <b>{totalText}</b>
                        </span>
                        <span className="mono ok">通过 {passedText}</span>
                        <span className="mono bad">失败 {failedText}</span>
                        <span className="mono bad">异常 {errorText}</span>
                        <span className="mono muted">跳过 {skippedText}</span>
                        <span className="mono muted">通过率 {passRateText}</span>
                      </>
                    ) : (
                      <span className="pill warn">未知（等待任务上报）</span>
                    )}
                    {hasResults && flakyCount > 0 ? (
                      <span className="pill warn">Flaky {flakyCount}</span>
                    ) : null}
                    {hasResults && retriesCount > 0 ? (
                      <span className="pill">重试 {retriesCount}</span>
                    ) : null}
                    {hasResults && quarantinedFailed > 0 ? (
                      <span className="pill warn">隔离失败 {quarantinedFailed}</span>
                    ) : null}
                    {hasResults && teardownFailed > 0 ? (
                      <span className="pill bad">清理失败 {teardownFailed}</span>
                    ) : null}
                  </div>

                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="muted">初始分诊：</span>
                    {hasResults ? (
                      <span className={repairableCount > 0 ? 'pill warn' : 'pill'}>
                        {repairableCount > 0
                          ? `可修复候选 ${repairableCount}`
                          : '无修复候选'}
                      </span>
                    ) : (
                      <span className="pill">未知</span>
                    )}
                    <span className="mono muted">
                      {formatShortDateTime(group.finalized_at ?? group.created_at)}
                    </span>
                  </div>
                </div>

                {/* Row 3: Gate reasons & conclusion signals */}
                {group.reasons.length > 0 ||
                group.conclusion?.interrupted ||
                group.conclusion?.runner_failed ? (
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="sm muted">门禁原因：</span>
                    {group.reasons.map((code) => {
                      const meta = getGateReasonMeta(code);
                      return (
                        <Tooltip key={code} title={meta.desc}>
                          <span className={meta.cls}>{meta.label}</span>
                        </Tooltip>
                      );
                    })}
                    {group.conclusion?.interrupted ? (
                      <span className="pill bad">结束信号：中断</span>
                    ) : null}
                    {group.conclusion?.runner_failed ? (
                      <span className="pill bad">结束信号：Runner 失败</span>
                    ) : null}
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      )}

      {!error && (offset > 0 || groups.length >= PAGE_SIZE) ? (
        <div className="between" style={{ marginTop: 20 }}>
          <span className="sm muted mono">
            当前第 {Math.floor(offset / PAGE_SIZE) + 1} 页（每页 {PAGE_SIZE} 条）
          </span>
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn mini"
              disabled={offset === 0 || loading}
              onClick={() => handlePage('prev')}
            >
              上一页
            </button>
            <button
              type="button"
              className="btn mini"
              disabled={groups.length < PAGE_SIZE || loading}
              onClick={() => handlePage('next')}
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
