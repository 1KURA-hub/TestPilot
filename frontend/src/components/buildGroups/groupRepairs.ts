import { PUBLICATION_STATUS_KIND, PUBLICATION_STATUS_META } from '../generations/publicationUtils';
import { parseRepairScope, REPAIR_STATUS_VIEW, type AttemptInfo } from '../repairUtils';
import type { StatusView } from '../ui';
import { safeExternalHttpsUrl } from './buildGroupUtils';

const COUNT_LABELS: ReadonlyArray<readonly [AttemptInfo['status'], string]> = [
  ['pr_opened', '已开 PR'],
  ['verified', '已验证'],
  ['verify_failed', '验证失败'],
  ['proposed', '待验证'],
  ['abandoned', '已放弃'],
];

function newestFirst(repairs: readonly AttemptInfo[]): AttemptInfo[] {
  return [...repairs].sort(
    (a, b) =>
      (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || b.id - a.id,
  );
}

/** 某条结果最近一次的修复记录 */
export function latestRepair(
  repairs: readonly AttemptInfo[],
  resultId: number,
): AttemptInfo | null {
  return newestFirst(repairs.filter((item) => item.result_id === resultId))[0] ?? null;
}

/** 各状态的修复记录数，如「已开 PR 1 · 已放弃 4」；数量为 0 的不列出 */
export function countRepairs(repairs: readonly AttemptInfo[]): string {
  return COUNT_LABELS.map(([status, label]) => ({
    label,
    count: repairs.filter((item) => item.status === status).length,
  }))
    .filter((item) => item.count > 0)
    .map((item) => `${item.label} ${item.count}`)
    .join(' · ');
}

export interface JobRepair {
  status: StatusView;
  poMethod: string | null;
  prUrl: string | null;
}

/**
 * Job 中进展最多的一条修复：优先取已经提交发布的，其次取有 PR 的，都没有时取最近一条。
 * 状态、方法和 PR 链接来自同一条记录，避免把不同修复的信息拼在一起。
 */
export function describeJobRepair(repairs: readonly AttemptInfo[]): JobRepair | null {
  const ordered = newestFirst(repairs);
  const repair =
    ordered.find((item) => item.evidence.publication) ??
    ordered.find((item) => item.pr_url) ??
    ordered[0];
  if (!repair) return null;
  const { publication, scope } = repair.evidence;
  const parsed = parseRepairScope(scope);
  return {
    status: publication
      ? {
          kind: PUBLICATION_STATUS_KIND[publication.status],
          label: PUBLICATION_STATUS_META[publication.status].label,
        }
      : REPAIR_STATUS_VIEW[repair.status],
    poMethod: parsed?.kind === 'scoped' ? parsed.method : null,
    prUrl: safeExternalHttpsUrl(repair.pr_url ?? publication?.pr_url),
  };
}
