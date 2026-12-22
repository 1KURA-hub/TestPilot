import { Alert, Input } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DESIGN_PATH } from '../config/routes';
import { createApiClient } from '../api/client';
import {
  ScenarioDesignForm,
  type ScenarioPrefill,
} from '../components/scenarios/ScenarioDesignForm';
import { ScenarioReviewPanel } from '../components/scenarios/ScenarioReviewPanel';
import {
  COVERAGE_META,
  extractScenarioApiError,
  formatShortSha,
  isAbortError,
  loadRecentScenarios,
  removeRecentScenario,
  saveRecentScenario,
  STATUS_META,
  type RecentScenarioEntry,
  type RepositoryView,
  type ScenarioDetail,
} from '../components/scenarios/scenarioUtils';
import { StudioIcon } from '../components/StudioIcon';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { useSession } from '../contexts/SessionContext';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

export function ScenariosPage() {
  const { id } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    session,
    isGuest,
    isReadOnly,
    needsProject,
    projectEpoch,
    loading: sessionLoading,
  } = useSession();

  const pid = session?.project_id ?? null;

  const routeScenarioId = useMemo(() => {
    if (!id) return null;
    const num = Number(id);
    return Number.isInteger(num) && num > 0 ? num : 'invalid';
  }, [id]);

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [reposError, setReposError] = useState<{ status?: number; message: string } | null>(null);

  const [recentList, setRecentList] = useState<RecentScenarioEntry[]>([]);
  const [jumpInput, setJumpInput] = useState('');

  const [activeScenario, setActiveScenario] = useState<ScenarioDetail | null>(null);
  const [loadingScenario, setLoadingScenario] = useState(false);
  const [scenarioError, setScenarioError] = useState<{ status?: number | 'invalid'; message: string } | null>(null);
  const [prefill, setPrefill] = useState<ScenarioPrefill | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerRepoId, setDrawerRepoId] = useState<number | null>(null);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  const reposSeqRef = useRef(0);
  const scenarioSeqRef = useRef(0);
  const reposAbortRef = useRef<AbortController | null>(null);
  const scenarioAbortRef = useRef<AbortController | null>(null);
  const prevPidRef = useRef<number | null>(null);
  const prevEpochRef = useRef<number>(projectEpoch);

  const cancelAll = useCallback(() => {
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
    scenarioAbortRef.current?.abort();
    scenarioAbortRef.current = null;
  }, []);

  const loadRepos = useCallback(async (projectId: number) => {
    const seq = ++reposSeqRef.current;
    reposAbortRef.current?.abort();
    const controller = new AbortController();
    reposAbortRef.current = controller;
    setLoadingRepos(true);
    setReposError(null);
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
        setReposError(null);
      } else {
        setRepos([]);
        setReposError({
          status: response.status,
          message: await extractScenarioApiError(
            response,
            response.status === 403
              ? '无权限访问当前项目的仓库列表，请确认使用正式账号并具备项目权限。'
              : response.status === 401
                ? '会话已过期，请重新登录。'
                : '加载已接入仓库失败，请稍后重试。',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === reposSeqRef.current) {
        setRepos([]);
        setReposError({ message: '网络异常，无法加载已接入仓库' });
      }
    } finally {
      if (seq === reposSeqRef.current) setLoadingRepos(false);
    }
  }, []);

  const loadScenario = useCallback(
    async (scenarioId: number, currentPid: number | null) => {
      const seq = ++scenarioSeqRef.current;
      scenarioAbortRef.current?.abort();
      const controller = new AbortController();
      scenarioAbortRef.current = controller;
      setLoadingScenario(true);
      setScenarioError(null);
      try {
        const { data, response } = await scopedClient.GET('/api/v1/scenarios/{id}', {
          params: { path: { id: scenarioId } },
          signal: controller.signal,
        });
        if (seq !== scenarioSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setActiveScenario(data);
          setScenarioError(null);
          setRecentList(saveRecentScenario(currentPid, data));
        } else {
          setActiveScenario(null);
          setScenarioError({
            status: response.status,
            message: await extractScenarioApiError(
              response,
              response.status === 404
                ? `未找到 Scenario #${scenarioId}（可能不存在或不属于当前项目）`
                : response.status === 403
                  ? '无权限查看该场景设计，请确认使用正式账号且具备项目权限。'
                  : response.status === 401
                    ? '会话已过期，请重新登录后查看。'
                    : '加载场景详情失败，请稍后重试。',
            ),
          });
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        if (seq === scenarioSeqRef.current) {
          setActiveScenario(null);
          setScenarioError({ message: '网络异常，无法加载场景详情' });
        }
      } finally {
        if (seq === scenarioSeqRef.current) setLoadingScenario(false);
      }
    },
    [],
  );

  // Reset state & abort in-flight requests whenever project/session changes
  useEffect(() => {
    const prevPid = prevPidRef.current;
    const prevEpoch = prevEpochRef.current;
    const didSwitchProject =
      (prevPid !== null && pid !== null && prevPid !== pid) ||
      (prevPid !== null && projectEpoch !== prevEpoch);
    if (pid !== null) {
      prevPidRef.current = pid;
    }
    prevEpochRef.current = projectEpoch;

    reposSeqRef.current += 1;
    scenarioSeqRef.current += 1;
    cancelAll();
    setRepos([]);
    setReposError(null);
    setActiveScenario(null);
    setScenarioError(null);
    setPrefill(null);
    setDrawerOpen(false);
    setDrawerRepoId(null);
    setDrawerSid(null);
    setRecentList(pid !== null && !isGuest ? loadRecentScenarios(pid) : []);

    if (didSwitchProject && id) {
      navigate(DESIGN_PATH, { replace: true });
    }

    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, isGuest, projectEpoch, loadRepos, cancelAll]);

  // Load scenario detail when route param changes
  useEffect(() => {
    scenarioSeqRef.current += 1;
    scenarioAbortRef.current?.abort();
    if (pid === null || isGuest) return;
    if (routeScenarioId === null) {
      setActiveScenario(null);
      setScenarioError(null);
      return;
    }
    if (routeScenarioId === 'invalid') {
      setActiveScenario(null);
      setScenarioError({ status: 'invalid', message: '无效的场景 ID 参数' });
      return;
    }
    void loadScenario(routeScenarioId, pid);
  }, [routeScenarioId, pid, isGuest, projectEpoch, loadScenario]);

  // Support query-param prefill when jumping from Git change impact candidates
  useEffect(() => {
    if (routeScenarioId !== null || pid === null || isGuest) return;
    const repoRaw = searchParams.get('repoId');
    const rootRaw = searchParams.get('root');
    const commitShaRaw = searchParams.get('commitSha');
    const changeRaw = searchParams.get('change');
    if (!repoRaw && !rootRaw && !commitShaRaw && !changeRaw) return;
    const repoNum = repoRaw ? Number(repoRaw) : undefined;
    const nextPrefill: ScenarioPrefill = {
      repositoryId:
        repoNum !== undefined && Number.isInteger(repoNum) && repoNum > 0
          ? repoNum
          : undefined,
      root: rootRaw || undefined,
      commit_sha:
        commitShaRaw && /^[a-f0-9]{40}$/.test(commitShaRaw)
          ? commitShaRaw
          : undefined,
      kind: changeRaw ? 'change' : undefined,
      requirement: changeRaw
        ? `为变更文件 ${changeRaw} 补充覆盖测试`
        : undefined,
    };
    setPrefill(nextPrefill);
  }, [routeScenarioId, pid, isGuest, searchParams]);

  const handleCreated = (detail: ScenarioDetail) => {
    setPrefill(null);
    setActiveScenario(detail);
    setRecentList(saveRecentScenario(pid, detail));
    navigate(`${DESIGN_PATH}/${detail.id}`);
  };

  const handleUpdated = (detail: ScenarioDetail) => {
    setActiveScenario(detail);
    setRecentList(saveRecentScenario(pid, detail));
  };

  const handleRedesignFromStale = (staleScenario: ScenarioDetail) => {
    setPrefill({
      repositoryId: staleScenario.repository_id,
      root: staleScenario.request.root,
      framework: staleScenario.request.framework,
      target_path: staleScenario.request.target_path,
      kind: staleScenario.request.kind,
      requirement: staleScenario.request.requirement,
      approved_refs: staleScenario.request.approved_refs,
    });
    setActiveScenario(null);
    navigate(DESIGN_PATH);
  };

  const handleJumpById = () => {
    const cleaned = jumpInput.trim().replace(/^#/, '');
    const num = Number(cleaned);
    if (!Number.isInteger(num) || num <= 0) return;
    setJumpInput('');
    navigate(`${DESIGN_PATH}/${num}`);
  };

  const handleInspectSymbol = (repoId: number, sid: string) => {
    setDrawerRepoId(repoId);
    setDrawerSid(sid);
    setDrawerOpen(true);
  };

  const repoNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of repos) map.set(r.id, r.full_name);
    return map;
  }, [repos]);

  const activeScenarioRoot = useMemo(() => {
    if (!activeScenario) return null;
    const repo = repos.find((r) => r.id === activeScenario.repository_id);
    if (!repo) return null;
    return (
      repo.roots.find(
        (rt) =>
          rt.root === activeScenario.request.root &&
          rt.framework === activeScenario.request.framework,
      ) ?? null
    );
  }, [repos, activeScenario]);

  if (sessionLoading) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>AI 用例设计</h1>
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
            <h1>AI 用例设计</h1>
            <div className="lead">基于项目工程知识分析已有覆盖，审核可复用封装与场景意图</div>
          </div>
        </div>
        <div className="empty">请先登录正式账号以使用 AI 用例设计</div>
      </>
    );
  }

  if (isGuest) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>AI 用例设计</h1>
            <div className="lead">基于项目工程知识分析已有覆盖，审核可复用封装与场景意图</div>
          </div>
        </div>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="免登录演示模式不支持基于外部仓库的 AI 用例设计"
          description="请使用正式账号登录并接入 GitHub 仓库、同步知识快照后，即可发起需求/接口/变更驱动的覆盖分析与人工审核。"
        />
        <div className="row wrap gap8">
          <button type="button" className="btn primary" onClick={() => navigate('/settings')}>
            <StudioIcon name="user" size={15} />
            前往项目设置登录
          </button>
          <button type="button" className="btn" onClick={() => navigate('/knowledge')}>
            查看知识库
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
            <h1>AI 用例设计</h1>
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
          <h1>AI 用例设计</h1>
          <div className="lead">
            先核对已有覆盖、引用原文与可复用封装，再审核场景意图。确认场景不代表已生成脚本、已验证或已入库。
          </div>
        </div>
        <div className="group row wrap gap6">
          <Input
            size="small"
            style={{ width: 150 }}
            placeholder="按 ID 打开，如 42"
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            onPressEnter={handleJumpById}
            aria-label="按场景 ID 打开"
          />
          <button type="button" className="btn sm" onClick={handleJumpById}>
            打开
          </button>
          {!isReadOnly ? (
            <button
              type="button"
              className="btn primary sm"
              onClick={() => {
                setPrefill(null);
                navigate(DESIGN_PATH);
              }}
            >
              <StudioIcon name="plus" size={14} />
              新建设计
            </button>
          ) : null}
        </div>
      </div>

      {isReadOnly ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="当前为只读模式，可查看已有测试设计，登录后可发起 AI 设计与审核"
        />
      ) : null}

      {reposError ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={reposError.status === 403 ? '无权限访问' : '加载仓库失败'}
          description={reposError.message}
          action={
            <button type="button" className="btn sm" onClick={() => void loadRepos(pid)}>
              重试
            </button>
          }
        />
      ) : null}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(230px, 270px) minmax(0, 1fr)',
          gap: 18,
          alignItems: 'start',
        }}
        className="aitp-scenarios-grid"
      >
        {/* Left: Project-scoped recent scenarios */}
        <aside
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 12,
            padding: 14,
            display: 'grid',
            gap: 10,
          }}
          aria-label="近期场景"
        >
          <div className="between">
            <span className="sm bold">近期场景（本项目）</span>
            <span className="tiny muted font-mono">{recentList.length}</span>
          </div>
          {recentList.length === 0 ? (
            <div className="tiny muted" style={{ padding: '12px 4px' }}>
              暂无本地记录。发起设计或通过 ID 打开场景后将显示在此处（始终以服务端实时状态为准）。
            </div>
          ) : (
            <div className="stack gap6">
              {recentList.map((item) => {
                const active = routeScenarioId === item.id;
                const st = STATUS_META[item.status];
                const cov = COVERAGE_META[item.coverage];
                return (
                  <div
                    key={item.id}
                    style={{
                      border: `1px solid ${active ? 'var(--accent-indigo-border)' : 'var(--border-subtle)'}`,
                      background: active ? 'var(--accent-indigo-soft)' : 'var(--bg-inset)',
                      borderRadius: 8,
                      padding: '8px 10px',
                      display: 'grid',
                      gap: 5,
                    }}
                  >
                    <div className="between" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="quiet sm bold"
                        style={{
                          padding: 0,
                          textAlign: 'left',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          flex: 1,
                        }}
                        onClick={() => navigate(`${DESIGN_PATH}/${item.id}`)}
                      >
                        #{item.id} · {item.goal}
                      </button>
                      <button
                        type="button"
                        className="icon"
                        style={{ width: 20, height: 20 }}
                        aria-label={`移除场景 #${item.id}`}
                        onClick={() => setRecentList(removeRecentScenario(pid, item.id))}
                      >
                        <StudioIcon name="close" size={11} />
                      </button>
                    </div>
                    <div className="row wrap gap4">
                      <span className={`${st.cls} tiny`}>{st.label}</span>
                      <span className={`${cov.cls} tiny`}>{cov.label}</span>
                      {item.stale ? <span className="pill bad tiny">过期</span> : null}
                    </div>
                    <div className="tiny muted font-mono">
                      v{item.version} · {item.framework} · {formatShortSha(item.commit_sha)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right: Design form or Scenario review panel */}
        <section style={{ minWidth: 0 }}>
          {routeScenarioId !== null ? (
            loadingScenario && !activeScenario ? (
              <div className="empty">正在加载 Scenario #{String(routeScenarioId)}...</div>
            ) : scenarioError ? (
              <div className="stack gap12">
                <Alert
                  type="error"
                  showIcon
                  message={
                    scenarioError.status === 403
                      ? '无权限查看该场景'
                      : scenarioError.status === 404
                        ? '场景不存在或不属于当前项目'
                        : '加载场景失败'
                  }
                  description={scenarioError.message}
                  action={
                    <div className="row gap6">
                      {typeof routeScenarioId === 'number' ? (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => void loadScenario(routeScenarioId, pid)}
                        >
                          重试
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn primary sm"
                        onClick={() => navigate(DESIGN_PATH)}
                      >
                        发起新设计
                      </button>
                    </div>
                  }
                />
              </div>
            ) : activeScenario ? (
              <ScenarioReviewPanel
                scenario={activeScenario}
                repoName={repoNameMap.get(activeScenario.repository_id)}
                activeRoot={activeScenarioRoot}
                refreshing={loadingScenario}
                onRefresh={() => {
                  if (typeof routeScenarioId === 'number') {
                    void loadScenario(routeScenarioId, pid);
                  }
                }}
                onUpdated={handleUpdated}
                onRedesignFromStale={handleRedesignFromStale}
                onInspectSymbol={handleInspectSymbol}
              />
            ) : null
          ) : loadingRepos && repos.length === 0 ? (
            <div className="empty">正在加载已接入仓库...</div>
          ) : repos.length === 0 && !reposError ? (
            <div className="empty">
              <div className="mb">当前项目尚未接入任何 GitHub 仓库</div>
              <div className="sm muted mb">
                请先在项目设置中绑定仓库并同步工程知识快照，再发起 AI 用例设计。
              </div>
              <button
                type="button"
                className="btn primary"
                onClick={() => navigate('/settings')}
              >
                前往项目设置 → 仓库接入
              </button>
            </div>
          ) : (
            <ScenarioDesignForm
              projectId={pid}
              repos={repos}
              initialPrefill={prefill}
              onCreated={handleCreated}
            />
          )}
        </section>
      </div>

      <SymbolDetailDrawer
        repoId={drawerRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
