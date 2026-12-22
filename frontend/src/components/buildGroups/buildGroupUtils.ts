import type { ApiSchemas } from '../../api/client';
import type { ConclusionTone, StatusView } from '../ui';

export type GroupView = ApiSchemas['GroupView'];
export type JobResult = ApiSchemas['JobResult'];
export type ExpectedJob = ApiSchemas['ExpectedJob'];
export type BuildConfig = ApiSchemas['BuildConfig'];
export type Finish = ApiSchemas['Finish'];
type Result = ApiSchemas['Result-Output'];

export const GROUP_STATUS_META: Record<GroupView['status'], StatusView> = {
  collecting: { kind: 'running', label: '收集中' },
  passed: { kind: 'passed', label: '门禁放行' },
  failed: { kind: 'failed', label: '门禁阻断' },
};

export const FORMAT_META: Record<
  ExpectedJob['format'],
  { label: string; short: string }
> = {
  allure: { label: 'Allure (pytest)', short: 'Allure' },
  'playwright-json': { label: 'Playwright JSON', short: 'Playwright JSON' },
};

export interface GateReason {
  label: string;
  desc: string;
}

const GATE_REASON_META: Record<string, GateReason> = {
  missing_job: {
    label: '缺少预期 Job',
    desc: '构建配置中的部分 Job 没有上报结果，请检查这些 Job 是否执行。',
  },
  test_failed: {
    label: '存在未隔离失败',
    desc: '有用例失败，并且没有被隔离。',
  },
  teardown_failed: {
    label: '清理 / Teardown 失败',
    desc: '用例结束后的数据清理没有成功。即使重试后用例通过，也需要处理残留数据。',
  },
  execution_error: {
    label: '执行异常',
    desc: '有用例在准备、执行或清理时出错。已隔离的用例出错，同样会阻断。',
  },
  nonzero_exit: {
    label: '进程非零退出',
    desc: '测试命令返回了错误，请查看 CI 执行记录。已隔离的用例失败，也可能造成这个结果。',
  },
  all_skipped: {
    label: '全部用例跳过',
    desc: '所有用例都被跳过，没有实际执行。',
  },
  empty_report: {
    label: '空报告',
    desc: '报告中没有任何用例结果，请检查 CI 是否执行了测试。',
  },
  interrupted: {
    label: 'CI 执行中断',
    desc: 'CI 执行被中断或取消，结果可能不完整。',
  },
  runner_failed: {
    label: 'Runner 运行器失败',
    desc: '测试运行器报错，部分用例可能没有执行。',
  },
};

export function getGateReasonMeta(code: string): GateReason {
  return (
    GATE_REASON_META[code] ?? {
      label: '其他原因',
      desc: '请查看 CI 执行记录确认具体原因。',
    }
  );
}

/** 门禁原因的名称和说明；多个未收录的原因只显示一次 */
export function describeGateReasons(codes: readonly string[]): GateReason[] {
  const reasons = new Map(codes.map(getGateReasonMeta).map((item) => [item.label, item]));
  return [...reasons.values()];
}

export function formatGateReasons(codes: readonly string[]): string {
  return describeGateReasons(codes)
    .map((item) => item.label)
    .join('、');
}

const FAILURE_PHASE_META: Record<string, { label: string }> = {
  teardown: { label: '清理阶段' },
  setup: { label: '前置准备阶段' },
  test: { label: '用例执行阶段' },
  environment: { label: '执行异常' },
  unknown: { label: '无法确定' },
};

export function getFailurePhaseMeta(phase: string | null | undefined): { label: string } | null {
  if (!phase) return null;
  return FAILURE_PHASE_META[phase === 'assertion' ? 'test' : phase] ?? null;
}

export function safeExternalHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || /[\s?#\\]/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function hasGroupResults(
  group: Pick<GroupView, 'jobs' | 'summary'>,
): boolean {
  return group.jobs.length > 0 && typeof group.summary?.total === 'number';
}

/** 没有通过的用例数。接口把断言失败和执行异常分开统计。 */
export function countUnpassed(summary: GroupView['summary']): number {
  return (summary.failed ?? 0) + (summary.error ?? 0);
}

export interface GroupConclusionView {
  tone: ConclusionTone;
  headline: string;
  reason: string;
}

/** 门禁结论和一句原因。收集中的任务只有部分结果，不下结论。 */
export function describeConclusion(group: GroupView, hasRepairs: boolean): GroupConclusionView {
  const total = group.jobs.length + group.missing.length;
  const unpassed = countUnpassed(group.summary);

  if (group.status === 'collecting') {
    const progress =
      group.missing.length > 0
        ? `已收到 ${group.jobs.length} / ${total} 个 Job 的结果，其余 Job 上报后页面会自动更新。`
        : `${total} 个 Job 的结果已全部收到，正在等待 CI 确认执行结束。`;
    return {
      tone: 'neutral',
      headline: '构建收集中（自动轮询中）',
      reason: progress + (unpassed > 0 ? `目前有 ${unpassed} 条用例没有通过。` : ''),
    };
  }

  if (group.status === 'passed') {
    return {
      tone: 'positive',
      headline: 'CI 门禁放行',
      reason:
        `全部 ${total} 个 Job 已上报，没有阻断项。` +
        (unpassed > 0 ? `${unpassed} 条失败来自已隔离的用例，不影响门禁。` : ''),
    };
  }

  const signals = [
    group.conclusion?.interrupted ? 'CI 中断信号' : '',
    group.conclusion?.runner_failed ? 'Runner 失败信号' : '',
  ].filter(Boolean);
  // 后端只豁免已隔离用例的「失败」，执行异常无论是否隔离都会阻断
  const isolated = group.summary.quarantined_failed ?? 0;
  const blocking = unpassed - isolated;
  return {
    tone: 'danger',
    headline: `CI 门禁阻断${blocking > 0 ? `：${blocking} 条用例没有通过` : ''}`,
    reason: [
      group.reasons.length > 0 ? `原因：${formatGateReasons(group.reasons)}。` : '',
      isolated > 0 ? `另有 ${isolated} 条失败的用例已隔离。` : '',
      signals.length > 0 ? `收到 ${signals.join('和 ')}，本次结果可能不完整。` : '',
      hasRepairs ? '原始失败构建不会因后续修复或 PR 变绿。' : '',
    ].join(''),
  };
}

export function isUnpassed(result: Pick<Result, 'status'>): boolean {
  return result.status === 'failed' || result.status === 'error';
}

/**
 * 没有通过的用例排在最前，其余保持原来的顺序。
 * 已隔离用例的失败不计入门禁，排在其他失败之后；执行异常仍会阻断门禁，不后移。
 */
export function sortFailuresFirst<T>(
  items: readonly T[],
  resultOf: (item: T) => Pick<Result, 'status' | 'quarantined'>,
): T[] {
  const rank = (item: T) => {
    const result = resultOf(item);
    if (!isUnpassed(result)) return 2;
    return result.quarantined && result.status === 'failed' ? 1 : 0;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

export function formatCountOrUnknown(
  summary: Record<string, number> | undefined,
  key: string,
  hasData: boolean,
): string {
  if (!hasData || typeof summary?.[key] !== 'number') {
    return '未知';
  }
  return String(summary[key]);
}

export function formatPassRateOrUnknown(
  summary: Record<string, number> | undefined,
  hasData: boolean,
): string {
  if (!hasData || typeof summary?.total !== 'number' || summary.total <= 0) {
    return '未知';
  }
  const passed = typeof summary.passed === 'number' ? summary.passed : 0;
  return `${((passed / summary.total) * 100).toFixed(1)}%`;
}

export function formatMatrixEntries(matrix?: Record<string, string>): string[] {
  if (!matrix) return [];
  return Object.keys(matrix)
    .sort()
    .map((key) => `${key}=${matrix[key]}`);
}

/** 生成 Job 的显示名称。同一个 Job 可能按环境或分片执行多次，需要带上这些信息才能区分。 */
export function createJobNamer(
  group: Pick<GroupView, 'jobs' | 'missing'>,
): (item: Pick<ExpectedJob, 'job' | 'matrix' | 'shard'>) => string {
  const sharded = new Set(
    [...group.jobs, ...group.missing].filter((item) => item.shard > 1).map((item) => item.job),
  );
  return (item) => {
    const details = formatMatrixEntries(item.matrix);
    if (sharded.has(item.job)) details.push(`分片 ${item.shard}`);
    return details.length > 0 ? `${item.job}（${details.join('，')}）` : item.job;
  };
}

export function expectedJobKey(
  item: Pick<ExpectedJob, 'job' | 'matrix' | 'shard'>,
): string {
  const sortedMatrix = Object.keys(item.matrix ?? {})
    .sort()
    .reduce<Record<string, string>>((acc, key) => {
      acc[key] = item.matrix![key];
      return acc;
    }, {});
  return JSON.stringify([item.job, sortedMatrix, item.shard ?? 1]);
}

export function formatShortDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}
