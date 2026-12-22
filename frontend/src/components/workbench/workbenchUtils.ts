import type { ApiSchemas } from '../../api/client';
import {
  getGateReasonMeta,
  hasGroupResults,
  type GroupView,
} from '../buildGroups/buildGroupUtils';
import {
  deriveImpactConclusion,
  describeTaskStatus,
  isManualOnly,
  isManualTask,
} from '../regression/gitRegressionUtils';
import type { StatusView } from '../ui';

type Run = ApiSchemas['Run'];
type RegressionTask = ApiSchemas['Task'];
type RepositoryView = ApiSchemas['RepositoryView'];

export interface RegressionHistory {
  repositoryId: number;
  tasks: readonly RegressionTask[];
}

/** 最近一个已结束并收到用例结果的任务。执行中的任务只有部分结果，空报告没有用例，都不能用来计算通过率。 */
export function findLatestResult(groups: readonly GroupView[]): GroupView | null {
  return (
    groups.find(
      (group) => group.status !== 'collecting' && hasGroupResults(group) && group.summary.total > 0,
    ) ?? null
  );
}

/** 一个测试目录的执行范围：全部用例，或选中的用例 */
type RootScope = 'all' | ReadonlySet<string>;
type Scope = ReadonlyMap<string, RootScope>;
/** 由回归任务产生的构建任务，以及各测试目录的执行范围 */
export type RegressionScopes = ReadonlyMap<number, Scope>;

const taskScope = ({ selection }: RegressionTask): RootScope =>
  selection.full ? 'all' : new Set(selection.tests.map((test) => test.test_id));

/** 智能回归和手动勾选可能只执行部分用例；一次 CI 执行可以同时包含多个目录的回归 */
export function collectScopes(histories: readonly RegressionHistory[]): RegressionScopes {
  const result = new Map<number, Map<string, RootScope>>();
  for (const task of histories.flatMap(({ tasks }) => tasks)) {
    if (task.group_id === null) continue;
    const roots = result.get(task.group_id) ?? new Map<string, RootScope>();
    roots.set(task.selection.root, taskScope(task));
    result.set(task.group_id, roots);
  }
  return result;
}

/** 构建任务的执行范围。没有对应的回归任务时，执行各测试目录的全部用例。 */
function groupScope(group: GroupView, scopes: RegressionScopes): Scope {
  const roots = new Set([...group.jobs, ...group.missing].map((job) => job.root));
  return new Map([...roots].map((root) => [root, scopes.get(group.id)?.get(root) ?? 'all']));
}

/** 按测试目录和用例比较。不比较 Job 名称和用例总数：修复时可能调整 Job 配置，也可能删除用例。 */
function covers(later: Scope, needed: Scope): boolean {
  if (later.size === 0) return false;
  if (needed.size === 0) return [...later.values()].every((scope) => scope === 'all');
  return [...needed].every(([root, scope]) => {
    const executed = later.get(root);
    if (executed === undefined || executed === 'all') return executed === 'all';
    return scope !== 'all' && [...scope].every((test) => executed.has(test));
  });
}

/** 失败任务之后，同一仓库、分支和 PR 有任务通过，并且执行范围包含失败的那次，才算恢复 */
export function isRecovered(
  failure: GroupView,
  groups: readonly GroupView[],
  scopes: RegressionScopes,
): boolean {
  const needed = groupScope(failure, scopes);
  return groups.some(
    (later) =>
      later.id > failure.id &&
      later.status === 'passed' &&
      later.repository_id === failure.repository_id &&
      later.branch === failure.branch &&
      (later.pr_number ?? null) === (failure.pr_number ?? null) &&
      covers(groupScope(later, scopes), needed),
  );
}

/** 最近一个还没有恢复的失败任务 */
export function findOpenFailure(
  groups: readonly GroupView[],
  scopes: RegressionScopes,
): GroupView | null {
  return (
    groups.find((group) => group.status === 'failed' && !isRecovered(group, groups, scopes)) ??
    null
  );
}

/** 阻断门禁的用例数；已隔离的失败不影响门禁 */
export function countBlocking({ summary }: GroupView): number {
  return (summary.failed ?? 0) - (summary.quarantined_failed ?? 0) + (summary.error ?? 0);
}

/** 用例没有通过时，测试进程也会以非零状态退出，不重复说明 */
const CASE_REASONS = new Set(['test_failed', 'execution_error', 'nonzero_exit']);

/** 任务失败的原因：没有通过的用例数，以及其他门禁原因 */
export function describeGroupFailure(group: GroupView): string {
  const blocking = countBlocking(group);
  const codes = blocking > 0 ? group.reasons.filter((code) => !CASE_REASONS.has(code)) : group.reasons;
  return (
    [blocking > 0 ? `${blocking} 条用例没有通过` : '', ...codes.map((code) => getGateReasonMeta(code).label)]
      .filter(Boolean)
      .join('、') || '任务没有通过'
  );
}

export function describeGroupResult(group: GroupView): StatusView {
  if (group.status === 'collecting') return { kind: 'running', label: '进行中' };
  return group.status === 'passed'
    ? { kind: 'passed', label: '通过' }
    : { kind: 'failed', label: '未通过' };
}

/**
 * 任务中所有用例的执行时间之和。接口没有任务的开始和结束时间，
 * 有任何一个 Job 缺少耗时就无法计算，返回 null。
 */
export function sumDuration(group: GroupView, runs: ReadonlyMap<number, Run>): number | null {
  if (group.status === 'collecting' || group.jobs.length === 0) return null;
  let total = 0;
  for (const job of group.jobs) {
    const duration = runs.get(job.run_id)?.duration_ms;
    if (typeof duration !== 'number') return null;
    total += duration;
  }
  return total;
}

export interface RegressionNotice {
  repo: RepositoryView;
  task: RegressionTask;
  status: StatusView;
  title: string;
}

/** 没有结束或没有通过的回归排在补测建议之前 */
const NOTICE_ORDER: ReadonlyArray<RegressionTask['status']> = [
  'failed',
  'incomplete',
  'expired',
  'waiting',
  'passed',
];

function describeRegression(task: RegressionTask): { status: StatusView; title: string } {
  const { kind, label } = describeTaskStatus(task);
  const status = { kind, label };
  switch (task.status) {
    case 'passed':
      return {
        status: { kind: 'pending_review', label: '建议补测' },
        title: `${task.selection.candidates.length} 个变更文件还没有关联测试`,
      };
    case 'failed':
      return { status, title: '最近一次智能回归没有通过' };
    case 'incomplete':
      return { status, title: '最近一次智能回归的结果不完整，不能当作通过' };
    case 'expired':
      return { status, title: '仓库 CI 没有在规定时间内完成智能回归' };
    default:
      return {
        status,
        title: deriveImpactConclusion({
          ...task.selection,
          tests: task.selection.tests.filter((test) => !isManualOnly(test)),
        }).headline,
      };
  }
}

/**
 * 回归任务之后，默认分支有任务通过，并且包含它要执行的用例，不再需要处理。
 * 回归任务没有创建时间，还没有执行结果时，用过期时间或仓库的最新提交判断先后。
 */
function isSuperseded(
  task: RegressionTask,
  repo: RepositoryView,
  groups: readonly GroupView[],
  scopes: RegressionScopes,
): boolean {
  const needed: Scope = new Map([[task.selection.root, taskScope(task)]]);
  const outdated = repo.commit_sha !== null && repo.commit_sha !== task.selection.commit_sha;
  return groups.some((group) => {
    const later =
      task.group_id !== null
        ? group.id > task.group_id
        : (outdated && group.commit_sha === repo.commit_sha) ||
          (task.expires_at !== null && Date.parse(group.created_at) > Date.parse(task.expires_at));
    return (
      later &&
      group.status === 'passed' &&
      group.repository_id === repo.id &&
      group.branch === repo.default_branch &&
      !group.pr_number &&
      covers(groupScope(group, scopes), needed)
    );
  });
}

/**
 * 需要处理的回归。每个仓库的每个测试目录分别提交回归，只看各自最近的一次；
 * 手动勾选用例的任务没有分析代码变更，不在这里提醒。任务编号全局递增，编号大的更新。
 */
export function findRegressionNotice(
  histories: readonly RegressionHistory[],
  repos: readonly RepositoryView[],
  groups: readonly GroupView[],
  openFailureId: number | null,
): RegressionNotice | null {
  const scopes = collectScopes(histories);
  const latest = new Map<string, { repo: RepositoryView; task: RegressionTask }>();
  for (const { repositoryId, tasks } of histories) {
    const repo = repos.find((item) => item.id === repositoryId);
    if (!repo) continue;
    for (const task of tasks) {
      if (isManualTask(task)) continue;
      const key = `${repositoryId}/${task.selection.root}`;
      if (task.id > (latest.get(key)?.task.id ?? 0)) latest.set(key, { repo, task });
    }
  }
  const pending = [...latest.values()]
    .filter(({ repo, task }) => {
      if (task.status === 'running') return false;
      if (task.status === 'passed') return task.selection.candidates.length > 0;
      // 已经作为失败任务提醒
      if (task.group_id !== null && task.group_id === openFailureId) return false;
      return !isSuperseded(task, repo, groups, scopes);
    })
    .sort(
      (a, b) =>
        NOTICE_ORDER.indexOf(a.task.status) - NOTICE_ORDER.indexOf(b.task.status) ||
        b.task.id - a.task.id,
    )[0];
  return pending ? { ...pending, ...describeRegression(pending.task) } : null;
}
