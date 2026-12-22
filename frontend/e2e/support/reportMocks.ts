import type { Page } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, SHA_NEW } from './knowledgeMocks';

/** UX-6 测试报告用例共用的模拟接口，数据类型来自 pnpm gen:api 生成的 schema。 */

type Schemas = components['schemas'];
export type Report = Schemas['RunReport'];
export type Result = Schemas['Result-Output'];
export type ResultDetail = Schemas['ResultDetail'];
export type Cluster = Schemas['Cluster'];
export type Heal = Schemas['ReportHeal'];
export type Job = Schemas['JobResult'];

export const RUN_ID = 901;
export const GROUP_ID = 77;
export const TOKEN = '00000000-0000-4000-8000-000000000901';

export function result(id: number, title: string, over: Partial<Result> = {}): Result {
  return {
    id,
    case_id: null,
    title,
    case_type: null,
    category: null,
    data_row: null,
    status: 'passed',
    duration_ms: 1200,
    error_type: null,
    error_message: null,
    cluster_id: null,
    screenshot: null,
    quarantined: false,
    retry_count: 0,
    test_key: `ext:${id}`,
    triage: { category: 'passed', repairable: false },
    ...over,
  };
}

/** 接口返回的顺序：失败的用例夹在中间 */
export const RESULTS: Result[] = [
  result(1, '查看订单列表'),
  result(2, '使用优惠券', { retry_count: 1, triage: { category: 'flaky', repairable: false } }),
  result(3, '修改收货地址', {
    status: 'failed',
    quarantined: true,
    error_type: 'locator_not_found',
    triage: { category: 'script_outdated', repairable: false },
    cluster_id: 'c1',
  }),
  result(4, '仅限 Linux', { status: 'skipped', triage: { category: 'skipped', repairable: false } }),
  result(5, '提交订单', {
    status: 'failed',
    error_type: 'assertion',
    error_message: 'Expected: 201 Received: 409',
    triage: { category: 'code_bug', repairable: false },
    cluster_id: 'c2',
  }),
  result(6, '删除测试数据', {
    status: 'error',
    retry_count: 1,
    error_type: 'teardown',
    triage: { category: 'unknown', repairable: false },
    cluster_id: 'c2',
  }),
];

export function cluster(id: string, over: Partial<Cluster> = {}): Cluster {
  return {
    cluster_id: id,
    category: 'script_outdated',
    rule_category: 'script_outdated',
    llm_override: false,
    fingerprint: 'f'.repeat(16),
    root_result_id: 3,
    result_ids: [3],
    downstream_result_ids: [],
    root_cause: '地址表单的保存按钮已改名',
    suggestion: '更新按钮的定位方式。',
    confidence: 0.8,
    related_chunks: [],
    kb_doc_id: null,
    ...over,
  };
}

export const CLUSTERS: Cluster[] = [
  cluster('c1'),
  cluster('c2', {
    category: 'code_bug',
    rule_category: 'code_bug',
    root_result_id: 5,
    result_ids: [5],
    downstream_result_ids: [6],
    root_cause: '创建订单返回 409',
    suggestion: '检查库存扣减逻辑。',
    related_chunks: [{ chunk_id: 8, title: 'BUG-1024 重复扣减库存' }],
  }),
];

const EMPTY_BREAKDOWN = { total: 0, failed: 0 };

export function overview(over: Partial<Report['overview']> = {}): Report['overview'] {
  return {
    total: 6,
    passed: 2,
    failed: 3,
    healed: 0,
    skipped: 1,
    flaky: 1,
    quarantined_failed: 1,
    pass_rate: 1 / 3,
    pass_rate_after_heal: 1 / 3,
    p95_case_ms: 2100,
    by_type: { api: EMPTY_BREAKDOWN, ui: EMPTY_BREAKDOWN },
    by_category: {
      positive: EMPTY_BREAKDOWN,
      boundary: EMPTY_BREAKDOWN,
      negative: EMPTY_BREAKDOWN,
      auth: EMPTY_BREAKDOWN,
    },
    ...over,
  };
}

const NO_FAULTS = {
  order_500: false,
  boundary_bug: false,
  latency_ms: 0,
  contract_v2: false,
  ui_v2: false,
};

/** 外部 CI 上报、门禁不通过的报告 */
export function ciReport(over: Partial<Report> = {}): Report {
  return {
    run: {
      id: RUN_ID,
      trigger: 'ci',
      status: 'failed',
      started_at: '2026-12-20T08:00:00Z',
      finished_at: '2026-12-20T08:00:00Z',
      duration_ms: 62_000,
      env_snapshot: { faults: NO_FAULTS, spec_version: 'external' },
    },
    ci: {
      build_id: 7701,
      repo: 'devflow/app',
      branch: 'main',
      commit_sha: SHA_NEW,
      pr_number: 12,
      gate: { should_fail: true },
      files: { a1: 'checkout/error-context.md', a2: 'checkout/trace.zip' },
    },
    overview: overview(),
    selection: null,
    analysis: {
      status: 'done',
      clusters: CLUSTERS,
      summary: {
        by_category: { script_outdated: 1, code_bug: 1 },
        cluster_count: 2,
        failed_total: 3,
        noise_reduction: 1 / 3,
      },
    },
    heals: [],
    repairs: [],
    ai_usage: { calls: 2, prompt_tokens: 1500, completion_tokens: 300, cache_hit_rate: 0.5 },
    results: RESULTS,
    share_url: `/r/${TOKEN}`,
    ...over,
  };
}

/** 平台执行的报告，包含一条自动修复记录 */
export const HEAL: Heal = {
  id: 2,
  case_id: 7,
  case_title: '结算页下单',
  step_index: 2,
  heal_type: 'locator',
  before: { strategy: 'css', value: '#submit-order' },
  after: { strategy: 'css', value: '#confirm-order' },
  confidence: 0.89,
  verify_status: 'passed',
  decision: 'pending',
};

export function platformReport(over: Partial<Report> = {}): Report {
  const base = ciReport();
  return {
    ...base,
    run: {
      ...base.run,
      trigger: 'regression',
      status: 'passed',
      env_snapshot: { faults: { ...NO_FAULTS, ui_v2: true }, spec_version: '1.2.0' },
    },
    ci: null,
    overview: overview({
      total: 1,
      passed: 0,
      healed: 1,
      failed: 0,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      pass_rate: 0,
      pass_rate_after_heal: 1,
    }),
    analysis: { status: 'skipped', clusters: [], summary: null },
    heals: [HEAL],
    results: [
      result(15, '结算页下单', {
        case_id: 7,
        case_type: 'ui',
        status: 'healed',
        test_key: null,
        triage: null,
      }),
    ],
    ...over,
  };
}

/**
 * 历史数据：CI 触发、由平台执行的套件。没有构建记录，1 条通过、3 条修复后通过。
 * 现在已经不能新建这类运行，但旧报告仍可以打开。
 */
export function ciSuiteReport(): Report {
  const base = platformReport();
  return {
    ...base,
    run: { ...base.run, trigger: 'ci', duration_ms: 9000 },
    overview: overview({
      total: 4,
      passed: 1,
      healed: 3,
      failed: 0,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      pass_rate: 0.25,
      pass_rate_after_heal: 1,
    }),
    results: [1, 2, 3, 4].map((id) =>
      result(id, `平台用例 ${id}`, {
        case_id: id,
        case_type: 'ui',
        status: id === 1 ? 'passed' : 'healed',
        triage: null,
      }),
    ),
  };
}

/** 与后端一致：分享页隐去名称、原因、附件和修复记录，root_cause 只剩分类代码 */
export function publicReport(source: Report = ciReport()): Report {
  return {
    ...source,
    ci: null,
    repairs: [],
    heals: [],
    selection: null,
    run: { ...source.run, env_snapshot: { faults: NO_FAULTS, spec_version: '—' } },
    analysis: {
      ...source.analysis,
      clusters: source.analysis.clusters.map((item) => ({
        ...item,
        root_cause: item.category,
        suggestion: '',
        related_chunks: [],
        kb_doc_id: null,
      })),
    },
    results: source.results.map((item) => ({
      ...item,
      title: `Test #${item.id}`,
      error_message: null,
      test_key: null,
      data_row: null,
      screenshot: null,
      case_id: null,
    })),
  };
}

export const JOB: Job = {
  build_id: 7701,
  group_id: GROUP_ID,
  run_id: RUN_ID,
  job: 'e2e-tests',
  root: 'tests/e2e',
  format: 'playwright-json',
  matrix: { browser: 'chromium' },
  shard: 2,
  exit_code: 3,
  status: 'failed',
  reasons: ['test_failed', 'nonzero_exit'],
  original_report_url: 'https://github.com/devflow/app/actions/runs/7701/report',
  execution_url: 'https://github.com/devflow/app/actions/runs/7701',
  summary: { total: 6, passed: 2, failed: 2, error: 1, skipped: 1 },
};

export function detailOf(source: Result, over: Partial<ResultDetail> = {}): ResultDetail {
  return {
    ...source,
    test_key: source.test_key ?? null,
    triage: source.triage ?? null,
    case_version: null,
    failed_step: null,
    steps: null,
    http_trace: [],
    stack: null,
    artifacts: { screenshot: null, dom_snapshot: null },
    fingerprint: null,
    ...over,
  };
}

export interface ReportMockOptions {
  session?: 'user' | 'readonly' | 'none';
  /** 每次请求时读取，便于模拟刷新后的变化；返回数字时以该状态码失败 */
  report?: () => Report | number;
  shared?: () => Report | number;
  runs?: unknown[] | number;
  details?: ResultDetail[];
  /** 附件接口的状态码 */
  artifactStatus?: () => number;
  /** 「重新分析」返回的错误 */
  analysisError?: { status: number; message: string };
  /** 任务接口等待这个 Promise 完成后才返回，用来模拟网络较慢 */
  groupReady?: Promise<void>;
}

export async function setupReport(page: Page, options: ReportMockOptions = {}) {
  const requests: string[] = [];
  let session = options.session ?? 'user';
  const report = options.report ?? (() => ciReport());
  const shared = options.shared ?? (() => publicReport());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push(`${request.method()} ${path}`);

    if (path === '/api/v1/auth/login') {
      session = 'user';
      return json(route, {});
    }
    if (path === '/api/v1/me') {
      if (session === 'none') return apiError(route, 401, 'Login required');
      const visitor = session === 'readonly';
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: 1,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 20, runs_remaining: 5 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' }]);
    }
    if (path === '/api/v1/projects/1/runs') {
      const runs = options.runs ?? [{ id: RUN_ID, status: 'failed', trigger: 'ci' }];
      return typeof runs === 'number' ? apiError(route, runs, 'Internal error') : json(route, runs);
    }
    if (path === `/api/v1/runs/${RUN_ID}/report`) {
      const body = report();
      return typeof body === 'number'
        ? apiError(route, body, body === 401 ? 'Login required' : 'Internal error')
        : json(route, body);
    }
    if (path === `/api/v1/runs/${RUN_ID}/report.md`) {
      return route.fulfill({ status: 200, contentType: 'text/markdown', body: '# 测试报告' });
    }
    if (path === `/api/v1/public/reports/${TOKEN}`) {
      const body = shared();
      return typeof body === 'number' ? apiError(route, body, 'Unknown report') : json(route, body);
    }
    if (path === `/api/v1/build-groups/${GROUP_ID}`) {
      await options.groupReady;
      return json(route, { id: GROUP_ID, jobs: [JOB] });
    }
    if (path === `/api/v1/runs/${RUN_ID}/analysis`) {
      const failure = options.analysisError;
      if (failure) return apiError(route, failure.status, failure.message);
      return json(route, {
        ...ciReport().analysis,
        meta: { cache_hit: false, tokens: 10, latency_ms: 5 },
      });
    }
    if (path === `/api/v1/runs/${RUN_ID}/analysis/clusters/c1/to-kb`) {
      return json(route, { kb_doc_id: 31 });
    }
    const detail = new RegExp(`^/api/v1/runs/${RUN_ID}/results/(\\d+)$`).exec(path);
    if (detail) {
      const found =
        options.details?.find((item) => item.id === Number(detail[1])) ??
        RESULTS.filter((item) => item.id === Number(detail[1])).map((item) => detailOf(item))[0];
      return found ? json(route, found) : apiError(route, 404, 'Unknown result');
    }
    if (path.startsWith(`/api/v1/runs/${RUN_ID}/artifacts/`)) {
      const status = options.artifactStatus?.() ?? 200;
      return status === 200
        ? route.fulfill({ status, contentType: 'application/octet-stream', body: '# 页面快照' })
        : apiError(route, status, 'Internal error');
    }
    return json(route, []);
  });
  return requests;
}
