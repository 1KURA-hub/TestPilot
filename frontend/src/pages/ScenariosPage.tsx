import { Alert, Button, Input } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DESIGN_PATH, repoSyncsPath } from '../config/routes';
import { createApiClient } from '../api/client';
import { LoginPrompt } from '../components/LoginPrompt';
import { DesignSteps } from '../components/scenarios/DesignSteps';
import { ScenarioCaseList } from '../components/scenarios/ScenarioCaseList';
import {
  ScenarioDesignForm,
  type ScenarioPrefill,
} from '../components/scenarios/ScenarioDesignForm';
import { ScenarioReviewPanel } from '../components/scenarios/ScenarioReviewPanel';
import {
  describeSource,
  extractScenarioApiError,
  findSiblingScenarios,
  isAbortError,
  loadRecentScenarios,
  removeRecentScenario,
  saveRecentScenario,
  type RecentScenarioEntry,
  type RepositoryView,
  type ScenarioDetail,
} from '../components/scenarios/scenarioUtils';
import { StudioIcon } from '../components/StudioIcon';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { ActionButton, EmptyState, PageHeader } from '../components/ui';
import { useSession } from '../contexts/SessionContext';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

export function ScenariosPage() {
  const { id } = useParams<{ id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    session,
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
      const { data, error: apiError, response } = await scopedClient.GET(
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
          message: extractScenarioApiError(
            apiError,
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
        const { data, error: apiError, response } = await scopedClient.GET('/api/v1/scenarios/{id}', {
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
            message: extractScenarioApiError(
              apiError,
              response.status === 404
                ? `未找到场景 #${scenarioId}`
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
    setRecentList(pid !== null ? loadRecentScenarios(pid) : []);

    if (didSwitchProject && id) {
      navigate(DESIGN_PATH, { replace: true });
    }

    if (pid === null) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, projectEpoch, loadRepos, cancelAll]);

  // Load scenario detail when route param changes
  useEffect(() => {
    scenarioSeqRef.current += 1;
    scenarioAbortRef.current?.abort();
    if (pid === null) return;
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
  }, [routeScenarioId, pid, projectEpoch, loadScenario]);

  // Support query-param prefill when jumping from Git change impact candidates
  useEffect(() => {
    if (routeScenarioId !== null || pid === null) return;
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
  }, [routeScenarioId, pid, projectEpoch, searchParams]);

  // 提交结果返回时用户可能已经打开了其他场景，只有仍在当前场景时才更新页面
  const routeIdRef = useRef(routeScenarioId);
  routeIdRef.current = routeScenarioId;

  const handleCreated = (detail: ScenarioDetail) => {
    setPrefill(null);
    setActiveScenario(detail);
    setRecentList(saveRecentScenario(pid, detail));
    navigate(`${DESIGN_PATH}/${detail.id}`);
  };

  const handleUpdated = (detail: ScenarioDetail) => {
    setRecentList(saveRecentScenario(pid, detail));
    if (detail.id !== routeIdRef.current) return;
    // 状态变化后按新状态决定停留在哪一步
    if (detail.current.status !== activeScenario?.current.status) {
      setSearchParams({}, { replace: true });
    }
    setActiveScenario(detail);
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

  const goToStep = (step: 'review' | 'verify') => {
    const params = new URLSearchParams(searchParams);
    params.set('step', step);
    setSearchParams(params, { replace: true });
  };

  // 带着已有场景的需求回到第一步
  const redesign = (scenario: ScenarioDetail, { keepTarget }: { keepTarget: boolean }) => {
    const { request, current } = scenario;
    setPrefill({
      repositoryId: scenario.repository_id,
      root: request.root,
      framework: request.framework,
      kind: request.kind,
      requirement: request.requirement,
      // 同一需求的新场景需要写入新文件，留空后会推荐一个不与已有场景重名的路径
      target_path: keepTarget ? request.target_path : undefined,
      references: (request.approved_refs ?? []).map((ref) => {
        const source = current.evidence.references.find((item) => item.ref === ref);
        return {
          ref,
          title: source ? describeSource(ref, current.evidence.references) : '之前选择的资料',
          typeLabel: ref.startsWith('note:') ? '团队约定' : '业务资料',
          snippet: source?.text ?? '',
        };
      }),
    });
    navigate(DESIGN_PATH);
  };

  const header = (
    <PageHeader
      title="AI 用例设计"
      description={
        isReadOnly
          ? '已有的测试场景、审核过程和验证结果。'
          : '描述想测试的内容，AI 生成测试场景，审核后由仓库 CI 验证并提交 PR。'
      }
      back={
        routeScenarioId !== null && isReadOnly ? (
          <ActionButton
            size="small"
            icon={<StudioIcon name="back" size={13} />}
            onClick={() => navigate(DESIGN_PATH)}
          >
            返回案例列表
          </ActionButton>
        ) : undefined
      }
      secondaryActions={
        routeScenarioId !== null && session && !isReadOnly ? (
          <ActionButton
            icon={<StudioIcon name="plus" size={14} />}
            onClick={() => {
              setPrefill(null);
              navigate(DESIGN_PATH);
            }}
          >
            新建设计
          </ActionButton>
        ) : undefined
      }
    />
  );

  if (sessionLoading) {
    return (
      <>
        {header}
        <div className="empty">正在加载...</div>
      </>
    );
  }

  // 未登录时由 AppLayout 统一显示登录引导，不会渲染到这里
  if (needsProject || pid === null) {
    return (
      <>
        {header}
        <EmptyState
          title="请先创建或选择一个项目"
          reason="选择项目后，就可以为已接入的仓库设计测试用例。"
        />
      </>
    );
  }

  const openScenario = (scenarioId: number) => navigate(`${DESIGN_PATH}/${scenarioId}`);
  const openById = (
    <Input.Search
      style={{ width: 210 }}
      size="small"
      aria-label="按编号打开场景"
      placeholder="按编号打开，如 42"
      enterButton={<Button autoInsertSpace={false}>打开</Button>}
      value={jumpInput}
      onChange={(event) => setJumpInput(event.target.value)}
      onSearch={handleJumpById}
    />
  );

  const renderScenario = () => {
    if (loadingScenario && !activeScenario) return <div className="empty">正在加载场景...</div>;
    if (scenarioError) {
      return (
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
          // 页面标题处已有「新建设计」或「返回案例列表」
          action={
            typeof routeScenarioId === 'number' ? (
              <ActionButton onClick={() => void loadScenario(routeScenarioId, pid)}>重试</ActionButton>
            ) : undefined
          }
        />
      );
    }
    if (!activeScenario) return null;
    // 未指定步骤时：已确认的场景进入验证，其余停留在审核
    const requested = searchParams.get('step');
    const step =
      requested === 'review' || requested === 'verify'
        ? requested
        : activeScenario.current.status === 'confirmed' && !activeScenario.stale
          ? 'verify'
          : 'review';
    return (
      <>
        <DesignSteps
          current={step}
          onSelect={{
            describe: isReadOnly ? undefined : () => redesign(activeScenario, { keepTarget: true }),
            review: () => goToStep('review'),
            verify: () => goToStep('verify'),
          }}
        />
        <ScenarioReviewPanel
          key={activeScenario.id}
          scenario={activeScenario}
          step={step}
          repoName={repoNameMap.get(activeScenario.repository_id)}
          activeRoot={activeScenarioRoot}
          refreshing={loadingScenario}
          siblings={findSiblingScenarios(recentList, activeScenario)}
          onRefresh={() => {
            if (typeof routeScenarioId === 'number') void loadScenario(routeScenarioId, pid);
          }}
          onUpdated={handleUpdated}
          onGoToStep={goToStep}
          onRedesign={(options) => redesign(activeScenario, options)}
          onOpenScenario={openScenario}
          onInspectSymbol={handleInspectSymbol}
        />
      </>
    );
  };

  const renderReadOnly = () => (
    <div className="ds-page">
      <LoginPrompt>当前为只读模式，可以查看已有设计案例和审核过程。</LoginPrompt>
      <section className="ds-field">
        <div className="ds-label">
          <h2 className="ds-heading">已有设计案例</h2>
          {openById}
        </div>
        {recentList.length > 0 ? (
          <ScenarioCaseList items={recentList} label="已有设计案例" onOpen={openScenario} />
        ) : (
          <EmptyState
            compact
            title="还没有可以展示的案例"
            reason="这里显示在本浏览器中打开过的设计。如果有案例链接或编号，可以直接打开。"
          />
        )}
      </section>
    </div>
  );

  const renderForm = () => {
    if (loadingRepos && repos.length === 0) {
      return <div className="empty">正在加载已接入仓库...</div>;
    }
    if (repos.length === 0) {
      return reposError ? null : (
        <EmptyState
          title="当前项目尚未接入任何 GitHub 仓库"
          reason="接入仓库并完成一次同步后，就可以开始设计用例。"
          action={
            <ActionButton variant="primary" onClick={() => navigate(repoSyncsPath(null))}>
              前往项目设置 → 仓库接入
            </ActionButton>
          }
        />
      );
    }
    return (
      <>
        <DesignSteps current="describe" />
        <ScenarioDesignForm
          repos={repos}
          recent={recentList}
          initialPrefill={prefill}
          onCreated={handleCreated}
        />
        <section className="ds-field" style={{ maxWidth: 860, marginTop: 36 }}>
          <div className="ds-label">
            <h2 className="ds-heading">最近的设计</h2>
            {openById}
          </div>
          {recentList.length > 0 ? (
            <ScenarioCaseList
              items={recentList}
              label="最近的设计"
              onOpen={openScenario}
              onRemove={(scenarioId) => setRecentList(removeRecentScenario(pid, scenarioId))}
            />
          ) : (
            <p className="ds-hint">在本浏览器中创建或打开过的场景会显示在这里。</p>
          )}
        </section>
      </>
    );
  };

  return (
    <>
      {header}

      {reposError ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={reposError.status === 403 ? '无权限访问' : '加载仓库失败'}
          description={reposError.message}
          action={<ActionButton onClick={() => void loadRepos(pid)}>重试</ActionButton>}
        />
      ) : null}

      {routeScenarioId !== null
        ? renderScenario()
        : isReadOnly
          ? renderReadOnly()
          : renderForm()}

      <SymbolDetailDrawer
        repoId={drawerRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
