import { expect, test, type Page, type Route } from '@playwright/test';
import type { components } from '../src/api/schema';
import {
  countCatalogTests,
  deriveImpactConclusion,
} from '../src/components/regression/gitRegressionUtils';
import {
  collectSceneAttachments,
  describeFailure,
  describeSkip,
  formatDuration,
  matchArtifact,
  parseCodeChange,
  parseExpectation,
  pickResultHeals,
  resolveResultView,
} from '../src/components/resultDetail/resultDetailUtils';

/**
 * UX-1：回归结论准确性、测试结果详情按结果组织、顶部栏精简。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev（不要开启 VITE_USE_MSW）。
 * 模拟数据的类型来自 pnpm gen:api 生成的 schema。
 */

type Schemas = components['schemas'];
type Impact = Schemas['Impact'];
type Entry = Schemas['Entry'];
type ResultDetail = Schemas['ResultDetail'];
type Attempt = Schemas['AttemptInfo'];
type Heal = Schemas['ReportHeal'];
type Task = Schemas['Task'];

const SHA_OLD = 'a1'.repeat(20);
const SHA_NEW = 'b2'.repeat(20);
const ROOT = 'tests/e2e';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/* ---------- 数据构造 ---------- */

function hex(n: number): string {
  return n.toString(16).padStart(64, '0');
}

function catalogEntry(n: number): Entry {
  return {
    sid: `7-${hex(n)}`,
    root: ROOT,
    framework: 'playwright',
    commit_sha: SHA_NEW,
    pr_number: 0,
    path: `tests/e2e/specs/case-${n}.spec.ts`,
    line: 5,
    kind: 'test',
    name: `用例 ${n}`,
    signature: '',
    scope: ROOT,
    content_hash: hex(n),
    dependencies: [],
    dependency_ids: [],
    unresolved: [],
    setup: [],
    resources: [],
    cleanup: [],
    cleanup_check: null,
    parameterized: false,
    fixture_scope: null,
    instances: [hex(n)],
    collected: true,
    evidence: 'collection',
    cleanup_status: 'unknown',
    needs_review: false,
    test_id: hex(n),
    source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/e2e/specs/case-${n}.spec.ts#L5`,
  } as Entry;
}

function selected(n: number, reasons: string[]): Impact['tests'][number] {
  return {
    test_id: hex(n),
    sid: `7-${hex(n)}`,
    path: `tests/e2e/specs/case-${n}.spec.ts`,
    name: `用例 ${n}`,
    line: 5,
    instances: [hex(n)],
    reasons,
  };
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i + 1);
}

function impact(overrides: Partial<Impact> = {}): Impact {
  return {
    root: ROOT,
    framework: 'playwright',
    baseline: SHA_OLD,
    commit_sha: SHA_NEW,
    full: false,
    reasons: [],
    changes: ['tests/e2e/pages/OrderPage.ts'],
    candidates: [],
    tests: range(12).map((n) => selected(n, ['git:tests/e2e/pages/OrderPage.ts'])),
    ...overrides,
  };
}

const MISSING_BASELINE = impact({
  baseline: null,
  full: true,
  reasons: ['missing_baseline', 'missing_diff'],
  changes: [],
  candidates: [],
  tests: range(39).map((n) => selected(n, ['missing_baseline', 'missing_diff'])),
});
const NO_CHANGE = impact({ changes: [], tests: [] });

function detail(overrides: Partial<ResultDetail> = {}): ResultDetail {
  return {
    id: 1,
    case_id: null,
    case_version: null,
    title: '结算页提交订单',
    case_type: null,
    category: null,
    data_row: null,
    status: 'passed',
    duration_ms: 2030,
    error_type: null,
    error_message: null,
    cluster_id: null,
    screenshot: null,
    failed_step: null,
    steps: null,
    http_trace: [],
    stack: null,
    quarantined: false,
    retry_count: 0,
    artifacts: { screenshot: null, dom_snapshot: null },
    fingerprint: null,
    test_key: 'ext:case-1',
    triage: { category: 'passed', repairable: false },
    ...overrides,
  };
}

function externalMeta(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '结算页提交订单',
    file: 'tests/e2e/specs/checkout.spec.ts',
    line: 9,
    project: 'chromium',
    expected: 'passed',
    format: 'playwright-json',
    root: ROOT,
    git_test: {
      test_id: hex(1),
      sid: `7-${hex(1)}`,
      repository_id: 101,
      source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/e2e/specs/checkout.spec.ts#L9`,
    },
    attempts: [{ status: 'passed', duration: 2030, error: '', network: null, attachments: [] }],
    ...overrides,
  };
}

const LOCATOR_ERROR = [
  "TimeoutError: locator.click: Timeout 5000ms exceeded.",
  'Call log:',
  "  - waiting for getByRole('button', { name: '提交订单' })",
].join('\n');

/** 通过：外部 CI 的通过结果同样带有 fingerprint，界面不得展示。 */
const PASSED = detail({
  id: 11,
  title: '查看订单列表',
  fingerprint: 'feedfacefeedface',
  external_meta: externalMeta({ title: '查看订单列表' }),
});
const RETRIED = detail({
  id: 12,
  title: '优惠券下单流程',
  retry_count: 1,
  triage: { category: 'flaky', repairable: false },
  external_meta: externalMeta({
    attempts: [
      { status: 'failed', duration: 5100, error: 'Error: 偶发超时', network: null, attachments: [] },
      { status: 'passed', duration: 2030, error: '', network: null, attachments: [] },
    ],
  }),
});
const FAILED_CI = detail({
  id: 13,
  title: '修改收货地址',
  status: 'failed',
  duration_ms: 15300,
  retry_count: 2,
  error_type: 'locator_not_found',
  error_message: LOCATOR_ERROR,
  fingerprint: 'deadbeefdeadbeef',
  triage: { category: 'script_outdated', repairable: true },
  external_meta: externalMeta({
    git_test: null,
    attempts: [
      {
        status: 'failed',
        duration: 5100,
        error: LOCATOR_ERROR,
        network: { statuses: [200], slow: false, failed: false, target_present: true },
        attachments: ['address-failed.png', 'address-trace.zip'],
      },
    ],
  }),
});
const FAILED_API = detail({
  id: 14,
  case_id: 3,
  case_version: 2,
  title: '订单数量边界校验',
  case_type: 'api',
  category: 'boundary',
  data_row: 'qty_max_99',
  status: 'failed',
  duration_ms: 280,
  error_type: 'assertion',
  error_message: 'status  expected eq 201, got 422',
  fingerprint: 'b312000000000099',
  test_key: null,
  triage: null,
  failed_step: 1,
  stack: 'ValueError: status  expected eq 201, got 422',
  steps: [
    {
      kind: 'http',
      id: 's1',
      name: '创建订单',
      request: { method: 'POST', path: '/api/orders', headers: {}, json: { quantity: 99 } },
      assert: [{ type: 'status', eq: 201 }],
      extract: [],
    },
  ],
  http_trace: [
    {
      step: 1,
      req: { method: 'POST', url: '/api/orders', headers: {}, body: { quantity: 99 } },
      resp: { status: 422, headers: {}, body: { detail: 'quantity' }, truncated: false },
      elapsed_ms: 41,
      error_type: 'assertion',
    },
  ],
});
const HEALED = detail({
  id: 15,
  case_id: 7,
  case_version: 4,
  title: '结算页下单流程',
  case_type: 'ui',
  category: 'positive',
  status: 'healed',
  duration_ms: 1860,
  test_key: null,
  triage: null,
  steps: [
    { kind: 'goto', url: '/checkout' },
    { kind: 'click', intent: '提交订单按钮', locator: { strategy: 'css', value: '#submit-order' } },
  ],
});
const REPAIRED = detail({
  ...FAILED_CI,
  id: 16,
  title: '结算页提交订单',
  external_meta: externalMeta({
    attempts: [
      { status: 'failed', duration: 5100, error: LOCATOR_ERROR, network: null, attachments: [] },
    ],
  }),
});

const HEAL: Heal = {
  id: 2,
  case_id: 7,
  case_title: HEALED.title,
  step_index: 2,
  heal_type: 'locator',
  before: { strategy: 'css', value: '#submit-order' },
  after: { strategy: 'css', value: '#btn-confirm-v2' },
  confidence: 0.89,
  verify_status: 'passed',
  decision: 'pending',
};

function attempt(overrides: Partial<Attempt> = {}): Attempt {
  return {
    id: 301,
    result_id: REPAIRED.id,
    layer: 'L1',
    parent_id: null,
    status: 'verified',
    ops: [],
    evidence: { reason: '按钮文案已变更', trace: [], before: 'shot-before', after: 'shot-after' },
    usage: {},
    verify: { passed: 3, file_passed: true, invariant: true },
    pr_url: null,
    diff: [
      '--- a/tests/e2e/pages/OrderPage.ts',
      '+++ b/tests/e2e/pages/OrderPage.ts',
      '@@ -18 +18 @@',
      "-  return page.getByRole('button', { name: '提交订单' });",
      "+  return page.getByRole('button', { name: '确认下单' });",
    ].join('\n'),
    created_at: '2026-12-20T08:00:00Z',
    ...overrides,
  };
}

/** 真实 Playwright 产物：每条失败用例的附件都同名，只有存储路径不同。 */
const FAILED_SAME_NAME = detail({
  ...FAILED_CI,
  id: 17,
  title: '提交发票信息',
  error_type: 'timeout',
  error_message: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/',
  triage: { category: 'env_timeout', repairable: false },
  external_meta: externalMeta({
    attempts: [
      {
        status: 'failed',
        duration: 5100,
        error: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/',
        network: null,
        attachments: ['test-failed-1.png', 'invoice-only.png'],
      },
    ],
  }),
});
/** pytest 跳过：error_message 为空，原因只在执行明细里。 */
const SKIPPED = detail({
  id: 18,
  title: '仅限 Linux 的用例',
  status: 'skipped',
  triage: { category: 'skipped', repairable: false },
  external_meta: externalMeta({
    format: 'allure',
    attempts: [{ status: 'skipped', duration: 0, error: 'Skipped: 仅支持 Linux' }],
  }),
});
/** test.fail()：第 1 次意外通过，第 2 次按预期失败。 */
const EXPECTED_FAILURE_RETRIED = detail({
  id: 19,
  title: '已知缺陷回归',
  retry_count: 1,
  triage: { category: 'flaky', repairable: false },
  external_meta: externalMeta({
    expected: 'failed',
    attempts: [
      { status: 'passed', duration: 900, error: '', network: null, attachments: [] },
      { status: 'failed', duration: 950, error: 'Error: 已知缺陷', network: null, attachments: [] },
    ],
  }),
});

const ALL_RESULTS = [
  PASSED,
  RETRIED,
  FAILED_CI,
  FAILED_API,
  HEALED,
  REPAIRED,
  FAILED_SAME_NAME,
  SKIPPED,
  EXPECTED_FAILURE_RETRIED,
];

/* ---------- 接口模拟 ---------- */

interface MockOptions {
  impact?: Impact;
  catalogSize?: number;
  /** true：已登录但会话为只读；null：未登录 */
  readonly?: boolean | null;
  heals?: Heal[];
  /** 从第几页开始返回 500，用于模拟用例目录加载不完整 */
  catalogFailsAtPage?: number;
  tasks?: Task[];
  /** 延迟会话接口，用于观察加载中的外壳 */
  sessionGate?: Promise<void>;
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

function reportBody(heals: Heal[] = [HEAL]) {
  return {
    run: {
      id: 901,
      trigger: 'ci',
      status: 'failed',
      started_at: '2026-12-20T08:00:00Z',
      finished_at: '2026-12-20T08:01:00Z',
      duration_ms: 60000,
      env_snapshot: { faults: {}, spec_version: '1.0' },
    },
    ci: {
      build_id: 7701,
      repo: 'devflow/app',
      branch: 'main',
      commit_sha: SHA_NEW,
      pr_number: null,
      gate: { should_fail: true },
      files: {
        shot1: 'address-failed.png',
        trace1: 'address-trace.zip',
        'shot-before': '301-before.png',
        'shot-after': '301-after.png',
        same1: 'login-chromium/test-failed-1.png',
        same2: 'invoice-chromium/test-failed-1.png',
        invoice: 'invoice-chromium/invoice-only.png',
      },
    },
    overview: {
      total: ALL_RESULTS.length,
      passed: 3,
      healed: 1,
      failed: 4,
      skipped: 1,
      flaky: 2,
      quarantined_failed: 0,
      pass_rate: 1 / 3,
      pass_rate_after_heal: 0.5,
      p95_case_ms: 15300,
      by_type: { api: { total: 1, failed: 1 }, ui: { total: 1, failed: 0 } },
      by_category: {
        positive: { total: 1, failed: 0 },
        boundary: { total: 1, failed: 1 },
        negative: { total: 0, failed: 0 },
        auth: { total: 0, failed: 0 },
      },
    },
    selection: null,
    analysis: { status: 'skipped', clusters: [], summary: null },
    heals,
    repairs: [attempt()],
    ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
    share_url: '/r/00000000-0000-4000-8000-000000000901',
    results: ALL_RESULTS.map((item) => ({
      id: item.id,
      case_id: item.case_id,
      title: item.title,
      case_type: item.case_type,
      category: item.category,
      triage: item.triage,
      retry_count: item.retry_count,
      quarantined: item.quarantined,
      test_key: item.test_key,
      data_row: item.data_row,
      status: item.status,
      duration_ms: item.duration_ms,
      error_type: item.error_type,
      error_message: item.error_message,
      cluster_id: null,
      screenshot: null,
    })),
  };
}

async function setupMocks(page: Page, options: MockOptions = {}) {
  const catalog = range(options.catalogSize ?? 0).map(catalogEntry);
  const requests: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    requests.push(`${path}${url.search}`);

    if (path === '/api/v1/me') {
      await options.sessionGate;
      if (options.readonly === null) {
        return json(route, { error: { code: 'http_401', message: 'x', request_id: 'r' } }, 401);
      }
      // 与后端一致：公开只读身份没有项目编号，配额固定为 0
      const visitor = options.readonly === true;
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: 1,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: visitor
          ? { ai_remaining: 0, runs_remaining: 0 }
          : { ai_remaining: 17, runs_remaining: 9 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' }]);
    }
    if (path === '/api/v1/projects/1/repositories') {
      return json(route, [
        {
          id: 101,
          project_id: 1,
          github_id: '1',
          full_name: 'devflow/app',
          default_branch: 'main',
          workflow: '.github/workflows/quality.yml',
          status: 'ready',
          commit_sha: SHA_NEW,
          synced_at: '2026-12-20T08:00:00Z',
          workflows: [],
          issues: [],
          roots: [
            {
              root: ROOT,
              framework: 'playwright',
              workdir: ROOT,
              case_paths: [],
              helper_paths: [],
              discovery: [],
              reports: [],
              preview_environment: null,
              cleanup: 'tracked',
              source: 'detected',
              issues: [],
            },
          ],
        },
      ]);
    }
    if (path === '/api/v1/repositories/101/syncs') {
      return json(route, [
        {
          id: 7,
          root: ROOT,
          framework: 'playwright',
          commit_sha: SHA_NEW,
          status: 'published',
          run_number: 12,
          attempt: 1,
          issues: [],
        },
      ]);
    }
    if (path === '/api/v1/repositories/101/impact') return json(route, options.impact ?? impact());
    if (path === '/api/v1/repositories/101/knowledge') {
      expect(url.searchParams.get('kind')).toBe('test');
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      if (options.catalogFailsAtPage !== undefined && offset / limit >= options.catalogFailsAtPage) {
        return json(route, { error: { code: 'http_500', message: 'x', request_id: 'r' } }, 500);
      }
      return json(route, {
        symbols: catalog.slice(offset, offset + limit),
        notes: [],
        documents: [],
      });
    }
    if (path === '/api/v1/repositories/101/regressions') return json(route, options.tasks ?? []);
    if (path === '/api/v1/runs/901/report') return json(route, reportBody(options.heals));
    if (path === '/api/v1/runs/901/heals') {
      // 与后端一致：DSL 沙箱已退役，该接口对任何身份都返回 410
      return json(
        route,
        { error: { code: 'http_410', message: 'DSL sandbox retired', request_id: 'r' } },
        410,
      );
    }
    const resultMatch = path.match(/^\/api\/v1\/runs\/901\/results\/(\d+)$/);
    if (resultMatch) {
      const found = ALL_RESULTS.find((item) => item.id === Number(resultMatch[1]));
      return found ? json(route, found) : json(route, {}, 404);
    }
    if (path.startsWith('/api/v1/runs/901/artifacts/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    }
    if (path.startsWith('/api/v1/public/reports/')) {
      return json(route, { ...reportBody(), ci: null, repairs: [] });
    }
    if (path === '/api/v1/system/health') {
      return json(route, { db: 'ok', redis: 'ok', worker: 'ok', target: 'ok' });
    }
    if (path === '/api/v1/system/stats') {
      return json(route, { queue_length: 0, ui_in_use: 0, ui_concurrency: 2, tokens_today: 0 });
    }
    return json(route, []);
  });
  return requests;
}

async function openResult(page: Page, title: string) {
  const open = page.locator('.ant-drawer-open').filter({ hasText: '结果详情' });
  if (await open.count()) {
    await open.locator('.ant-drawer-close').click();
    await expect(open).toHaveCount(0);
  }
  await page.locator('.listrow, tr, .result').filter({ hasText: title }).first().click();
  await expect(open.getByRole('heading', { name: title, exact: true })).toBeVisible();
  return open;
}

/* ---------- 1.1 回归结论 ---------- */

test.describe('UX-1.1 deriveImpactConclusion', () => {
  test('精准：给出数量、总数与减少比例，仅在没有补测候选时判定为已全部关联', () => {
    const covered = deriveImpactConclusion(impact(), 39);
    expect(covered.kind).toBe('precise');
    expect(covered.headline).toBe('本次建议执行 12 条测试用例（共 39 条，减少 69%）');
    expect(covered.supplement).toBe('covered');

    const withCandidates = deriveImpactConclusion(
      impact({ candidates: ['tests/e2e/pages/PromoBanner.ts'] }),
      39,
    );
    expect(withCandidates.kind).toBe('precise');
    expect(withCandidates.supplement).toBe('count');
  });

  test('精准：总数未知、比选中数还小或没有减少时，不写推算出来的数字', () => {
    expect(deriveImpactConclusion(impact()).headline).toBe('本次建议执行 12 条测试用例');
    expect(deriveImpactConclusion(impact(), 5).headline).toBe('本次建议执行 12 条测试用例');
    expect(deriveImpactConclusion(impact(), 12).headline).toBe('本次建议执行 12 条测试用例（共 12 条）');
    // 减少不足 1% 时不四舍五入成 1%
    const many = impact({ tests: range(999).map((n) => selected(n, [])) });
    expect(deriveImpactConclusion(many, 1000).reductionPct).toBeNull();
    // 整数百分比不受浮点误差影响（29 / 100 * 100 = 28.999…）
    const exact = impact({ tests: range(71).map((n) => selected(n, [])) });
    expect(deriveImpactConclusion(exact, 100).reductionPct).toBe(29);
  });

  test('精准但没有命中任何用例：不得写成「减少 100%」或「均已关联」', () => {
    const none = deriveImpactConclusion(impact({ tests: [] }), 39);
    expect(none.headline).toBe('本次变更暂未关联到现有测试用例');
    expect(none.reductionPct).toBeNull();
    expect(none.supplement).toBe('unknown');
  });

  test('无变更：隐藏补测指标', () => {
    const conclusion = deriveImpactConclusion(NO_CHANGE, 39);
    expect(conclusion.kind).toBe('no_change');
    expect(conclusion.headline).toBe('与对比版本相比没有代码变更');
    expect(conclusion.supplement).toBe('hidden');
  });

  test('缺基线 / 全量：执行全部用例，补测无法判断，变更数不可信', () => {
    const conclusion = deriveImpactConclusion(MISSING_BASELINE);
    expect(conclusion.kind).toBe('conservative_full');
    expect(conclusion.headline).toBe('本次建议执行全部 39 条用例');
    expect(conclusion.reason).toBe('暂时无法准确判断变更范围，为避免漏测执行全量。');
    expect(conclusion.supplement).toBe('unknown');
    expect(conclusion.changesKnown).toBe(false);

    // 依赖过期但变更已知、没有候选：仍不能推断「均已关联」
    expect(
      deriveImpactConclusion(impact({ full: true, reasons: ['stale_graph'] })).supplement,
    ).toBe('unknown');
    // 全量状态下即使接口给出候选文件，也不在结论中给出补测数量
    expect(
      deriveImpactConclusion(
        impact({
          full: true,
          reasons: ['stale_graph', 'unmapped_change'],
          candidates: ['tests/e2e/pages/PromoBanner.ts'],
        }),
      ).supplement,
    ).toBe('unknown');
    // 接口没有标记 full，但缺少基线：同样按保守全量处理，且不虚构总数
    const noBaseline = deriveImpactConclusion(impact({ baseline: null }), 39);
    expect(noBaseline.kind).toBe('conservative_full');
    expect(noBaseline.total).toBeNull();
    expect(noBaseline.headline).toBe('本次建议执行全部用例');
  });

  test('总数取用例目录与选中用例的并集', () => {
    expect(countCatalogTests(impact(), range(10).map(catalogEntry))).toBe(12);
    expect(countCatalogTests(impact(), range(39).map(catalogEntry))).toBe(39);
  });
});

test.describe('UX-1.1 回归页', () => {
  test('缺基线：显示全量结论与原因，不出现「均已关联 / 已映射」', async ({ page }) => {
    await setupMocks(page, { impact: MISSING_BASELINE });
    await page.goto('/regression?tab=git');
    const banner = page.getByTestId('git-impact-conclusion');
    await expect(banner).toHaveAttribute('data-conclusion', 'conservative_full');
    await expect(banner.getByRole('heading', { name: '本次建议执行全部 39 条用例' })).toBeVisible();
    // 结论中直接给出原因，展开后有逐条说明
    await expect(banner.getByText(/原因：缺少可用的对比版本、未获取到有效代码变更记录。/)).toBeVisible();
    await banner.getByRole('button', { name: '查看详细原因' }).click();
    const reasons = banner.getByTestId('git-impact-expansion-alert');
    await expect(reasons.getByText('缺少可用的对比版本')).toBeVisible();
    await expect(reasons.getByText('未获取到有效代码变更记录')).toBeVisible();
    await expect(banner.getByText('无法判断', { exact: true })).toBeVisible();
    await expect(page.getByText('变更均已关联测试')).toHaveCount(0);
    await expect(page.getByText('已关联用例', { exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: '建议补测 —' }).click();
    await expect(page.getByText('暂时无法判断是否需要补测')).toBeVisible();
    await expect(page.getByText('变更文件都已关联到现有用例')).toHaveCount(0);
    await expect(page.getByTestId('git-impact-partial-alert')).toHaveCount(0);

    // 原始枚举只在「技术信息」中出现
    await expect(page.getByText('missing_baseline')).toHaveCount(0);
    await page.getByRole('button', { name: '技术信息' }).click();
    await expect(page.getByText(/缺少可用的对比版本（missing_baseline）/)).toBeVisible();
    await expect(page.getByText(/full = true/)).toBeVisible();
  });

  test('精准：分页读取完整目录后给出真实总数，且只有此时显示「变更均已关联测试」', async ({
    page,
  }) => {
    const requests = await setupMocks(page, { catalogSize: 205 });
    await page.goto('/regression?tab=git');
    const banner = page.getByTestId('git-impact-conclusion');
    await expect(banner).toHaveAttribute('data-conclusion', 'precise');
    await expect(
      banner.getByRole('heading', { name: '本次建议执行 12 条测试用例（共 205 条，减少 94%）' }),
    ).toBeVisible();
    await expect(banner.getByText('变更均已关联测试')).toBeVisible();
    await expect(page.getByTestId('git-impact-partial-alert')).toBeVisible();
    expect(
      requests.filter((item) => item.includes('/repositories/101/knowledge')).map((item) =>
        new URLSearchParams(item.split('?')[1]).get('offset'),
      ),
    ).toEqual(expect.arrayContaining(['0', '200']));
  });

  test('无变更：显示没有代码变更，不渲染补测区块', async ({ page }) => {
    await setupMocks(page, { impact: NO_CHANGE, catalogSize: 39 });
    await page.goto('/regression?tab=git');
    const banner = page.getByTestId('git-impact-conclusion');
    await expect(banner).toHaveAttribute('data-conclusion', 'no_change');
    await expect(banner.getByRole('heading', { name: '与对比版本相比没有代码变更' })).toBeVisible();
    await expect(banner.getByText('建议补测')).toHaveCount(0);
    await expect(page.getByTestId('git-impact-supplement')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /建议补测/ })).toHaveCount(0);
    await expect(page.getByText('变更均已关联测试')).toHaveCount(0);
  });
});

test.describe('UX-1.1 回归页：结论与当前选择一致', () => {
  test('更改对比版本后隐藏旧结论并禁止提交，重新分析后恢复', async ({ page }) => {
    await setupMocks(page, { catalogSize: 39 });
    await page.goto('/regression?tab=git');
    const banner = page.getByTestId('git-impact-conclusion');
    await expect(banner.getByText('变更均已关联测试')).toBeVisible();
    await expect(page.getByRole('button', { name: '提交回归任务（12）' })).toBeEnabled();

    await page.getByLabel('基线', { exact: true }).selectOption('custom');
    await page.getByLabel('基线提交号').fill('c3'.repeat(20));
    await expect(page.getByTestId('git-impact-stale')).toBeVisible();
    await expect(banner).toHaveCount(0);
    await expect(page.getByText('变更均已关联测试')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /提交回归任务/ })).toHaveCount(0);

    await page.getByRole('button', { name: '重新分析' }).click();
    await expect(banner).toBeVisible();
    await expect(page.getByTestId('git-impact-stale')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '提交回归任务（12）' })).toBeEnabled();
  });

  test('全量且存在未关联文件：指标显示无法判断，候选文件仍可去设计补测', async ({ page }) => {
    await setupMocks(page, {
      impact: impact({
        full: true,
        reasons: ['unmapped_change'],
        candidates: ['tests/e2e/pages/PromoBanner.ts'],
      }),
    });
    await page.goto('/regression?tab=git');
    const banner = page.getByTestId('git-impact-conclusion');
    await expect(banner.getByText('无法判断', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: '建议补测 1' }).click();
    const supplement = page.getByTestId('git-impact-supplement');
    await expect(supplement.getByText('tests/e2e/pages/PromoBanner.ts')).toBeVisible();
    await expect(supplement.getByRole('button', { name: '去设计补测' })).toBeVisible();
  });

  test('用例目录加载不完整：不给出总数，并可重新加载', async ({ page }) => {
    await setupMocks(page, { catalogSize: 450, catalogFailsAtPage: 1 });
    await page.goto('/regression?tab=git');
    await expect(
      page.getByRole('heading', { name: '本次建议执行 12 条测试用例', exact: true }),
    ).toBeVisible();
    await page.getByRole('tab', { name: '全部用例 —' }).click();
    const partial = page.getByTestId('git-catalog-partial');
    await expect(partial).toContainText('当前只能从已加载的 200 条中补选');
    await expect(partial.getByRole('button', { name: '重新加载' })).toBeVisible();
    await expect(page.getByText(/共 \d+ 条，仅列出前/)).toHaveCount(0);
  });

  test('手动勾选产生的任务不写成「扩大原因」', async ({ page }) => {
    const base: Task = {
      id: 601,
      status: 'waiting',
      group_id: null,
      expires_at: null,
      selection: impact({ baseline: null, reasons: ['exact'], changes: [] }),
    };
    await setupMocks(page, {
      tasks: [base, { ...base, id: 602, selection: MISSING_BASELINE }],
    });
    await page.goto('/regression?tab=git');
    const manual = page.getByTestId('git-regression-task-601');
    await manual.getByRole('button', { name: '查看用例' }).click();
    await expect(manual.getByText('选取方式', { exact: true })).toBeVisible();
    await expect(manual.getByText('手动勾选的用例')).toBeVisible();
    await expect(manual.getByText('扩大原因', { exact: true })).toHaveCount(0);
    const full = page.getByTestId('git-regression-task-602');
    await full.getByRole('button', { name: '查看用例' }).click();
    await expect(full.getByText('扩大原因', { exact: true })).toBeVisible();
  });
});

/* ---------- 1.2 测试结果详情 ---------- */

test.describe('UX-1.2 结果详情数据推导', () => {
  test('只有已验证的修复记录才展示「修复后通过」', () => {
    expect(resolveResultView(REPAIRED, []).kind).toBe('failed');
    for (const status of ['proposed', 'verify_failed', 'abandoned'] as const) {
      expect(resolveResultView(REPAIRED, [attempt({ status })]).kind).toBe('failed');
    }
    expect(resolveResultView(REPAIRED, [attempt({ result_id: 999 })]).kind).toBe('failed');
    expect(resolveResultView(REPAIRED, [attempt()]).kind).toBe('healed');
    expect(resolveResultView(PASSED, [attempt({ result_id: PASSED.id })]).kind).toBe('passed');
  });

  test('预期 / 实际只取接口真实返回的内容', () => {
    expect(parseExpectation(FAILED_API)).toEqual({
      subject: '状态码',
      expected: '等于 201',
      actual: '422',
    });
    expect(
      parseExpectation(
        detail({ status: 'failed', error_message: 'jsonpath $.data.id expected eq 1, got None' }),
      ),
    ).toEqual({ subject: '响应字段 $.data.id', expected: '等于 1', actual: 'None' });
    expect(
      parseExpectation(
        detail({
          status: 'failed',
          error_message: 'Error: expect(locator).toHaveText(expected)\n\nExpected string: "已支付"\nReceived string: "待支付"',
        }),
      ),
    ).toEqual({ subject: '断言', expected: '"已支付"', actual: '"待支付"' });
    // toHaveProperty 先输出字段位置，再输出预期值，不能把字段位置当作预期
    expect(
      parseExpectation(
        detail({
          status: 'failed',
          error_message:
            'Error: expect(received).toHaveProperty(path, value)\n\nExpected path: "status"\n\nExpected value: "paid"\nReceived value: "pending"',
        }),
      ),
    ).toEqual({ subject: '断言', expected: '"paid"', actual: '"pending"' });
    expect(parseExpectation(FAILED_CI)).toBeNull();
  });

  test('错误信息只等于内部枚举时不直接展示；完整日志单独保留', () => {
    const masked = describeFailure(
      detail({ status: 'failed', error_type: 'timeout', error_message: 'timeout' }),
    );
    expect(masked.title).toBe('执行超时');
    expect(masked.excerpt).toBeNull();
    const reason = describeFailure(FAILED_CI);
    expect(reason.title).toBe('未找到页面元素');
    expect(reason.excerpt).toBe('TimeoutError: locator.click: Timeout 5000ms exceeded.');
    expect(reason.fullLog).toBe(LOCATOR_ERROR);
  });

  test('CI 粗分类不直接当作失败原因：连接失败与服务端 500 按实际情况描述', () => {
    const refused = describeFailure(FAILED_SAME_NAME);
    expect(refused.title).toBe('环境或网络异常');
    expect(refused.description).not.toContain('限定时间');
    expect(refused.triageLabel).toBeNull();

    const attempts = [
      {
        status: 'failed',
        duration: 5100,
        error: LOCATOR_ERROR,
        network: { statuses: [200, 500], slow: false, failed: false, target_present: false },
        attachments: [],
      },
    ];
    const observed500 = detail({
      ...FAILED_CI,
      error_type: 'assertion',
      triage: { category: 'code_bug', repairable: false },
      external_meta: externalMeta({ attempts }),
    });
    expect(describeFailure(observed500).title).toBe('服务端返回错误');
    expect(describeFailure(observed500).triageLabel).toBe('疑似产品缺陷');
    // 错误信息表明元素已找到时，不能写成「未找到页面元素」
    const strict = describeFailure({
      ...FAILED_CI,
      error_message:
        "locator.click: Error: strict mode violation: getByRole('button', { name: '提交' }) resolved to 2 elements",
    });
    expect(strict.title).toBe('页面元素定位或操作失败');
    expect(strict.triageLabel).toBe('测试脚本需更新');
    // 「与标记不符」不一定是预期失败：test.skip() 的用例也可能在清理阶段出错
    const unexpected = (expected: string) =>
      describeFailure(
        detail({
          status: 'failed',
          triage: { category: 'unexpected', repairable: false },
          external_meta: externalMeta({ expected }),
        }),
      ).description;
    expect(unexpected('failed')).toContain('标记为预期失败');
    expect(unexpected('skipped')).toContain('标记为跳过');
    expect(unexpected('skipped')).not.toContain('预期失败');
    // Allure broken 只说明抛出了非断言异常，不能归因到测试环境
    expect(
      describeFailure(
        detail({ status: 'error', error_type: 'environment', error_message: "KeyError: 'id'" }),
      ).title,
    ).toBe('执行异常');
    // 有真实断言信息时仍按断言描述
    expect(
      describeFailure({ ...observed500, error_message: 'Expected: 200\nReceived: 500' }).title,
    ).toBe('断言未通过');
  });

  test('同名附件来自多个用例时不展示；带完整路径或名称唯一时才展示', () => {
    const files = {
      a: 'login-chromium/test-failed-1.png',
      b: 'checkout-chromium/test-failed-1.png',
      // login 的 trace.zip 因超出上传上限没有保存，只剩 checkout 的一份
      c: 'checkout-chromium/trace.zip',
      d: 'checkout-chromium/receipt.png',
    };
    const meta = {
      attempts: [{ attachments: ['test-failed-1.png', 'trace.zip', 'receipt.png'] }],
    };
    expect(collectSceneAttachments(meta, files)).toEqual({
      items: [{ artifactId: 'd', fileName: 'receipt.png', attempt: 1 }],
      hasEarlier: false,
      ambiguous: ['test-failed-1.png', 'trace.zip'],
    });
    expect(
      collectSceneAttachments(
        { attempts: [{ attachments: ['checkout-chromium/test-failed-1.png'] }] },
        files,
      ).items,
    ).toEqual([
      { artifactId: 'b', fileName: 'checkout-chromium/test-failed-1.png', attempt: 1 },
    ]);
  });

  test('同一用例的重试附件按 -retryN 目录对应到第几次执行', () => {
    const files = {
      r2: 'checkout-chromium-retry2/test-failed-1.png',
      r0: 'checkout-chromium/test-failed-1.png',
      r1: 'checkout-chromium-retry1/test-failed-1.png',
      t1: 'checkout-chromium-retry1/trace.zip',
    };
    expect([0, 1, 2].map((index) => matchArtifact('test-failed-1.png', index, files))).toEqual([
      { kind: 'found', artifactId: 'r0' },
      { kind: 'found', artifactId: 'r1' },
      { kind: 'found', artifactId: 'r2' },
    ]);
    // 该次执行的文件没有保存时，不拿其他次执行的文件顶替
    expect(matchArtifact('trace.zip', 0, files)).toEqual({ kind: 'missing' });
    const attachments = ['test-failed-1.png', 'trace.zip'];
    expect(
      collectSceneAttachments({ attempts: [{ attachments }, { attachments }, { attachments }] }, files),
    ).toEqual({
      items: [
        { artifactId: 'r2', fileName: 'test-failed-1.png', attempt: 3 },
        // trace 只保存了第 2 次执行的，必须标明来源，不能说成最近一次
        { artifactId: 't1', fileName: 'trace.zip', attempt: 2 },
      ],
      hasEarlier: true,
      ambiguous: [],
    });
    // 同一构建还有其他失败用例时，仍无法确定归属
    expect(
      matchArtifact('test-failed-1.png', 1, { ...files, x: 'login-chromium/test-failed-1.png' }),
    ).toEqual({ kind: 'ambiguous' });
  });

  test('跳过与 pytest 预期失败分开描述', () => {
    const withError = (error: string) =>
      detail({
        status: 'skipped',
        external_meta: externalMeta({ attempts: [{ status: 'skipped', error }] }),
      });
    expect(describeSkip(withError('Skipped: 仅支持 Linux'))).toEqual({
      note: '跳过原因：仅支持 Linux',
      executed: false,
    });
    expect(describeSkip(withError('XFAIL BUG-12\n\nAssertionError: 1 != 2'))).toEqual({
      note: '该用例被标记为预期失败，本次结果符合标记。标记原因：BUG-12',
      executed: true,
    });
    // pytest 8.3 及以前会多带 `reason: ` 前缀
    for (const prefix of ['XFAIL [NOTRUN]', 'XFAIL reason: [NOTRUN]']) {
      expect(describeSkip(withError(`${prefix} 依赖未就绪`))).toEqual({
        note: '跳过原因：依赖未就绪',
        executed: false,
      });
    }
    expect(describeSkip(withError('')).note).toBe('本次运行没有执行该用例。');
  });

  test('自动修复记录按用例对应；同一用例有多条结果时不猜测', () => {
    const report = reportBody() as unknown as Parameters<typeof pickResultHeals>[0];
    expect(pickResultHeals(report, HEALED.id)).toEqual({ heals: [HEAL], ambiguous: false });
    expect(pickResultHeals(report, FAILED_CI.id)).toEqual({ heals: [], ambiguous: false });
    const twin = { ...report!.results.find((item) => item.id === HEALED.id)!, id: 99 };
    expect(
      pickResultHeals({ ...report!, results: [...report!.results, twin] }, HEALED.id),
    ).toEqual({ heals: [], ambiguous: true });
  });

  test('耗时进位正确', () => {
    expect(formatDuration(280)).toBe('280 毫秒');
    expect(formatDuration(2030)).toBe('2.03 秒');
    expect(formatDuration(59_996)).toBe('1 分 0 秒');
    expect(formatDuration(119_600)).toBe('2 分 0 秒');
  });

  test('修复内容从补丁中提取，忽略文件头', () => {
    expect(parseCodeChange(attempt().diff)).toEqual({
      before: ["return page.getByRole('button', { name: '提交订单' });"],
      after: ["return page.getByRole('button', { name: '确认下单' });"],
    });
    expect(parseCodeChange('')).toBeNull();
  });
});

test.describe('UX-1.2 结果详情页面', () => {
  test('通过：不展示任何失败诊断，展开技术信息后也没有', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, PASSED.title);
    await expect(drawer.getByTestId('result-view-passed')).toBeVisible();
    await expect(drawer.getByText('通过', { exact: true })).toBeVisible();
    await expect(drawer.getByText('2.03 秒').first()).toBeVisible();
    await expect(drawer.getByText('chromium', { exact: true })).toBeVisible();
    await expect(drawer.getByText('1 次', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('link', { name: '查看源码' })).toBeVisible();

    // 默认收起
    await expect(drawer.getByText('第 1 次执行')).toHaveCount(0);
    await expect(drawer.getByText('test_id')).toHaveCount(0);
    await drawer.getByRole('button', { name: '执行详情' }).click();
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText('第 1 次执行')).toBeVisible();
    await expect(drawer.getByText('test_id')).toBeVisible();

    for (const text of [
      '错误类型',
      '失败指纹',
      'feedfacefeedface',
      '自动修复',
      'repairable',
      '数据行',
      '未分类',
      '失败原因',
      '失败现场',
    ]) {
      await expect(drawer.getByText(text), text).toHaveCount(0);
    }
    await expect(drawer.getByText('--', { exact: true })).toHaveCount(0);
  });

  test('重试后通过：说明第几次通过，并链接到 Flaky 治理', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, RETRIED.title);
    await expect(drawer.getByText('重试后通过')).toBeVisible();
    await expect(drawer.getByText(/第 2 次执行通过，可能不稳定/)).toBeVisible();
    await drawer.getByRole('link', { name: '查看 Flaky 治理' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=flaky$/);
    await expect(page.getByRole('tab', { name: 'Flaky 治理' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('失败：原因、现场附件与自动修复入口；日志和技术字段默认收起', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, FAILED_CI.title);
    await expect(drawer.getByTestId('result-view-failed')).toBeVisible();
    const reason = drawer.getByTestId('result-failure-reason');
    await expect(reason.getByText('未找到页面元素')).toBeVisible();
    await expect(reason.getByText('初步判断：测试脚本需更新')).toBeVisible();
    await expect(drawer.getByText('locator_not_found')).toHaveCount(0);
    await expect(drawer.getByText('deadbeefdeadbeef')).toHaveCount(0);

    const scene = drawer.getByTestId('result-failure-scene');
    await expect(scene.getByText('address-failed.png')).toBeVisible();
    await expect(scene.getByText('address-trace.zip')).toBeVisible();

    await drawer.getByRole('button', { name: '完整日志' }).click();
    await expect(drawer.getByText(/waiting for getByRole/)).toBeVisible();
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText('deadbeefdeadbeef')).toBeVisible();
    await expect(drawer.getByText('未找到页面元素（locator_not_found）')).toBeVisible();

    await drawer.getByRole('button', { name: '可尝试自动修复' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.locator('#ci-repair')).toBeInViewport();
  });

  test('失败：同名附件不张冠李戴，只展示能确定归属的附件', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, FAILED_SAME_NAME.title);
    await expect(
      drawer.getByTestId('result-failure-reason').getByText('环境或网络异常'),
    ).toBeVisible();
    await expect(drawer.getByText('执行超时')).toHaveCount(0);
    const scene = drawer.getByTestId('result-failure-scene');
    await expect(scene.getByRole('button', { name: '预览附件' })).toHaveCount(1);
    await expect(scene.getByText('invoice-only.png')).toBeVisible();
    await expect(scene.getByText(/无法确定以下附件是否属于该用例：test-failed-1\.png/)).toBeVisible();
  });

  test('跳过：显示真实原因，不显示执行次数', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, SKIPPED.title);
    await expect(drawer.getByText('跳过原因：仅支持 Linux')).toBeVisible();
    await expect(drawer.getByText('执行次数')).toHaveCount(0);
  });

  test('预期失败的用例重试后才符合标记：不写成「执行通过」', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, EXPECTED_FAILURE_RETRIED.title);
    await expect(drawer.getByText(/标记为预期失败，第 2 次执行的结果才符合标记/)).toBeVisible();
    await expect(drawer.getByText(/第 2 次执行通过/)).toHaveCount(0);
  });

  test('失败：平台接口用例展示预期与实际；没有附件时不渲染失败现场', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, FAILED_API.title);
    const compare = drawer.getByTestId('result-expectation');
    await expect(compare.getByText('等于 201')).toBeVisible();
    await expect(compare.getByText('422', { exact: true })).toBeVisible();
    await expect(drawer.getByText('qty_max_99')).toBeVisible();
    await expect(drawer.getByTestId('result-failure-scene')).toHaveCount(0);
    await expect(drawer.getByTestId('result-repair-entry')).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: '错误堆栈' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('修复后通过：平台自动修复展示原定位与新定位', async ({ page }) => {
    const requests = await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, HEALED.title);
    await expect(drawer.getByText('修复后通过', { exact: true })).toBeVisible();
    await expect(drawer.getByText('css=#submit-order')).toBeVisible();
    await expect(drawer.getByText('css=#btn-confirm-v2')).toBeVisible();
    await expect(drawer.getByText('验证通过')).toBeVisible();
    await expect(drawer.getByText('待确认，尚未写回用例')).toBeVisible();
    // /runs/{id}/heals 已退役（410），记录取自报告接口，不能触发错误提示
    expect(requests.filter((item) => item.endsWith('/heals'))).toEqual([]);
    await expect(page.locator('.ant-message-error, .ant-notification-notice')).toHaveCount(0);
  });

  test('修复后通过：没有修复记录时不渲染修复内容与验证结果', async ({ page }) => {
    await setupMocks(page, { heals: [] });
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, HEALED.title);
    await expect(drawer.getByText('修复后通过', { exact: true })).toBeVisible();
    await expect(drawer.getByText(/修复内容/)).toHaveCount(0);
    await expect(drawer.getByText('验证结果')).toHaveCount(0);
  });

  test('修复后通过：CI 修复已验证时保留原始构建失败', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/runs/901/report');
    const drawer = await openResult(page, REPAIRED.title);
    await expect(drawer.getByTestId('result-view-healed')).toBeVisible();
    await expect(drawer.getByText('修复后通过', { exact: true })).toBeVisible();
    await expect(drawer.getByText('原始构建：失败')).toBeVisible();
    await expect(drawer.getByText(/提交订单' }\);/)).toBeVisible();
    await expect(drawer.getByText(/确认下单' }\);/)).toBeVisible();
    await expect(drawer.getByText('连续通过 3 次 · 同文件用例全部通过')).toBeVisible();
    await expect(drawer.getByRole('heading', { name: '原始失败原因' })).toBeVisible();
  });
});

/* ---------- 1.3 顶部栏与只读提示 ---------- */

test.describe('UX-1.3 顶部栏', () => {
  test('只读：只有一处「只读模式」和一个登录按钮，没有横幅、重点色圆点与评测报告入口', async ({
    page,
  }) => {
    await setupMocks(page, { readonly: true });
    await page.goto('/regression?tab=git');
    const header = page.locator('header.top');
    await expect(header.getByText('只读模式', { exact: true })).toBeVisible();
    await expect(header.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(header.getByRole('button', { name: '切换浅色主题' })).toBeVisible();
    await expect(header.getByRole('group', { name: '重点色' })).toHaveCount(0);
    await expect(header.locator('.btn.primary')).toHaveCount(0);
    await expect(page.getByText(/当前以只读模式浏览/)).toHaveCount(0);
    await expect(page.getByText(/评测报告/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '登录管理' })).toHaveCount(0);

    const identity = page.getByRole('button', { name: '账号与服务' });
    await expect(identity).toContainText('只读访客');
    await expect(page.getByText('点击登录管理')).toHaveCount(0);

    // 只读身份的配额是固定占位值 0，不能当作「剩余次数」展示
    await identity.click();
    await page.getByRole('button', { name: '服务状态与配额' }).click();
    const stats = page.locator('.ant-drawer-open');
    await expect(stats.getByText('PostgreSQL + pgvector')).toBeVisible();
    await expect(stats.getByText('AI 剩余次数')).toHaveCount(0);
    await stats.locator('.ant-drawer-close').click();
    await expect(stats).toHaveCount(0);

    await header.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' })).toBeVisible();
  });

  test('只读访客可在偏好设置中修改重点色与技术细节，刷新后保留', async ({ page }) => {
    await setupMocks(page, { readonly: true, impact: MISSING_BASELINE });
    await page.goto('/regression?tab=git');
    await expect(page.locator('html')).toHaveAttribute('data-tone', 'indigo');
    await page.getByRole('button', { name: '账号与服务' }).click();
    await page.getByRole('button', { name: '偏好设置' }).click();
    const modal = page.locator('.ant-modal').filter({ hasText: '偏好设置' });
    await expect(modal.getByRole('radiogroup', { name: '重点色' }).getByRole('radio')).toHaveCount(4);
    await modal.getByText('深青').click();
    await modal.getByRole('switch', { name: '显示技术细节' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-tone', 'petrol');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-tone', 'petrol');
    await expect(page.getByRole('button', { name: '技术信息' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  test('已登录：账号菜单替代登录按钮，项目编号与配额仍可查看', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/regression?tab=git');
    const header = page.locator('header.top');
    await expect(header.getByRole('button', { name: '账号菜单' })).toBeVisible();
    await expect(header.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
    await expect(header.getByText('只读模式')).toHaveCount(0);
    await header.getByRole('button', { name: '账号菜单' }).click();
    await page.getByRole('button', { name: '服务状态与配额' }).click();
    const drawer = page.locator('.ant-drawer-open');
    await expect(drawer.getByTestId('sandbox-id')).toHaveText('devflow-a001');
    await expect(drawer.getByText('17', { exact: true })).toBeVisible();
  });

  test('账号菜单可用键盘操作，关闭弹层后焦点回到菜单按钮', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/regression?tab=git');
    const trigger = page.getByRole('button', { name: '账号菜单' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: '偏好设置' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '切换账号' })).toBeFocused();
    await page.getByRole('button', { name: '偏好设置' }).focus();
    await page.keyboard.press('Enter');
    const modal = page.locator('.ant-modal').filter({ hasText: '偏好设置' });
    await expect
      .poll(() => modal.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '切换账号' }).focus();
    await page.keyboard.press('Enter');
    const login = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await expect
      .poll(() => login.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(login).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '服务状态与配额' }).focus();
    await page.keyboard.press('Enter');
    // 抽屉立即获得焦点，等入场动画结束后再关闭
    const stats = page.locator('.ant-drawer-open .ant-drawer-content-wrapper');
    await expect(stats).toBeVisible();
    await expect(stats).not.toHaveClass(/motion/);
    await page.keyboard.press('Escape');
    await expect(stats).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('会话加载中：不显示「未登录」，也不出现登录按钮', async ({ page }) => {
    let release: () => void = () => undefined;
    const sessionGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setupMocks(page, { sessionGate });
    await page.goto('/regression?tab=git');
    await expect(page.getByRole('button', { name: '账号与服务' })).toContainText('加载中…');
    await expect(page.getByText('未登录')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
    release();
    await expect(page.getByRole('button', { name: '账号与服务' })).toContainText('tester');
  });

  test('未登录：顶部栏显示登录按钮，不显示只读模式', async ({ page }) => {
    await setupMocks(page, { readonly: null });
    await page.goto('/regression');
    const header = page.locator('header.top');
    await expect(header.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(header.getByText('只读模式')).toHaveCount(0);
  });

  test('公开分享链接 /r/:token 保持可用，同样没有重点色圆点', async ({ page }) => {
    const requests = await setupMocks(page, { readonly: null });
    await page.goto('/r/00000000-0000-4000-8000-000000000901');
    await expect(page.getByText('只读分享视图').first()).toBeVisible();
    await expect(page.locator('header.top').getByText('只读模式', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: '重点色' })).toHaveCount(0);
    expect(requests.filter((item) => item.startsWith('/api/v1/runs/'))).toEqual([]);
  });
});
