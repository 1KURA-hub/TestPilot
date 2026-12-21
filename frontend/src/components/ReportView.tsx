import { Image, Popover, Tooltip } from 'antd';
import { useMemo, useState } from 'react';
import type { ApiSchemas } from '../api/client';
import { AnalysisPanel } from './AnalysisPanel';
import {
  FORMAT_META,
  formatMatrixEntries,
  getFailurePhaseMeta,
  getGateReasonMeta,
  safeExternalHttpsUrl,
  type JobResult,
} from './buildGroups/buildGroupUtils';
import { PrivateAttachmentItem } from './buildGroups/PrivateAttachmentItem';
import { formatDateTime } from './cases/caseConstants';
import { CiRepairPanel } from './CiRepairPanel';
import { HealDiffList } from './HealDiffList';
import { StudioIcon } from './StudioIcon';

type RunReport = ApiSchemas['RunReport'];
type Result = ApiSchemas['Result-Output'];
type Analysis = ApiSchemas['Analysis'];
type Heal = ApiSchemas['Heal'];
type Faults = ApiSchemas['Faults'];

export interface ReportViewProps {
  report: RunReport;
  readOnly?: boolean;
  buildGroupId?: number | null;
  jobContext?: JobResult | null;
  onBackToGroup?: () => void;
  exportingMd?: boolean;
  copyingMd?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onExportMarkdown: () => void;
  onCopyMarkdown: () => void;
  onCopyShareLink?: () => void;
  onOpenSharePage?: () => void;
  onAnalysisUpdated?: (analysis: Analysis) => void;
  onHealDecision?: (updatedHeal: Heal) => void;
  onSelectResult?: (resultId: number) => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}

type ResultFilterKey = 'all' | 'failed' | 'healed' | 'passed' | 'skipped' | 'flaky' | 'quarantined_failed';

const TRIGGER_LABEL: Record<RunReport['run']['trigger'], string> = {
  manual: '手动运行',
  regression: '精准回归',
  eval: '自动评测',
  ci: 'CI 触发',
  schedule: '定时任务',
};

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatTokens(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

function activeFaultTags(faults: Faults): Array<{ key: string; label: string }> {
  const tags: Array<{ key: string; label: string }> = [];
  if (faults.order_500) tags.push({ key: 'order_500', label: '创建订单异常 (500)' });
  if (faults.boundary_bug) tags.push({ key: 'boundary_bug', label: '数量上限错误' });
  if (faults.contract_v2) tags.push({ key: 'contract_v2', label: '接口字段变更 (v2)' });
  if (faults.ui_v2) tags.push({ key: 'ui_v2', label: '页面定位变化 (UI)' });
  if (faults.latency_ms && faults.latency_ms > 0) {
    tags.push({ key: 'latency_ms', label: `响应延迟 ${faults.latency_ms}ms` });
  }
  return tags;
}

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

export function ReportView({
  report,
  readOnly = false,
  buildGroupId = null,
  jobContext = null,
  onBackToGroup,
  exportingMd = false,
  copyingMd = false,
  refreshing = false,
  onRefresh,
  onExportMarkdown,
  onCopyMarkdown,
  onCopyShareLink,
  onOpenSharePage,
  onAnalysisUpdated,
  onHealDecision,
  onSelectResult,
  onInspectSymbol,
}: ReportViewProps) {
  const [statusFilter, setStatusFilter] = useState<ResultFilterKey>('all');

  const { run, overview, selection, analysis, heals, ai_usage: aiUsage, results, ci, repairs } = report;
  const faultTags = activeFaultTags(run.env_snapshot.faults);
  const triggerText = run.trigger === 'ci' ? (ci ? 'CI 上报' : 'CI 触发套件') : (TRIGGER_LABEL[run.trigger] ?? run.trigger);

  const rawPassPct = (overview.pass_rate * 100).toFixed(1);
  const healedPassPct = (overview.pass_rate_after_heal * 100).toFixed(1);
  const healGainPct = ((overview.pass_rate_after_heal - overview.pass_rate) * 100).toFixed(1);
  const totalTokens = aiUsage.prompt_tokens + aiUsage.completion_tokens;
  const clusterCount =
    analysis.status === 'done'
      ? (analysis.summary?.cluster_count ?? analysis.clusters.length)
      : 0;
  const verifiedRepairs = (repairs ?? []).filter(r => r.status === 'verified' || r.status === 'pr_opened').length;
  const pendingHeals = heals.filter((h) => h.decision === 'pending').length;

  const filterCounts = useMemo(() => {
    let failed = 0;
    let healed = 0;
    let passed = 0;
    let skipped = 0;
    let flaky = 0;
    let quarantinedFailed = 0;
    for (const item of results) {
      if (item.status === 'failed' || item.status === 'error') failed += 1;
      else if (item.status === 'healed') healed += 1;
      else if (item.status === 'passed') passed += 1;
      else if (item.status === 'skipped') skipped += 1;
      if (item.triage?.category === 'flaky' || (item.status === 'passed' && item.retry_count > 0)) {
        flaky += 1;
      }
      if (item.quarantined && (item.status === 'failed' || item.status === 'error')) {
        quarantinedFailed += 1;
      }
    }
    return { all: results.length, failed, healed, passed, skipped, flaky, quarantinedFailed };
  }, [results]);

  const filteredResults = useMemo(() => {
    if (statusFilter === 'all') return results;
    if (statusFilter === 'failed') {
      return results.filter((item) => item.status === 'failed' || item.status === 'error');
    }
    if (statusFilter === 'flaky') {
      return results.filter(
        (item) => item.triage?.category === 'flaky' || (item.status === 'passed' && item.retry_count > 0),
      );
    }
    if (statusFilter === 'quarantined_failed') {
      return results.filter(
        (item) => item.quarantined && (item.status === 'failed' || item.status === 'error'),
      );
    }
    return results.filter((item) => item.status === statusFilter);
  }, [results, statusFilter]);

  const shouldFailGate = ci?.gate ? ci.gate.should_fail : overview.failed > 0;
  const flakyTotal = overview.flaky ?? filterCounts.flaky;
  const quarantinedFailedTotal = overview.quarantined_failed ?? filterCounts.quarantinedFailed;
  const ciFileEntries = !readOnly && ci?.files ? Object.entries(ci.files) : [];
  const origReportUrl = !readOnly ? safeExternalHttpsUrl(jobContext?.original_report_url) : null;
  const execUrl = !readOnly ? safeExternalHttpsUrl(jobContext?.execution_url) : null;
  const isAllSkipped = overview.total > 0 && overview.skipped === overview.total;
  const nonCaseGateFail =
    shouldFailGate && overview.failed === 0 && overview.total > 0 && !isAllSkipped;

  const tickTotal = selection ? Math.max(1, Math.min(24, selection.total_count)) : 24;
  const tickLit = selection
    ? Math.round((selection.selected_count / Math.max(1, selection.total_count)) * tickTotal)
    : 0;

  const canInspectResult = !readOnly && Boolean(onSelectResult);

  const scrollToFailures = () => {
    setStatusFilter('failed');
    window.setTimeout(() => {
      document.getElementById('detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <>
      <div className="intro rintro">
        <div>
          <div className="row wrap">
            <h1>测试报告 · Run #{run.id}</h1>
            {readOnly ? <span className="pill">只读分享视图</span> : null}
          </div>
          <div className="lead row wrap">
            <span>{formatDateTime(run.started_at)}</span>
            <i />
            <span>耗时 {formatDuration(run.duration_ms)}</span>
            <i />
            <span>{triggerText}</span>
            <i />
            <span>接口 v{run.env_snapshot.spec_version}</span>
            {!readOnly && ci ? (
              <>
                <i />
                <span className="mono">
                  {ci.repo} · {ci.branch}@{ci.commit_sha.slice(0, 7)}
                  {ci.pr_number ? ` · PR #${ci.pr_number}` : ''}
                </span>
                <span className={ci.gate.should_fail ? 'pill bad' : 'pill ok'}>
                  {ci.gate.should_fail ? '门禁阻断' : '门禁放行'}
                </span>
              </>
            ) : null}
            <i />
            {faultTags.length > 0 ? (
              <Popover
                title="运行时的故障设置"
                content={
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
                    {faultTags.map((tag) => (
                      <div key={tag.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
                        <span>{tag.label}</span>
                        <span style={{ fontFamily: 'var(--font-mono)', opacity: 0.65 }}>{tag.key}</span>
                      </div>
                    ))}
                  </div>
                }
              >
                <button type="button" className="link">
                  <StudioIcon name="zap" size={14} />
                  {faultTags.length} 项故障
                </button>
              </Popover>
            ) : (
              <span>无故障基准</span>
            )}
          </div>
        </div>
        <div className="group">
          {!readOnly && onRefresh ? (
            <button type="button" className="btn" disabled={refreshing} onClick={onRefresh}>
              <StudioIcon name="refresh" size={15} />
              刷新
            </button>
          ) : null}
          {!readOnly && onOpenSharePage ? (
            <button type="button" className="btn" onClick={onOpenSharePage}>
              <StudioIcon name="eye" size={15} />
              只读预览
            </button>
          ) : null}
          {!readOnly && onCopyShareLink ? (
            <button type="button" className="btn" onClick={onCopyShareLink}>
              <StudioIcon name="share" size={15} />
              复制只读分享链接
            </button>
          ) : null}
          <button type="button" className="btn" disabled={copyingMd} onClick={onCopyMarkdown}>
            <StudioIcon name="copy" size={15} />
            复制 Markdown 摘要
          </button>
          <button type="button" className="btn strong" disabled={exportingMd} onClick={onExportMarkdown}>
            <StudioIcon name="download" size={15} />
            导出 Markdown
          </button>
        </div>
      </div>

      {!readOnly && (buildGroupId || jobContext) ? (
        <div
          className="between wrap mb"
          style={{
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-inset)',
            borderRadius: 10,
            padding: '10px 14px',
            gap: 10,
          }}
        >
          <div className="row wrap" style={{ gap: 8 }}>
            {buildGroupId && onBackToGroup ? (
              <button type="button" className="btn mini" onClick={onBackToGroup}>
                <StudioIcon name="back" size={13} />
                返回构建汇总 #{buildGroupId}
              </button>
            ) : null}
            {jobContext ? (
              <>
                <span className="pill font-mono">Job: {jobContext.job}</span>
                <span className="pill font-mono">{jobContext.root}</span>
                <span className="pill">
                  {FORMAT_META[jobContext.format]?.label ?? jobContext.format}
                </span>
                {formatMatrixEntries(jobContext.matrix).map((entry) => (
                  <span key={entry} className="pill font-mono">
                    {entry}
                  </span>
                ))}
                {jobContext.shard > 1 ? (
                  <span className="pill font-mono">shard #{jobContext.shard}</span>
                ) : null}
                <span
                  className={jobContext.exit_code === 0 ? 'pill font-mono' : 'pill bad font-mono'}
                >
                  exit {jobContext.exit_code}
                </span>
              </>
            ) : null}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            {origReportUrl ? (
              <Tooltip title="私有原报告入口（如原 Allure / HTML 制品），需对应仓库权限">
                <a
                  href={origReportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn mini"
                >
                  原始报告入口
                  <StudioIcon name="share" size={12} />
                </a>
              </Tooltip>
            ) : null}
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
      ) : null}

      {readOnly && run.trigger === 'ci' ? (
        <div
          className="mb sm sub"
          style={{
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-inset)',
            borderRadius: 8,
            padding: '8px 12px',
          }}
        >
          公开只读摘要：已隐藏私有附件、原外部报告链接、测试名称与敏感诊断明细。
        </div>
      ) : null}

      {overview.total > 0 || Boolean(ci?.gate) ? (
        <div className={`verdict${shouldFailGate ? '' : ' pass'}`} role="status">
          <div className="row wrap">
            <span className="row gap6">
              <StudioIcon name={shouldFailGate ? 'alert' : 'check'} size={18} />
              <strong>
                {ci
                  ? shouldFailGate
                    ? 'CI 门禁阻断'
                    : 'CI 门禁放行'
                  : shouldFailGate
                    ? '建议阻断发布'
                    : '允许发布'}
              </strong>
            </span>
            <span className="summary">
              {overview.total === 0
                ? shouldFailGate
                  ? '空报告：未收集到任何有效测试结果，门禁阻断'
                  : '暂无测试结果（保留未知）'
                : isAllSkipped && shouldFailGate
                  ? `全部 ${overview.total} 条用例均被跳过（无有效执行），门禁阻断`
                  : nonCaseGateFail
                    ? '存在非用例失败的门禁阻断项（如进程非零退出、清理异常或运行器失败）'
                    : shouldFailGate
                      ? `${clusterCount > 0 ? `${clusterCount} 个代码缺陷影响 ` : ''}${overview.failed} 条执行结果${
                          quarantinedFailedTotal > 0 ? `（含 ${quarantinedFailedTotal} 条已隔离失败）` : ''
                        }${flakyTotal > 0 ? `，${flakyTotal} 条重试通过` : ''}${
                          overview.healed > 0 ? `，另有 ${overview.healed} 条自愈通过` : ''
                        }`
                      : overview.failed > 0 && quarantinedFailedTotal === overview.failed
                        ? `全部 ${quarantinedFailedTotal} 条失败均来自已隔离用例，门禁放行（仍保留失败记录）`
                        : `全部 ${overview.total} 条执行通过${flakyTotal > 0 ? `，含 ${flakyTotal} 条重试通过` : ''}${
                            overview.healed > 0 ? `，含 ${overview.healed} 条自愈` : ''
                          }`}
            </span>
            {!readOnly && jobContext && jobContext.reasons.length > 0
              ? jobContext.reasons.map((code) => {
                  const meta = getGateReasonMeta(code);
                  return (
                    <Tooltip key={code} title={meta.desc}>
                      <span className={meta.cls}>{meta.label}</span>
                    </Tooltip>
                  );
                })
              : null}
          </div>
          {overview.failed > 0 ? (
            <button type="button" className="link" onClick={scrollToFailures}>
              查看失败项
              <StudioIcon name="arrow" size={14} />
            </button>
          ) : (
            <span className="mono sm">P95 {overview.p95_case_ms} ms</span>
          )}
        </div>
      ) : null}

      <div className="metricrow">
        <div className="metric">
          <div className="row">
            <StudioIcon name="pulse" size={15} />
            {ci ? '原始通过率' : '自愈后通过率'}
          </div>
          <div className="num">
            {overview.total > 0 ? (
              <>
                {ci ? rawPassPct : healedPassPct}
                <span>%</span>
              </>
            ) : (
              '未知'
            )}
          </div>
          <div className="foot">
            {overview.total > 0 ? (
              <>
                {ci ? '修复验证不改变原始结果' : `原始 ${rawPassPct}%`}
                {overview.healed > 0 ? (
                  <span className="ok" style={{ marginLeft: 10 }}>
                    ↑ {healGainPct} 个百分点
                  </span>
                ) : null}
              </>
            ) : (
              '无有效测试结果（保留未知）'
            )}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="filter" size={15} />
            {selection ? '回归集压缩率' : '执行总数'}
          </div>
          <div className="num">
            {selection ? (
              <>
                {(selection.compression_ratio * 100).toFixed(1)}
                <span>%</span>
              </>
            ) : (
              overview.total
            )}
          </div>
          <div className="foot">
            {selection
              ? `选中 ${selection.selected_count} / ${selection.total_count} 条用例`
              : `通过 ${overview.passed}${ci ? "" : ` · 自愈 ${overview.healed}`} · 失败 ${overview.failed}${
                  flakyTotal > 0 ? ` · Flaky ${flakyTotal}` : ''
                }${quarantinedFailedTotal > 0 ? ` · 隔离失败 ${quarantinedFailedTotal}` : ''}`}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="bug" size={15} />
            失败根因
          </div>
          <div className="num">{clusterCount > 0 ? clusterCount : overview.failed}</div>
          <div className="foot">
            {overview.failed > 0
              ? `${overview.failed} 条失败 · 归为 ${clusterCount || 1} 组`
              : '未发现失败'}
          </div>
        </div>

        <div className="metric">
          <div className="row">
            <StudioIcon name="heal" size={15} />
            已验证自愈
          </div>
          <div className="num">{ci ? verifiedRepairs : heals.length}</div>
          <div className="foot">
            {ci ? (
              <a className="link" href="#ci-repair">查看 CI 修复证据</a>
            ) : heals.length > 0
              ? `${heals.filter((h) => h.heal_type === 'locator').length} 个定位器 · ${heals.filter((h) => h.heal_type === 'field_drift').length} 个字段`
              : `P95 用例耗时 ${overview.p95_case_ms} ms`}
          </div>
        </div>
      </div>

      <div className="cols reportcols">
        <div>
          <section>
            <div className="head">
              <h2>
                <StudioIcon name="nodes" size={18} />
                失败根因
              </h2>
              <div className="meta">
                {analysis.status === 'done' && analysis.summary
                  ? `${analysis.summary.failed_total} 条失败归为 ${analysis.summary.cluster_count} 组`
                  : analysis.status === 'skipped'
                    ? '无失败'
                    : ''}
              </div>
            </div>
            <AnalysisPanel
              runId={run.id}
              analysis={analysis}
              results={results}
              readOnly={readOnly}
              onUpdated={onAnalysisUpdated}
              onSelectResult={canInspectResult ? onSelectResult : undefined}
            />
          </section>

          <section id="detail">
            <div className="head">
              <h2>用例明细</h2>
              <div className="seg" role="group" aria-label="按状态筛选">
                {(
                  [
                    ['all', `全部 ${filterCounts.all}`],
                    ['failed', `失败 ${filterCounts.failed}`],
                    ...(filterCounts.quarantinedFailed > 0
                      ? [['quarantined_failed', `隔离失败 ${filterCounts.quarantinedFailed}`]]
                      : []),
                    ...(filterCounts.flaky > 0
                      ? [['flaky', `Flaky ${filterCounts.flaky}`]]
                      : []),
                    ['healed', `自愈 ${filterCounts.healed}`],
                    ['passed', `通过 ${filterCounts.passed}`],
                    ...(filterCounts.skipped > 0
                      ? [['skipped', `跳过 ${filterCounts.skipped}`]]
                      : []),
                  ] as Array<[ResultFilterKey, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={statusFilter === key}
                    className={statusFilter === key ? 'active' : ''}
                    onClick={() => setStatusFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredResults.length === 0 ? (
              <div className="empty">当前筛选条件下暂无结果</div>
            ) : (
              <Image.PreviewGroup>
                {filteredResults.map((item) => {
                  const tone = statusTone(item.status);
                  const phaseMeta =
                    item.status === 'failed' || item.status === 'error'
                      ? getFailurePhaseMeta(item.error_type)
                      : null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="listrow result"
                      disabled={!canInspectResult}
                      onClick={() => canInspectResult && onSelectResult?.(item.id)}
                    >
                      <span className="grow row gap6 min" style={{ flexWrap: 'wrap' }}>
                        <i className={`dot ${tone}`} />
                        <span className="truncate">{item.title}</span>
                        {phaseMeta && item.error_type !== 'assertion' ? (
                          <span className={phaseMeta.cls}>{phaseMeta.label}</span>
                        ) : null}
                        {item.status === 'passed' && item.retry_count > 0 ? (
                          <span className="pill warn">重试通过 ×{item.retry_count}</span>
                        ) : item.retry_count > 0 ? (
                          <span className="pill">重试 ×{item.retry_count}</span>
                        ) : null}
                        {item.quarantined ? <span className="pill warn">已隔离</span> : null}
                        {item.triage?.repairable ? <span className="pill warn">可修复</span> : null}
                      </span>
                      <span className="muted truncate ep mono">
                        {item.case_type === 'api' ? 'API' : item.case_type === 'ui' ? 'UI' : 'CI'} · {item.duration_ms}ms
                      </span>
                      {item.screenshot ? (
                        <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
                          <Image
                            src={item.screenshot}
                            alt={`${item.title} 截图`}
                            width={34}
                            height={22}
                            style={{ objectFit: 'cover', borderRadius: 3 }}
                          />
                        </span>
                      ) : null}
                      <span className={`mono status-col ${tone}`}>
                        {item.cluster_id
                          ? `${item.cluster_id} · ${statusLabel(item.status)}`
                          : statusLabel(item.status)}
                      </span>
                      <StudioIcon name="right" size={14} />
                    </button>
                  );
                })}
              </Image.PreviewGroup>
            )}
          </section>
        </div>

        <div>
          {selection ? (
            <section>
              <div className="head">
                <h2>
                  <StudioIcon name="branch" size={18} />
                  精准回归选集
                </h2>
                <div className="meta">
                  <span>{selection.breaking_changes} 项不兼容变更</span>
                </div>
              </div>
              <div className="mt">
                <div className="between">
                  <b>
                    选中 {selection.selected_count}{' '}
                    <span className="muted">/ {selection.total_count} 条</span>
                  </b>
                  <small>跳过 {Math.max(0, selection.total_count - selection.selected_count)} 条</small>
                </div>
                <div className="ticks" role="img" aria-label={`已选 ${selection.selected_count} 条`}>
                  {Array.from({ length: tickTotal }, (_, i) => (
                    <i key={i} className={i < tickLit ? 'lit' : undefined} />
                  ))}
                </div>
                {selection.top_changes.map((item, idx) => (
                  <div key={idx} className="change">
                    <span className="mono accent">0{idx + 1}</span>
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {!ci && <section>
            <div className="head">
              <h2>
                <StudioIcon name="heal" size={18} />
                脚本自愈
              </h2>
              <div className="meta">
                {readOnly
                  ? `${heals.length} 项已验证`
                  : pendingHeals > 0
                    ? `${pendingHeals} 项待确认`
                    : `${heals.length} 项记录`}
              </div>
            </div>
            <HealDiffList
              heals={heals}
              readOnly={readOnly}
              onDecision={onHealDecision}
            />
          </section>}
        </div>
      </div>

      {!readOnly && ciFileEntries.length > 0 ? (
        <section className="mt">
          <div className="head">
            <h2>
              <StudioIcon name="doc" size={18} />
              私有附件（需项目会话）
            </h2>
            <div className="meta">
              <span>{ciFileEntries.length} 个脱敏附件 · 不会出现在公开分享链接中</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {ciFileEntries.map(([artifactId, filePath]) => (
              <PrivateAttachmentItem
                key={artifactId}
                runId={run.id}
                artifactId={artifactId}
                fileName={filePath}
              />
            ))}
          </div>
        </section>
      ) : null}

      {!readOnly && (ci !== null || (repairs && repairs.length > 0)) ? (
        <div className="mt" id="ci-repair">
          <CiRepairPanel
            runId={run.id}
            repairs={repairs ?? []}
            results={results}
            refreshing={refreshing}
            originalGateFailed={shouldFailGate}
            onRefresh={onRefresh}
            onSelectResult={canInspectResult ? onSelectResult : undefined}
            onInspectSymbol={!readOnly ? onInspectSymbol : undefined}
          />
        </div>
      ) : null}

      <footer className="cx-footer">
        <span className="row">
          <StudioIcon name="spark" size={15} />
          AI 用量　{aiUsage.calls} 次调用　{formatTokens(totalTokens)} Tokens　缓存命中{' '}
          {formatPct(aiUsage.cache_hit_rate)}
        </span>
        <span>
          {readOnly ? '只读分享视图 · ' : ''}Run #{run.id}　/　TestPilot AI
        </span>
      </footer>
    </>
  );
}
