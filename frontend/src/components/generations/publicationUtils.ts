import type { ApiSchemas } from '../../api/client';
import type { StatusKind, StatusView } from '../ui/StatusBadge';
import { safeGithubUrl, type GenerationDetail } from './generationUtils';

export type Publication = ApiSchemas['Publication'];
export type PullEvent = ApiSchemas['PullEvent'];
export type PublicationRegression = ApiSchemas['Regression'];
export type PublicationStatus = Publication['status'];
export type RegressionOutcome = PublicationRegression['outcome'];

export interface PublishBlockerMeta {
  code: string;
  label: string;
  detail: string;
}

export const PUBLISH_BLOCKER_META: Record<string, Omit<PublishBlockerMeta, 'code'>> = {
  verification_required: {
    label: '还没有通过验证',
    detail: '最近一次验证的所有检查项都通过后，才能提交 Draft PR。',
  },
  already_requested: {
    label: '已提交发布申请',
    detail: '每个生成任务只会创建一个 Draft PR。',
  },
  source_changed: {
    label: '仓库代码已更新，需要重新验证',
    detail: '目标分支有了新提交，与验证时的代码不一致。请同步最新版本后重新验证。',
  },
  outside_test_root: {
    label: '目标文件不在允许的目录内',
    detail: '请修改场景的目标文件路径，再重新验证。',
  },
  stale: {
    label: '场景或知识版本已更新',
    detail: '请返回场景，用最新版本重新设计并验证。',
  },
  approval_required: {
    label: '场景还没有确认',
    detail: '请先处理问题并确认场景。',
  },
  native_generation_not_authorized: {
    label: '确认时没有授权生成测试代码',
    detail: '请编辑场景产生新版本，再点击「确认并授权生成」。',
  },
};

export function describePublishBlocker(code: string): PublishBlockerMeta {
  const known = PUBLISH_BLOCKER_META[code];
  if (known) return { code, ...known };
  return {
    code,
    label: '有一项条件不满足',
    detail: '请刷新后再试，详细信息见「发布技术信息」。',
  };
}

export interface PublicationStatusMeta {
  label: string;
  /** 仍在等待后续结果，可以自动刷新 */
  active: boolean;
}

export const PUBLICATION_STATUS_META: Record<PublicationStatus, PublicationStatusMeta> = {
  requested: { label: '已申请待发布', active: true },
  draft: { label: 'Draft PR', active: true },
  review: { label: 'PR 待审核', active: true },
  rejected: { label: '审核已驳回', active: false },
  closed: { label: 'PR 已关闭', active: false },
  changed: { label: 'PR 已变更待重验', active: false },
  merged: { label: '已合并待回归', active: true },
  admitted: { label: '已入库', active: false },
  removed: { label: '已移除', active: false },
};

export interface RegressionOutcomeMeta {
  label: string;
  detail: string;
}

export const REGRESSION_OUTCOME_META: Record<RegressionOutcome, RegressionOutcomeMeta> = {
  passed: {
    label: '常规回归通过',
    detail: '默认分支的回归已执行并通过，确认入库。',
  },
  failed: {
    label: '已执行且失败',
    detail: '默认分支的回归已执行，但结果是失败。',
  },
  skipped: {
    label: '仅跳过（未入库）',
    detail: '回归跳过了这条测试，没有实际执行，不能证明已入库。',
  },
  uncollected: {
    label: '未收集（未入库）',
    detail: '默认分支中有这条测试，但回归没有得到它的有效结果，不能证明已入库。',
  },
  missing: {
    label: '未发现用例',
    detail: '默认分支中没有找到同名同路径的测试，还没有入库或已被移除。',
  },
};

/** 一条回归记录的说明，items 按时间先后排列。入库之后再被跳过或没有有效结果，不会改变入库状态。 */
export function describeRegression(
  items: readonly PublicationRegression[],
  index: number,
): RegressionOutcomeMeta {
  const { outcome } = items[index];
  const admitted = items
    .slice(0, index)
    .some((item) => item.outcome === 'passed' || item.outcome === 'failed');
  if (admitted && outcome === 'skipped') {
    return { label: '仅跳过', detail: '回归跳过了这条测试，没有实际执行。' };
  }
  if (admitted && outcome === 'uncollected') {
    return {
      label: '没有有效结果',
      detail: '回归没有得到这条测试的有效结果，可能是没有被收集、被隔离、前置准备失败或执行中断。',
    };
  }
  return REGRESSION_OUTCOME_META[outcome];
}

export const PUBLICATION_STATUS_KIND: Record<PublicationStatus, StatusKind> = {
  requested: 'running',
  draft: 'pending_review',
  review: 'pending_review',
  rejected: 'failed',
  closed: 'failed',
  changed: 'flaky_passed',
  merged: 'running',
  admitted: 'passed',
  removed: 'skipped',
};

export const REGRESSION_OUTCOME_KIND: Record<RegressionOutcome, StatusKind> = {
  passed: 'passed',
  failed: 'failed',
  skipped: 'skipped',
  uncollected: 'flaky_passed',
  missing: 'flaky_passed',
};

export const PULL_EVENT_STATUS: Record<PullEvent['state'], StatusView> = {
  draft: { kind: 'pending_review', label: 'Draft PR' },
  review: { kind: 'pending_review', label: '待审核' },
  rejected: { kind: 'failed', label: '已驳回' },
  closed: { kind: 'failed', label: '已关闭' },
  changed: { kind: 'flaky_passed', label: '分支变更' },
  merged: { kind: 'passed', label: '已合并' },
};

export const ANCESTRY_LABEL: Record<NonNullable<PullEvent['ancestry']>, string> = {
  identical: '合并提交本人 (identical)',
  ahead: '合并提交后代 (ahead)',
};

export function getLatestRegression(
  pub: Pick<Publication, 'regressions'> | null | undefined,
): PublicationRegression | null {
  const list = pub?.regressions;
  if (!list || list.length === 0) return null;
  return list[list.length - 1] ?? null;
}

/** PR 已经合并，包括之后已入库或已移除 */
export function isMerged(pub: Pick<Publication, 'status'> | null | undefined): boolean {
  return pub?.status === 'merged' || pub?.status === 'admitted' || pub?.status === 'removed';
}

export function getPrNumber(
  pub: Pick<Publication, 'events' | 'pr_url'> | null | undefined,
): number | null {
  if (!pub) return null;
  const events = pub.events ?? [];
  if (events.length > 0) {
    return events[events.length - 1].number;
  }
  if (pub.pr_url) {
    const match = /\/pull\/(\d+)/.exec(pub.pr_url);
    if (match) return Number(match[1]);
  }
  return null;
}

export function buildGithubCommitUrl(
  repo: string | null | undefined,
  sha: string | null | undefined,
): string | null {
  if (!repo || !sha) return null;
  return safeGithubUrl(`https://github.com/${repo}/commit/${encodeURIComponent(sha)}`);
}

export function buildGithubActionsRunUrl(
  repo: string | null | undefined,
  runId: number | null | undefined,
): string | null {
  if (!repo || !runId) return null;
  return safeGithubUrl(`https://github.com/${repo}/actions/runs/${runId}`);
}

export interface PublicationNote {
  /** hint 只说明进展；其他类型需要用户注意或处理，用提示框显示 */
  tone: 'hint' | 'info' | 'warning' | 'error';
  title: string;
  reason: string;
  /** 下一步操作。只读访客不能操作，不显示 */
  action?: string;
}

/** 发布状态的说明：发生了什么、对入库有什么影响、接下来做什么 */
export function describePublication(
  pub: Pick<Publication, 'status' | 'events' | 'pr_url' | 'regressions'>,
): PublicationNote {
  const prNumber = getPrNumber(pub);
  const outcome = getLatestRegression(pub)?.outcome;
  switch (pub.status) {
    case 'requested':
      return {
        tone: 'info',
        title: '已申请，等待仓库 CI 创建 Draft PR',
        reason: '同一个生成任务只会创建一个 Draft PR，不会自动合并。',
        action: '请在 GitHub 上运行发布工作流。',
      };
    case 'draft':
      return {
        tone: 'hint',
        title: `Draft PR ${prNumber ? `#${prNumber} ` : ''}已创建，等待人工审核`,
        reason: '新测试还没有合入默认分支，不计入正式回归用例，平台不会自动合并。',
        action: '请核对代码改动和验证结果，再决定是否合并。',
      };
    case 'review':
      return {
        tone: 'hint',
        title: `PR ${prNumber ? `#${prNumber} ` : ''}审核中（仍需人工合并）`,
        reason: '合并后，默认分支的完整回归实际执行过这条测试，才会标记为已入库。',
        action: '请完成审核并手动合并。',
      };
    case 'rejected':
      return {
        tone: 'error',
        title: 'PR 审核已驳回（未入库）',
        reason: '新测试没有合入默认分支，不计入正式回归用例。',
        action: '请根据审核意见修改场景，再重新验证。',
      };
    case 'closed':
      return {
        tone: 'error',
        title: 'PR 未合并已关闭（未入库）',
        reason: 'Draft PR 在合并前已关闭，新测试没有入库。之前的验证和审核记录仍可查看。',
      };
    case 'changed':
      return {
        tone: 'warning',
        title: 'PR 分支已变更，旧验证结果失效（禁止直接入库）',
        reason: 'PR 中的代码与验证时不一致，之前的结论不能用于入库。',
        action: '请同步最新代码后重新验证。',
      };
    case 'merged':
      switch (outcome) {
        case undefined:
          return {
            tone: 'hint',
            title: '已合并待回归 · 尚未确认入库',
            reason: 'PR 已合并，但还没有收到默认分支的回归结果。只有合并记录不能证明测试已入库。',
          };
        case 'missing':
          return {
            tone: 'warning',
            title: '合并后未发现新增用例 · 尚未入库',
            reason: '默认分支中没有找到同名同路径的新测试。',
            action: '请确认合并的内容是否完整。',
          };
        case 'uncollected':
          return {
            tone: 'warning',
            title: '默认分支未收集到该用例 · 尚未入库',
            reason:
              '默认分支中有这条测试，但回归没有得到它的有效结果，可能是没有被收集、被隔离、前置准备失败或执行中断。',
            action: '请打开下方的测试任务排查原因。',
          };
        case 'skipped':
          return {
            tone: 'warning',
            title: '默认分支常规回归仅跳过 · 尚未入库',
            reason: '回归跳过了这条测试，没有实际执行，不能证明已入库。',
            action: '请检查跳过条件。',
          };
        default:
          return {
            tone: 'hint',
            title: '已合并待回归 · 等待完整常规回归确认',
            reason: '默认分支的完整回归实际执行过这条测试后，才会标记为已入库。',
          };
      }
    case 'admitted':
      // 执行失败也会入库，之后的跳过不会改变入库状态，所以只有最近一次通过时才能说明已通过
      switch (outcome) {
        case 'failed':
          return {
            tone: 'error',
            title: '已入库（最近常规回归执行失败）',
            reason: '默认分支的回归已执行这条测试，但结果是失败。',
            action: '请打开下方的测试任务或报告排查原因。',
          };
        case 'skipped':
          return {
            tone: 'warning',
            title: '已入库（最近常规回归仅跳过）',
            reason: '最近一次默认分支回归跳过了这条测试，没有新的执行结果。',
            action: '请检查跳过条件。',
          };
        case 'uncollected':
          return {
            tone: 'warning',
            title: '已入库（最近常规回归没有有效结果）',
            reason:
              '最近一次默认分支回归没有得到这条测试的有效结果，可能是测试被隔离、前置准备失败或执行中断。',
            action: '请打开下方的测试任务排查原因。',
          };
        default:
          return {
            tone: 'hint',
            title: '已入库 · 默认分支常规回归已确认执行',
            reason: `合并后的默认分支回归已执行这条测试${outcome === 'passed' ? '并通过' : ''}，它现在是正式的回归用例。`,
          };
      }
    case 'removed':
      return {
        tone: 'hint',
        title: '已移除（历史记录已保留）',
        reason: '这条测试已从默认分支删除，或不再被回归执行。之前的 PR、回归记录和场景仍可查看。',
      };
  }
}

export interface LifecycleStage {
  key: 'verified' | 'requested' | 'review' | 'merged' | 'admitted';
  label: string;
  status: StatusKind;
  summary: string;
}

/** 从提交到入库的五个环节，还没有提交时为空 */
export function getPublicationLifecycleStages(detail: GenerationDetail): LifecycleStage[] {
  const pub = detail.publication ?? null;
  if (!pub) return [];

  const verified = detail.attempts[detail.attempts.length - 1]?.status === 'verified';
  const outcome = getLatestRegression(pub)?.outcome;
  const prNumber = getPrNumber(pub);
  const suffix = prNumber ? ` #${prNumber}` : '';
  const merged = isMerged(pub);

  const describeReview = (): Pick<LifecycleStage, 'status' | 'summary'> => {
    switch (pub.status) {
      case 'requested':
        return { status: 'neutral', summary: '待创建' };
      case 'draft':
        return { status: 'pending_review', summary: prNumber ? `Draft${suffix}` : 'Draft PR' };
      case 'review':
        return { status: 'pending_review', summary: `待审核${suffix}` };
      case 'rejected':
        return { status: 'failed', summary: '已驳回' };
      case 'closed':
        return { status: 'failed', summary: '已关闭' };
      case 'changed':
        return { status: 'flaky_passed', summary: '需要重新验证' };
      default:
        return { status: 'passed', summary: prNumber ? `已过审${suffix}` : '已完成' };
    }
  };

  const describeAdmission = (): Pick<LifecycleStage, 'status' | 'summary'> => {
    if (pub.status === 'removed') return { status: 'skipped', summary: '已移除' };
    if (pub.status === 'admitted') {
      if (outcome === 'failed') return { status: 'failed', summary: '已执行且失败' };
      if (outcome === 'skipped') return { status: 'flaky_passed', summary: '最近仅跳过' };
      if (outcome === 'uncollected') return { status: 'flaky_passed', summary: '最近没有有效结果' };
      return { status: 'passed', summary: '已入库' };
    }
    if (pub.status !== 'merged') return { status: 'neutral', summary: '未入库' };
    switch (outcome) {
      case undefined:
        return { status: 'running', summary: '待回归' };
      case 'skipped':
        return { status: 'flaky_passed', summary: '仅跳过' };
      case 'uncollected':
        return { status: 'flaky_passed', summary: '未收集' };
      case 'missing':
        return { status: 'flaky_passed', summary: '未发现用例' };
      default:
        return { status: 'flaky_passed', summary: '待确认' };
    }
  };

  return [
    {
      key: 'verified',
      label: '验证',
      status: verified ? 'passed' : 'flaky_passed',
      summary: verified ? '已通过' : '需要重新验证',
    },
    {
      key: 'requested',
      label: '发布申请',
      status: pub.status === 'requested' ? 'running' : 'passed',
      summary: pub.status === 'requested' ? '等待 CI' : '已申请',
    },
    { key: 'review', label: 'Draft PR 审核', ...describeReview() },
    {
      key: 'merged',
      label: '人工合并',
      status: merged ? 'passed' : 'neutral',
      summary: merged
        ? '已合并'
        : pub.status === 'rejected' || pub.status === 'closed'
          ? '未合并'
          : '待合并',
    },
    { key: 'admitted', label: '默认分支回归入库', ...describeAdmission() },
  ];
}
