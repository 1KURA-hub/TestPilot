import { useNavigate } from 'react-router-dom';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, HelpTip, MetaList, StatusBadge, TechDetails } from '../ui';
import {
  createJobNamer,
  expectedJobKey,
  FORMAT_META,
  formatGateReasons,
  safeExternalHttpsUrl,
  type ExpectedJob,
  type GroupView,
  type JobResult,
} from './buildGroupUtils';
import { countRepairs, describeJobRepair } from './groupRepairs';
import { ResultCounts } from './ResultCounts';
import type { JobReport, JobReports } from './useBuildGroup';
import './buildGroups.css';

const describeSource = (item: Pick<ExpectedJob, 'root' | 'format'>) =>
  `${item.root} · ${FORMAT_META[item.format]?.label ?? item.format}`;

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children} <StudioIcon name="share" size={12} />
    </a>
  );
}

/** 修复进展。与门禁结论无关，只在有修复记录或可以尝试修复时显示。 */
function RepairLine({ job, report }: { job: JobResult; report: JobReport | undefined }) {
  // 结果还没有加载时，不知道有没有修复记录
  if (!report?.data) return null;
  const { repairs } = report.data;
  const repair = describeJobRepair(repairs);
  if (!repair) {
    return job.summary.repairable > 0 ? (
      <div className="ds-list-sub">
        有 {job.summary.repairable} 条失败可以尝试自动修复，还没有修复记录。
      </div>
    ) : null;
  }
  return (
    <div className="ds-list-sub tk-line">
      <span>
        修复记录 {repairs.length} 条：{countRepairs(repairs)}
      </span>
      {repair.poMethod ? <span className="tk-mono">PO：{repair.poMethod}</span> : null}
      <StatusBadge compact status={repair.status.kind} label={repair.status.label} />
      {repair.prUrl ? <ExternalLink href={repair.prUrl}>查看修复 PR</ExternalLink> : null}
    </div>
  );
}

function JobRow({
  job,
  name,
  report,
  isReadOnly,
  onOpenReport,
}: {
  job: JobResult;
  name: string;
  report: JobReport | undefined;
  isReadOnly: boolean;
  onOpenReport: () => void;
}) {
  const executionUrl = safeExternalHttpsUrl(job.execution_url);
  // 原始报告需要仓库权限，访客打不开
  const originalUrl = isReadOnly ? null : safeExternalHttpsUrl(job.original_report_url);
  const attachments = Object.keys(report?.data?.ci?.files ?? {}).length;
  const passed = job.status === 'passed';
  return (
    <li className="ds-list-item tk-row">
      <StatusBadge
        className="tk-status"
        status={passed ? 'passed' : 'failed'}
        label={passed ? '门禁通过' : '门禁阻断'}
      />
      <div className="ds-list-main">
        <div className="tk-line">
          <span className="tk-name">{name}</span>
          <span className="ds-list-sub">
            {describeSource(job)}
            {attachments > 0 ? ` · ${attachments} 个附件` : ''}
          </span>
        </div>
        {typeof job.summary.total === 'number' ? (
          <ResultCounts summary={job.summary} />
        ) : (
          <div className="ds-list-sub">原始结果：未知</div>
        )}
        {job.reasons.length > 0 ? (
          <div className="ds-list-sub">门禁原因：{formatGateReasons(job.reasons)}</div>
        ) : null}
        <RepairLine job={job} report={report} />
      </div>
      <div className="tk-actions">
        {originalUrl ? <ExternalLink href={originalUrl}>原始报告入口</ExternalLink> : null}
        {executionUrl ? <ExternalLink href={executionUrl}>CI 执行记录</ExternalLink> : null}
        <ActionButton size="small" onClick={onOpenReport}>
          查看运行报告
        </ActionButton>
      </div>
    </li>
  );
}

/** 已上报和还没有上报的 Job，以及排查问题时使用的编号 */
export function JobSection({
  group,
  reports,
  isReadOnly,
}: {
  group: GroupView;
  reports: JobReports;
  isReadOnly: boolean;
}) {
  const navigate = useNavigate();
  const nameOf = createJobNamer(group);
  const finished = group.finalized_at !== null;
  return (
    <section className="ds-field" aria-labelledby="tk-jobs">
      <div className="ds-row">
        <h2 id="tk-jobs" className="ds-heading">
          Job 明细
        </h2>
        <HelpTip label="Job 结果的统计方式">
          每个 Job 只统计配置中指定的那一份报告，同一批用例不会重复计数。
        </HelpTip>
      </div>
      {group.jobs.length + group.missing.length > 0 ? (
        <ul className="ds-list" aria-label="Job 列表">
          {group.jobs.map((job) => (
            <JobRow
              key={job.run_id}
              job={job}
              name={nameOf(job)}
              report={reports[job.run_id]}
              isReadOnly={isReadOnly}
              onOpenReport={() => navigate(`/runs/${job.run_id}/report?groupId=${group.id}`)}
            />
          ))}
          {group.missing.map((item) => (
            <li key={expectedJobKey(item)} className="ds-list-item tk-row">
              <StatusBadge
                className="tk-status"
                status={finished ? 'failed' : 'running'}
                label={finished ? '缺失上报（门禁阻断）' : '等待上报（收集中）'}
              />
              <div className="ds-list-main tk-line">
                <span className="tk-name">{nameOf(item)}</span>
                <span className="ds-list-sub">{describeSource(item)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ds-hint">没有 Job 上报结果。</p>
      )}
      <TechDetails>
        <MetaList
          dense
          columns={2}
          items={[
            { label: '提交 SHA', value: group.commit_sha, mono: true },
            {
              label: 'CI 运行',
              value: `${group.external_run_id}（第 ${group.attempt} 次执行）`,
              mono: true,
            },
            { label: '门禁原因代码', value: group.reasons.join('、'), mono: true },
            ...group.jobs.map((job) => ({
              key: `job-${job.run_id}`,
              label: nameOf(job),
              value: `退出码 ${job.exit_code} · 运行 #${job.run_id} · 构建 #${job.build_id}`,
              mono: true,
            })),
          ]}
        />
      </TechDetails>
    </section>
  );
}
