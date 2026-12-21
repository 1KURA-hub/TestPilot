import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { silentApiClient, type ApiSchemas } from '../api/client';
import { QuickStartDrawer } from '../components/QuickStartDrawer';
import { RunQualityTrendChart } from '../components/RunQualityTrendChart';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type Case = ApiSchemas['Case'];
type Run = ApiSchemas['Run'];
type RunReport = ApiSchemas['RunReport'];

const WORKFLOW_STEPS = [
  { no: '01', label: 'RAG 知识库', path: '/knowledge' },
  { no: '02', label: '测试用例', path: '/cases' },
  { no: '03', label: '变更回归', path: '/regression' },
  { no: '04', label: '执行自愈', path: '/runs' },
  { no: '05', label: '测试报告', path: '/runs/latest/report' },
] as const;

function getTriggerLabel(trigger: Run['trigger']): string {
  if (trigger === 'regression') return '精准回归';
  if (trigger === 'eval') return '自动评测';
  if (trigger === 'ci') return 'CI 触发';
  if (trigger === 'schedule') return '定时任务';
  return '手动运行';
}

function formatDurationShort(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatTimeShort(value: string | null | undefined): string {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function HomePage() {
  const navigate = useNavigate();
  const { session, currentProject, projectEpoch, loading, creating, createGuestSession } = useSession();

  const [cases, setCases] = useState<Case[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [latestReport, setLatestReport] = useState<RunReport | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const pid = session?.project_id ?? null;

  useEffect(() => {
    if (pid === null) {
      setCases([]);
      setRuns([]);
      setLatestReport(null);
      return undefined;
    }

    let cancelled = false;
    setDataLoading(true);
    void (async () => {
      try {
        const [casesRes, runsRes] = await Promise.all([
          silentApiClient.GET('/api/v1/projects/{pid}/cases', {
            params: { path: { pid } },
          }),
          silentApiClient.GET('/api/v1/projects/{pid}/runs', {
            params: { path: { pid } },
          }),
        ]);
        if (cancelled) return;
        if (casesRes.response.ok && casesRes.data) setCases(casesRes.data);
        if (runsRes.response.ok && runsRes.data) setRuns(runsRes.data);
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pid, projectEpoch]);

  const runsWithStats = useMemo(
    () => runs.filter((item) => item.stats !== null && item.stats.total > 0),
    [runs],
  );

  const preferredReportRun = useMemo(() => {
    const regressionRun = runsWithStats.find((item) => item.trigger === 'regression');
    return regressionRun ?? runsWithStats[0] ?? runs[0] ?? null;
  }, [runs, runsWithStats]);

  useEffect(() => {
    const reportRunId = preferredReportRun?.id ?? null;
    if (reportRunId === null) {
      setLatestReport(null);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, response } = await silentApiClient.GET('/api/v1/runs/{id}/report', {
          params: { path: { id: reportRunId } },
        });
        if (!cancelled && response.ok && data) {
          setLatestReport(data);
        }
      } catch {
        // Silent summary fetch
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preferredReportRun?.id]);

  const latestRun = runsWithStats[0] ?? null;
  const prevRun = runsWithStats[1] ?? null;
  const latestPct = latestRun?.stats
    ? ((latestRun.stats.passed + latestRun.stats.healed) / Math.max(1, latestRun.stats.total)) * 100
    : null;
  const prevPct = prevRun?.stats
    ? ((prevRun.stats.passed + prevRun.stats.healed) / Math.max(1, prevRun.stats.total)) * 100
    : null;
  const delta = latestPct !== null && prevPct !== null ? latestPct - prevPct : null;

  const clusters = latestReport?.analysis?.clusters ?? [];
  const heals = latestReport?.heals ?? [];
  const pendingHeals = heals.filter((h) => h.decision === 'pending').length;
  const pendingCount = clusters.length + (pendingHeals > 0 ? 1 : 0);

  const reportPath = preferredReportRun
    ? `/runs/${preferredReportRun.id}/report`
    : '/runs/latest/report';

  const todayLabel = new Date().toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
  });

  return (
    <>
      <div className="intro">
        <div>
          <div className="row wrap">
            <h1>项目总览</h1>
          </div>
          <div className="lead row wrap">
            {currentProject?.name ?? '示例项目'}　/　{todayLabel}
            {session ? `　/　${cases.length} 条用例` : '　/　AI 自动化测试、精准回归与脚本自愈平台'}
          </div>
        </div>
        <div className="group">
          <button type="button" className="btn" onClick={() => setGuideOpen(true)}>
            <StudioIcon name="layers" size={16} />
            操作引导
          </button>
          {!session ? (
            <button
              type="button"
              className="btn primary"
              disabled={creating}
              onClick={() => void createGuestSession()}
            >
              <StudioIcon name="play" size={15} />
              进入示例项目
            </button>
          ) : (
            <button type="button" className="btn strong" onClick={() => navigate(reportPath)}>
              <StudioIcon name="report" size={16} />
              查看最新报告
            </button>
          )}
        </div>
      </div>

      {/* Compact single-row workflow entry strip (replaces fault injection bar on HomePage) */}
      <div className="cx-flowbar" aria-label="测试流程入口">
        <div className="cx-flow-steps">
          {WORKFLOW_STEPS.map((step, i) => (
            <span key={step.no} className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="cx-flow-step"
                onClick={() => navigate(step.path)}
              >
                <span className="cx-flow-no">{step.no}</span>
                <span>{step.label}</span>
              </button>
              {i < WORKFLOW_STEPS.length - 1 ? (
                <span className="muted tiny" aria-hidden="true">→</span>
              ) : null}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="link accent"
          onClick={() => setGuideOpen(true)}
        >
          查看完整测试流程
          <StudioIcon name="arrow" size={14} />
        </button>
      </div>

      <div className="cols overview">
        <div className="grow">
          <div className="between">
            <h2>最近通过率</h2>
            <span className="hint">
              {runsWithStats.length > 0 ? `最近 ${Math.min(7, runsWithStats.length)} 次运行` : '等待首次运行'}
            </span>
          </div>
          <div className="row">
            <div className="num">
              {latestPct !== null ? (
                <>
                  {latestPct.toFixed(1)}
                  <span>%</span>
                </>
              ) : (
                '--'
              )}
            </div>
            {delta !== null ? (
              <span className={`pill ${delta >= 0 ? 'ok' : 'bad'}`}>
                {delta >= 0 ? '↑' : '↓'} {Math.abs(delta).toFixed(1)} 个百分点
              </span>
            ) : null}
          </div>
          <RunQualityTrendChart
            runs={runs}
            loading={loading || (pid !== null && dataLoading && runs.length === 0)}
            hasSession={Boolean(session)}
            onStartRun={() => navigate('/runs')}
            onSelectRun={(runId) => navigate(`/runs/${runId}/report`)}
          />
        </div>

        <div>
          <div className="head">
            <h2>
              <StudioIcon name="alert" size={18} />
              待处理
            </h2>
            <div className="meta">
              {pendingCount > 0 ? <span className="pill warn">{pendingCount} 项</span> : null}
            </div>
          </div>

          {!session ? (
            <div className="empty">正在加载最新失败根因与脚本自愈汇总...</div>
          ) : clusters.length === 0 && heals.length === 0 ? (
            <div className="empty">
              {preferredReportRun ? `Run #${preferredReportRun.id} 暂无待处理项` : '暂无运行记录'}
            </div>
          ) : (
            <>
              {clusters.slice(0, 3).map((cluster, i) => (
                <button
                  key={cluster.cluster_id}
                  type="button"
                  className="listrow"
                  onClick={() => navigate(reportPath)}
                >
                  <span className="cid">C{i + 1}</span>
                  <span className="grow truncate">
                    {cluster.root_cause}
                    <span className="hint block">
                      影响 {cluster.result_ids.length} 条执行结果
                    </span>
                  </span>
                  <StudioIcon name="right" size={15} />
                </button>
              ))}
              {heals.length > 0 ? (
                <button
                  type="button"
                  className="listrow"
                  onClick={() => navigate(reportPath)}
                >
                  <span className="accent" style={{ width: 31, display: 'grid', placeItems: 'center' }}>
                    <StudioIcon name="heal" size={20} />
                  </span>
                  <span className="grow">
                    脚本自愈审阅
                    <span className="block hint">
                      {pendingHeals > 0 ? `${pendingHeals} 项待确认` : `${heals.length} 项已处理`}
                    </span>
                  </span>
                  <StudioIcon name="right" size={15} />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="mt">
        <div className="head">
          <h2>
            <StudioIcon name="clock" size={18} />
            近期运行
          </h2>
          <button type="button" className="link" onClick={() => navigate('/runs')}>
            执行中心
            <StudioIcon name="out" size={14} />
          </button>
        </div>

        {runs.length === 0 ? (
          <div className="empty">
            {session ? '暂无运行记录，点击右上角「运行测试」发起首次运行。' : '正在同步最近运行记录...'}
          </div>
        ) : (
          runs.slice(0, 6).map((run) => {
            const total = run.stats?.total ?? run.case_ids.length;
            const passed = run.stats ? run.stats.passed + run.stats.healed : 0;
            const pass = run.stats && total > 0 ? (passed / total) * 100 : 0;
            const hasFail =
              (run.stats?.failed ?? 0) > 0 || run.status === 'failed' || run.status === 'error';
            const isBusy = run.status === 'queued' || run.status === 'running';
            return (
              <button
                key={run.id}
                type="button"
                className="history listrow"
                onClick={() => navigate(`/runs/${run.id}/report`)}
              >
                <span className="mono muted">#{run.id}</span>
                <b>{getTriggerLabel(run.trigger)}</b>
                <span className={`pill ${isBusy ? 'accent' : hasFail ? 'bad' : 'ok'}`}>
                  {isBusy ? '执行中' : hasFail ? '有失败' : '全部通过'}
                </span>
                <span className="grow miniTrack">
                  <i style={{ width: `${run.stats ? pass : 0}%` }} />
                </span>
                <span className="right mono">{run.stats ? `${pass.toFixed(1)}%` : '--'}</span>
                <span className="sm sub">{total} 条结果</span>
                <span className="mono muted dur-col">{formatDurationShort(run.duration_ms)}</span>
                <time>{formatTimeShort(run.created_at)}</time>
                <StudioIcon name="right" size={14} />
              </button>
            );
          })
        )}
      </div>

      <QuickStartDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        hasSession={Boolean(session)}
        creatingSession={creating}
        runs={runs}
        preferredReportRun={preferredReportRun}
        onCreateSession={createGuestSession}
      />
    </>
  );
}
