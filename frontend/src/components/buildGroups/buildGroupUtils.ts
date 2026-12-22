import type { ApiSchemas } from '../../api/client';

export type GroupView = ApiSchemas['GroupView'];
export type JobResult = ApiSchemas['JobResult'];
export type ExpectedJob = ApiSchemas['ExpectedJob'];
export type BuildConfig = ApiSchemas['BuildConfig'];
export type Finish = ApiSchemas['Finish'];

export const GROUP_STATUS_META: Record<
  GroupView['status'],
  { label: string; cls: string; dot: string }
> = {
  collecting: { label: '收集中', cls: 'pill warn', dot: 'warn' },
  passed: { label: '门禁放行', cls: 'pill ok', dot: 'ok' },
  failed: { label: '门禁阻断', cls: 'pill bad', dot: 'bad' },
};

export const FORMAT_META: Record<
  ExpectedJob['format'],
  { label: string; short: string }
> = {
  allure: { label: 'Allure (pytest)', short: 'Allure' },
  'playwright-json': { label: 'Playwright JSON', short: 'Playwright JSON' },
};

export const GATE_REASON_META: Record<
  string,
  { label: string; cls: string; desc: string }
> = {
  missing_job: {
    label: '缺少预期 Job',
    cls: 'pill bad',
    desc: '存在已配置但未上报的预期 Job',
  },
  test_failed: {
    label: '存在未隔离失败',
    cls: 'pill bad',
    desc: '存在非隔离状态的测试用例失败',
  },
  teardown_failed: {
    label: '清理 / Teardown 失败',
    cls: 'pill bad',
    desc: 'Fixture 后置清理异常（重试不会掩盖清理失败）',
  },
  execution_error: {
    label: '执行异常',
    cls: 'pill bad',
    desc: '存在 Setup 异常、Broken 或 Unknown 状态用例',
  },
  nonzero_exit: {
    label: '进程非零退出',
    cls: 'pill bad',
    desc: '原测试进程退出码非 0（保留原门禁失败）',
  },
  all_skipped: {
    label: '全部用例跳过',
    cls: 'pill bad',
    desc: '所有用例均为 skipped，无有效执行',
  },
  empty_report: {
    label: '空报告',
    cls: 'pill bad',
    desc: '未收集到任何有效测试结果',
  },
  interrupted: {
    label: 'CI 执行中断',
    cls: 'pill bad',
    desc: '工作流或 Job 执行被中断或取消',
  },
  runner_failed: {
    label: 'Runner 运行器失败',
    cls: 'pill bad',
    desc: '运行器全局报错或前置步骤异常',
  },
};

export function getGateReasonMeta(code: string): {
  label: string;
  cls: string;
  desc: string;
} {
  return (
    GATE_REASON_META[code] ?? {
      label: code,
      cls: 'pill bad',
      desc: '门禁阻断原因',
    }
  );
}

export const FAILURE_PHASE_META: Record<
  string,
  { label: string; cls: string; desc: string }
> = {
  teardown: {
    label: '清理阶段 (Teardown)',
    cls: 'pill-fail',
    desc: 'Fixture 后置清理失败',
  },
  setup: {
    label: '前置阶段 (Setup)',
    cls: 'pill-fail',
    desc: 'Fixture 前置准备失败',
  },
  test: {
    label: '用例断言 (Test)',
    cls: 'pill-fail',
    desc: '测试主体断言失败',
  },
  environment: {
    label: '环境/框架异常 (Broken)',
    cls: 'pill-heal',
    desc: 'Allure broken 状态',
  },
  unknown: {
    label: '状态未知 (Unknown)',
    cls: 'pill-heal',
    desc: 'Allure unknown 或未归类异常',
  },
};

export function getFailurePhaseMeta(
  phaseOrErrorType: string | null | undefined,
): { label: string; cls: string; desc: string } | null {
  if (!phaseOrErrorType) return null;
  if (phaseOrErrorType === 'assertion') return FAILURE_PHASE_META.test;
  return FAILURE_PHASE_META[phaseOrErrorType] ?? null;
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

export function extractApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  return response
    .clone()
    .json()
    .then((payload: { error?: { message?: string }; detail?: unknown }) => {
      if (payload?.error?.message) return payload.error.message;
      if (typeof payload?.detail === 'string') return payload.detail;
      if (Array.isArray(payload?.detail) && payload.detail.length > 0) {
        const first = payload.detail[0] as { msg?: unknown };
        if (typeof first?.msg === 'string') return first.msg;
      }
      return fallback;
    })
    .catch(() => fallback);
}
