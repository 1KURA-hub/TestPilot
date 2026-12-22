import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ApiSchemas } from '../../api/client';
import { REPAIR_STATUS_VIEW, type AttemptInfo } from '../repairUtils';
import { describeResultReason } from '../report/reportUtils';
import { formatDuration, pickResultHeals } from '../resultDetail/resultDetailUtils';
import { ResultDetailDrawer } from '../ResultDetailDrawer';
import { describeResultStatus } from '../statusViews';
import { EmptyState, LoadError, StatusBadge } from '../ui';
import { useLast } from '../useLast';
import {
  createJobNamer,
  isUnpassed,
  sortFailuresFirst,
  type GroupView,
  type JobResult,
} from './buildGroupUtils';
import { latestRepair } from './groupRepairs';
import type { JobReports } from './useBuildGroup';
import './buildGroups.css';

type Result = ApiSchemas['Result-Output'];

interface Entry {
  job: JobResult;
  result: Result;
  repair: AttemptInfo | null;
}

type FilterKey = 'failed' | 'quarantined_failed' | 'skipped' | 'all';

const FILTERS: ReadonlyArray<{
  key: FilterKey;
  label: string;
  match: (result: Result) => boolean;
  /** 没有符合的用例时不显示这个选项 */
  optional?: boolean;
}> = [
  { key: 'failed', label: '未通过', match: isUnpassed },
  {
    key: 'quarantined_failed',
    label: '已隔离未通过',
    match: (result) => result.quarantined && isUnpassed(result),
    optional: true,
  },
  { key: 'skipped', label: '跳过', match: (result) => result.status === 'skipped', optional: true },
  { key: 'all', label: '全部', match: () => true },
];

/** 每行一个主状态，最多再加一个辅助状态：已隔离，或最近一次修复的状态 */
function ResultRow({
  entry: { result, repair },
  jobName,
  onOpen,
}: {
  entry: Entry;
  jobName: string | null;
  onOpen: () => void;
}) {
  const status = describeResultStatus(result);
  const facts = [
    jobName,
    describeResultReason(result),
    result.retry_count > 0 ? `执行 ${result.retry_count + 1} 次` : '',
    result.triage?.repairable && !repair ? '可尝试自动修复' : '',
  ].filter(Boolean);
  return (
    <li className="ds-list-item tk-row tk-row--open">
      <StatusBadge className="tk-status" status={status.kind} label={status.label} />
      <div className="ds-list-main">
        <button type="button" className="ds-case-open tk-open" onClick={onOpen}>
          {result.title}
        </button>
        {facts.length > 0 ? <div className="ds-list-sub">{facts.join(' · ')}</div> : null}
        {result.error_message ? (
          <div className="ds-list-sub ds-snippet tk-mono">{result.error_message}</div>
        ) : null}
      </div>
      <div className="tk-side">
        {result.quarantined ? (
          <StatusBadge compact status="pending_review" label="已隔离" />
        ) : repair ? (
          <StatusBadge
            compact
            status={REPAIR_STATUS_VIEW[repair.status].kind}
            label={`修复：${REPAIR_STATUS_VIEW[repair.status].label}`}
          />
        ) : null}
        <span>{formatDuration(result.duration_ms)}</span>
      </div>
    </li>
  );
}

/**
 * 当前筛选下没有内容时的说明。任务的门禁原因合并了所有 Job，不能用来说明筛选后的范围，
 * 因此按范围内的实际结果判断；missing 是范围内还没有上报的 Job 数。
 */
function describeEmpty(
  results: readonly Result[],
  filter: FilterKey,
  missing: number,
): { title: string; reason?: string } {
  const waiting = missing > 0 ? `还有 ${missing} 个 Job 没有上报结果。` : '';
  if (results.length === 0) {
    return { title: '没有收到用例结果', reason: `已上报的报告中没有任何用例。${waiting}` };
  }
  if (filter !== 'failed') return { title: '没有符合条件的用例' };
  if (results.every((result) => result.status === 'skipped')) {
    return {
      title: missing > 0 ? '已上报的用例都被跳过' : '所有用例都被跳过',
      reason: `可以切换到「跳过」或「全部」查看。${waiting}`,
    };
  }
  return missing > 0
    ? { title: '已上报的 Job 中没有未通过的用例', reason: waiting }
    : { title: '没有未通过的用例' };
}

/** 全部 Job 的用例结果。无论选择哪种筛选，没有通过的用例都排在最前。 */
export function ResultSection({
  group,
  reports,
  onReloadReport,
}: {
  group: GroupView;
  reports: JobReports;
  onReloadReport: (runId: number) => void;
}) {
  const navigate = useNavigate();
  const [jobFilter, setJobFilter] = useState('all');
  const [filterKey, setFilterKey] = useState<FilterKey>('failed');
  const [selected, setSelected] = useState<{ runId: number; resultId: number } | null>(null);
  const shown = useLast(selected);
  const shownReport = shown ? reports[shown.runId]?.data : undefined;

  const nameOf = createJobNamer(group);
  const jobs = group.jobs.filter(
    (job) => jobFilter === 'all' || String(job.run_id) === jobFilter,
  );
  const entries = useMemo<Entry[]>(() => {
    const all = group.jobs.flatMap((job) => {
      const data = reports[job.run_id]?.data;
      return (data?.results ?? []).map((result) => ({
        job,
        result,
        repair: latestRepair(data?.repairs ?? [], result.id),
      }));
    });
    return sortFailuresFirst(all, (entry) => entry.result);
  }, [group.jobs, reports]);

  const inJob = entries.filter(
    (entry) => jobFilter === 'all' || String(entry.job.run_id) === jobFilter,
  );
  const filter = FILTERS.find((item) => item.key === filterKey)!;
  const visible = inJob.filter((entry) => filter.match(entry.result));

  // 有 Job 的结果还没有返回时，数量不完整，不能说没有失败
  const pending = jobs.some((job) => {
    const report = reports[job.run_id];
    return !report || (report.loading && report.data === null);
  });
  const incomplete = jobs.some((job) => !reports[job.run_id]?.data);

  const renderList = () => {
    if (group.jobs.length === 0) {
      return group.status === 'collecting' ? (
        <EmptyState compact title="还没有用例结果" reason="Job 上报后会自动显示在这里。" />
      ) : (
        <EmptyState compact title="没有用例结果" reason="任务已经结束，但没有 Job 上报结果。" />
      );
    }
    if (visible.length > 0) {
      return (
        <ul className="ds-list" aria-label="用例结果列表">
          {visible.map((entry) => (
            <ResultRow
              key={`${entry.job.run_id}-${entry.result.id}`}
              entry={entry}
              jobName={group.jobs.length > 1 ? nameOf(entry.job) : null}
              onOpen={() => setSelected({ runId: entry.job.run_id, resultId: entry.result.id })}
            />
          ))}
        </ul>
      );
    }
    if (incomplete) {
      return !pending && inJob.length > 0 ? (
        <p className="ds-hint">已加载的 Job 中没有符合条件的用例。</p>
      ) : null;
    }
    return (
      <EmptyState
        compact
        {...describeEmpty(
          inJob.map((entry) => entry.result),
          filterKey,
          jobFilter === 'all' ? group.missing.length : 0,
        )}
      />
    );
  };

  return (
    <section className="ds-field" aria-labelledby="tk-results">
      <div className="ds-between">
        <h2 id="tk-results" className="ds-heading">
          用例结果
        </h2>
        {group.jobs.length > 0 ? (
          <div className="tk-filters">
            {group.jobs.length > 1 ? (
              <select
                className="cx-select"
                aria-label="按 Job 筛选"
                value={jobFilter}
                onChange={(event) => setJobFilter(event.target.value)}
              >
                <option value="all">全部 Job</option>
                {group.jobs.map((job) => (
                  <option key={job.run_id} value={String(job.run_id)}>
                    {nameOf(job)}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="seg" role="group" aria-label="结果状态筛选">
              {FILTERS.map(({ key, label, match, optional }) => {
                const count = inJob.filter((entry) => match(entry.result)).length;
                const active = key === filterKey;
                if (optional && count === 0 && !active) return null;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    className={active ? 'active' : undefined}
                    onClick={() => setFilterKey(key)}
                  >
                    {incomplete ? label : `${label} ${count}`}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {group.jobs.map((job) => {
        const error = reports[job.run_id]?.error;
        return (
          <LoadError
            key={job.run_id}
            message={error ? `${nameOf(job)} 的用例结果加载失败：${error}` : null}
            onRetry={() => onReloadReport(job.run_id)}
          />
        );
      })}
      {renderList()}
      {pending ? (
        <p className="ds-hint" role="status">
          正在加载用例结果…
        </p>
      ) : null}

      <ResultDetailDrawer
        runId={shown?.runId ?? null}
        resultId={shown?.resultId ?? null}
        ciFiles={shownReport?.ci?.files}
        repairs={shownReport?.repairs}
        heals={pickResultHeals(shownReport, shown?.resultId ?? null)}
        onViewRepairs={
          shown && shownReport?.ci
            ? () => navigate(`/runs/${shown.runId}/report?groupId=${group.id}#ci-repair`)
            : undefined
        }
        open={selected !== null}
        onClose={() => setSelected(null)}
      />
    </section>
  );
}
