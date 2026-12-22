import { useState } from 'react';
import type { ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { AnalysisPanel } from './AnalysisPanel';
import { isUnpassed, type JobResult } from './buildGroups/buildGroupUtils';
import { formatDateTime } from './cases/caseConstants';
import { CiRepairPanel } from './CiRepairPanel';
import { HealDiffList } from './HealDiffList';
import './report/report.css';
import { ReportAttachments } from './report/ReportAttachments';
import { ReportConclusion } from './report/ReportConclusion';
import { ReportJob } from './report/ReportJob';
import { ReportResults } from './report/ReportResults';
import { ReportSelection } from './report/ReportSelection';
import { ReportTechDetails } from './report/ReportTechDetails';
import {
  describeFaults,
  isCiUpload,
  TRIGGER_LABEL,
  type ResultFilterKey,
  type RunReport,
} from './report/reportUtils';
import { formatDuration } from './resultDetail/resultDetailUtils';
import { StudioIcon } from './StudioIcon';
import { ActionButton, PageHeader } from './ui';

export interface ReportViewProps {
  report: RunReport;
  /** 公开分享页：接口不返回附件、外部链接和修复记录，也不能打开结果详情 */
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
  onAnalysisUpdated?: (analysis: ApiSchemas['Analysis']) => void;
  onSelectResult?: (resultId: number) => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}

/** 分享页接口会隐去普通项目的明细，此时不返回接口定义版本 */
function isRedacted({ run }: RunReport): boolean {
  return run.trigger === 'ci' || run.env_snapshot.spec_version === '—';
}

/** 标题下的一行说明：什么时候、由谁触发、针对哪个版本 */
function describeRun(report: RunReport): string {
  const { run, ci } = report;
  const faultCount = describeFaults(run.env_snapshot.faults).length;
  return [
    run.started_at ? formatDateTime(run.started_at) : null,
    TRIGGER_LABEL[run.trigger],
    run.duration_ms !== null
      ? // CI 上报的是各条用例耗时之和，不是任务从开始到结束的时间
        `${isCiUpload(report) ? '用例累计耗时' : '耗时'} ${formatDuration(run.duration_ms)}`
      : null,
    ci ? `${ci.repo} · ${ci.branch}@${ci.commit_sha.slice(0, 7)}` : null,
    ci?.pr_number ? `PR #${ci.pr_number}` : null,
    faultCount > 0 ? `执行时开启了 ${faultCount} 项模拟故障` : null,
  ]
    .filter(Boolean)
    .join(' · ');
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
  onSelectResult,
  onInspectSymbol,
}: ReportViewProps) {
  const { isReadOnly } = useSession();
  const [filter, setFilter] = useState<ResultFilterKey>('all');

  const { run, selection, analysis, heals, results, ci, repairs } = report;
  const selectResult = readOnly ? undefined : onSelectResult;
  const files = !readOnly && ci ? Object.entries(ci.files) : [];
  const showRepairs = !readOnly && (Boolean(ci) || repairs.length > 0);
  const showCauses = results.some(isUnpassed);
  const hasAside = showCauses || selection !== null || heals.length > 0;
  const causes = analysis.status === 'done' ? analysis.clusters : [];

  const showFailures = () => {
    setFilter('failed');
    // 等筛选后的列表渲染完再定位
    window.setTimeout(() => {
      document.getElementById('detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <>
      <PageHeader
        title={`测试报告 · Run #${run.id}`}
        back={
          !readOnly && buildGroupId && onBackToGroup ? (
            <ActionButton
              size="small"
              icon={<StudioIcon name="back" size={13} />}
              onClick={onBackToGroup}
            >
              返回测试任务 #{buildGroupId}
            </ActionButton>
          ) : undefined
        }
        description={
          readOnly ? (
            <>
              <span>只读分享视图</span> · {describeRun(report)}
            </>
          ) : (
            describeRun(report)
          )
        }
        secondaryActions={
          <>
            {!readOnly && onRefresh ? (
              <ActionButton
                variant="icon"
                icon={<StudioIcon name="refresh" size={15} />}
                aria-label="刷新报告"
                title="刷新报告"
                loading={refreshing}
                onClick={onRefresh}
              />
            ) : null}
            {!readOnly && onOpenSharePage ? (
              <ActionButton icon={<StudioIcon name="eye" size={15} />} onClick={onOpenSharePage}>
                只读预览
              </ActionButton>
            ) : null}
            {!readOnly && onCopyShareLink ? (
              <ActionButton icon={<StudioIcon name="share" size={15} />} onClick={onCopyShareLink}>
                复制只读分享链接
              </ActionButton>
            ) : null}
            <ActionButton
              icon={<StudioIcon name="copy" size={15} />}
              loading={copyingMd}
              onClick={onCopyMarkdown}
            >
              复制 Markdown 摘要
            </ActionButton>
          </>
        }
        primaryAction={
          <ActionButton
            variant="primary"
            icon={<StudioIcon name="download" size={15} />}
            loading={exportingMd}
            onClick={onExportMarkdown}
          >
            导出 Markdown
          </ActionButton>
        }
      />

      <div className="ds-page">
        {readOnly && isRedacted(report) ? (
          <p className="ds-hint">
            公开只读摘要：已隐藏私有附件、原外部报告链接、测试名称与敏感诊断明细。
          </p>
        ) : null}

        <ReportConclusion
          report={report}
          gateReasons={readOnly ? [] : (jobContext?.reasons ?? [])}
          showRepairs={showRepairs && repairs.length > 0}
          onShowFailures={showFailures}
        />

        {!readOnly && jobContext ? (
          <ReportJob job={jobContext} showOriginalReport={!isReadOnly} />
        ) : null}

        <div className={hasAside ? 'rp-columns rp-columns--split' : 'rp-columns'}>
          <ReportResults
            results={results}
            causeIds={causes.map((item) => item.cluster_id)}
            filter={filter}
            onFilterChange={setFilter}
            onSelectResult={selectResult}
          />
          {hasAside ? (
            <div className="rp-aside">
              {showCauses ? (
                <section className="ds-field">
                  <h2 className="ds-heading rp-section-head">失败原因</h2>
                  <AnalysisPanel
                    runId={run.id}
                    analysis={analysis}
                    results={results}
                    readOnly={readOnly}
                    onUpdated={onAnalysisUpdated}
                    onSelectResult={selectResult}
                  />
                </section>
              ) : null}
              {selection ? <ReportSelection selection={selection} /> : null}
              {heals.length > 0 ? (
                <section className="ds-field">
                  <h2 className="ds-heading rp-section-head">脚本自愈</h2>
                  <HealDiffList heals={heals} />
                </section>
              ) : null}
            </div>
          ) : null}
        </div>

        {files.length > 0 ? (
          <ReportAttachments
            runId={run.id}
            files={files}
            // 只读访客也能下载这些文件，不能写成需要项目会话
            title={isReadOnly ? '附件' : '私有附件（需项目会话）'}
          />
        ) : null}

        {showRepairs ? (
          <div id="ci-repair">
            <CiRepairPanel
              runId={run.id}
              repairs={repairs}
              results={results}
              refreshing={refreshing}
              originalGateFailed={ci ? ci.gate.should_fail : run.status !== 'passed'}
              onRefresh={onRefresh}
              onSelectResult={selectResult}
              onInspectSymbol={onInspectSymbol}
            />
          </div>
        ) : null}

        <ReportTechDetails report={report} job={readOnly ? null : jobContext} />
      </div>
    </>
  );
}
