import { App } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { isAbortError } from '../../api/requestErrors';
import { useSession } from '../../contexts/SessionContext';
import {
  countCatalogTests,
  deriveImpactConclusion,
  describeRegressionError,
  hasUsableBaseline,
  isManualOnly,
  isManualTask,
  isSha40,
  type GitEntry,
  type GitImpact,
  type GitRegressionTask,
  type ImpactConclusion,
  type RepositoryView,
  type SyncProgress,
} from './gitRegressionUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

/** 用例目录分页：接口单页上限 200；超过上限页数时视为「总数未知」，不展示推算值。 */
const CATALOG_PAGE_SIZE = 200;
const CATALOG_MAX_PAGES = 25;

export interface LoadError {
  status?: number;
  message: string;
}

export interface TestCatalog {
  tests: GitEntry[];
  /** 是否已读取全部用例；为 false 时不能给出总数 */
  complete: boolean;
}

/** 一次分析的结果，与发起时的版本选择绑定 */
export interface Analysis {
  impact: GitImpact;
  target: string;
  /** null 表示由服务端自动选择 */
  baseline: string | null;
  /** 来自历史任务时为任务编号；历史分析按当时保存的内容展示，不重新计算 */
  taskId: number | null;
}

type Loaded<T> = { data: T; error: null } | { data: null; error: LoadError };

/** 请求被中止时返回 null，调用方直接放弃后续处理。 */
async function load<T>(
  signal: AbortSignal,
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
  fallback: string,
): Promise<Loaded<T> | null> {
  try {
    const { data, error, response } = await call;
    if (signal.aborted) return null;
    if (response.ok && data !== undefined) return { data, error: null };
    return {
      data: null,
      error: { status: response.status, message: describeRegressionError(error, fallback) },
    };
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return null;
    return { data: null, error: { message: '网络异常，请稍后重试。' } };
  }
}

/** 每次开始新一轮加载时中止上一轮，卸载时一并中止。 */
function useAbortScope() {
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => ref.current?.abort(), []);
  return useCallback(() => {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  }, []);
}

export function isSelectableSync(sync: SyncProgress): boolean {
  return sync.status === 'published' || sync.status === 'archived';
}

/** 最近一次真正比较过代码变更，并且测试目录仍在仓库配置中的历史任务 */
function findComparedTask(
  repo: RepositoryView,
  history: readonly GitRegressionTask[],
): GitRegressionTask | null {
  return (
    history.find(
      (item) =>
        hasUsableBaseline(item) && repo.roots.some((root) => root.root === item.selection.root),
    ) ?? null
  );
}

/** 切换项目或账号时由上层更换 key 重新挂载，这里不处理跨项目的状态清理。 */
export function useRegression(initialRepoId: number | null) {
  const { session, isReadOnly } = useSession();
  const { message } = App.useApp();
  const pid = session?.project_id ?? null;

  const [repos, setRepos] = useState<RepositoryView[] | null>(null);
  const [reposError, setReposError] = useState<LoadError | null>(null);
  const [repoId, setRepoId] = useState<number | null>(null);
  const [root, setRoot] = useState('');

  const [syncs, setSyncs] = useState<SyncProgress[] | null>(null);
  const [syncsError, setSyncsError] = useState<LoadError | null>(null);
  const [target, setTarget] = useState('');
  const [baselineMode, setBaselineMode] = useState('auto');
  const [customBaseline, setCustomBaseline] = useState('');

  const [storedAnalysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<LoadError | null>(null);
  const [catalog, setCatalog] = useState<TestCatalog | null>(null);
  const [extraIds, setExtraIds] = useState<string[]>([]);

  const [tasks, setTasks] = useState<GitRegressionTask[] | null>(null);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [tasksError, setTasksError] = useState<LoadError | null>(null);
  const [refreshingTaskId, setRefreshingTaskId] = useState<number | null>(null);

  /** 有未完成提交的仓库；切换仓库后再回来时仍不能重复提交 */
  const [submittingRepos, setSubmittingRepos] = useState<number[]>([]);
  const [submitError, setSubmitError] = useState<LoadError | null>(null);
  const [createdTaskId, setCreatedTaskId] = useState<number | null>(null);

  const startRepos = useAbortScope();
  const startTasks = useAbortScope();
  const startSyncs = useAbortScope();
  const startAnalysis = useAbortScope();
  const startCatalog = useAbortScope();
  const startRefresh = useAbortScope();

  const loadCatalog = useCallback(
    async (rid: number, rootName: string, sha: string) => {
      const signal = startCatalog();
      setCatalog(null);
      const tests: GitEntry[] = [];
      let complete = false;
      // /knowledge?kind=test 与全量回归的口径一致；/tests 不包含 CI 没有收集到的用例。
      for (let page = 0; page < CATALOG_MAX_PAGES && !complete; page += 1) {
        const result = await load(
          signal,
          scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
            params: {
              path: { rid },
              query: {
                root: rootName,
                commit_sha: sha,
                kind: 'test',
                limit: CATALOG_PAGE_SIZE,
                offset: page * CATALOG_PAGE_SIZE,
              },
            },
            signal,
          }),
          '',
        );
        if (!result) return;
        // 加载失败不影响结论，只是不能给出总数，也只能从已加载的用例中补选
        if (result.error) break;
        tests.push(...result.data.symbols);
        complete = result.data.symbols.length < CATALOG_PAGE_SIZE;
      }
      setCatalog({ tests, complete });
    },
    [startCatalog],
  );

  /** 清空当前分析，并中止与它有关的请求 */
  const resetAnalysis = useCallback(() => {
    startAnalysis();
    startCatalog();
    setAnalysis(null);
    setAnalyzing(false);
    setAnalysisError(null);
    setCatalog(null);
    setExtraIds([]);
    setSubmitError(null);
    setCreatedTaskId(null);
  }, [startAnalysis, startCatalog]);

  const analyze = useCallback(
    async (rid: number, rootName: string, sha: string, baseline: string | null) => {
      const signal = startAnalysis();
      setAnalyzing(true);
      setAnalysisError(null);
      setSubmitError(null);
      setCreatedTaskId(null);
      const result = await load(
        signal,
        scopedClient.GET('/api/v1/repositories/{rid}/impact', {
          params: {
            path: { rid },
            query: { root: rootName, commit_sha: sha, ...(baseline ? { baseline } : {}) },
          },
          signal,
        }),
        '分析代码变更失败，请稍后重试。',
      );
      if (!result) return;
      setAnalyzing(false);
      if (result.error) {
        setAnalysis(null);
        setAnalysisError(result.error);
        return;
      }
      const impact = result.data;
      const recommended = new Set(impact.tests.map((test) => test.test_id));
      setExtraIds((prev) => prev.filter((id) => !recommended.has(id)));
      setAnalysis({ impact, target: sha, baseline, taskId: null });
      void loadCatalog(rid, rootName, sha);
    },
    [startAnalysis, loadCatalog],
  );

  /** 按任务保存的内容展示当时的分析。旧版本重新计算会因为依赖关系过期而变成全量，不能代替它。 */
  const showTask = useCallback(
    (rid: number, task: GitRegressionTask) => {
      const { selection } = task;
      resetAnalysis();
      setTarget(selection.commit_sha);
      setBaselineMode(selection.baseline ?? 'auto');
      setCustomBaseline('');
      setAnalysis({
        impact: selection,
        target: selection.commit_sha,
        baseline: selection.baseline,
        taskId: task.id,
      });
      void loadCatalog(rid, selection.root, selection.commit_sha);
    },
    [resetAnalysis, loadCatalog],
  );

  const loadSyncs = useCallback(
    async (rid: number, rootName: string): Promise<Loaded<SyncProgress[]> | null> => {
      const signal = startSyncs();
      setSyncsError(null);
      const result = await load(
        signal,
        scopedClient.GET('/api/v1/repositories/{rid}/syncs', {
          params: { path: { rid }, query: { root: rootName, limit: 50 } },
          signal,
        }),
        '加载版本列表失败，请稍后重试。',
      );
      if (!result) return null;
      setSyncs(result.data ?? []);
      setSyncsError(result.error);
      return result;
    },
    [startSyncs],
  );

  /** 打开一个测试目录：指定了历史任务时展示它，否则分析最新版本 */
  const openRoot = useCallback(
    async (rid: number, rootName: string, task: GitRegressionTask | null) => {
      startSyncs();
      resetAnalysis();
      setRoot(rootName);
      setSyncs(null);
      setSyncsError(null);
      setTarget('');
      setBaselineMode('auto');
      setCustomBaseline('');
      if (task) showTask(rid, task);
      if (!rootName) {
        setSyncs([]);
        return;
      }
      const result = await loadSyncs(rid, rootName);
      if (!result || task || result.error) return;
      const selectable = result.data.filter(isSelectableSync);
      const latest = selectable.find((item) => item.status === 'published') ?? selectable[0];
      if (!latest) return;
      setTarget(latest.commit_sha);
      void analyze(rid, rootName, latest.commit_sha, null);
    },
    [startSyncs, resetAnalysis, showTask, loadSyncs, analyze],
  );

  const loadTasks = useCallback(
    async (rid: number): Promise<GitRegressionTask[] | null> => {
      const signal = startTasks();
      setLoadingTasks(true);
      setTasksError(null);
      const result = await load(
        signal,
        scopedClient.GET('/api/v1/repositories/{rid}/regressions', {
          params: { path: { rid } },
          signal,
        }),
        '加载历史回归任务失败，请稍后重试。',
      );
      if (!result) return null;
      setLoadingTasks(false);
      setTasksError(result.error);
      const latest = result.data;
      // 刷新失败时保留已有的列表；请求期间新提交的任务可能不在返回结果中，也要保留
      setTasks((prev) =>
        latest
          ? [...(prev ?? []).filter((item) => item.id > (latest[0]?.id ?? 0)), ...latest]
          : (prev ?? []),
      );
      return latest ?? [];
    },
    [startTasks],
  );

  const openRepo = useCallback(
    async (repo: RepositoryView) => {
      startSyncs();
      startRefresh();
      resetAnalysis();
      setRefreshingTaskId(null);
      setTasks(null);
      setRepoId(repo.id);
      setRoot('');
      setSyncs(null);
      const loading = loadTasks(repo.id);
      let task: GitRegressionTask | null = null;
      if (isReadOnly) {
        // 只读访客不能提交，优先看一次真正比较过代码变更的历史分析
        const history = await loading;
        if (!history) return;
        task = findComparedTask(repo, history);
      }
      void openRoot(repo.id, task?.selection.root ?? repo.roots[0]?.root ?? '', task);
    },
    [isReadOnly, startSyncs, startRefresh, resetAnalysis, loadTasks, openRoot],
  );

  const loadRepos = useCallback(async () => {
    if (pid === null) return;
    const signal = startRepos();
    setRepos(null);
    setReposError(null);
    const result = await load(
      signal,
      scopedClient.GET('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid } },
        signal,
      }),
      '加载仓库列表失败，请稍后重试。',
    );
    if (!result) return;
    const list = result.data ?? [];
    const requested = list.find((item) => item.id === initialRepoId);
    let first = requested ?? list[0];
    if (isReadOnly && !requested && list.length > 1) {
      // 只读访客没有指定仓库时，打开第一个有可用历史分析的仓库；都没有时仍打开第一个
      for (const item of list) {
        const history = await load(
          signal,
          scopedClient.GET('/api/v1/repositories/{rid}/regressions', {
            params: { path: { rid: item.id } },
            signal,
          }),
          '',
        );
        if (!history) return;
        if (history.data && findComparedTask(item, history.data)) {
          first = item;
          break;
        }
      }
    }
    setRepos(list);
    setReposError(result.error);
    if (first) void openRepo(first);
  }, [pid, initialRepoId, isReadOnly, startRepos, openRepo]);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const repo = useMemo(() => repos?.find((item) => item.id === repoId) ?? null, [repos, repoId]);

  // 仓库 CI 领取任务时会重新确认用例范围，刷新任务后以最新内容为准
  const analysis = useMemo<Analysis | null>(() => {
    const task = tasks?.find((item) => item.id === storedAnalysis?.taskId);
    return storedAnalysis && task ? { ...storedAnalysis, impact: task.selection } : storedAnalysis;
  }, [storedAnalysis, tasks]);

  // 手动输入未完成时视为无效，不能悄悄按「自动选择」分析
  const customSha = customBaseline.trim().toLowerCase();
  const baselineValid = baselineMode !== 'custom' || isSha40(customSha);
  const baseline = baselineMode === 'auto' ? null : baselineMode === 'custom' ? customSha : baselineMode;

  /** 结论只对发起分析时的版本有效，改动后必须重新分析 */
  const outdated =
    analysis !== null &&
    (!baselineValid || analysis.target !== target || analysis.baseline !== baseline);

  const conclusion = useMemo<ImpactConclusion | null>(() => {
    if (!analysis) return null;
    const { impact } = analysis;
    return deriveImpactConclusion(
      { ...impact, tests: impact.tests.filter((test) => !isManualOnly(test)) },
      catalog?.complete ? countCatalogTests(impact, catalog.tests) : null,
    );
  }, [analysis, catalog]);

  const reanalyze = () => {
    if (repoId === null || !root || !target || !baselineValid) return;
    void analyze(repoId, root, target, baseline);
  };

  const selectTarget = (sha: string) => {
    if (repoId === null) return;
    // 补选的用例属于原来的版本
    setExtraIds([]);
    setTarget(sha);
    const nextMode = baselineMode === sha ? 'auto' : baselineMode;
    setBaselineMode(nextMode);
    if (nextMode === 'custom' && !baselineValid) return;
    void analyze(repoId, root, sha, nextMode === 'auto' ? null : nextMode === 'custom' ? customSha : nextMode);
  };

  const selectBaseline = (mode: string) => {
    setBaselineMode(mode);
    // 手动输入时等用户填完再点「重新分析」
    if (mode === 'custom' || repoId === null || !target) return;
    void analyze(repoId, root, target, mode === 'auto' ? null : mode);
  };

  const showLatest = () => {
    if (!repo) return;
    // 历史任务的测试目录可能已从仓库配置中移除，此时回到现有的目录
    const current = repo.roots.some((item) => item.root === root) ? root : (repo.roots[0]?.root ?? '');
    void openRoot(repo.id, current, null);
  };

  const viewTask = (task: GitRegressionTask) => {
    if (repoId === null || isManualTask(task)) return;
    // 版本列表还没返回时需要重新打开，否则返回后会切回最新版本
    if (task.selection.root === root && syncs !== null) showTask(repoId, task);
    else void openRoot(repoId, task.selection.root, task);
  };

  const selectRoot = (rootName: string) => {
    if (repoId === null) return;
    const task = isReadOnly
      ? tasks?.find((item) => hasUsableBaseline(item) && item.selection.root === rootName)
      : undefined;
    void openRoot(repoId, rootName, task ?? null);
  };

  const selectRepo = (id: number) => {
    const next = repos?.find((item) => item.id === id);
    if (next) void openRepo(next);
  };

  const refreshTask = async (id: number) => {
    if (repoId === null) return;
    const signal = startRefresh();
    setRefreshingTaskId(id);
    const result = await load(
      signal,
      scopedClient.GET('/api/v1/repositories/{rid}/regressions/{id}', {
        params: { path: { rid: repoId, id } },
        signal,
      }),
      '刷新任务状态失败，请稍后重试。',
    );
    if (!result) return;
    setRefreshingTaskId(null);
    setTasksError(result.error);
    if (result.data) {
      const next = result.data;
      setTasks((prev) => prev?.map((item) => (item.id === id ? next : item)) ?? null);
    }
  };

  // 提交返回时页面可能已经切换，需要与当时的位置比较；离开页面后为 null
  const view = useRef<{ repoId: number | null; key: string } | null>(null);
  view.current = { repoId, key: `${repoId}|${root}|${target}` };
  useEffect(
    () => () => {
      view.current = null;
    },
    [],
  );

  const submitting = repoId !== null && submittingRepos.includes(repoId);
  const submitCount = analysis ? analysis.impact.tests.length + extraIds.length : 0;
  const canSubmit =
    !isReadOnly &&
    analysis !== null &&
    analysis.taskId === null &&
    !outdated &&
    !analyzing &&
    !submitting &&
    submitCount > 0;

  const submit = async () => {
    if (!canSubmit || !repo) return;
    const { id: rid, full_name: name } = repo;
    const key = view.current?.key;
    const sent = extraIds;
    setSubmittingRepos((prev) => [...prev, rid]);
    setSubmitError(null);
    setCreatedTaskId(null);
    const result = await load(
      // 写请求发出后不取消，结果也不能丢弃
      new AbortController().signal,
      scopedClient.POST('/api/v1/repositories/{rid}/regressions', {
        params: { path: { rid } },
        body: { root, commit_sha: target, baseline, exact: false, extra: sent },
      }),
      '提交回归任务失败，请稍后重试。',
    );
    if (!result) return;
    setSubmittingRepos((prev) => prev.filter((item) => item !== rid));
    if (view.current?.repoId !== rid) {
      // 已切换到其他仓库或离开页面，不写进当前页面，只说明结果
      if (result.error) void message.error(`${name} 的回归任务提交失败：${result.error.message}`);
      else void message.success(`${name} 的回归任务 #${result.data.id} 已提交`);
      return;
    }
    if (result.error) {
      setSubmitError(result.error);
      return;
    }
    const created = result.data;
    setCreatedTaskId(created.id);
    setTasks((prev) => [created, ...(prev ?? []).filter((item) => item.id !== created.id)]);
    // 提交期间新勾选的用例不在这次任务里，要保留
    if (view.current.key === key) setExtraIds((prev) => prev.filter((id) => !sent.includes(id)));
  };

  const toggleExtra = (id: string, checked: boolean) =>
    setExtraIds((prev) => (checked ? [...prev.filter((x) => x !== id), id] : prev.filter((x) => x !== id)));

  return {
    isReadOnly,
    pid,
    repos,
    reposError,
    reloadRepos: loadRepos,
    repo,
    selectRepo,
    root,
    selectRoot,
    syncs,
    syncsError,
    reloadSyncs: () => {
      if (repoId !== null && root) void loadSyncs(repoId, root);
    },
    target,
    selectTarget,
    baselineMode,
    selectBaseline,
    customBaseline,
    setCustomBaseline,
    baselineValid,
    analysis,
    analyzing,
    analysisError,
    outdated,
    conclusion,
    reanalyze,
    showLatest,
    catalog,
    reloadCatalog: () => {
      if (repoId !== null && analysis) void loadCatalog(repoId, root, analysis.target);
    },
    extraIds,
    toggleExtra,
    clearExtras: () => setExtraIds([]),
    submitCount,
    canSubmit,
    submitting,
    submit,
    submitError,
    createdTaskId,
    tasks,
    loadingTasks,
    tasksError,
    reloadTasks: () => {
      if (repoId !== null) void loadTasks(repoId);
    },
    refreshingTaskId,
    refreshTask,
    viewTask,
  };
}

export type Regression = ReturnType<typeof useRegression>;
