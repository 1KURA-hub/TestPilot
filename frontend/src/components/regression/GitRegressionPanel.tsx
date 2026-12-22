import { Alert, Checkbox, Input, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DESIGN_PATH, TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import { SymbolDetailDrawer } from '../SymbolDetailDrawer';
import { ConclusionBanner, MetaList, TechDetails, type ConclusionMetric } from '../ui';
import { EXPANSION_REASON_TERMS, formatTechTerm } from '../../i18n/terms';
import {
  SUPPLEMENT_HINT,
  countCatalogTests,
  deriveImpactConclusion,
  describeExpansionReason,
  extractApiError,
  formatDateTime,
  formatShortSha,
  getTaskStatusMeta,
  isAbortError,
  isSha40,
  parseSelectedReason,
  type GitEntry,
  type GitImpact,
  type GitRegressionTask,
  type RepositoryView,
  type SyncProgress,
} from './gitRegressionUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

const panelCardStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 12,
  padding: 16,
};

const insetBoxStyle: React.CSSProperties = {
  background: 'var(--bg-inset)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 8,
  padding: '10px 12px',
};

/** 用例目录分页：接口单页上限 200；超过上限页数时视为「总数未知」，不展示推算值。 */
const CATALOG_PAGE_SIZE = 200;
const CATALOG_MAX_PAGES = 25;
/** 补选列表一次最多渲染的条数，其余通过搜索定位。 */
const EXTRA_RENDER_LIMIT = 100;

interface TestCatalog {
  repoId: number;
  root: string;
  commitSha: string;
  tests: GitEntry[];
  complete: boolean;
}

export interface GitRegressionPanelProps {
  initialRepoId?: number | null;
}

export function GitRegressionPanel({ initialRepoId = null }: GitRegressionPanelProps) {
  const navigate = useNavigate();
  const { session, isGuest, isReadOnly, needsProject, projectEpoch } = useSession();

  const pid = session?.project_id ?? null;

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [reposError, setReposError] = useState<{ status?: number; message: string } | null>(null);

  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [selectedRoot, setSelectedRoot] = useState<string>('');
  const [targetSha, setTargetSha] = useState<string>('');
  const [baselineMode, setBaselineMode] = useState<'auto' | 'custom' | string>('auto');
  const [customBaseline, setCustomBaseline] = useState<string>('');

  const [syncs, setSyncs] = useState<SyncProgress[]>([]);
  const [catalog, setCatalog] = useState<TestCatalog | null>(null);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);

  const [impact, setImpact] = useState<GitImpact | null>(null);
  // 发起分析时使用的参数（baseline 为 null 表示由服务端自动选择）
  const [analyzedQuery, setAnalyzedQuery] = useState<{
    commitSha: string;
    baseline: string | null;
  } | null>(null);
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [impactError, setImpactError] = useState<{ status?: number; message: string } | null>(null);

  const [extraTestIds, setExtraTestIds] = useState<string[]>([]);
  const [extraSearch, setExtraSearch] = useState('');

  const [tasks, setTasks] = useState<GitRegressionTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [tasksError, setTasksError] = useState<{ status?: number; message: string } | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<number, boolean>>({});
  const [refreshingTaskIds, setRefreshingTaskIds] = useState<Record<number, boolean>>({});

  const [triggering, setTriggering] = useState(false);
  const [triggerError, setTriggerError] = useState<{ status?: number; message: string } | null>(null);
  const [lastCreatedTaskId, setLastCreatedTaskId] = useState<number | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  // Separate sequence counters & abort controllers for strict multi-project / rapid-switch isolation
  const reposSeqRef = useRef(0);
  const snapSeqRef = useRef(0);
  const catalogSeqRef = useRef(0);
  const impactSeqRef = useRef(0);
  const tasksSeqRef = useRef(0);
  const taskDetailSeqRef = useRef<Map<number, number>>(new Map());

  const reposAbortRef = useRef<AbortController | null>(null);
  const snapAbortRef = useRef<AbortController | null>(null);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const impactAbortRef = useRef<AbortController | null>(null);
  const tasksAbortRef = useRef<AbortController | null>(null);
  const taskDetailAbortsRef = useRef<Map<number, AbortController>>(new Map());

  const cancelAll = useCallback(() => {
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
    snapAbortRef.current?.abort();
    snapAbortRef.current = null;
    catalogAbortRef.current?.abort();
    catalogAbortRef.current = null;
    impactAbortRef.current?.abort();
    impactAbortRef.current = null;
    tasksAbortRef.current?.abort();
    tasksAbortRef.current = null;
    for (const ctrl of taskDetailAbortsRef.current.values()) {
      ctrl.abort();
    }
    taskDetailAbortsRef.current.clear();
  }, []);

  const resetDownstream = useCallback(() => {
    impactSeqRef.current += 1;
    impactAbortRef.current?.abort();
    impactAbortRef.current = null;
    catalogSeqRef.current += 1;
    catalogAbortRef.current?.abort();
    catalogAbortRef.current = null;
    setCatalog(null);
    setImpact(null);
    setImpactError(null);
    setExtraTestIds([]);
    setExtraSearch('');
    setTriggerError(null);
    setLastCreatedTaskId(null);
    setDrawerOpen(false);
    setDrawerSid(null);
  }, []);

  const loadRepos = useCallback(
    async (projectId: number) => {
      const seq = ++reposSeqRef.current;
      reposAbortRef.current?.abort();
      const controller = new AbortController();
      reposAbortRef.current = controller;
      setLoadingRepos(true);
      setReposError(null);
      try {
        const { data, response } = await scopedClient.GET(
          '/api/v1/projects/{pid}/repositories',
          { params: { path: { pid: projectId } }, signal: controller.signal },
        );
        if (seq !== reposSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setRepos(data);
          setSelectedRepoId((prev) => {
            if (prev !== null && data.some((r) => r.id === prev)) return prev;
            if (initialRepoId !== null && data.some((r) => r.id === initialRepoId)) {
              return initialRepoId;
            }
            return data[0]?.id ?? null;
          });
        } else {
          setRepos([]);
          setSelectedRepoId(null);
          setReposError({
            status: response.status,
            message: await extractApiError(
              response,
              response.status === 403
                ? '无权限访问当前项目的仓库列表，请确认使用正式账号且具备项目权限。'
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
          setSelectedRepoId(null);
          setReposError({ message: '网络异常，无法加载已接入仓库' });
        }
      } finally {
        if (seq === reposSeqRef.current) setLoadingRepos(false);
      }
    },
    [initialRepoId],
  );

  // Full reset & abort whenever project/session/epoch changes
  useEffect(() => {
    reposSeqRef.current += 1;
    snapSeqRef.current += 1;
    catalogSeqRef.current += 1;
    impactSeqRef.current += 1;
    tasksSeqRef.current += 1;
    taskDetailSeqRef.current.clear();
    cancelAll();

    setRepos([]);
    setReposError(null);
    setSelectedRepoId(null);
    setSelectedRoot('');
    setTargetSha('');
    setBaselineMode('auto');
    setCustomBaseline('');
    setSyncs([]);
    setCatalog(null);
    setSnapshotsError(null);
    setImpact(null);
    setImpactError(null);
    setExtraTestIds([]);
    setExtraSearch('');
    setTasks([]);
    setTasksError(null);
    setExpandedTaskIds({});
    setRefreshingTaskIds({});
    setTriggerError(null);
    setLastCreatedTaskId(null);
    setDrawerOpen(false);
    setDrawerSid(null);

    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
  }, [pid, isGuest, projectEpoch, loadRepos, cancelAll]);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === selectedRepoId) ?? null,
    [repos, selectedRepoId],
  );

  // Ensure selectedRoot matches activeRepo.roots
  useEffect(() => {
    if (!activeRepo) {
      setSelectedRoot('');
      return;
    }
    setSelectedRoot((prev) =>
      prev && activeRepo.roots.some((r) => r.root === prev)
        ? prev
        : (activeRepo.roots[0]?.root ?? ''),
    );
  }, [activeRepo]);

  const loadTasks = useCallback(async (repoId: number) => {
    const seq = ++tasksSeqRef.current;
    tasksAbortRef.current?.abort();
    const controller = new AbortController();
    tasksAbortRef.current = controller;
    setLoadingTasks(true);
    setTasksError(null);
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/repositories/{rid}/regressions',
        { params: { path: { rid: repoId } }, signal: controller.signal },
      );
      if (seq !== tasksSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setTasks(data);
        setTasksError(null);
      } else {
        setTasks([]);
        setTasksError({
          status: response.status,
          message: await extractApiError(
            response,
            response.status === 403
              ? '无权限读取该仓库的回归任务历史。'
              : '加载受信 CI 回归任务记录失败，请重试。',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === tasksSeqRef.current) {
        setTasks([]);
        setTasksError({ message: '网络异常，无法加载回归任务历史' });
      }
    } finally {
      if (seq === tasksSeqRef.current) setLoadingTasks(false);
    }
  }, []);

  // Load tasks when repo changes
  useEffect(() => {
    tasksSeqRef.current += 1;
    tasksAbortRef.current?.abort();
    setTasks([]);
    setTasksError(null);
    setExpandedTaskIds({});
    setRefreshingTaskIds({});
    resetDownstream();
    if (selectedRepoId === null || isGuest || pid === null) return;
    void loadTasks(selectedRepoId);
  }, [selectedRepoId, isGuest, pid, loadTasks, resetDownstream]);

  // Load published/archived snapshots for selected repo + root
  const loadSnapshots = useCallback(async (repoId: number, root: string) => {
    const seq = ++snapSeqRef.current;
    snapAbortRef.current?.abort();
    const controller = new AbortController();
    snapAbortRef.current = controller;
    setLoadingSnapshots(true);
    setSnapshotsError(null);
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/repositories/{rid}/syncs',
        {
          params: { path: { rid: repoId }, query: { root, limit: 50 } },
          signal: controller.signal,
        },
      );
      if (seq !== snapSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setSyncs(data);
        const eligible = data.filter(
          (s) => s.status === 'published' || s.status === 'archived',
        );
        const preferred =
          eligible.find((s) => s.status === 'published') ?? eligible[0] ?? null;
        setTargetSha((prev) =>
          prev && eligible.some((s) => s.commit_sha === prev)
            ? prev
            : (preferred?.commit_sha ?? ''),
        );
      } else {
        setSyncs([]);
        setSnapshotsError(
          await extractApiError(response, '加载同步快照失败，请重试。'),
        );
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === snapSeqRef.current) {
        setSyncs([]);
        setSnapshotsError('网络异常，无法加载同步快照');
      }
    } finally {
      if (seq === snapSeqRef.current) setLoadingSnapshots(false);
    }
  }, []);

  useEffect(() => {
    snapSeqRef.current += 1;
    snapAbortRef.current?.abort();
    setSyncs([]);
    setTargetSha('');
    setBaselineMode('auto');
    setCustomBaseline('');
    setSnapshotsError(null);
    resetDownstream();
    if (selectedRepoId === null || !selectedRoot || isGuest || pid === null) return;
    void loadSnapshots(selectedRepoId, selectedRoot);
  }, [selectedRepoId, selectedRoot, isGuest, pid, loadSnapshots, resetDownstream]);

  // Load every test symbol of the analyzed commit: feeds both the real "共 N 条" total and
  // the conservative extra selection. `/knowledge?kind=test` covers the same set as a full
  // regression, whereas `/tests` leaves out tests the runner did not collect.
  const loadCatalog = useCallback(async (repoId: number, root: string, sha: string) => {
    const seq = ++catalogSeqRef.current;
    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    setCatalog(null);
    const tests: GitEntry[] = [];
    let complete = false;
    try {
      for (let page = 0; page < CATALOG_MAX_PAGES; page += 1) {
        const { data, response } = await scopedClient.GET(
          '/api/v1/repositories/{rid}/knowledge',
          {
            params: {
              path: { rid: repoId },
              query: {
                root,
                commit_sha: sha,
                kind: 'test',
                limit: CATALOG_PAGE_SIZE,
                offset: page * CATALOG_PAGE_SIZE,
              },
            },
            signal: controller.signal,
          },
        );
        if (seq !== catalogSeqRef.current || controller.signal.aborted) return;
        if (!response.ok || !data) break;
        tests.push(...data.symbols);
        if (data.symbols.length < CATALOG_PAGE_SIZE) {
          complete = true;
          break;
        }
      }
    } catch {
      // Non-fatal: the total stays unknown and only the loaded tests can be added.
    }
    if (seq !== catalogSeqRef.current || controller.signal.aborted) return;
    setCatalog({ repoId, root, commitSha: sha, tests, complete });
  }, []);

  const resolvedBaseline = useMemo<string | null>(() => {
    if (baselineMode === 'auto') return null;
    if (baselineMode === 'custom') {
      const trimmed = customBaseline.trim().toLowerCase();
      return trimmed || null;
    }
    return baselineMode;
  }, [baselineMode, customBaseline]);

  const baselineInvalid =
    baselineMode === 'custom' &&
    customBaseline.trim().length > 0 &&
    !isSha40(customBaseline);

  const eligibleSnapshots = useMemo(() => {
    const seen = new Set<string>();
    const out: SyncProgress[] = [];
    for (const s of syncs) {
      if ((s.status === 'published' || s.status === 'archived') && !seen.has(s.commit_sha)) {
        seen.add(s.commit_sha);
        out.push(s);
      }
    }
    return out;
  }, [syncs]);

  const baselineOptions = useMemo(
    () => eligibleSnapshots.filter((s) => s.commit_sha !== targetSha),
    [eligibleSnapshots, targetSha],
  );

  const analyzeImpact = useCallback(
    async (repoId: number, root: string, sha: string, baseline: string | null) => {
      const seq = ++impactSeqRef.current;
      impactAbortRef.current?.abort();
      const controller = new AbortController();
      impactAbortRef.current = controller;
      setLoadingImpact(true);
      setImpactError(null);
      setTriggerError(null);
      setLastCreatedTaskId(null);
      try {
        const { data, response } = await scopedClient.GET(
          '/api/v1/repositories/{rid}/impact',
          {
            params: {
              path: { rid: repoId },
              query: {
                root,
                commit_sha: sha,
                ...(baseline ? { baseline } : {}),
              },
            },
            signal: controller.signal,
          },
        );
        if (seq !== impactSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setImpact(data);
          setAnalyzedQuery({ commitSha: sha, baseline });
          setImpactError(null);
          // Prune manual extras already covered by newly computed impact
          const hitIds = new Set(data.tests.map((t) => t.test_id));
          setExtraTestIds((prev) => prev.filter((id) => !hitIds.has(id)));
          void loadCatalog(repoId, root, sha);
        } else {
          setImpact(null);
          setImpactError({
            status: response.status,
            message: await extractApiError(
              response,
              response.status === 409
                ? '目标提交尚未完成有效同步，请先在 CI 侧同步该提交快照。'
                : response.status === 403
                  ? '无权限查询该仓库的变更影响。'
                  : response.status === 404
                    ? '未找到对应仓库或测试根。'
                    : '分析变更影响失败，请检查参数后重试。',
            ),
          });
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        if (seq === impactSeqRef.current) {
          setImpact(null);
          setImpactError({ message: '网络异常，无法查询变更影响' });
        }
      } finally {
        if (seq === impactSeqRef.current) setLoadingImpact(false);
      }
    },
    [loadCatalog],
  );

  // Auto-analyze once targetSha is selected
  useEffect(() => {
    if (
      selectedRepoId === null ||
      !selectedRoot ||
      !targetSha ||
      !isSha40(targetSha) ||
      baselineInvalid ||
      isGuest ||
      pid === null
    ) {
      return;
    }
    void analyzeImpact(selectedRepoId, selectedRoot, targetSha, resolvedBaseline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepoId, selectedRoot, targetSha, isGuest, pid]);

  // 只使用与当前影响分析同一次请求（仓库 / 测试目录 / 提交）的用例目录，避免用旧总数计算比例。
  const activeCatalog =
    catalog &&
    catalog.repoId === selectedRepoId &&
    catalog.root === selectedRoot &&
    catalog.commitSha === targetSha
      ? catalog
      : null;

  // 结论只对发起分析时的目标版本与对比版本有效；任一改动后必须重新分析。
  const impactStale =
    impact !== null &&
    (analyzedQuery?.commitSha !== targetSha || analyzedQuery.baseline !== resolvedBaseline);

  const conclusion = useMemo(
    () =>
      impact
        ? deriveImpactConclusion(
            impact,
            activeCatalog?.complete ? countCatalogTests(impact, activeCatalog.tests) : null,
          )
        : null,
    [impact, activeCatalog],
  );

  const impactedTestIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of impact?.tests ?? []) set.add(t.test_id);
    return set;
  }, [impact]);

  const extraCandidates = useMemo(() => {
    const q = extraSearch.trim().toLowerCase();
    const seen = new Set<string>();
    return (activeCatalog?.tests ?? []).filter((entry) => {
      if (entry.kind !== 'test' || !entry.test_id) return false;
      // CI 已收集但没有对应实例的用例无法执行，不提供补选。
      if (entry.collected && (entry.instances ?? []).length === 0) return false;
      if (impactedTestIds.has(entry.test_id)) return false;
      if (seen.has(entry.test_id)) return false;
      seen.add(entry.test_id);
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.path.toLowerCase().includes(q)
      );
    });
  }, [activeCatalog, impactedTestIds, extraSearch]);

  const totalSelectedCount = (impact?.tests.length ?? 0) + extraTestIds.length;
  const conclusionMetrics: ConclusionMetric[] = [];
  if (impact && conclusion) {
    conclusionMetrics.push(
      {
        label: '变更文件',
        value: conclusion.changesKnown ? impact.changes.length : '—',
        hint: conclusion.changesKnown ? undefined : '未获取到变更记录',
      },
      {
        label: '待执行用例',
        value: totalSelectedCount,
        hint: extraTestIds.length > 0 ? `含手动补选 ${extraTestIds.length} 条` : undefined,
      },
    );
    if (conclusion.supplement !== 'hidden') {
      conclusionMetrics.push({
        label: '建议补测',
        value: conclusion.supplement === 'unknown' ? '—' : impact.candidates.length,
        hint: SUPPLEMENT_HINT[conclusion.supplement],
      });
    }
  }
  const canTriggerRegression =
    !isReadOnly &&
    selectedRepoId !== null &&
    Boolean(selectedRoot) &&
    Boolean(targetSha) &&
    !baselineInvalid &&
    !triggering &&
    !loadingImpact &&
    !impactStale &&
    (Boolean(impact?.full) || totalSelectedCount > 0);

  const handleTriggerRegression = async () => {
    if (selectedRepoId === null || !selectedRoot || !targetSha || !canTriggerRegression) {
      return;
    }
    setTriggering(true);
    setTriggerError(null);
    setLastCreatedTaskId(null);
    try {
      const { data, response } = await scopedClient.POST(
        '/api/v1/repositories/{rid}/regressions',
        {
          params: { path: { rid: selectedRepoId } },
          body: {
            root: selectedRoot,
            commit_sha: targetSha,
            baseline: resolvedBaseline,
            exact: false,
            extra: extraTestIds,
          },
        },
      );
      if (response.ok && data) {
        setLastCreatedTaskId(data.id);
        setTasks((prev) => [data, ...prev.filter((item) => item.id !== data.id)]);
        setExpandedTaskIds((prev) => ({ ...prev, [data.id]: true }));
        setExtraTestIds([]);
      } else {
        setTriggerError({
          status: response.status,
          message: await extractApiError(
            response,
            response.status === 409
              ? '当前选集为空或快照已失效，请重新同步并分析后再触发。'
              : response.status === 422
                ? '人工补选包含未知的 Git 测试身份，请刷新测试列表后重试。'
                : response.status === 403
                  ? '无权限为该仓库下发回归任务。'
                  : '下发受信 CI 回归任务失败，请稍后重试。',
          ),
        });
      }
    } catch (err) {
      if (!isAbortError(err)) {
        setTriggerError({ message: '网络异常，无法下发受信 CI 回归任务' });
      }
    } finally {
      setTriggering(false);
    }
  };

  const handleRefreshTask = async (taskId: number) => {
    if (selectedRepoId === null) return;
    const prevSeq = taskDetailSeqRef.current.get(taskId) ?? 0;
    const seq = prevSeq + 1;
    taskDetailSeqRef.current.set(taskId, seq);
    taskDetailAbortsRef.current.get(taskId)?.abort();
    const controller = new AbortController();
    taskDetailAbortsRef.current.set(taskId, controller);
    setRefreshingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/repositories/{rid}/regressions/{id}',
        {
          params: { path: { rid: selectedRepoId, id: taskId } },
          signal: controller.signal,
        },
      );
      if (
        taskDetailSeqRef.current.get(taskId) !== seq ||
        controller.signal.aborted
      ) {
        return;
      }
      if (response.ok && data) {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? data : t)));
      }
    } catch {
      // ignore abort/network blip on single-task refresh
    } finally {
      if (taskDetailSeqRef.current.get(taskId) === seq) {
        setRefreshingTaskIds((prev) => ({ ...prev, [taskId]: false }));
      }
    }
  };

  const toggleExtraTest = (testId: string, checked: boolean) => {
    setExtraTestIds((prev) =>
      checked
        ? prev.includes(testId)
          ? prev
          : [...prev, testId]
        : prev.filter((id) => id !== testId),
    );
  };

  if (!session) {
    return (
      <Alert
        type="info"
        showIcon
        message="请先登录正式账号以使用智能回归"
        description="浏览器仅通过 Cookie 会话提交回归选集并查看任务状态，绝不使用 CI 凭证。"
        action={
          <button
            type="button"
            className="btn primary sm"
            onClick={() => navigate('/settings')}
          >
            前往项目设置登录
          </button>
        }
      />
    );
  }

  if (isGuest) {
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <Alert
          type="info"
          showIcon
          message="免登录演示模式不支持外部仓库的智能回归"
          description="浏览器仅通过 Cookie 会话提交回归选集并查看任务状态，绝不使用 CI 凭证。请登录正式账号并接入 GitHub 仓库后使用 Git 变更影响分析与受信 CI 回归触发。"
          action={
            <button
              type="button"
              className="btn primary sm"
              onClick={() => navigate('/settings')}
            >
              前往项目设置登录
            </button>
          }
        />
      </div>
    );
  }

  if (needsProject || pid === null) {
    return <div className="empty">请先创建或选择一个项目</div>;
  }

  if (loadingRepos && repos.length === 0) {
    return <div className="empty">正在加载已接入仓库...</div>;
  }

  if (reposError) {
    return (
      <Alert
        type="error"
        showIcon
        message={reposError.status === 403 ? '无权限访问仓库' : '加载仓库列表失败'}
        description={reposError.message}
        action={
          <button
            type="button"
            className="btn sm"
            onClick={() => void loadRepos(pid)}
          >
            重试
          </button>
        }
      />
    );
  }

  if (repos.length === 0) {
    return (
      <div className="empty">
        <div className="mb">当前项目尚未接入任何 GitHub 仓库</div>
        <div className="sm muted mb">
          接入仓库并由 CI 同步工程符号快照后，可按 Git Diff 与依赖图精准选集并触发受信 CI 回归。
        </div>
        <button
          type="button"
          className="btn primary"
          onClick={() => navigate('/settings')}
        >
          前往项目设置 → 仓库接入
        </button>
      </div>
    );
  }

  const activeRootCfg = activeRepo?.roots.find((r) => r.root === selectedRoot) ?? null;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <Alert
        type="info"
        showIcon
        message="受信 CI 回归调度（平台不直接执行仓库代码）"
        description="基于不可变 Git 快照的反向依赖图计算受影响测试与推荐补测候选。下发任务后仅登记冻结选集并处于「等待 Runner」状态，由项目侧受信 CI 工作流使用专用凭证领取并回传原始结果。"
      />

      {/* Controls */}
      <div style={{ ...panelCardStyle, display: 'grid', gap: 12 }}>
        <div className="row wrap" style={{ gap: 10 }}>
          <select
            className="cx-select"
            aria-label="选择仓库"
            value={selectedRepoId ?? ''}
            onChange={(e) => {
              const next = e.target.value ? Number(e.target.value) : null;
              setSelectedRepoId(next);
            }}
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
              </option>
            ))}
          </select>

          <select
            className="cx-select"
            aria-label="选择测试根"
            value={selectedRoot}
            onChange={(e) => setSelectedRoot(e.target.value)}
            disabled={!activeRepo || activeRepo.roots.length === 0}
          >
            {(activeRepo?.roots ?? []).length === 0 ? (
              <option value="">无已识别测试根</option>
            ) : (
              activeRepo!.roots.map((r) => (
                <option key={r.root} value={r.root}>
                  {r.root}（{r.framework}）
                </option>
              ))
            )}
          </select>

          <select
            className="cx-select"
            aria-label="目标提交 SHA"
            value={targetSha}
            onChange={(e) => setTargetSha(e.target.value)}
            disabled={eligibleSnapshots.length === 0}
            style={{ minWidth: 210 }}
          >
            {eligibleSnapshots.length === 0 ? (
              <option value="">暂无已发布快照</option>
            ) : (
              eligibleSnapshots.map((s) => (
                <option key={`${s.commit_sha}-${s.run_number}`} value={s.commit_sha}>
                  {formatShortSha(s.commit_sha)} · {s.status === 'published' ? '最新' : '归档'} (#{s.run_number})
                </option>
              ))
            )}
          </select>

          <select
            className="cx-select"
            aria-label="对比基线 SHA"
            value={baselineMode}
            onChange={(e) => setBaselineMode(e.target.value)}
            disabled={!targetSha}
            style={{ minWidth: 190 }}
          >
            <option value="auto">基线：自动（快照自带）</option>
            {baselineOptions.map((s) => (
              <option key={s.commit_sha} value={s.commit_sha}>
                基线：{formatShortSha(s.commit_sha)} (#{s.run_number})
              </option>
            ))}
            <option value="custom">基线：手动输入 SHA…</option>
          </select>

          {baselineMode === 'custom' ? (
            <Input
              aria-label="自定义基线 SHA"
              placeholder="输入 40 位十六进制 SHA"
              value={customBaseline}
              onChange={(e) => setCustomBaseline(e.target.value)}
              status={baselineInvalid ? 'error' : undefined}
              style={{ width: 280, fontFamily: 'var(--font-mono)' }}
            />
          ) : null}

          <button
            type="button"
            className="btn"
            disabled={
              loadingImpact ||
              selectedRepoId === null ||
              !selectedRoot ||
              !targetSha ||
              baselineInvalid
            }
            onClick={() => {
              if (selectedRepoId !== null && selectedRoot && targetSha) {
                void analyzeImpact(
                  selectedRepoId,
                  selectedRoot,
                  targetSha,
                  resolvedBaseline,
                );
              }
            }}
          >
            <StudioIcon name="refresh" size={14} />
            {loadingImpact ? '分析中…' : '分析变更影响'}
          </button>

          {isReadOnly ? (
            <span className="sm muted">只读模式：登录后可提交 CI 回归任务</span>
          ) : (
            <button
              type="button"
              className="btn strong"
              disabled={!canTriggerRegression}
              onClick={() => void handleTriggerRegression()}
            >
              <StudioIcon name="play" size={14} />
              {triggering
                ? '下发中…'
                : `下发受信 CI 回归任务${totalSelectedCount > 0 && !impactStale ? `（${totalSelectedCount}）` : ''}`}
            </button>
          )}
        </div>

        {activeRootCfg && activeRootCfg.cleanup === 'unknown' ? (
          <div className="sm warn">
            提示：当前测试根 <code className="font-mono">{activeRootCfg.root}</code> 清理机制标记为未知，仅允许只读分析与人工审查，修复自动 PR 将被阻断。
          </div>
        ) : null}

        {baselineInvalid ? (
          <div className="sm bad">基线 SHA 格式无效，请输入 40 位小写十六进制字符。</div>
        ) : null}

        {snapshotsError ? (
          <Alert
            type="error"
            showIcon
            message="加载同步快照失败"
            description={snapshotsError}
            action={
              selectedRepoId !== null && selectedRoot ? (
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void loadSnapshots(selectedRepoId, selectedRoot)}
                >
                  重试
                </button>
              ) : undefined
            }
          />
        ) : null}

        {triggerError ? (
          <Alert
            type="error"
            showIcon
            message={
              triggerError.status === 409
                ? '无法下发回归任务'
                : triggerError.status === 422
                  ? '补选参数校验未通过'
                  : '下发受信 CI 回归任务失败'
            }
            description={triggerError.message}
          />
        ) : null}

        {lastCreatedTaskId !== null ? (
          <Alert
            type="success"
            showIcon
            message={`已登记受信 CI 回归任务 #${lastCreatedTaskId}（等待 Runner 领取）`}
            description="任务已在下方历史列表中展开，平台不会代跑仓库脚本；请在项目侧触发受信 CI 工作流执行并回报测试结果。"
          />
        ) : null}
      </div>

      {/* Empty snapshots state */}
      {!loadingSnapshots && eligibleSnapshots.length === 0 && !snapshotsError ? (
        <div className="empty">
          <div className="mb">
            当前测试根（{selectedRoot || '未选择'}）尚无已发布或已归档的 Git 同步快照
          </div>
          <div className="sm muted">
            请先在项目侧运行 CI 同步工作流上报快照与变更文件列表。
          </div>
        </div>
      ) : null}

      {/* Impact error state */}
      {impactError ? (
        <Alert
          type="error"
          showIcon
          message={impactError.status === 403 ? '无权限查询变更影响' : '变更影响分析失败'}
          description={impactError.message}
          action={
            selectedRepoId !== null && selectedRoot && targetSha ? (
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  void analyzeImpact(
                    selectedRepoId,
                    selectedRoot,
                    targetSha,
                    resolvedBaseline,
                  )
                }
              >
                重试
              </button>
            ) : undefined
          }
        />
      ) : null}

      {/* Impact Overview & Details */}
      {loadingImpact && (!impact || impactStale) ? (
        <div className="empty">正在基于 Git 快照与反向依赖图计算影响范围…</div>
      ) : impactStale ? (
        <div className="empty" data-testid="git-impact-stale">
          目标版本或对比版本已更改，请点击「分析变更影响」更新结论。
        </div>
      ) : impact && conclusion ? (
        <div style={{ display: 'grid', gap: 16 }}>
          <div data-testid="git-impact-conclusion" data-conclusion={conclusion.kind}>
            <ConclusionBanner
              key={`${impact.commit_sha}-${impact.baseline ?? ''}-${conclusion.kind}`}
              tone={
                conclusion.kind === 'precise'
                  ? 'positive'
                  : conclusion.kind === 'no_change'
                    ? 'neutral'
                    : 'warning'
              }
              headline={conclusion.headline}
              reason={conclusion.reason}
              metrics={conclusionMetrics}
              defaultDetailOpen
              detailContent={
                impact.reasons.length > 0 ? (
                  <ul
                    data-testid="git-impact-expansion-alert"
                    style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}
                  >
                    {impact.reasons.map((code) => {
                      const meta = describeExpansionReason(code);
                      return (
                        <li key={code}>
                          <b style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                            {meta.label}
                          </b>
                          <span>：{meta.detail}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : undefined
              }
            />
          </div>

          {conclusion.kind === 'precise' ? (
            <Alert
              type="info"
              showIcon
              data-testid="git-impact-partial-alert"
              message="当前为部分精准回归（不可当作全量回归成功）"
              description="仅选中受变更文件和共享依赖链影响的测试子集；即使该子集通过，也仅证明本次受影响范围无回归，不能替代默认分支常规全量回归。"
            />
          ) : null}

          <TechDetails>
            <MetaList
              dense
              columns={2}
              items={[
                {
                  label: '回归范围模式',
                  value: impact.full ? '保守全量（full = true）' : '按变更选择（full = false）',
                  mono: true,
                },
                {
                  label: '扩大原因',
                  value: impact.reasons
                    .map((code) => formatTechTerm(EXPANSION_REASON_TERMS, code))
                    .join('、'),
                  mono: true,
                },
                { label: '对比版本 SHA', value: impact.baseline ?? '无', mono: true },
                { label: '目标版本 SHA', value: impact.commit_sha, mono: true },
                { label: '测试目录', value: impact.root, mono: true },
                { label: '测试框架', value: impact.framework, mono: true },
              ]}
            />
          </TechDetails>

          {/* Changed files & unmapped candidates */}
          <div className="cols" style={{ gap: 16 }}>
            <section style={panelCardStyle}>
              <div className="head">
                <h2>
                  <StudioIcon name="code" size={17} />
                  变更文件（{conclusion.changesKnown ? impact.changes.length : '—'}）
                </h2>
              </div>
              {impact.changes.length === 0 ? (
                <div className="sm muted mt8">
                  {conclusion.kind === 'no_change'
                    ? '与对比版本相比没有代码变更。'
                    : '未获取到有效的代码变更记录，无法列出变更文件。'}
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
                  {impact.changes.map((path) => (
                    <div
                      key={path}
                      style={{
                        ...insetBoxStyle,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                      }}
                    >
                      <span className="font-mono sm" style={{ wordBreak: 'break-all' }}>
                        {path}
                      </span>
                      {impact.candidates.includes(path) ? (
                        <span className="pill warn">未映射</span>
                      ) : conclusion.kind === 'precise' ? (
                        <span className="pill ok">已映射</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {conclusion.supplement === 'hidden' ? null : (
              <section
                style={{ ...panelCardStyle, marginTop: 0 }}
                data-testid="git-impact-supplement"
              >
                <div className="head">
                  <h2>
                    <StudioIcon name="spark" size={17} />
                    推荐补测候选（
                    {conclusion.supplement === 'unknown' && impact.candidates.length === 0
                      ? '—'
                      : impact.candidates.length}
                    ）
                  </h2>
                </div>
                {impact.candidates.length === 0 ? (
                  <div className="sm muted mt8">
                    {conclusion.supplement === 'covered'
                      ? '所有变更文件均已映射到现有测试。'
                      : '暂时无法判断是否需要补测。'}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                    {impact.candidates.map((path) => (
                      <div
                        key={path}
                        style={{
                          ...insetBoxStyle,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="font-mono sm" style={{ wordBreak: 'break-all' }}>
                            {path}
                          </div>
                          <div className="sm muted">无现有测试依赖此文件，建议补充覆盖测试</div>
                        </div>
                        <button
                          type="button"
                          className="btn mini primary"
                          onClick={() =>
                            navigate(
                              `${DESIGN_PATH}?repoId=${selectedRepoId}&root=${encodeURIComponent(
                                selectedRoot,
                              )}&commitSha=${encodeURIComponent(
                                targetSha,
                              )}&change=${encodeURIComponent(path)}`,
                            )
                          }
                        >
                          去设计补测
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Selected impacted tests */}
          <section style={panelCardStyle}>
            <div className="head">
              <h2>
                <StudioIcon name="list" size={17} />
                {conclusion.kind === 'conservative_full' ? '待执行的全部测试' : '选中的受影响测试'}（
                {impact.tests.length}）
              </h2>
              <div className="meta font-mono">
                {impact.root} · {impact.framework}
              </div>
            </div>
            {impact.tests.length === 0 ? (
              <div className="empty">
                {conclusion.kind === 'conservative_full'
                  ? '当前版本未收录测试用例，请先同步测试代码快照。'
                  : conclusion.kind === 'no_change'
                    ? '没有代码变更，因此没有受影响的测试；如需验证，可在下方手动补选。'
                    : '当前变更未命中任何现有测试；如需验证，可在下方人工保守补选测试或设计新用例。'}
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                {impact.tests.map((test) => (
                  <div key={test.sid} style={insetBoxStyle}>
                    <div className="between wrap" style={{ gap: 8 }}>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <b style={{ color: 'var(--text-primary)' }}>{test.name}</b>
                        <span className="font-mono sm muted">
                          {test.path}:{test.line}
                        </span>
                        <span className="pill font-mono">
                          {test.instances.length} 实例
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn mini"
                        onClick={() => {
                          setDrawerSid(test.sid);
                          setDrawerOpen(true);
                        }}
                      >
                        <StudioIcon name="nodes" size={13} />
                        查看符号与依赖
                      </button>
                    </div>
                    <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                      {test.reasons.map((raw, idx) => {
                        const parsed = parseSelectedReason(raw);
                        return (
                          <Tooltip key={`${raw}-${idx}`} title={parsed.detail}>
                            <span className={parsed.cls}>
                              {parsed.label}
                              {parsed.kind === 'dependency' ||
                              parsed.kind === 'git' ||
                              parsed.kind === 'note'
                                ? `：${parsed.detail}`
                                : ''}
                            </span>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Conservative extra selection */}
          {!impact.full ? (
            <section style={panelCardStyle}>
              <div className="head">
                <h2>
                  <StudioIcon name="plus" size={17} />
                  人工保守补选（已追加 {extraTestIds.length} 条）
                </h2>
                <div className="meta">仅支持追加，不可取消已命中的受影响测试</div>
              </div>
              <div className="row wrap" style={{ gap: 8, marginTop: 10, marginBottom: 10 }}>
                <Input
                  placeholder="搜索未命中的测试名或路径…"
                  value={extraSearch}
                  onChange={(e) => setExtraSearch(e.target.value)}
                  style={{ maxWidth: 320 }}
                  allowClear
                />
                {extraTestIds.length > 0 ? (
                  <button
                    type="button"
                    className="btn mini"
                    onClick={() => setExtraTestIds([])}
                  >
                    清空补选
                  </button>
                ) : null}
              </div>
              {extraCandidates.length === 0 ? (
                <div className="sm muted">
                  {!activeCatalog
                    ? '正在加载可补选的测试…'
                    : !activeCatalog.complete
                      ? '已加载的用例中没有符合条件的测试'
                      : activeCatalog.tests.length === 0
                        ? '当前快照暂无其他可补选测试'
                        : '未找到符合筛选条件的额外未命中测试'}
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
                  {extraCandidates.slice(0, EXTRA_RENDER_LIMIT).map((entry) => {
                    const tid = entry.test_id!;
                    const checked = extraTestIds.includes(tid);
                    return (
                      <label
                        key={entry.sid}
                        style={{
                          ...insetBoxStyle,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '7px 10px',
                          cursor: 'pointer',
                        }}
                      >
                        <div className="row" style={{ gap: 8, minWidth: 0 }}>
                          <Checkbox
                            checked={checked}
                            disabled={isReadOnly}
                            onChange={(e) => toggleExtraTest(tid, e.target.checked)}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div className="sm" style={{ color: 'var(--text-primary)' }}>
                              {entry.name}
                            </div>
                            <div className="font-mono muted" style={{ fontSize: 11.5 }}>
                              {entry.path}:{entry.line}
                            </div>
                          </div>
                        </div>
                        <span className="pill font-mono">{(entry.instances ?? []).length} 实例</span>
                      </label>
                    );
                  })}
                </div>
              )}
              {extraCandidates.length > EXTRA_RENDER_LIMIT ? (
                <div className="sm muted mt8">
                  {activeCatalog?.complete ? `共 ${extraCandidates.length} 条，` : ''}仅列出前{' '}
                  {EXTRA_RENDER_LIMIT} 条，请用搜索缩小范围。
                </div>
              ) : null}
              {activeCatalog && !activeCatalog.complete ? (
                <div className="row wrap mt8" style={{ gap: 8 }} data-testid="git-catalog-partial">
                  <span className="sm warn">
                    用例列表未完整加载，当前只能从已加载的 {activeCatalog.tests.length} 条中补选。
                  </span>
                  <button
                    type="button"
                    className="btn mini"
                    onClick={() =>
                      void loadCatalog(
                        activeCatalog.repoId,
                        activeCatalog.root,
                        activeCatalog.commitSha,
                      )
                    }
                  >
                    重新加载
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {/* Trusted CI Regression Task History */}
      <section style={panelCardStyle}>
        <div className="head">
          <h2>
            <StudioIcon name="clock" size={17} />
            受信 CI 回归任务记录（{tasks.length}）
          </h2>
          <div className="meta">
            <button
              type="button"
              className="btn mini"
              disabled={loadingTasks || selectedRepoId === null}
              onClick={() => selectedRepoId !== null && void loadTasks(selectedRepoId)}
            >
              <StudioIcon name="refresh" size={13} />
              刷新任务列表
            </button>
          </div>
        </div>

        {tasksError ? (
          <Alert
            type="error"
            showIcon
            style={{ marginTop: 10 }}
            message="加载回归任务历史失败"
            description={tasksError.message}
            action={
              selectedRepoId !== null ? (
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void loadTasks(selectedRepoId)}
                >
                  重试
                </button>
              ) : undefined
            }
          />
        ) : loadingTasks && tasks.length === 0 ? (
          <div className="empty">正在加载回归任务记录…</div>
        ) : tasks.length === 0 ? (
          <div className="empty">暂无受信 CI 回归任务，确认影响分析后可点击上方按钮下发。</div>
        ) : (
          <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
            {tasks.map((task) => {
              const meta = getTaskStatusMeta(task);
              const expanded = Boolean(expandedTaskIds[task.id]);
              return (
                <div
                  key={task.id}
                  data-testid={`git-regression-task-${task.id}`}
                  style={insetBoxStyle}
                >
                  <div className="between wrap" style={{ gap: 8 }}>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <i className={`dot ${meta.dot}`} />
                      <b className="font-mono">Task #{task.id}</b>
                      <span className={meta.cls}>{meta.label}</span>
                      <span className={task.selection.full ? 'pill' : 'pill warn'}>
                        {task.selection.full ? '全量回归' : '部分回归（非全量）'}
                      </span>
                      <span className="pill font-mono">{task.selection.root}</span>
                      <span className="pill font-mono">{task.selection.framework}</span>
                      <span className="font-mono sm muted">
                        {formatShortSha(task.selection.commit_sha)}
                      </span>
                      <span className="sm muted">
                        共 {task.selection.tests.length} 条测试
                      </span>
                    </div>

                    <div className="row wrap" style={{ gap: 8 }}>
                      {task.group_id !== null ? (
                        <button
                          type="button"
                          className="btn mini strong"
                          onClick={() => navigate(`${TASKS_PATH}/${task.group_id}`)}
                        >
                          <StudioIcon name="layers" size={13} />
                          查看测试任务与原始结果 (#{task.group_id})
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn mini"
                        disabled={Boolean(refreshingTaskIds[task.id])}
                        onClick={() => void handleRefreshTask(task.id)}
                      >
                        <StudioIcon name="refresh" size={12} />
                        刷新状态
                      </button>
                      <button
                        type="button"
                        className="btn mini"
                        onClick={() =>
                          setExpandedTaskIds((prev) => ({
                            ...prev,
                            [task.id]: !prev[task.id],
                          }))
                        }
                      >
                        {expanded ? '收起冻结选集' : '查看冻结选集'}
                      </button>
                    </div>
                  </div>

                  <div className="sm sub" style={{ marginTop: 6 }}>
                    {meta.detail}
                    {task.expires_at ? (
                      <span className="mono muted" style={{ marginLeft: 10 }}>
                        租约截止：{formatDateTime(task.expires_at)}
                      </span>
                    ) : null}
                  </div>

                  {expanded ? (
                    <div
                      style={{
                        marginTop: 10,
                        paddingTop: 10,
                        borderTop: '1px solid var(--border-subtle)',
                        display: 'grid',
                        gap: 8,
                      }}
                    >
                      {task.selection.reasons.length > 0 ? (
                        <div className="row wrap" style={{ gap: 6 }}>
                          <span className="sm muted">
                            {task.selection.full ? '扩大原因：' : '选取方式：'}
                          </span>
                          {task.selection.reasons.map((code) => (
                            <span key={code} className={describeExpansionReason(code).cls}>
                              {describeExpansionReason(code).label}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {task.selection.changes.length > 0 ? (
                        <div className="row wrap" style={{ gap: 6 }}>
                          <span className="sm muted">变更文件：</span>
                          {task.selection.changes.map((c) => (
                            <span key={c} className="pill font-mono">
                              {c}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div style={{ display: 'grid', gap: 6 }}>
                        {task.selection.tests.map((t) => (
                          <div
                            key={t.sid}
                            className="between wrap"
                            style={{
                              gap: 8,
                              padding: '6px 8px',
                              borderRadius: 6,
                              background: 'var(--bg-card)',
                              border: '1px solid var(--border-subtle)',
                            }}
                          >
                            <div className="row wrap" style={{ gap: 8 }}>
                              <span className="sm" style={{ color: 'var(--text-primary)' }}>
                                {t.name}
                              </span>
                              <span className="font-mono muted" style={{ fontSize: 11.5 }}>
                                {t.path}:{t.line}
                              </span>
                              {t.reasons.map((raw, idx) => {
                                const parsed = parseSelectedReason(raw);
                                return (
                                  <span key={`${raw}-${idx}`} className={parsed.cls}>
                                    {parsed.label}
                                  </span>
                                );
                              })}
                            </div>
                            <span className="font-mono muted" style={{ fontSize: 11.5 }}>
                              {t.instances.length} 实例
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <SymbolDetailDrawer
        repoId={selectedRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
