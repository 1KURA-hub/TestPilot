import { App as AntdApp, Button, Checkbox } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient, createApiClient, type ApiSchemas } from '../api/client';
import { AnalysisPanel } from '../components/AnalysisPanel';
import { ChaosLabBar } from '../components/ChaosLabBar';
import { FlakyPanel } from '../components/FlakyPanel';
import { HealDiffList } from '../components/HealDiffList';
import { ResultDetailDrawer } from '../components/ResultDetailDrawer';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';
import { useRunEvents, type RunEventItem } from '../hooks/useRunEvents';

type Case = ApiSchemas['Case'];
type Run = ApiSchemas['Run'];
type Result = ApiSchemas['Result-Output'];
type Heal = ApiSchemas['Heal'];
type Analysis = ApiSchemas['Analysis'];
type EnvView = ApiSchemas['EnvView'];

function formatRunTrigger(run: Pick<Run, 'trigger' | 'ci'>): string {
  if (run.trigger === 'regression') return '精准回归';
  if (run.trigger === 'eval') return '自动评测';
  if (run.trigger === 'schedule') return '定时任务';
  if (run.trigger === 'ci') return run.ci ? 'CI 上报' : 'CI 触发套件';
  return '手动运行';
}

function formatTriageLabel(category: NonNullable<Result['triage']>['category']): string {
  switch (category) {
    case 'flaky':
      return '重试通过';
    case 'code_bug':
      return '代码缺陷';
    case 'env_timeout':
      return '环境超时';
    case 'script_outdated':
      return '脚本过时';
    case 'unexpected':
      return '非预期失败';
    case 'skipped':
      return '跳过';
    case 'passed':
      return '首次通过';
    default:
      return '待排查';
  }
}

const optionalApiClient = createApiClient({ silentStatuses: [404] });

function statusTone(status: Result['status']): string {
  if (status === 'failed' || status === 'error') return 'bad';
  if (status === 'healed') return 'accent';
  if (status === 'skipped') return 'muted';
  return 'ok';
}

function statusLabel(status: Result['status']): string {
  if (status === 'failed') return '失败';
  if (status === 'error') return '出错';
  if (status === 'healed') return '自愈';
  if (status === 'skipped') return '跳过';
  return '通过';
}

function formatTimeShort(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function classifyLog(item: RunEventItem): { label: string; cls: string } {
  if (
    item.data.level === 'error' ||
    item.data.status === 'failed' ||
    item.data.status === 'error' ||
    /->\s*5\d{2}\b/.test(item.data.msg)
  ) {
    return { label: 'FAIL', cls: 'bad' };
  }
  if (
    item.event === 'heal_attempt' ||
    item.event === 'heal_result' ||
    item.data.status === 'healed' ||
    item.data.level === 'warn'
  ) {
    return { label: 'HEAL', cls: 'accent' };
  }
  if (
    ((item.event === 'case_finished' || item.event === 'run_finished') &&
      item.data.status === 'passed') ||
    (item.event === 'step_log' && /->\s*2\d{2}\b/.test(item.data.msg))
  ) {
    return { label: 'PASS', cls: 'ok' };
  }
  return { label: 'INFO', cls: 'muted' };
}

export function RunsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { message, notification } = AntdApp.useApp();
  const {
    session,
    isGuest,
    projectEpoch,
    loading: sessionLoading,
    creating,
    createGuestSession,
    refreshSession,
  } = useSession();

  const [cases, setCases] = useState<Case[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [envs, setEnvs] = useState<EnvView[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<number | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [heals, setHeals] = useState<Heal[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [tab, setTab] = useState<'history' | 'heals' | 'analysis' | 'flaky'>('history');

  const [selectedCaseIds, setSelectedCaseIds] = useState<number[]>([]);
  const [activeRunId, setActiveRunId] = useState<number | null>(null);
  const [selectedResultId, setSelectedResultId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectorOpen, setSelectorOpen] = useState(false);

  const [loadingResults, setLoadingResults] = useState(false);
  const [loadingHeals, setLoadingHeals] = useState(false);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [starting, setStarting] = useState(false);
  const [useDatasets, setUseDatasets] = useState(false);
  const [healEnabled, setHealEnabled] = useState(true);

  const initialCaseSelectDoneRef = useRef(false);
  const initialRunSelectDoneRef = useRef(false);
  const resultsSeqRef = useRef(0);
  const healsSeqRef = useRef(0);
  const analysisSeqRef = useRef(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  const pid = session?.project_id ?? null;

  const runnableCases = useMemo(() => cases.filter((c) => c.status === 'active'), [cases]);
  const runnableIds = useMemo(() => runnableCases.map((c) => c.id), [runnableCases]);

  const loadCases = useCallback(async (projectId: number) => {
    const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/cases', {
      params: { path: { pid: projectId } },
    });
    if (response.ok && data) {
      setCases(data);
      if (!initialCaseSelectDoneRef.current) {
        initialCaseSelectDoneRef.current = true;
        setSelectedCaseIds(data.filter((c) => c.status === 'active').map((c) => c.id));
      }
    }
  }, []);

  const loadRuns = useCallback(async (projectId: number) => {
    const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/runs', {
      params: { path: { pid: projectId } },
    });
    if (response.ok && data) {
      setRuns(data);
      if (!initialRunSelectDoneRef.current && data.length > 0) {
        initialRunSelectDoneRef.current = true;
        setActiveRunId((prev) => (prev === null ? data[0].id : prev));
      }
    }
  }, []);

  const loadResults = useCallback(async (runId: number) => {
    const seq = ++resultsSeqRef.current;
    setLoadingResults(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/runs/{id}/results', {
        params: { path: { id: runId } },
      });
      if (seq === resultsSeqRef.current && response.ok && data) setResults(data);
    } finally {
      if (seq === resultsSeqRef.current) setLoadingResults(false);
    }
  }, []);

  const loadHeals = useCallback(async (runId: number) => {
    const seq = ++healsSeqRef.current;
    setLoadingHeals(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/runs/{id}/heals', {
        params: { path: { id: runId } },
      });
      if (seq === healsSeqRef.current && response.ok && data) setHeals(data);
    } finally {
      if (seq === healsSeqRef.current) setLoadingHeals(false);
    }
  }, []);

  const loadAnalysis = useCallback(async (runId: number) => {
    const seq = ++analysisSeqRef.current;
    setLoadingAnalysis(true);
    try {
      const { data, response } = await optionalApiClient.GET('/api/v1/runs/{id}/analysis', {
        params: { path: { id: runId } },
      });
      if (seq !== analysisSeqRef.current) return;
      if (response.ok && data) setAnalysis(data);
      else if (response.status === 404) setAnalysis(null);
    } finally {
      if (seq === analysisSeqRef.current) setLoadingAnalysis(false);
    }
  }, []);

  const loadEnvs = useCallback(async (projectId: number) => {
    const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/environments', {
      params: { path: { pid: projectId } },
    });
    if (response.ok && data) {
      setEnvs(data);
      const def = data.find((e) => e.is_default) ?? data[0] ?? null;
      setSelectedEnvId(def ? def.id : null);
    }
  }, []);

  useEffect(() => {
    if (pid === null) {
      setCases([]);
      setRuns([]);
      setEnvs([]);
      setSelectedEnvId(null);
      setActiveRunId(null);
      setResults([]);
      setHeals([]);
      setAnalysis(null);
      return;
    }
    const queryRunId = Number(searchParams.get('runId'));
    const valid = Number.isInteger(queryRunId) && queryRunId > 0 ? queryRunId : null;
    initialCaseSelectDoneRef.current = false;
    initialRunSelectDoneRef.current = valid !== null;
    resultsSeqRef.current += 1;
    healsSeqRef.current += 1;
    analysisSeqRef.current += 1;
    setActiveRunId(valid);
    setResults([]);
    setHeals([]);
    setAnalysis(null);
    setCases([]);
    setRuns([]);
    void loadCases(pid);
    void loadRuns(pid);
    void loadEnvs(pid);
  }, [pid, projectEpoch, loadCases, loadRuns, loadEnvs]);

  useEffect(() => {
    const queryRunId = Number(searchParams.get('runId'));
    if (Number.isInteger(queryRunId) && queryRunId > 0 && queryRunId !== activeRunId) {
      initialRunSelectDoneRef.current = true;
      setActiveRunId(queryRunId);
    }
    const mode = searchParams.get('mode');
    if (mode === 'baseline') {
      setHealEnabled(true);
      setUseDatasets(false);
    } else if (mode === 'regression') {
      setHealEnabled(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    if (activeRunId === null) {
      setResults([]);
      setHeals([]);
      setAnalysis(null);
      return;
    }
    void loadResults(activeRunId);
    void loadHeals(activeRunId);
    void loadAnalysis(activeRunId);
  }, [activeRunId, loadResults, loadHeals, loadAnalysis]);

  const handleStreamEvent = useCallback(
    (item: RunEventItem) => {
      if (activeRunId === null) return;
      if (item.event === 'case_finished') {
        void loadResults(activeRunId);
        void loadHeals(activeRunId);
      } else if (item.event === 'heal_result') {
        void loadHeals(activeRunId);
      } else if (item.event === 'analysis_ready') {
        void loadAnalysis(activeRunId);
      }
    },
    [activeRunId, loadResults, loadHeals, loadAnalysis],
  );

  const handleStreamFinished = useCallback(() => {
    if (pid !== null) void loadRuns(pid);
    if (activeRunId !== null) {
      void loadResults(activeRunId);
      void loadHeals(activeRunId);
      void loadAnalysis(activeRunId);
      const rid = activeRunId;
      notification.success({
        key: `run-finished-${rid}`,
        message: `运行 #${rid} 已完成`,
        description: '可直接打开在线报告查看根因聚类与自愈 Diff。',
        placement: 'bottomRight',
        btn: (
          <Button
            type="primary"
            size="small"
            onClick={() => {
              notification.destroy(`run-finished-${rid}`);
              navigate(`/runs/${rid}/report`);
            }}
          >
            查看在线报告
          </Button>
        ),
      });
    }
    void refreshSession();
  }, [pid, activeRunId, loadRuns, loadResults, loadHeals, loadAnalysis, refreshSession, notification, navigate]);

  const { events, status, clearEvents } = useRunEvents(activeRunId, {
    onEvent: handleStreamEvent,
    onFinished: handleStreamFinished,
  });

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [events]);

  const handleStartRun = async () => {
    if (pid === null || selectedCaseIds.length === 0) return;
    setStarting(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/runs', {
        params: { path: { pid } },
        body: {
          case_ids: selectedCaseIds,
          environment_id: selectedEnvId,
          options: { heal_enabled: healEnabled, use_datasets: useDatasets },
        },
      });
      if (response.ok && data) {
        initialRunSelectDoneRef.current = true;
        setActiveRunId(data.run_id);
        void loadRuns(pid);
        void refreshSession();
        void message.success(`已开始运行 #${data.run_id}`);
      }
    } finally {
      setStarting(false);
    }
  };

  const handleCopyLogs = async () => {
    const text = logContainerRef.current?.innerText ?? '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      void message.success('已复制日志');
    } catch {
      void message.warning('剪贴板不可用');
    }
  };

  if (sessionLoading) {
    return (
      <>
        <div className="intro"><div><h1>执行中心</h1></div></div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>执行中心</h1>
            <div className="lead">选择测试用例并发起运行，实时查看 SSE 步骤日志</div>
          </div>
        </div>
        <div className="empty">
          <div className="mb">正在加载示例项目用例...</div>
          <button type="button" className="btn primary" disabled={creating} onClick={() => void createGuestSession()}>
            <StudioIcon name="play" size={15} />
            初始化示例数据
          </button>
        </div>
        <ChaosLabBar />
      </>
    );
  }

  const activeRun = runs.find((r) => r.id === activeRunId) ?? null;
  const passCount = results.filter((r) => r.status === 'passed').length;
  const healCount = results.filter((r) => r.status === 'healed').length;
  const failCount = results.filter((r) => r.status === 'failed' || r.status === 'error').length;
  const flakyCount = results.filter(
    (r) => r.triage?.category === 'flaky' || (r.status === 'passed' && r.retry_count > 0),
  ).length;
  const quarantinedFailCount = results.filter(
    (r) => r.quarantined && (r.status === 'failed' || r.status === 'error'),
  ).length;
  const statusText =
    status === 'finished'
      ? '运行完成'
      : status === 'live'
        ? '实时执行中'
        : status === 'connecting'
          ? '连接中'
          : status === 'disconnected'
            ? '已断开'
            : '待运行';

  return (
    <>
      <div className="intro">
        <div>
          <div className="row wrap">
            <h1>执行中心</h1>
          </div>
          <div className="lead row wrap">
            {activeRun ? (
              <>
                <code>Run #{activeRun.id}</code>
                <span>
                  {formatRunTrigger(activeRun)}
                  　·　接口 v{activeRun.env_snapshot.spec_version}
                </span>
                {activeRun.ci ? (
                  <>
                    <span className={activeRun.ci.gate.should_fail ? 'pill bad' : 'pill ok'}>
                      {activeRun.ci.gate.should_fail ? '门禁阻断' : '门禁放行'}
                    </span>
                    <span className="mono muted sm">
                      {activeRun.ci.repo} · {activeRun.ci.branch}@{activeRun.ci.commit_sha.slice(0, 7)}
                      {activeRun.ci.pr_number ? ` · PR #${activeRun.ci.pr_number}` : ''}
                    </span>
                  </>
                ) : null}
              </>
            ) : (
              <span>选择用例并发起实时执行</span>
            )}
          </div>
        </div>
        <div className="group">
          {envs.length > 0 ? (
            <select
              className="select"
              aria-label="运行环境"
              value={selectedEnvId ?? ''}
              onChange={(e) => setSelectedEnvId(e.target.value ? Number(e.target.value) : null)}
              style={{ maxWidth: 180 }}
            >
              {envs.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                  {env.is_default ? '（默认）' : ''}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className="btn"
            onClick={() => setSelectorOpen((v) => !v)}
          >
            <StudioIcon name="cases" size={15} />
            选择用例 ({selectedCaseIds.length}/{runnableIds.length})
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={starting || selectedCaseIds.length === 0}
            onClick={() => void handleStartRun()}
          >
            <StudioIcon name="play" size={15} />
            立即运行
          </button>
          {!isGuest ? (
            <button
              type="button"
              className="btn"
              onClick={() => navigate('/build-groups')}
            >
              <StudioIcon name="layers" size={15} />
              多任务构建报告
            </button>
          ) : null}
          {activeRunId !== null ? (
            <button
              type="button"
              className="btn strong"
              onClick={() => navigate(`/runs/${activeRunId}/report`)}
            >
              <StudioIcon name="report" size={15} />
              查看在线报告
            </button>
          ) : null}
        </div>
      </div>

      {selectorOpen ? (
        <div className="mb" style={{ background: 'var(--inset)', border: '1px solid var(--rule)', borderRadius: 8, padding: 16 }}>
          <div className="between wrap" style={{ marginBottom: 12, gap: 10 }}>
            <div className="row gap16 wrap sm sub">
              <span className="row gap6">
                <span>数据驱动</span>
                <button type="button" role="switch" aria-checked={useDatasets} className="switch" onClick={() => setUseDatasets((v) => !v)} />
              </span>
              <span className="row gap6">
                <span>启用自愈</span>
                <button type="button" role="switch" aria-checked={healEnabled} className="switch" onClick={() => setHealEnabled((v) => !v)} />
              </span>
            </div>
            <div className="row gap6 wrap">
              <button type="button" className="btn mini" onClick={() => setSelectedCaseIds(runnableIds)}>全选</button>
              <button type="button" className="btn mini" onClick={() => setSelectedCaseIds(runnableCases.filter((c) => c.case_type === 'api').map((c) => c.id))}>仅接口</button>
              <button type="button" className="btn mini" onClick={() => setSelectedCaseIds(runnableCases.filter((c) => c.case_type === 'ui').map((c) => c.id))}>仅页面</button>
              <button type="button" className="btn mini" onClick={() => setSelectedCaseIds([])}>清空</button>
            </div>
          </div>
          <Checkbox.Group
            value={selectedCaseIds}
            onChange={(vals) => setSelectedCaseIds(vals as number[])}
            style={{ width: '100%' }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
              {cases.map((item) => (
                <Checkbox key={item.id} value={item.id} disabled={item.status !== 'active'}>
                  <span style={{ color: 'var(--ink)' }}>{item.title}</span>
                  <span className="mono muted" style={{ marginLeft: 6, fontSize: 11.5 }}>
                    {item.case_type.toUpperCase()}
                  </span>
                </Checkbox>
              ))}
            </div>
          </Checkbox.Group>
        </div>
      ) : null}

      <div className="between wrap">
        <div className="row">
          <h2 id="runlive">{statusText}</h2>
          <span className="mono muted">{results.length} 条结果</span>
        </div>
        <div className="row gap16 wrap">
          <span className="dotlabel sm ok">通过 {passCount}</span>
          {flakyCount > 0 ? <span className="dotlabel sm warn">重试通过 {flakyCount}</span> : null}
          <span className="dotlabel sm accent">自愈 {healCount}</span>
          <span className="dotlabel sm bad">失败 {failCount}</span>
          {quarantinedFailCount > 0 ? (
            <span className="dotlabel sm warn">隔离失败 {quarantinedFailCount}</span>
          ) : null}
        </div>
      </div>

      <div className="runtrack">
        {results.length > 0
          ? results.map((item, i) => (
              <button
                key={item.id}
                type="button"
                className={statusTone(item.status)}
                title={`${item.title} · ${statusLabel(item.status)}`}
                onClick={() => {
                  setSelectedResultId(item.id);
                  setDrawerOpen(true);
                }}
              >
                {String(i + 1).padStart(2, '0')}
              </button>
            ))
          : Array.from({ length: 12 }, (_, i) => (
              <button key={i} type="button" className="pending" disabled>
                {String(i + 1).padStart(2, '0')}
              </button>
            ))}
      </div>

      <div className="cols execution">
        <div>
          <div className="head">
            <h2>
              <StudioIcon name="terminal" size={18} />
              执行日志
            </h2>
            <div className="meta">
              <button type="button" className="link" onClick={clearEvents}>
                清空
              </button>
              <button type="button" className="link" onClick={() => void handleCopyLogs()}>
                复制日志
                <StudioIcon name="copy" size={14} />
              </button>
            </div>
          </div>
          <div ref={logContainerRef} className="console aitp-terminal">
            {activeRunId === null ? (
              <div className="empty">点击「立即运行」或选择下方历史记录</div>
            ) : events.length === 0 ? (
              <div className="empty">{status === 'connecting' ? '正在连接日志流...' : '暂无日志记录'}</div>
            ) : (
              events.map((item) => {
                const { label, cls } = classifyLog(item);
                return (
                  <div key={item.key} className="consoleline">
                    <time>{formatTimeShort(item.data.ts)}</time>
                    <span className={cls}>{label}</span>
                    <span className="truncate">
                      {item.event}　{item.data.msg}
                    </span>
                    <span className="muted right">
                      {item.data.duration_ms !== undefined ? `${item.data.duration_ms}ms` : ''}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div>
          <div className="head">
            <h2>
              <StudioIcon name="list" size={18} />
              执行结果
            </h2>
            <div className="meta">
              <span className="pill">{results.length} 条</span>
            </div>
          </div>
          <div className="scrollResults">
            {loadingResults && results.length === 0 ? (
              <div className="empty">加载中...</div>
            ) : results.length === 0 ? (
              <div className="empty">等待执行结果</div>
            ) : (
              <table className="cx-grid-table">
                <tbody className="ant-table-tbody">
                  {results.map((item) => {
                    const tone = statusTone(item.status);
                    return (
                      <tr
                        key={item.id}
                        className="listrow result"
                        onClick={() => {
                          setSelectedResultId(item.id);
                          setDrawerOpen(true);
                        }}
                      >
                        <td className="grow row gap6 min" style={{ flexWrap: 'wrap' }}>
                          <i className={`dot ${tone}`} />
                          <span className="truncate">{item.title}</span>
                          {item.status === 'passed' && item.retry_count > 0 ? (
                            <span className="pill warn">重试通过 ×{item.retry_count}</span>
                          ) : item.retry_count > 0 ? (
                            <span className="pill">重试 ×{item.retry_count}</span>
                          ) : null}
                          {item.quarantined ? <span className="pill warn">已隔离</span> : null}
                          {item.triage &&
                          item.triage.category !== 'passed' &&
                          item.triage.category !== 'flaky' &&
                          item.triage.category !== 'skipped' ? (
                            <span className={`pill ${item.triage.category === 'script_outdated' ? 'warn' : 'bad'}`}>
                              {formatTriageLabel(item.triage.category)}
                              {item.triage.repairable ? ' · 可修复' : ''}
                            </span>
                          ) : null}
                        </td>
                        <td className={`mono status-col ${tone}`}>
                          {item.cluster_id ? `${item.cluster_id} · ${statusLabel(item.status)}` : statusLabel(item.status)}
                        </td>
                        <td>
                          <StudioIcon name="right" size={14} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <section className="mt">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
            运行历史 ({runs.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === 'heals'} className={tab === 'heals' ? 'active' : ''} onClick={() => setTab('heals')}>
            自愈记录 ({heals.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === 'analysis'} className={tab === 'analysis' ? 'active' : ''} onClick={() => setTab('analysis')}>
            智能分析 ({analysis?.status === 'done' ? analysis.clusters.length : 0})
          </button>
          <button type="button" role="tab" aria-selected={tab === 'flaky'} className={tab === 'flaky' ? 'active' : ''} onClick={() => setTab('flaky')}>
            Flaky 治理
          </button>
        </div>

        {tab === 'history' ? (
          runs.length === 0 ? (
            <div className="empty">暂无历史运行记录</div>
          ) : (
            runs.map((run) => {
              const total = run.stats?.total ?? run.case_ids.length;
              const passed = run.stats ? run.stats.passed + run.stats.healed : 0;
              const pass = run.stats && total > 0 ? (passed / total) * 100 : 0;
              const hasFail = run.ci
                ? run.ci.gate.should_fail
                : (run.stats?.failed ?? 0) > 0 || run.status === 'failed' || run.status === 'error';
              const runFlaky = run.stats?.flaky ?? 0;
              const runIsoFail = run.stats?.quarantined_failed ?? 0;
              return (
                <button
                  key={run.id}
                  type="button"
                  className="history listrow"
                  style={{ flexWrap: 'wrap' }}
                  onClick={() => setActiveRunId(run.id)}
                >
                  <span className="mono muted">#{run.id}</span>
                  <b>{formatRunTrigger(run)}</b>
                  <span className={`pill ${hasFail ? 'bad' : 'ok'}`}>
                    {run.ci ? (hasFail ? '门禁阻断' : '门禁放行') : hasFail ? '有失败' : '通过'}
                  </span>
                  {run.ci ? (
                    <span className="mono muted sm" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {run.ci.repo} · {run.ci.branch}@{run.ci.commit_sha.slice(0, 7)}
                      {run.ci.pr_number ? ` · PR #${run.ci.pr_number}` : ''}
                    </span>
                  ) : null}
                  <span className="grow miniTrack">
                    <i style={{ width: `${run.stats ? pass : 0}%` }} />
                  </span>
                  <span className="right mono">{run.stats ? `${pass.toFixed(1)}%` : '--'}</span>
                  <span className="sm sub">{total} 条</span>
                  {runFlaky > 0 ? <span className="pill warn">Flaky {runFlaky}</span> : null}
                  {runIsoFail > 0 ? <span className="pill warn">隔离失败 {runIsoFail}</span> : null}
                  <span className="mono muted dur-col">{formatDuration(run.duration_ms)}</span>
                  <span
                    className="link accent"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/runs/${run.id}/report`);
                    }}
                  >
                    报告
                  </span>
                  <StudioIcon name="right" size={14} />
                </button>
              );
            })
          )
        ) : tab === 'heals' ? (
          <HealDiffList
            heals={heals}
            loading={loadingHeals}
            onDecision={(updated) => {
              setHeals((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
              if (updated.decision === 'applied' && pid !== null) void loadCases(pid);
            }}
          />
        ) : tab === 'flaky' ? (
          <FlakyPanel />
        ) : activeRunId !== null ? (
          <AnalysisPanel
            runId={activeRunId}
            analysis={analysis}
            results={results}
            loading={loadingAnalysis}
            onUpdated={setAnalysis}
            onSelectResult={(rid) => {
              setSelectedResultId(rid);
              setDrawerOpen(true);
            }}
          />
        ) : (
          <div className="empty">请先选择一次运行</div>
        )}
      </section>

      <ChaosLabBar />

      <ResultDetailDrawer
        runId={activeRunId}
        resultId={selectedResultId}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
