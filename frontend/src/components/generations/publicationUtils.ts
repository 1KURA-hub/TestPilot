import type { ApiSchemas } from '../../api/client';
import type { StatusKind } from '../ui/StatusBadge';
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
  cls: string;
  dot: 'ok' | 'warn' | 'bad' | '';
  summary: string;
  detail: string;
  active: boolean;
}

export const PUBLICATION_STATUS_META: Record<PublicationStatus, PublicationStatusMeta> = {
  requested: {
    label: '已申请待发布',
    cls: 'pill',
    dot: 'warn',
    summary: '等候受信 CI 创建 Draft PR',
    detail:
      '平台已登记发布申请并锁定候选哈希与审批摘要。请在仓库触发携带 ci:publish 专用凭证的受控工作流，平台不会直接修改仓库或自动合并。',
    active: true,
  },
  draft: {
    label: 'Draft PR',
    cls: 'pill',
    dot: 'warn',
    summary: '草稿 PR 待人工审核',
    detail:
      '受信 CI 已在独立分支创建 Draft PR，尚未合入默认分支，候选测试不计入正式回归总数。请人工核对差异、验证与清理证据后再决定是否合并。',
    active: true,
  },
  review: {
    label: 'PR 待审核',
    cls: 'pill',
    dot: 'warn',
    summary: 'PR 处于审核中',
    detail:
      'PR 已提交审核，仍需人工审批与手动合并，平台严禁自动合并。合并后仍须等待默认分支常规回归确认实际执行才算入库。',
    active: true,
  },
  rejected: {
    label: '审核已驳回',
    cls: 'pill bad',
    dot: 'bad',
    summary: 'PR 审核未通过',
    detail:
      '该 Draft PR 已被人工审核驳回，候选测试未合并且不计入正式回归。如需继续，请根据评审意见回到场景修订并重新验证。',
    active: false,
  },
  closed: {
    label: 'PR 已关闭',
    cls: 'pill bad',
    dot: 'bad',
    summary: 'PR 未合并已关闭',
    detail:
      '该 PR 在合并前已关闭，候选测试未合入默认分支且未入库。历史验证与事件记录已完整保留供审计。',
    active: false,
  },
  changed: {
    label: 'PR 已变更待重验',
    cls: 'pill warn',
    dot: 'warn',
    summary: '远端分支提交已偏离已验证候选',
    detail:
      '观测到 PR 头提交相对已验证的候选版本发生变化，旧验证结论已失效且禁止直接合并入库。请重新回到场景或 CI 流程执行验证。',
    active: false,
  },
  merged: {
    label: '已合并待回归',
    cls: 'pill warn',
    dot: 'warn',
    summary: '已合入默认分支，尚未确认常规回归执行',
    detail:
      'PR 已人工合并（支持 squash）。但仅有合并记录不能证明测试已入库，必须等待默认分支同步与常规全量回归实际收集并执行该测试。',
    active: true,
  },
  admitted: {
    label: '已入库',
    cls: 'pill ok',
    dot: 'ok',
    summary: '默认分支常规回归已确认执行',
    detail:
      '新增测试已在合并提交或其后代提交的默认分支常规回归中被完整收集并实际执行，现已正式归档为项目 Git 测试资产。',
    active: false,
  },
  removed: {
    label: '已移除',
    cls: 'pill warn',
    dot: 'warn',
    summary: '已从默认分支移除，历史保留',
    detail:
      '后续默认分支快照或常规回归中未再找到该测试定义（或已被移出收集范围/实例为空）。原有 PR、合并提交与历史回归记录已完整保留。',
    active: false,
  },
};

export interface RegressionOutcomeMeta {
  label: string;
  cls: string;
  admits: boolean;
  detail: string;
}

export const REGRESSION_OUTCOME_META: Record<RegressionOutcome, RegressionOutcomeMeta> = {
  passed: {
    label: '常规回归通过',
    cls: 'pill ok',
    admits: true,
    detail: '默认分支的回归已执行并通过，确认入库。',
  },
  failed: {
    label: '已执行且失败',
    cls: 'pill bad',
    admits: true,
    detail: '默认分支的回归已执行，但结果是失败，请排查原因。',
  },
  skipped: {
    label: '仅跳过（未入库）',
    cls: 'pill warn',
    admits: false,
    detail: '回归跳过了这条测试，没有实际执行，不能证明已入库。',
  },
  uncollected: {
    label: '未收集（未入库）',
    cls: 'pill warn',
    admits: false,
    detail: '默认分支中有这条测试，但回归没有执行它，不能证明已入库。',
  },
  missing: {
    label: '未发现用例',
    cls: 'pill bad',
    admits: false,
    detail: '默认分支中没有找到同名同路径的测试，还没有入库或已被移除。',
  },
};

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

export const PULL_EVENT_STATE_LABEL: Record<PullEvent['state'], { label: string; cls: string }> = {
  draft: { label: 'Draft PR', cls: 'pill' },
  review: { label: '待审核', cls: 'pill warn' },
  rejected: { label: '已驳回', cls: 'pill bad' },
  closed: { label: '已关闭', cls: 'pill bad' },
  changed: { label: '分支变更', cls: 'pill warn' },
  merged: { label: '已合并', cls: 'pill ok' },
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

export type LifecycleVisual = 'done' | 'active' | 'warn' | 'failed' | 'pending';

export interface LifecycleStage {
  key: 'verified' | 'requested' | 'review' | 'merged' | 'admitted';
  label: string;
  state: LifecycleVisual;
  summary: string;
}

export function getPublicationLifecycleStages(detail: GenerationDetail): LifecycleStage[] {
  const latestAttempt = detail.attempts[detail.attempts.length - 1] ?? null;
  const verified = latestAttempt?.status === 'verified';
  const pub = detail.publication ?? null;
  const latestReg = getLatestRegression(pub);

  if (!pub) return [];

  const verifiedStage: LifecycleStage = {
    key: 'verified',
    label: '验证',
    state: verified ? 'done' : 'warn',
    summary: verified ? '已通过' : '需要重新验证',
  };

  const requestedStage: LifecycleStage = {
    key: 'requested',
    label: '发布申请',
    state: pub.status === 'requested' ? 'active' : 'done',
    summary: pub.status === 'requested' ? '等待 CI' : '已申请',
  };

  const prNum = getPrNumber(pub);
  let reviewStage: LifecycleStage;
  switch (pub.status) {
    case 'requested':
      reviewStage = { key: 'review', label: 'Draft PR 审核', state: 'pending', summary: '待创建' };
      break;
    case 'draft':
      reviewStage = {
        key: 'review',
        label: 'Draft PR 审核',
        state: 'active',
        summary: prNum ? `Draft #${prNum}` : 'Draft PR',
      };
      break;
    case 'review':
      reviewStage = {
        key: 'review',
        label: 'Draft PR 审核',
        state: 'active',
        summary: prNum ? `待审核 #${prNum}` : '待审核',
      };
      break;
    case 'rejected':
      reviewStage = { key: 'review', label: 'Draft PR 审核', state: 'failed', summary: '已驳回' };
      break;
    case 'closed':
      reviewStage = { key: 'review', label: 'Draft PR 审核', state: 'failed', summary: '已关闭' };
      break;
    case 'changed':
      reviewStage = { key: 'review', label: 'Draft PR 审核', state: 'warn', summary: '已变更待重验' };
      break;
    default:
      reviewStage = {
        key: 'review',
        label: 'Draft PR 审核',
        state: 'done',
        summary: prNum ? `已过审 #${prNum}` : '已完成',
      };
      break;
  }

  const isMergedOrLater =
    pub.status === 'merged' || pub.status === 'admitted' || pub.status === 'removed';
  const mergedStage: LifecycleStage = {
    key: 'merged',
    label: '人工合并',
    state: isMergedOrLater ? 'done' : 'pending',
    summary: isMergedOrLater
      ? '已合并'
      : pub.status === 'rejected' || pub.status === 'closed'
        ? '未合并'
        : '待合并',
  };

  let admittedStage: LifecycleStage;
  if (pub.status === 'admitted') {
    admittedStage =
      latestReg?.outcome === 'failed'
        ? { key: 'admitted', label: '默认分支回归入库', state: 'failed', summary: '已执行且失败' }
        : { key: 'admitted', label: '默认分支回归入库', state: 'done', summary: '已入库' };
  } else if (pub.status === 'removed') {
    admittedStage = {
      key: 'admitted',
      label: '默认分支回归入库',
      state: 'warn',
      summary: '已移除（留史）',
    };
  } else if (pub.status === 'merged') {
    admittedStage = {
      key: 'admitted',
      label: '默认分支回归入库',
      state: latestReg ? 'warn' : 'active',
      summary: latestReg
        ? latestReg.outcome === 'skipped'
          ? '仅跳过'
          : latestReg.outcome === 'uncollected'
            ? '未收集'
            : latestReg.outcome === 'missing'
              ? '未发现用例'
              : '待确认'
        : '待回归',
    };
  } else {
    admittedStage = {
      key: 'admitted',
      label: '默认分支回归入库',
      state: 'pending',
      summary: '未入库',
    };
  }

  return [verifiedStage, requestedStage, reviewStage, mergedStage, admittedStage];
}
