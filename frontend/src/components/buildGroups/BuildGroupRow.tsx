import { Link } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { StatusBadge } from '../ui';
import {
  formatGateReasons,
  formatShortDateTime,
  GROUP_STATUS_META,
  hasGroupResults,
  type GroupView,
} from './buildGroupUtils';
import { ResultCounts } from './ResultCounts';
import './buildGroups.css';

/** 任务列表中的一行：门禁状态、名称和来源、用例数量、门禁原因 */
export function BuildGroupRow({ group }: { group: GroupView }) {
  const status = GROUP_STATUS_META[group.status];
  const collecting = group.status === 'collecting';
  const missing = group.missing.length;
  const facts = [
    group.branch,
    group.commit_sha.slice(0, 7),
    group.pr_number ? `PR #${group.pr_number}` : '',
    `Job ${group.jobs.length}/${group.jobs.length + missing}${
      missing > 0 && !collecting ? `（缺失 ${missing}）` : ''
    }`,
  ].filter(Boolean);

  return (
    <li className="ds-list-item tk-row tk-row--open">
      <StatusBadge className="tk-status" status={status.kind} label={status.label} />
      <div className="ds-list-main">
        <div className="tk-line">
          <Link className="tk-open tk-name" to={`${TASKS_PATH}/${group.id}`}>
            {group.repo} <span className="tk-id">#{group.id}</span>
          </Link>
          <span className="ds-list-sub">{facts.join(' · ')}</span>
        </div>
        {hasGroupResults(group) ? (
          <ResultCounts summary={group.summary} />
        ) : (
          <div className="ds-list-sub">
            原始结果：{collecting ? '未知（等待 Job 上报）' : '未知（没有 Job 上报）'}
          </div>
        )}
        {group.reasons.length > 0 ? (
          <div className="ds-list-sub">门禁原因：{formatGateReasons(group.reasons)}</div>
        ) : null}
      </div>
      <span className="tk-side">{formatShortDateTime(group.finalized_at ?? group.created_at)}</span>
    </li>
  );
}
