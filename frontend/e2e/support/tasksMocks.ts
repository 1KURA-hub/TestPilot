import type { Page, Route } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, repository, SHA_NEW, SHA_OLD } from './knowledgeMocks';

/** UX-6 测试任务用例的模拟接口。列表的筛选与分页规则与后端保持一致。 */

type Schemas = components['schemas'];
export type Group = Schemas['GroupView'];
export type Job = Schemas['JobResult'];
export type Report = Schemas['RunReport'];
export type Result = Schemas['Result-Output'];
export type Repair = Schemas['AttemptInfo'];

export function job(runId: number, over: Partial<Job> = {}): Job {
  return {
    run_id: runId,
    build_id: runId + 5000,
    group_id: 1,
    job: 'api-tests',
    root: 'tests/api',
    format: 'allure',
    matrix: {},
    shard: 1,
    exit_code: 0,
    status: 'passed',
    summary: { total: 1, passed: 1, failed: 0, error: 0, skipped: 0 },
    reasons: [],
    execution_url: null,
    original_report_url: null,
    ...over,
  };
}

export function group(id: number, over: Partial<Group> = {}): Group {
  return {
    id,
    project_id: 1,
    repository_id: 101,
    repo: 'devflow/app',
    branch: 'main',
    commit_sha: SHA_NEW,
    external_run_id: `run-${id}`,
    attempt: 1,
    pr_number: null,
    created_at: '2026-12-20T08:00:00Z',
    finalized_at: '2026-12-20T08:10:00Z',
    status: 'passed',
    conclusion: { interrupted: false, runner_failed: false },
    jobs: [job(id * 10)],
    missing: [],
    reasons: [],
    summary: { total: 1, passed: 1, failed: 0, error: 0, skipped: 0 },
    ...over,
  };
}

export function result(id: number, title: string, over: Partial<Result> = {}): Result {
  return {
    id,
    title,
    case_id: null,
    case_type: null,
    category: null,
    cluster_id: null,
    data_row: null,
    duration_ms: 1500,
    error_message: null,
    error_type: null,
    quarantined: false,
    retry_count: 0,
    screenshot: null,
    status: 'passed',
    test_key: `ext:${id}`,
    triage: null,
    ...over,
  };
}

export function repair(id: number, resultId: number, over: Partial<Repair> = {}): Repair {
  return {
    id,
    result_id: resultId,
    layer: 'L1',
    parent_id: null,
    status: 'proposed',
    ops: [],
    evidence: { reason: '', trace: [] },
    usage: {},
    verify: {},
    pr_url: null,
    diff: '',
    created_at: `2026-12-20T09:00:${String(id % 60).padStart(2, '0')}Z`,
    ...over,
  };
}

export function report(runId: number, results: Result[], repairs: Repair[] = []): Report {
  const count = (...statuses: Array<Result['status']>) =>
    results.filter((item) => statuses.includes(item.status)).length;
  const failed = count('failed', 'error');
  const none = { total: 0, failed: 0 };
  return {
    run: {
      id: runId,
      trigger: 'ci',
      status: failed > 0 ? 'failed' : 'passed',
      started_at: '2026-12-20T08:10:00Z',
      finished_at: '2026-12-20T08:10:00Z',
      duration_ms: results.reduce((sum, item) => sum + item.duration_ms, 0),
      env_snapshot: { faults: {}, spec_version: 'external' } as Report['run']['env_snapshot'],
    },
    ci: {
      build_id: runId + 5000,
      repo: 'devflow/app',
      branch: 'main',
      commit_sha: SHA_NEW,
      pr_number: null,
      gate: { should_fail: failed > 0 },
      files: {},
    },
    overview: {
      total: results.length,
      passed: count('passed'),
      failed,
      healed: 0,
      skipped: count('skipped'),
      flaky: 0,
      quarantined_failed: 0,
      pass_rate: 0,
      pass_rate_after_heal: 0,
      p95_case_ms: 0,
      by_type: { api: none, ui: none },
      by_category: { positive: none, boundary: none, negative: none, auth: none },
    },
    selection: null,
    analysis: { status: 'skipped', clusters: [], summary: null },
    ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
    share_url: '/r/00000000-0000-4000-8000-000000000801',
    heals: [],
    results,
    repairs,
  };
}

/** 失败、异常、隔离、重试和跳过都有的任务：两个 Job 已上报，一个没有上报 */
export const FAILED_GROUP = group(102, {
  branch: 'release',
  commit_sha: SHA_OLD,
  pr_number: 43,
  attempt: 2,
  external_run_id: 'gh-102',
  status: 'failed',
  conclusion: { interrupted: true, runner_failed: true },
  // brand_new_code 是界面没有收录的原因
  reasons: [
    'brand_new_code',
    'execution_error',
    'interrupted',
    'missing_job',
    'runner_failed',
    'teardown_failed',
    'test_failed',
  ],
  jobs: [
    job(801, {
      status: 'failed',
      exit_code: 1,
      reasons: ['execution_error', 'teardown_failed'],
      execution_url: 'https://github.com/devflow/app/actions/runs/102',
      original_report_url: 'https://github.com/devflow/app/actions/runs/102/artifacts/9',
      summary: {
        total: 4,
        passed: 2,
        failed: 0,
        error: 1,
        skipped: 1,
        flaky: 1,
        retries: 1,
        teardown_failed: 1,
      },
    }),
    job(802, {
      job: 'e2e',
      root: 'tests/e2e',
      format: 'playwright-json',
      matrix: { browser: 'chromium' },
      status: 'failed',
      reasons: ['test_failed'],
      summary: {
        total: 3,
        passed: 1,
        failed: 2,
        error: 0,
        skipped: 0,
        quarantined: 1,
        quarantined_failed: 1,
        repairable: 1,
      },
    }),
  ],
  missing: [{ job: 'smoke', root: 'tests/api', format: 'allure', matrix: {}, shard: 2 }],
  summary: {
    total: 7,
    passed: 3,
    failed: 2,
    error: 1,
    skipped: 1,
    flaky: 1,
    retries: 1,
    teardown_failed: 1,
    quarantined: 1,
    quarantined_failed: 1,
    repairable: 1,
  },
});

export const REPORTS: Record<number, Report> = {
  801: report(801, [
    result(1, 'test_list_orders'),
    result(2, 'test_retry_order', { retry_count: 1 }),
    result(3, 'test_skip_order', { status: 'skipped' }),
    result(4, 'test_cleanup_order', {
      status: 'error',
      error_type: 'teardown',
      error_message: 'DELETE /orders failed',
      retry_count: 1,
      duration_ms: 2100,
    }),
  ]),
  802: report(
    802,
    [
      result(5, '打开首页'),
      result(6, '已隔离的支付流程', { status: 'failed', quarantined: true, error_type: 'timeout' }),
      result(7, '提交订单', {
        status: 'failed',
        error_type: 'locator_not_found',
        triage: { category: 'script_outdated', repairable: true },
      }),
    ],
    [
      repair(31, 7, { status: 'verify_failed' }),
      repair(32, 7, { status: 'pr_opened', pr_url: 'https://github.com/devflow/app/pull/88' }),
    ],
  ),
};

export interface TasksOptions {
  session?: 'user' | 'readonly';
  groups?: Group[];
  reports?: Record<number, Report>;
  /** 返回 true 表示已处理 */
  override?: (route: Route, path: string) => Promise<boolean> | boolean;
}

export async function setupTasks(page: Page, options: TasksOptions = {}) {
  const requests: string[] = [];
  const visitor = options.session === 'readonly';
  let projectId = 1;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    requests.push(`${route.request().method()} ${path}${url.search}`);
    if (options.override && (await options.override(route, path))) return undefined;
    const groups = projectId === 1 ? (options.groups ?? [FAILED_GROUP]) : [];
    if (path === '/api/v1/me') {
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: projectId,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 20, runs_remaining: 5 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [
        { id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' },
        { id: 2, name: 'Minimal', sandbox_id: 'minimal-a002' },
      ]);
    }
    const select = /^\/api\/v1\/projects\/(\d+)\/select$/.exec(path);
    if (select) {
      projectId = Number(select[1]);
      return json(route, {});
    }
    if (/\/projects\/\d+\/repositories$/.test(path)) return json(route, [repository()]);
    if (/\/projects\/\d+\/build-groups$/.test(path)) {
      const query = url.searchParams;
      const offset = Number(query.get('offset') ?? 0);
      const matched = groups.filter(
        (item) =>
          (!query.get('repository_id') || String(item.repository_id) === query.get('repository_id')) &&
          (!query.get('branch') || item.branch === query.get('branch')) &&
          (!query.get('commit_sha') || item.commit_sha.startsWith(query.get('commit_sha')!)),
      );
      return json(route, matched.slice(offset, offset + Number(query.get('limit') ?? 20)));
    }
    const detail = /\/build-groups\/(\d+)$/.exec(path);
    if (detail) {
      const found = groups.find((item) => item.id === Number(detail[1]));
      return found ? json(route, found) : apiError(route, 404, 'Unknown build group');
    }
    const run = /\/runs\/(\d+)\/(report|results\/(\d+))$/.exec(path);
    const data = run ? (options.reports ?? REPORTS)[Number(run[1])] : undefined;
    if (run && !data) return apiError(route, 404, 'Unknown report');
    if (run && run[3]) {
      const row = data!.results.find((item) => item.id === Number(run[3]));
      return json(route, {
        ...row,
        external_meta: null,
        case_version: null,
        failed_step: null,
        steps: null,
        http_trace: [],
        stack: null,
        artifacts: { screenshot: null, dom_snapshot: null },
        fingerprint: null,
      });
    }
    if (run) return json(route, data);
    return json(route, []);
  });
  return requests;
}
