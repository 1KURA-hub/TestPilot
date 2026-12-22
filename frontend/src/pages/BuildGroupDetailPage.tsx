import { Alert, Skeleton, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { TASKS_PATH } from '../config/routes';
import { createApiClient, type ApiSchemas } from '../api/client';
import {
  expectedJobKey,
  extractApiError,
  FORMAT_META,
  formatCountOrUnknown,
  formatMatrixEntries,
  formatPassRateOrUnknown,
  formatShortDateTime,
  getFailurePhaseMeta,
  getGateReasonMeta,
  GROUP_STATUS_META,
  hasGroupResults,
  safeExternalHttpsUrl,
  type GroupView,
  type JobResult,
} from '../components/buildGroups/buildGroupUtils';
import { PUBLICATION_STATUS_META } from '../components/generations/publicationUtils';
import { parseRepairScope } from '../components/repairUtils';
import { ResultDetailDrawer } from '../components/ResultDetailDrawer';
import { pickResultHeals } from '../components/resultDetail/resultDetailUtils';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type RunReport = ApiSchemas['RunReport'];
type Result = ApiSchemas['Result-Output'];
type AttemptInfo = ApiSchemas['AttemptInfo'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

type DetailFilterMode = 'failed' | 'all' | 'skipped' | 'quarantined_failed';

const REPAIR_STATUS_LABEL: Record<AttemptInfo['status'], { label: string; cls: string }> = {
  proposed: { label: '候选已提出', cls: 'pill' },
  abandoned: { label: '已放弃', cls: 'pill warn' },
  verify_failed: { label: '验证失败', cls: 'pill bad' },
  verified: { label: '已验证', cls: 'pill ok' },
  pr_opened: { label: '已开 PR', cls: 'pill ok' },
};

function statusTone(status: Result['status']): string {
  if (status === 'failed' || status === 'error') return 'bad';
  if (status === 'healed') return 'accent';
  if (status === 'skipped') return 'muted';
  return 'ok';
}

function statusLabel(status: Result['status']): string {
  if (status === 'failed') return '失败';
  if (status === 'error') return '异常';
  if (status === 'healed') return '自愈';
  if (status === 'skipped') return '跳过';
  return '通过';
}

function summarizeRepairs(repairs: AttemptInfo[]) {
  const byStatus = {
    pr_opened: 0,
    verified: 0,
    verify_failed: 0,
    proposed: 0,
    abandoned: 0,
  };
  let prUrl: string | null = null;
  let poMethod: string | null = null;
  let publicationStatus: NonNullable<AttemptInfo['evidence']['publication']>['status'] | null = null;
  for (const item of repairs) {
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    if (item.pr_url && !prUrl) {
      prUrl = safeExternalHttpsUrl(item.pr_url);
    }
    const pub = item.evidence?.publication;
    if (pub) {
      if (!publicationStatus) publicationStatus = pub.status;
      if (pub.pr_url && !prUrl) prUrl = safeExternalHttpsUrl(pub.pr_url);
    }
    const scope = parseRepairScope(item.evidence?.scope);
    if (scope?.kind === 'scoped' && scope.method && !poMethod) {
      poMethod = scope.method;
    }
  }
  return { total: repairs.length, byStatus, prUrl, poMethod, publicationStatus };
}

function latestRepairForResult(
  repairs: AttemptInfo[],
  resultId: number,
): AttemptInfo | null {
  const matches = repairs.filter((r) => r.result_id === resultId);
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const ta = Date.parse(a.created_at) || 0;
    const tb = Date.parse(b.created_at) || 0;
    if (ta !== tb) return tb - ta;
    return b.id - a.id;
  });
  return matches[0];
}

export function BuildGroupDetailPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const {
    session,
    isGuest,
    projectEpoch,
    loading: sessionLoading,
  } = useSession();

  const groupId = useMemo(() => {
    if (!id) return null;
    const num = Number(id);
    return Number.isInteger(num) && num > 0 ? num : null;
  }, [id]);

  const [group, setGroup] = useState<GroupView | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<{ status?: number | 'invalid'; message: string } | null>(null);

  const [jobReports, setJobReports] = useState<Record<number, RunReport>>({});
  const [jobErrors, setJobErrors] = useState<Record<number, string>>({});
  const [loadingJobs, setLoadingJobs] = useState<Record<number, boolean>>({});

  const [jobFilter, setJobFilter] = useState<string>('all');
  const [resultFilter, setResultFilter] = useState<DetailFilterMode>('failed');

  const [drawerRunId, setDrawerRunId] = useState<number | null>(null);
  const [drawerResultId, setDrawerResultId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const groupSeqRef = useRef(0);
  const groupAbortRef = useRef<AbortController | null>(null);
  const reportAbortsRef = useRef<Map<number, AbortController>>(new Map());
  const prevEpochRef = useRef(projectEpoch);

  const cancelAllRequests = useCallback(() => {
    groupAbortRef.current?.abort();
    groupAbortRef.current = null;
    for (const ctrl of reportAbortsRef.current.values()) {
      ctrl.abort();
    }
    reportAbortsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      cancelAllRequests();
    };
  }, [cancelAllRequests]);

  // Cancel stale requests & return to list when switching projects
  useEffect(() => {
    if (prevEpochRef.current !== projectEpoch) {
      prevEpochRef.current = projectEpoch;
      groupSeqRef.current += 1;
      cancelAllRequests();
      setDrawerOpen(false);
      setDrawerRunId(null);
      setDrawerResultId(null);
      setGroup(null);
      setJobReports({});
      setJobErrors({});
      setLoadingJobs({});
      setError(null);
      navigate(TASKS_PATH, { replace: true });
    }
  }, [projectEpoch, navigate, cancelAllRequests]);

  const fetchJobReport = useCallback(async (runId: number) => {
    reportAbortsRef.current.get(runId)?.abort();
    const controller = new AbortController();
    reportAbortsRef.current.set(runId, controller);
    setLoadingJobs((prev) => ({ ...prev, [runId]: true }));
    setJobErrors((prev) => {
      if (!(runId in prev)) return prev;
      const next = { ...prev };
      delete next[runId];
      return next;
    });
    try {
      const { data, response } = await scopedClient.GET('/api/v1/runs/{id}/report', {
        params: { path: { id: runId } },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setJobReports((prev) => ({ ...prev, [runId]: data }));
      } else {
        const msg = await extractApiError(
          response,
          response.status === 403
            ? '无权限加载该 Job 的运行明细'
            : '加载 Job 运行明细失败',
        );
        setJobErrors((prev) => ({ ...prev, [runId]: msg }));
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setJobErrors((prev) => ({ ...prev, [runId]: '网络异常，加载 Job 运行明细失败' }));
    } finally {
      if (!controller.signal.aborted) {
        setLoadingJobs((prev) => ({ ...prev, [runId]: false }));
      }
    }
  }, []);

  const fetchGroup = useCallback(
    async (targetId: number, options?: { silent?: boolean }) => {
      const seq = ++groupSeqRef.current;
      groupAbortRef.current?.abort();
      const controller = new AbortController();
      groupAbortRef.current = controller;
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError(null);
      }
      try {
        const { data, response } = await scopedClient.GET('/api/v1/build-groups/{id}', {
          params: { path: { id: targetId } },
          signal: controller.signal,
        });
        if (seq !== groupSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setGroup(data);
          setError(null);
        } else if (!options?.silent) {
          setGroup(null);
          setError({
            status: response.status,
            message: await extractApiError(
              response,
              response.status === 404
                ? '未找到该测试任务（可能不存在或不属于当前项目）'
                : response.status === 403
                  ? '无权限访问该测试任务'
                  : '加载测试任务详情失败，请稍后重试',
            ),
          });
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === groupSeqRef.current && !options?.silent) {
          setGroup(null);
          setError({ message: '网络异常，无法加载测试任务详情' });
        }
      } finally {
        if (seq === groupSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (sessionLoading) return;
    if (!session || isGuest) {
      setLoading(false);
      return;
    }
    if (groupId === null) {
      setGroup(null);
      setError({ status: 'invalid', message: '测试任务 ID 格式无效' });
      setLoading(false);
      return;
    }
    setJobReports({});
    setJobErrors({});
    setLoadingJobs({});
    setJobFilter('all');
    void fetchGroup(groupId);
  }, [sessionLoading, session, isGuest, groupId, fetchGroup]);

  // Poll silently while collecting so staggered arrivals appear live
  useEffect(() => {
    if (groupId === null || !group || group.status !== 'collecting' || isGuest) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      void fetchGroup(groupId, { silent: true });
    }, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [groupId, group, isGuest, fetchGroup]);

  // Hydrate each arrived job's RunReport (results, repairs, private artifacts)
  const arrivedRunIdsKey = useMemo(() => {
    if (!group) return '';
    return group.jobs
      .map((j) => j.run_id)
      .sort((a, b) => a - b)
      .join(',');
  }, [group]);

  useEffect(() => {
    if (!arrivedRunIdsKey) return;
    const ids = arrivedRunIdsKey
      .split(',')
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n) && n > 0);
    for (const rid of ids) {
      if (!jobReports[rid] && !loadingJobs[rid] && !jobErrors[rid]) {
        void fetchJobReport(rid);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedRunIdsKey, fetchJobReport]);

  const handleManualRefresh = () => {
    if (groupId === null) return;
    void fetchGroup(groupId, { silent: true });
    if (group) {
      for (const job of group.jobs) {
        void fetchJobReport(job.run_id);
      }
    }
  };

  const allJobEntries = useMemo(() => {
    if (!group) return [];
    const items: Array<{ job: JobResult; result: Result; repair: AttemptInfo | null }> = [];
    for (const job of group.jobs) {
      const rep = jobReports[job.run_id];
      if (!rep) continue;
      for (const result of rep.results) {
        items.push({
          job,
          result,
          repair: latestRepairForResult(rep.repairs ?? [], result.id),
        });
      }
    }
    return items;
  }, [group, jobReports]);

  const filteredEntries = useMemo(() => {
    return allJobEntries.filter((entry) => {
      if (jobFilter !== 'all' && String(entry.job.run_id) !== jobFilter) {
        return false;
      }
      if (resultFilter === 'failed') {
        return entry.result.status === 'failed' || entry.result.status === 'error';
      }
      if (resultFilter === 'skipped') {
        return entry.result.status === 'skipped';
      }
      if (resultFilter === 'quarantined_failed') {
        return (
          entry.result.quarantined &&
          (entry.result.status === 'failed' || entry.result.status === 'error')
        );
      }
      return true;
    });
  }, [allJobEntries, jobFilter, resultFilter]);

  const repairSummaryAll = useMemo(() => {
    const allRepairs: AttemptInfo[] = [];
    for (const rep of Object.values(jobReports)) {
      allRepairs.push(...(rep.repairs ?? []));
    }
    return summarizeRepairs(allRepairs);
  }, [jobReports]);

  const countByStatus = useMemo(() => {
    let failed = 0;
    let skipped = 0;
    let quarantinedFailed = 0;
    let all = 0;
    for (const entry of allJobEntries) {
      if (jobFilter !== 'all' && String(entry.job.run_id) !== jobFilter) continue;
      all += 1;
      if (entry.result.status === 'failed' || entry.result.status === 'error') {
        failed += 1;
        if (entry.result.quarantined) quarantinedFailed += 1;
      }
      if (entry.result.status === 'skipped') skipped += 1;
    }
    return { all, failed, skipped, quarantinedFailed };
  }, [allJobEntries, jobFilter]);

  const shardCountByJob = useMemo(() => {
    const map = new Map<string, number>();
    if (!group) return map;
    for (const j of group.jobs) {
      map.set(j.job, (map.get(j.job) ?? 0) + 1);
    }
    for (const m of group.missing) {
      map.set(m.job, (map.get(m.job) ?? 0) + 1);
    }
    return map;
  }, [group]);

  if (sessionLoading || (loading && !group && !error)) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>测试任务详情</h1>
          </div>
        </div>
        <Skeleton active paragraph={{ rows: 8 }} />
      </>
    );
  }

  if (isGuest) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>测试任务详情</h1>
          </div>
        </div>
        <Alert
          type="info"
          showIcon
          message="免登录演示模式不支持查看外部仓库的测试任务"
          description="请使用正式账号登录并切换到对应项目后查看。"
          action={
            <button type="button" className="btn mini" onClick={() => navigate('/settings')}>
              前往登录
            </button>
          }
        />
      </>
    );
  }

  if (error || !group) {
    return (
      <>
        <div className="intro">
          <div>
            <button
              type="button"
              className="link"
              style={{ marginBottom: 8 }}
              onClick={() => navigate(TASKS_PATH)}
            >
              <StudioIcon name="back" size={14} />
              返回测试任务列表
            </button>
            <h1>测试任务详情</h1>
          </div>
        </div>
        <Alert
          type="error"
          showIcon
          message={
            error?.status === 403
              ? '无权访问该测试任务'
              : error?.status === 404
                ? '未找到测试任务'
                : error?.status === 'invalid'
                  ? '无效的测试任务链接'
                  : '加载失败'
          }
          description={error?.message ?? '请稍后重试或返回测试任务列表'}
          action={
            <div className="row" style={{ gap: 8 }}>
              {groupId !== null && error?.status !== 404 && error?.status !== 403 ? (
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void fetchGroup(groupId)}
                >
                  重试
                </button>
              ) : null}
              <button
                type="button"
                className="btn mini"
                onClick={() => navigate(TASKS_PATH)}
              >
                返回列表
              </button>
            </div>
          }
        />
      </>
    );
  }

  const st = GROUP_STATUS_META[group.status] ?? GROUP_STATUS_META.collecting;
  const expectedTotal = group.jobs.length + group.missing.length;
  const hasResults = hasGroupResults(group);
  const teardownFailed = group.summary?.teardown_failed ?? 0;
  const flakyCount = group.summary?.flaky ?? 0;
  const retriesCount = group.summary?.retries ?? 0;
  const quarantinedCount = group.summary?.quarantined ?? 0;
  const quarantinedFailed = group.summary?.quarantined_failed ?? 0;
  const repairableCount = group.summary?.repairable ?? 0;
  const verdictTone =
    group.status === 'passed' ? ' pass' : '';
  const verdictStyle =
    group.status === 'collecting'
      ? {
          background: 'var(--heal-bg)',
          borderColor: 'var(--heal-border)',
          color: 'var(--heal-fg)',
        }
      : undefined;

  return (
    <>
      <div className="intro rintro">
        <div>
          <button
            type="button"
            className="link"
            style={{ marginBottom: 8 }}
            onClick={() => navigate(TASKS_PATH)}
          >
            <StudioIcon name="back" size={14} />
            返回测试任务列表
          </button>
          <div className="row wrap">
            <h1>测试任务 · #{group.id}</h1>
            <span className={st.cls}>门禁：{st.label}</span>
          </div>
          <div className="lead row wrap">
            <b style={{ color: 'var(--text-primary)' }}>{group.repo}</b>
            <i />
            <span className="mono">{group.branch}</span>
            <i />
            <Tooltip title={group.commit_sha}>
              <span className="mono">{group.commit_sha.slice(0, 7)}</span>
            </Tooltip>
            {group.pr_number ? (
              <>
                <i />
                <span className="mono">PR #{group.pr_number}</span>
              </>
            ) : null}
            <i />
            <span className="mono">
              Run {group.external_run_id} (Attempt #{group.attempt})
            </span>
            <i />
            <span>创建 {formatShortDateTime(group.created_at)}</span>
            <i />
            <span>
              {group.finalized_at
                ? `结束 ${formatShortDateTime(group.finalized_at)}`
                : '尚未收到结束信号'}
            </span>
          </div>
        </div>
        <div className="group">
          <button
            type="button"
            className="btn"
            disabled={refreshing}
            onClick={handleManualRefresh}
          >
            <StudioIcon name="refresh" size={15} />
            {refreshing ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>

      {/* Gate Verdict Banner */}
      <div className={`verdict${verdictTone}`} style={verdictStyle} role="status">
        <div className="row wrap" style={{ gap: 10 }}>
          <span className="row gap6">
            <StudioIcon
              name={
                group.status === 'passed'
                  ? 'check'
                  : group.status === 'collecting'
                    ? 'clock'
                    : 'alert'
              }
              size={18}
            />
            <strong>
              {group.status === 'passed'
                ? 'CI 门禁放行'
                : group.status === 'collecting'
                  ? '构建收集中（自动轮询中）'
                  : 'CI 门禁阻断'}
            </strong>
          </span>
          <span className="summary">
            {group.status === 'collecting'
              ? `已到达 ${group.jobs.length} / ${expectedTotal} 个预期 Job，等待其余 Job 上报及 finalize 结束信号。`
              : group.status === 'passed'
                ? `全部 ${expectedTotal} 个预期 Job 已上报且无阻断项。`
                : `共 ${group.reasons.length} 项阻断原因${
                    group.missing.length > 0 ? `，缺失 ${group.missing.length} 个预期 Job` : ''
                  }。${repairSummaryAll.total > 0 || repairableCount > 0 ? '原始失败构建不会因后续修复或 PR 变绿。' : ''}`}
          </span>
          {group.reasons.map((code) => {
            const meta = getGateReasonMeta(code);
            return (
              <Tooltip key={code} title={meta.desc}>
                <span className={meta.cls}>{meta.label}</span>
              </Tooltip>
            );
          })}
          {group.conclusion?.interrupted ? (
            <span className="pill bad">CI 中断信号</span>
          ) : null}
          {group.conclusion?.runner_failed ? (
            <span className="pill bad">Runner 失败信号</span>
          ) : null}
        </div>
      </div>

      {/* 4-Column KPI Row explicitly separating Gate, Raw Results, Risk, Repair */}
      <div className="metricrow">
        <div className="metric">
          <div className="row">
            <StudioIcon name="layers" size={15} />
            门禁与 Job 进度
          </div>
          <div className="num">
            {group.jobs.length}
            <span>/{expectedTotal}</span>
          </div>
          <div className="foot">
            {st.label}
            {group.missing.length > 0 ? ` · 缺失 ${group.missing.length}` : ' · 全部到达'}
            {group.reasons.length > 0 ? ` · ${group.reasons.length} 项阻断原因` : ''}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="pulse" size={15} />
            原始测试结果
          </div>
          <div className="num">
            {hasResults ? formatCountOrUnknown(group.summary, 'total', hasResults) : '未知'}
          </div>
          <div className="foot">
            {hasResults
              ? `通过率 ${formatPassRateOrUnknown(group.summary, hasResults)} · 通过 ${formatCountOrUnknown(group.summary, 'passed', hasResults)} · 失败 ${formatCountOrUnknown(group.summary, 'failed', hasResults)} · 异常 ${formatCountOrUnknown(group.summary, 'error', hasResults)} · 跳过 ${formatCountOrUnknown(group.summary, 'skipped', hasResults)}`
              : '等待 Job 上报（无结果时保留未知）'}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="alert" size={15} />
            重试、隔离与清理风险
          </div>
          <div className="num">
            {hasResults
              ? teardownFailed > 0
                ? teardownFailed
                : flakyCount
              : '未知'}
          </div>
          <div className="foot">
            {hasResults
              ? `清理失败 ${teardownFailed} · Flaky ${flakyCount} · 重试 ${retriesCount} · 隔离 ${quarantinedCount}（失败 ${quarantinedFailed}）`
              : '等待 Job 上报'}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="heal" size={15} />
            修复状态（独立于门禁）
          </div>
          <div className="num">
            {hasResults ? repairableCount : '未知'}
          </div>
          <div className="foot">
            {repairSummaryAll.total > 0
              ? `修复记录 ${repairSummaryAll.total} · 已开 PR ${repairSummaryAll.byStatus.pr_opened} · 已验证 ${repairSummaryAll.byStatus.verified} · 失败 ${repairSummaryAll.byStatus.verify_failed}`
              : hasResults
                ? '可修复候选数（不影响原始门禁）'
                : '等待 Job 上报'}
          </div>
        </div>
      </div>

      {/* Section 1: Arrived & Missing Jobs */}
      <section>
        <div className="head">
          <h2>
            <StudioIcon name="layers" size={18} />
            Job 明细
          </h2>
          <div className="meta">
            <span>每个 Job 仅统计配置的主报告来源，避免同一 UI 的 JSON 与 Allure 重复计数</span>
          </div>
        </div>

        {group.jobs.length === 0 ? (
          <div className="empty">
            {group.finalized_at
              ? '构建已结束，但没有任何 Job 上报结果（原始结果保留未知，门禁已阻断）。'
              : '暂无已上报的 Job，正在等待 CI Job 陆续到达...'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
            {group.jobs.map((job) => {
              const fmt = FORMAT_META[job.format] ?? { label: job.format, short: job.format };
              const matrixEntries = formatMatrixEntries(job.matrix);
              const showShard = job.shard > 1 || (shardCountByJob.get(job.job) ?? 1) > 1;
              const origUrl = safeExternalHttpsUrl(job.original_report_url);
              const execUrl = safeExternalHttpsUrl(job.execution_url);
              const jobReport = jobReports[job.run_id];
              const jobRepairs = summarizeRepairs(jobReport?.repairs ?? []);
              const jobHasCounts = typeof job.summary?.total === 'number';
              const jobFileCount = Object.keys(jobReport?.ci?.files ?? {}).length;

              return (
                <div
                  key={`${job.build_id}-${job.run_id}`}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 10,
                    padding: 16,
                    background: 'var(--bg-card)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div className="between wrap" style={{ gap: 10 }}>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <i className={`dot ${job.status === 'passed' ? 'ok' : 'bad'}`} />
                      <b style={{ fontSize: 15 }}>{job.job}</b>
                      <span className="pill font-mono">{job.root}</span>
                      <span className="pill">{fmt.label}</span>
                      {matrixEntries.map((entry) => (
                        <span key={entry} className="pill font-mono">
                          {entry}
                        </span>
                      ))}
                      {showShard ? (
                        <span className="pill font-mono">shard #{job.shard}</span>
                      ) : null}
                      <span className={job.status === 'passed' ? 'pill ok' : 'pill bad'}>
                        {job.status === 'passed' ? '门禁通过' : '门禁阻断'}
                      </span>
                      <span className={job.exit_code === 0 ? 'pill font-mono' : 'pill bad font-mono'}>
                        exit {job.exit_code}
                      </span>
                    </div>

                    <div className="row wrap" style={{ gap: 8 }}>
                      <button
                        type="button"
                        className="btn mini strong"
                        onClick={() => navigate(`/runs/${job.run_id}/report?groupId=${group.id}`)}
                      >
                        <StudioIcon name="report" size={13} />
                        查看运行报告
                      </button>
                      {origUrl ? (
                        <Tooltip title="私有原报告入口（如原 Allure / HTML 制品），需对应仓库访问权限">
                          <a
                            href={origUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn mini"
                          >
                            原始报告入口
                            <StudioIcon name="share" size={12} />
                          </a>
                        </Tooltip>
                      ) : (
                        <span className="sm muted">无原报告链接</span>
                      )}
                      {execUrl ? (
                        <a
                          href={execUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn mini"
                        >
                          CI 执行记录
                          <StudioIcon name="share" size={12} />
                        </a>
                      ) : null}
                    </div>
                  </div>

                  {/* Raw counts */}
                  <div className="row wrap sm" style={{ gap: 14 }}>
                    <span className="muted">原始结果：</span>
                    {jobHasCounts ? (
                      <>
                        <span className="mono">
                          总计 <b>{job.summary.total}</b>
                        </span>
                        <span className="mono ok">通过 {job.summary.passed ?? 0}</span>
                        <span className="mono bad">失败 {job.summary.failed ?? 0}</span>
                        <span className="mono bad">异常 {job.summary.error ?? 0}</span>
                        <span className="mono muted">跳过 {job.summary.skipped ?? 0}</span>
                        <span className="mono">
                          通过率 {formatPassRateOrUnknown(job.summary, true)}
                        </span>
                        {(job.summary.flaky ?? 0) > 0 ? (
                          <span className="pill warn">Flaky {job.summary.flaky}</span>
                        ) : null}
                        {(job.summary.retries ?? 0) > 0 ? (
                          <span className="pill">重试 {job.summary.retries}</span>
                        ) : null}
                        {(job.summary.quarantined ?? 0) > 0 ? (
                          <span className="pill warn">
                            隔离 {job.summary.quarantined}（失败 {job.summary.quarantined_failed ?? 0}）
                          </span>
                        ) : null}
                        {(job.summary.teardown_failed ?? 0) > 0 ? (
                          <span className="pill bad">
                            清理失败 {job.summary.teardown_failed}
                          </span>
                        ) : null}
                        {jobFileCount > 0 ? (
                          <span className="pill">私有附件 {jobFileCount}</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="pill warn">未知</span>
                    )}
                  </div>

                  {/* Job-level repair summary (separate from gate status) */}
                  <div className="row wrap sm" style={{ gap: 8 }}>
                    <span className="muted">修复状态：</span>
                    {jobRepairs.total > 0 ? (
                      <>
                        <span className="pill">修复尝试 {jobRepairs.total}</span>
                        {jobRepairs.byStatus.pr_opened > 0 ? (
                          <span className="pill ok">已开 PR {jobRepairs.byStatus.pr_opened}</span>
                        ) : null}
                        {jobRepairs.byStatus.verified > 0 ? (
                          <span className="pill ok">已验证 {jobRepairs.byStatus.verified}</span>
                        ) : null}
                        {jobRepairs.byStatus.verify_failed > 0 ? (
                          <span className="pill bad">验证失败 {jobRepairs.byStatus.verify_failed}</span>
                        ) : null}
                        {jobRepairs.byStatus.proposed > 0 ? (
                          <span className="pill">候选 {jobRepairs.byStatus.proposed}</span>
                        ) : null}
                        {jobRepairs.poMethod ? (
                          <span className="pill font-mono">PO：{jobRepairs.poMethod}</span>
                        ) : null}
                        {jobRepairs.publicationStatus ? (
                          <span className={PUBLICATION_STATUS_META[jobRepairs.publicationStatus].cls}>
                            {PUBLICATION_STATUS_META[jobRepairs.publicationStatus].label}
                          </span>
                        ) : null}
                        {jobRepairs.prUrl ? (
                          <a
                            href={jobRepairs.prUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="link accent sm"
                          >
                            查看修复 PR
                            <StudioIcon name="share" size={12} />
                          </a>
                        ) : null}
                      </>
                    ) : (job.summary?.repairable ?? 0) > 0 ? (
                      <span className="pill warn">
                        可修复候选 {job.summary.repairable}（未提交修复记录）
                      </span>
                    ) : (
                      <span className="muted">无修复记录</span>
                    )}
                  </div>

                  {/* Job-level gate reasons */}
                  {job.reasons.length > 0 ? (
                    <div className="row wrap" style={{ gap: 6 }}>
                      <span className="sm muted">Job 门禁原因：</span>
                      {job.reasons.map((code) => {
                        const meta = getGateReasonMeta(code);
                        return (
                          <Tooltip key={code} title={meta.desc}>
                            <span className={meta.cls}>{meta.label}</span>
                          </Tooltip>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {/* Missing / Pending Expected Jobs */}
        {group.missing.length > 0 ? (
          <div style={{ marginTop: 18 }}>
            <div className="sm sub" style={{ marginBottom: 8, fontWeight: 600 }}>
              未上报 / 缺失的预期 Job（{group.missing.length}）
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {group.missing.map((item) => {
                const fmt = FORMAT_META[item.format] ?? { label: item.format, short: item.format };
                const matrixEntries = formatMatrixEntries(item.matrix);
                const showShard = (item.shard ?? 1) > 1 || (shardCountByJob.get(item.job) ?? 1) > 1;
                return (
                  <div
                    key={expectedJobKey(item)}
                    style={{
                      border: '1px dashed var(--border-strong)',
                      borderRadius: 10,
                      padding: '12px 16px',
                      background: 'var(--bg-inset)',
                    }}
                  >
                    <div className="between wrap" style={{ gap: 10 }}>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <i className={`dot ${group.finalized_at ? 'bad' : 'warn'}`} />
                        <b>{item.job}</b>
                        <span className="pill font-mono">{item.root}</span>
                        <span className="pill">{fmt.label}</span>
                        {matrixEntries.map((entry) => (
                          <span key={entry} className="pill font-mono">
                            {entry}
                          </span>
                        ))}
                        {showShard ? (
                          <span className="pill font-mono">shard #{item.shard ?? 1}</span>
                        ) : null}
                        <span className="sm muted">原始结果：未知</span>
                      </div>
                      <span className={group.finalized_at ? 'pill bad' : 'pill warn'}>
                        {group.finalized_at ? '缺失上报（门禁阻断）' : '等待上报（收集中）'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* Section 2: Cross-Job Failure & Result Explorer */}
      <section>
        <div className="head">
          <h2>
            <StudioIcon name="bug" size={18} />
            跨 Job 结果与失败明细
          </h2>
          <div className="row wrap" style={{ gap: 8 }}>
            {group.jobs.length > 1 ? (
              <select
                className="cx-select"
                aria-label="按 Job 筛选"
                value={jobFilter}
                onChange={(e) => setJobFilter(e.target.value)}
              >
                <option value="all">全部 Job ({group.jobs.length})</option>
                {group.jobs.map((job) => (
                  <option key={job.run_id} value={String(job.run_id)}>
                    {job.job}
                    {job.shard > 1 ? ` #${job.shard}` : ''} ({FORMAT_META[job.format]?.short ?? job.format})
                  </option>
                ))}
              </select>
            ) : null}

            <div className="seg" role="group" aria-label="结果状态筛选">
              {(
                [
                  ['failed', `失败与异常 ${countByStatus.failed}`],
                  ...(countByStatus.quarantinedFailed > 0
                    ? [['quarantined_failed', `隔离失败 ${countByStatus.quarantinedFailed}`]]
                    : []),
                  ...(countByStatus.skipped > 0
                    ? [['skipped', `跳过 ${countByStatus.skipped}`]]
                    : []),
                  ['all', `全部 ${countByStatus.all}`],
                ] as Array<[DetailFilterMode, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={resultFilter === key}
                  className={resultFilter === key ? 'active' : ''}
                  onClick={() => setResultFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Per-job report fetch errors */}
        {Object.entries(jobErrors).map(([ridStr, errMsg]) => {
          const rid = Number(ridStr);
          const matchingJob = group.jobs.find((j) => j.run_id === rid);
          return (
            <Alert
              key={rid}
              type="error"
              showIcon
              style={{ marginTop: 12 }}
              message={`Job「${matchingJob?.job ?? `#${rid}`}」结果明细加载失败`}
              description={errMsg}
              action={
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void fetchJobReport(rid)}
                >
                  重试
                </button>
              }
            />
          );
        })}

        {group.jobs.length === 0 ? (
          <div className="empty">尚未收到任何 Job 的测试结果（保留未知）</div>
        ) : Object.values(loadingJobs).some(Boolean) && allJobEntries.length === 0 ? (
          <div className="empty">正在加载各 Job 结果明细...</div>
        ) : filteredEntries.length === 0 ? (
          <div className="empty">
            {resultFilter === 'failed'
              ? group.reasons.includes('empty_report')
                ? '存在空报告（未收集到有效测试用例）'
                : group.reasons.includes('all_skipped')
                  ? '全部用例均被跳过（可切换「跳过」或「全部」查看）'
                  : '当前筛选下没有失败或异常用例'
              : '当前筛选条件下暂无结果'}
          </div>
        ) : (
          <div style={{ marginTop: 8 }}>
            {filteredEntries.map(({ job, result, repair }) => {
              const tone = statusTone(result.status);
              const phaseMeta =
                result.status === 'failed' || result.status === 'error'
                  ? getFailurePhaseMeta(result.error_type)
                  : null;
              const repairMeta = repair ? REPAIR_STATUS_LABEL[repair.status] : null;
              return (
                <button
                  key={`${job.run_id}-${result.id}`}
                  type="button"
                  className="listrow result"
                  style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, padding: '14px 4px' }}
                  onClick={() => {
                    setDrawerRunId(job.run_id);
                    setDrawerResultId(result.id);
                    setDrawerOpen(true);
                  }}
                >
                  <div className="between wrap" style={{ gap: 8 }}>
                    <div className="row wrap min" style={{ gap: 6, flex: 1 }}>
                      <i className={`dot ${tone}`} />
                      <span className="bold" style={{ wordBreak: 'break-word' }}>
                        {result.title}
                      </span>
                      <span className="pill font-mono">
                        {job.job}
                        {job.shard > 1 ? `#${job.shard}` : ''} · {FORMAT_META[job.format]?.short ?? job.format}
                      </span>
                      {phaseMeta ? (
                        <Tooltip title={phaseMeta.desc}>
                          <span className={phaseMeta.cls}>{phaseMeta.label}</span>
                        </Tooltip>
                      ) : null}
                      {result.retry_count > 0 ? (
                        <span className={result.status === 'passed' ? 'pill warn' : 'pill'}>
                          {result.status === 'passed'
                            ? `重试通过 ×${result.retry_count}`
                            : `重试 ×${result.retry_count}`}
                        </span>
                      ) : null}
                      {result.quarantined ? <span className="pill warn">已隔离</span> : null}
                      {result.triage?.repairable ? (
                        <span className="pill warn">可修复候选</span>
                      ) : null}
                      {repairMeta && repair ? (
                        <span className={repairMeta.cls}>
                          {repair.layer} {repairMeta.label}
                        </span>
                      ) : null}
                    </div>
                    <div className="row" style={{ gap: 10 }}>
                      <span className="mono muted sm">{result.duration_ms} ms</span>
                      <span className={`mono status-col ${tone}`}>
                        {statusLabel(result.status)}
                      </span>
                      <StudioIcon name="right" size={14} />
                    </div>
                  </div>
                  {result.error_message ? (
                    <div
                      className="font-mono sm truncate"
                      style={{ color: 'var(--fail-fg)', paddingLeft: 16 }}
                    >
                      {result.error_message}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <ResultDetailDrawer
        runId={drawerRunId}
        resultId={drawerResultId}
        ciFiles={drawerRunId !== null ? jobReports[drawerRunId]?.ci?.files : undefined}
        repairs={drawerRunId !== null ? jobReports[drawerRunId]?.repairs : undefined}
        heals={pickResultHeals(drawerRunId !== null ? jobReports[drawerRunId] : null, drawerResultId)}
        onViewRepairs={
          drawerRunId !== null && jobReports[drawerRunId]?.ci
            ? () => navigate(`/runs/${drawerRunId}/report?groupId=${groupId}#ci-repair`)
            : undefined
        }
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
