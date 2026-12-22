import { Link } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { useSession } from '../../contexts/SessionContext';
import {
  ANCESTRY_LABEL,
  buildGithubActionsRunUrl,
  buildGithubCommitUrl,
  getLatestRegression,
  getPrNumber,
  PUBLICATION_STATUS_KIND,
  PUBLICATION_STATUS_META,
  PULL_EVENT_STATUS,
  REGRESSION_OUTCOME_KIND,
  describeRegression,
  type RegressionOutcome,
} from '../generations/publicationUtils';
import { safeHttpsUrl, type RepairPublication } from '../repairUtils';
import { MetaList, StatusBadge, TechDetails } from '../ui';
import { ExternalLink } from './ExternalLink';

const STATUS_NOTE: Record<RepairPublication['status'], string> = {
  requested: '已申请创建 Draft PR，等待仓库 CI 处理。',
  draft: 'Draft PR 已创建，请人工检查后再合并。',
  review: 'PR 正在等待人工审核，平台不会自动合并。',
  rejected: 'PR 没有通过审核，修改没有合并。',
  closed: 'PR 没有合并就已关闭。',
  changed: 'PR 中的代码与验证时不一致，需要重新验证。',
  merged: 'PR 已合并，等待默认分支执行回归。',
  admitted: '修改已合并，并在默认分支的回归中执行过。',
  removed: '这条用例已从默认分支删除，或不再被回归执行，历史记录仍保留。',
};

function describeStatus({ status }: RepairPublication, outcome: RegressionOutcome | undefined): string {
  // 回归跑过但没有执行这条用例时，状态仍是 merged，不能再写等待回归
  return status === 'merged' && outcome
    ? 'PR 已合并，但还没有确认这条用例已入库。'
    : STATUS_NOTE[status];
}

/** 合并后的回归没有执行这条用例时，用户接下来要做的事 */
const NEXT_STEP: Partial<Record<RegressionOutcome, string>> = {
  skipped: '请检查跳过条件。',
  uncollected: '请打开测试任务排查原因。',
  missing: '请确认合并的内容是否完整。',
};

/** 最近一次回归没有通过时的说明。用例入库后，回归没有得到结果不会改变入库状态。 */
function describeOutcome({ status, regressions = [] }: RepairPublication): string | null {
  const last = regressions.length - 1;
  const outcome = regressions[last]?.outcome;
  if (!outcome || outcome === 'passed') return null;
  return status === 'admitted' && outcome !== 'failed'
    ? '这次回归没有得到这条用例的有效结果，之前的入库记录仍然有效。'
    : describeRegression(regressions, last).detail;
}

export function RepairPublicationSection({ publication }: { publication: RepairPublication }) {
  const { isReadOnly } = useSession();
  const latest = getLatestRegression(publication);
  const outcomeNote = describeOutcome(publication);
  const prNumber = getPrNumber(publication);
  const prUrl = safeHttpsUrl(publication.pr_url);
  const sourceUrl = safeHttpsUrl(publication.source_url);
  const mergeUrl = buildGithubCommitUrl(publication.repo, publication.merge_sha);
  const events = publication.events ?? [];
  const regressions = publication.regressions ?? [];
  const prLabel = prNumber ? `PR #${prNumber}` : '打开 PR';

  return (
    <div
      className="rpr-section rpr-section--divided"
      data-testid={`repair-publication-${publication.repair_id}`}
    >
      <div className="ds-row">
        <h5 className="rpr-section-title">修复 PR</h5>
        <StatusBadge
          status={PUBLICATION_STATUS_KIND[publication.status]}
          label={PUBLICATION_STATUS_META[publication.status].label}
        />
      </div>
      <p className="ds-hint">{describeStatus(publication, latest?.outcome)}</p>
      {latest ? (
        <>
          <div className="ds-row">
            <span className="ds-hint">最近一次回归</span>
            <StatusBadge
              compact
              status={REGRESSION_OUTCOME_KIND[latest.outcome]}
              label={describeRegression(regressions, regressions.length - 1).label}
            />
            <Link to={`${TASKS_PATH}/${latest.group_id}`}>测试任务 #{latest.group_id}</Link>
            {latest.run_id ? (
              <Link to={`/runs/${latest.run_id}/report`}>回归报告 #{latest.run_id}</Link>
            ) : null}
          </div>
          {outcomeNote ? (
            <p className="ds-hint">
              {outcomeNote}
              {/* 只读访客不能处理，不显示下一步 */}
              {publication.status === 'merged' && !isReadOnly ? NEXT_STEP[latest.outcome] : null}
            </p>
          ) : null}
        </>
      ) : null}
      {prNumber || prUrl || sourceUrl || mergeUrl ? (
        <div className="ds-row">
          {prUrl ? (
            <ExternalLink href={prUrl}>{prLabel}</ExternalLink>
          ) : prNumber ? (
            <span className="ds-hint">{prLabel}</span>
          ) : null}
          {mergeUrl && publication.merge_sha ? (
            <ExternalLink href={mergeUrl}>合并提交 {publication.merge_sha.slice(0, 7)}</ExternalLink>
          ) : null}
          {sourceUrl ? <ExternalLink href={sourceUrl}>查看默认分支源码</ExternalLink> : null}
        </div>
      ) : null}

      <TechDetails title="PR 与回归记录">
        <div className="rpr-section">
          {events.length > 0 ? (
            <ul className="rpr-records" aria-label="PR 状态记录">
              {events.map((event, index) => {
                const status = PULL_EVENT_STATUS[event.state];
                const actionsUrl = buildGithubActionsRunUrl(publication.repo, event.run_id);
                return (
                  <li key={`${event.run_id}-${event.attempt}-${index}`}>
                    <StatusBadge compact status={status.kind} label={status.label} />
                    <span className="rpr-mono">head {event.head_sha.slice(0, 7)}</span>
                    {event.merge_sha ? (
                      <span className="rpr-mono">merge {event.merge_sha.slice(0, 7)}</span>
                    ) : null}
                    {event.ancestry ? <span>{ANCESTRY_LABEL[event.ancestry]}</span> : null}
                    {event.full_regression ? <span>全量回归</span> : null}
                    {event.group_id ? (
                      <Link to={`${TASKS_PATH}/${event.group_id}`}>测试任务 #{event.group_id}</Link>
                    ) : null}
                    {actionsUrl ? (
                      <ExternalLink href={actionsUrl}>Actions #{event.run_number}</ExternalLink>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {regressions.length > 0 ? (
            <ul className="rpr-records" aria-label="默认分支回归记录">
              {regressions.map((item, index) => (
                <li key={`${item.group_id}-${index}`}>
                  <StatusBadge
                    compact
                    status={REGRESSION_OUTCOME_KIND[item.outcome]}
                    label={describeRegression(regressions, index).label}
                  />
                  <span className="rpr-mono">{item.commit_sha.slice(0, 7)}</span>
                  <Link to={`${TASKS_PATH}/${item.group_id}`}>测试任务 #{item.group_id}</Link>
                  {item.run_id ? (
                    <Link to={`/runs/${item.run_id}/report`}>回归报告 #{item.run_id}</Link>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          <MetaList
            dense
            columns={2}
            items={[
              { label: '修复分支', value: publication.head_branch, mono: true },
              { label: '目标分支', value: publication.branch, mono: true },
              { label: '基线提交', value: publication.baseline, mono: true },
              { label: '合并提交', value: publication.merge_sha, mono: true },
              { label: '须覆盖的调用方', value: `${publication.callers.length} 个` },
              { label: '工作流', value: publication.workflow, mono: true },
              { label: 'candidate_sha256', value: publication.candidate_sha256, mono: true },
              { label: 'artifact_sha256', value: publication.artifact_sha256, mono: true },
              { label: 'approval_digest', value: publication.approval_digest, mono: true },
              { label: 'evidence_digest', value: publication.evidence_digest, mono: true },
            ]}
          />
        </div>
      </TechDetails>
    </div>
  );
}
