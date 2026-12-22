import crypto from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';

const SHA_A_OLD = '1111111111111111111111111111111111111111';
const SHA_A_NEW = '2222222222222222222222222222222222222222';
const SHA_B_OLD = '3333333333333333333333333333333333333333';
const SHA_B_NEW = '4444444444444444444444444444444444444444';
const SHA_MERGE = '5555555555555555555555555555555555555555';
const SHA_HEAD = '6666666666666666666666666666666666666666';

const HASH_1 = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);
const HASH_3 = 'c'.repeat(64);
const HASH_4 = 'd'.repeat(64);
const HASH_CLEAN = 'e'.repeat(64);

const TID_BUY_1 = '1'.repeat(64);
const TID_BUY_2 = '2'.repeat(64);
const TID_OTHER = '3'.repeat(64);
const TID_MIN_1 = '4'.repeat(64);

const INST_1 = '11'.repeat(32);
const INST_2 = '22'.repeat(32);
const INST_OTHER = '33'.repeat(32);

const SYM_A_PO = `10-${'a'.repeat(64)}`;
const SYM_A_METHOD = `10-${'b'.repeat(64)}`;
const SYM_A_LOC = `10-${'c'.repeat(64)}`;
const SYM_A_TEST1 = `10-${'d'.repeat(64)}`;
const SYM_A_TEST2 = `10-${'e'.repeat(64)}`;
const SYM_A_OTHER = `10-${'f'.repeat(64)}`;
const SYM_B_METHOD = `20-${'9'.repeat(64)}`;
const SYM_B_TEST = `20-${'8'.repeat(64)}`;

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function symKey(path: string, kind: string, name: string): string {
  return sha256(`${path}\0${kind}\0${name}`);
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

function makeProjectFixtures() {
  const projA = { id: 1, name: 'DevFlow', sandbox_id: 'devflow01' };
  const projB = { id: 2, name: 'Minimal', sandbox_id: 'minimal02' };

  const repoA = {
    id: 101,
    project_id: 1,
    github_id: '901001',
    full_name: 'devflow/app',
    default_branch: 'main',
    workflow: '.github/workflows/quality.yml',
    status: 'ready',
    commit_sha: SHA_A_NEW,
    synced_at: new Date().toISOString(),
    workflows: ['.github/workflows/quality.yml'],
    issues: [],
    roots: [
      {
        root: 'tests/api',
        framework: 'pytest',
        workdir: 'tests/api',
        case_paths: ['tests/api/tests'],
        helper_paths: ['tests/api/conftest.py'],
        discovery: ['test_*.py'],
        reports: [{ format: 'allure', path: 'allure-results' }],
        preview_environment: null,
        cleanup: 'fixture',
        source: 'detected',
        issues: [],
      },
      {
        root: 'tests/e2e',
        framework: 'playwright',
        workdir: 'tests/e2e',
        case_paths: ['tests/e2e/specs'],
        helper_paths: ['tests/e2e/pages'],
        discovery: ['*.spec.ts'],
        reports: [{ format: 'playwright-json', path: 'report.json' }],
        preview_environment: 'staging',
        cleanup: 'tracked',
        source: 'detected',
        issues: [],
      },
    ],
  };

  const repoB = {
    id: 202,
    project_id: 2,
    github_id: '902002',
    full_name: 'minimal/bench',
    default_branch: 'main',
    workflow: '.github/workflows/ci.yml',
    status: 'ready',
    commit_sha: SHA_B_NEW,
    synced_at: new Date().toISOString(),
    workflows: ['.github/workflows/ci.yml'],
    issues: [],
    roots: [
      {
        root: 'api_suite',
        framework: 'pytest',
        workdir: 'api_suite',
        case_paths: ['api_suite/cases'],
        helper_paths: ['api_suite/support'],
        discovery: ['case_*.py'],
        reports: [{ format: 'allure', path: 'out/allure' }],
        preview_environment: null,
        cleanup: 'read_only',
        source: 'detected',
        issues: [],
      },
      {
        root: 'browser',
        framework: 'playwright',
        workdir: 'browser',
        case_paths: ['browser/e2e'],
        helper_paths: ['browser/support'],
        discovery: ['*.e2e.ts'],
        reports: [{ format: 'playwright-json', path: 'out/pw.json' }],
        preview_environment: null,
        cleanup: 'read_only',
        source: 'detected',
        issues: [],
      },
    ],
  };

  const symA = [
    {
      sid: SYM_A_METHOD,
      repository_id: 101,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      path: 'tests/e2e/pages/OrderPage.ts',
      name: 'OrderPage.buy',
      kind: 'method',
      line: 14,
      scope: 'OrderPage',
      signature: '(sku: string, qty: number) => Promise<void>',
      doc: 'DevFlow 订单提交方法',
      content_hash: HASH_1,
      dependencies: [SYM_A_LOC],
      dependency_ids: [SYM_A_LOC],
      unresolved: [],
      collected: false,
      instances: [],
      cleanup_status: 'verified',
      source_url: `https://github.com/devflow/app/blob/${SHA_A_NEW}/tests/e2e/pages/OrderPage.ts#L14`,
      test_id: null,
      needs_review: false,
    },
    {
      sid: SYM_A_LOC,
      repository_id: 101,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      path: 'tests/e2e/pages/OrderPage.ts',
      name: 'OrderPage.buy.submitBtn',
      kind: 'locator',
      line: 18,
      scope: 'OrderPage.buy',
      signature: "page.getByRole('button', { name: '提交订单' })",
      doc: '提交按钮动作定位器',
      content_hash: HASH_2,
      dependencies: [],
      dependency_ids: [],
      unresolved: [],
      collected: false,
      instances: [],
      cleanup_status: 'verified',
      source_url: `https://github.com/devflow/app/blob/${SHA_A_NEW}/tests/e2e/pages/OrderPage.ts#L18`,
      test_id: null,
      needs_review: false,
    },
    {
      sid: SYM_A_TEST1,
      repository_id: 101,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      path: 'tests/e2e/specs/checkout.spec.ts',
      name: '下单成功流程',
      kind: 'test',
      line: 9,
      scope: 'checkout.spec.ts',
      signature: '() => Promise<void>',
      doc: '',
      content_hash: HASH_3,
      dependencies: [SYM_A_METHOD],
      dependency_ids: [SYM_A_METHOD],
      unresolved: [],
      collected: true,
      instances: [INST_1],
      cleanup_status: 'verified',
      source_url: `https://github.com/devflow/app/blob/${SHA_A_NEW}/tests/e2e/specs/checkout.spec.ts#L9`,
      test_id: TID_BUY_1,
      needs_review: false,
    },
    {
      sid: SYM_A_TEST2,
      repository_id: 101,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      path: 'tests/e2e/specs/coupon.spec.ts',
      name: '优惠券下单流程',
      kind: 'test',
      line: 12,
      scope: 'coupon.spec.ts',
      signature: '() => Promise<void>',
      doc: '',
      content_hash: HASH_4,
      dependencies: [SYM_A_METHOD],
      dependency_ids: [SYM_A_METHOD],
      unresolved: [],
      collected: true,
      instances: [INST_2],
      cleanup_status: 'verified',
      source_url: `https://github.com/devflow/app/blob/${SHA_A_NEW}/tests/e2e/specs/coupon.spec.ts#L12`,
      test_id: TID_BUY_2,
      needs_review: false,
    },
    {
      sid: SYM_A_OTHER,
      repository_id: 101,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      path: 'tests/e2e/specs/profile.spec.ts',
      name: '个人资料查看',
      kind: 'test',
      line: 5,
      scope: 'profile.spec.ts',
      signature: '() => Promise<void>',
      doc: '',
      content_hash: HASH_CLEAN,
      dependencies: [],
      dependency_ids: [],
      unresolved: [],
      collected: true,
      instances: [INST_OTHER],
      cleanup_status: 'verified',
      source_url: `https://github.com/devflow/app/blob/${SHA_A_NEW}/tests/e2e/specs/profile.spec.ts#L5`,
      test_id: TID_OTHER,
      needs_review: false,
    },
  ];

  // Same-name method `OrderPage.buy` with DIFFERENT signature & path in Project B
  const symB = [
    {
      sid: SYM_B_METHOD,
      repository_id: 202,
      root: 'browser',
      framework: 'playwright',
      commit_sha: SHA_B_NEW,
      pr_number: 0,
      path: 'browser/support/OrderPage.ts',
      name: 'OrderPage.buy',
      kind: 'method',
      line: 22,
      scope: 'OrderPage',
      signature: '(itemCode: number, express: boolean) => Promise<Receipt>',
      doc: 'Minimal 同名但不同签名的方法',
      content_hash: '7'.repeat(64),
      dependencies: [],
      dependency_ids: [],
      unresolved: [],
      collected: false,
      instances: [],
      cleanup_status: 'unknown',
      source_url: `https://github.com/minimal/bench/blob/${SHA_B_NEW}/browser/support/OrderPage.ts#L22`,
      test_id: null,
      needs_review: false,
    },
    {
      sid: SYM_B_TEST,
      repository_id: 202,
      root: 'browser',
      framework: 'playwright',
      commit_sha: SHA_B_NEW,
      pr_number: 0,
      path: 'browser/e2e/cart.e2e.ts',
      name: 'minimal purchase',
      kind: 'test',
      line: 4,
      scope: 'cart.e2e.ts',
      signature: '() => Promise<void>',
      doc: '',
      content_hash: '6'.repeat(64),
      dependencies: [SYM_B_METHOD],
      dependency_ids: [SYM_B_METHOD],
      unresolved: [],
      collected: true,
      instances: ['44'.repeat(32)],
      cleanup_status: 'unknown',
      source_url: `https://github.com/minimal/bench/blob/${SHA_B_NEW}/browser/e2e/cart.e2e.ts#L4`,
      test_id: TID_MIN_1,
      needs_review: false,
    },
  ];

  const syncsA = [
    {
      id: 1,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_NEW,
      pr_number: 0,
      status: 'published',
      received: 1,
      total: 1,
      issues: [],
      created_at: new Date().toISOString(),
      run_number: 2,
      attempt: 1,
    },
    {
      id: 2,
      root: 'tests/e2e',
      framework: 'playwright',
      commit_sha: SHA_A_OLD,
      pr_number: 0,
      status: 'archived',
      received: 1,
      total: 1,
      issues: [],
      created_at: new Date(Date.now() - 3600_000).toISOString(),
      run_number: 1,
      attempt: 1,
    },
  ];

  const syncsB = [
    {
      id: 3,
      root: 'browser',
      framework: 'playwright',
      commit_sha: SHA_B_NEW,
      pr_number: 0,
      status: 'published',
      received: 1,
      total: 1,
      issues: [],
      created_at: new Date().toISOString(),
      run_number: 1,
      attempt: 1,
    },
    {
      id: 4,
      root: 'browser',
      framework: 'playwright',
      commit_sha: SHA_B_OLD,
      pr_number: 0,
      status: 'archived',
      received: 1,
      total: 1,
      issues: [],
      created_at: new Date(Date.now() - 3600_000).toISOString(),
      run_number: 0,
      attempt: 1,
    },
  ];

  return { projA, projB, repoA, repoB, symA, symB, syncsA, syncsB };
}

async function setupCommonMocks(page: Page, initialProjectId = 1) {
  const fixtures = makeProjectFixtures();
  let currentProjectId = initialProjectId;
  const tasksA: Array<Record<string, unknown>> = [
    {
      id: 501,
      status: 'passed',
      group_id: 77,
      expires_at: null,
      selection: {
        root: 'tests/e2e',
        framework: 'playwright',
        baseline: SHA_A_OLD,
        commit_sha: SHA_A_NEW,
        full: false,
        reasons: [],
        changes: ['tests/e2e/pages/OrderPage.ts'],
        candidates: [],
        tests: [
          {
            test_id: TID_BUY_1,
            sid: SYM_A_TEST1,
            path: 'tests/e2e/specs/checkout.spec.ts',
            name: '下单成功流程',
            line: 9,
            instances: [INST_1],
            reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
          },
          {
            test_id: TID_BUY_2,
            sid: SYM_A_TEST2,
            path: 'tests/e2e/specs/coupon.spec.ts',
            name: '优惠券下单流程',
            line: 12,
            instances: [INST_2],
            reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
          },
        ],
      },
    },
    {
      id: 502,
      status: 'incomplete',
      group_id: 77,
      expires_at: null,
      selection: {
        root: 'tests/e2e',
        framework: 'playwright',
        baseline: SHA_A_OLD,
        commit_sha: SHA_A_NEW,
        full: false,
        reasons: [],
        changes: ['tests/e2e/pages/OrderPage.ts'],
        candidates: [],
        tests: [
          {
            test_id: TID_BUY_1,
            sid: SYM_A_TEST1,
            path: 'tests/e2e/specs/checkout.spec.ts',
            name: '下单成功流程',
            line: 9,
            instances: [INST_1],
            reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
          },
        ],
      },
    },
  ];
  let nextTaskId = 503;

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === '/api/v1/me' && method === 'GET') {
      const proj = currentProjectId === 1 ? fixtures.projA : fixtures.projB;
      return json(route, {
        user: { id: 1001, username: 'integrator', is_guest: false },
        project_id: proj.id,
        sandbox_id: proj.sandbox_id,
        expires_at: null,
        settings: { internal_target_base: 'http://target', public_target_base: '/target', allowed_hosts: ['target'], step_timeout_ms: 10000 },
        quota: { ai_remaining: 20, runs_remaining: 20 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects' && method === 'GET') {
      return json(route, [fixtures.projA, fixtures.projB]);
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/select$/) && method === 'POST') {
      const id = Number(path.split('/')[4]);
      currentProjectId = id;
      const proj = currentProjectId === 1 ? fixtures.projA : fixtures.projB;
      return json(route, {
        user: { id: 1001, username: 'integrator', is_guest: false },
        project_id: proj.id,
        sandbox_id: proj.sandbox_id,
        expires_at: null,
        settings: { internal_target_base: 'http://target', public_target_base: '/target', allowed_hosts: ['target'], step_timeout_ms: 10000 },
        quota: { ai_remaining: 20, runs_remaining: 20 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/system/health') {
      return json(route, { db: 'ok', redis: 'ok', worker: 'ok', target: 'ok' });
    }
    if (path === '/api/v1/system/stats') {
      return json(route, { queue_length: 0, ui_semaphore_used: 0, ui_semaphore_max: 2, daily_tokens: 0, daily_token_budget: 2000000, llm_mode: 'live', online_guests: 1 });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/cases$/)) return json(route, []);
    if (path.match(/^\/api\/v1\/projects\/\d+\/specs$/)) return json(route, []);
    if (path.match(/^\/api\/v1\/projects\/\d+\/environments$/)) return json(route, []);
    if (path.match(/^\/api\/v1\/projects\/\d+\/kb\/documents$/)) return json(route, []);
    if (path.match(/^\/api\/v1\/projects\/\d+\/runs$/)) return json(route, []);

    if (path === '/api/v1/projects/1/repositories') return json(route, [fixtures.repoA]);
    if (path === '/api/v1/projects/2/repositories') return json(route, [fixtures.repoB]);

    if (path === '/api/v1/repositories/101/syncs') {
      return json(route, fixtures.syncsA);
    }
    if (path === '/api/v1/repositories/202/syncs') {
      return json(route, fixtures.syncsB);
    }

    if (path === '/api/v1/repositories/101/knowledge') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const filtered = fixtures.symA.filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.path.toLowerCase().includes(q),
      );
      return json(route, { symbols: filtered, notes: [], documents: [] });
    }
    if (path === '/api/v1/repositories/202/knowledge') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const filtered = fixtures.symB.filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.path.toLowerCase().includes(q),
      );
      return json(route, { symbols: filtered, notes: [], documents: [] });
    }

    if (path === '/api/v1/repositories/101/tests') {
      return json(route, fixtures.symA.filter((s) => s.kind === 'test'));
    }
    if (path === '/api/v1/repositories/202/tests') {
      return json(route, fixtures.symB.filter((s) => s.kind === 'test'));
    }

    if (path.startsWith('/api/v1/repositories/202/symbols/')) {
      const symbol = fixtures.symB.find((s) => s.sid === path.split('/').pop());
      if (symbol) return json(route, { symbol, notes: [], publications: [] });
    }
    if (path.startsWith('/api/v1/repositories/101/symbols/')) {
      const sid = path.split('/').pop()!;
      const sym = fixtures.symA.find((s) => s.sid === sid) ?? fixtures.symA[0];
      return json(route, {
        symbol: sym,
        dependencies: [],
        dependents: fixtures.symA.filter((s) => s.dependencies.includes(sym.sid)),
        notes: [],
        publications:
          sym.sid === SYM_A_TEST1
            ? [
                {
                  project_id: 1,
                  repository_id: 101,
                  github_id: '901001',
                  repo: 'devflow/app',
                  workflow: '.github/workflows/quality.yml',
                  branch: 'main',
                  generation_id: 701,
                  scenario_id: 41,
                  version: 2,
                  attempt: 1,
                  baseline: SHA_A_OLD,
                  candidate_sha256: HASH_1,
                  artifact_sha256: HASH_2,
                  approval_digest: HASH_3,
                  evidence_digest: HASH_CLEAN,
                  head_branch: 'aitp/101-701-aaaaaaaaaaaa',
                  root: 'tests/e2e',
                  workdir: 'tests/e2e',
                  path: 'tests/e2e/specs/checkout.spec.ts',
                  name: '下单成功流程',
                  status: 'admitted',
                  pr_url: 'https://github.com/devflow/app/pull/88',
                  merge_sha: SHA_MERGE,
                  sid: SYM_A_TEST1,
                  test_id: TID_BUY_1,
                  source_url: sym.source_url,
                  events: [],
                  regressions: [{ group_id: 77, commit_sha: SHA_MERGE, outcome: 'passed', run_id: 901, result_id: 1001 }],
                },
              ]
            : [],
      });
    }

    if (path === '/api/v1/repositories/101/impact' && method === 'GET') {
      const baseline = url.searchParams.get('baseline');
      if (baseline === '0'.repeat(40)) {
        return json(route, {
          root: 'tests/e2e',
          framework: 'playwright',
          baseline,
          commit_sha: SHA_A_NEW,
          full: true,
          reasons: ['missing_baseline', 'dynamic_dependency', 'stale_graph', 'unmapped_change'],
          changes: ['tests/e2e/pages/OrderPage.ts', 'tests/e2e/pages/PromoBanner.ts'],
          candidates: ['tests/e2e/pages/PromoBanner.ts'],
          tests: fixtures.symA.filter((s) => s.kind === 'test').map((t) => ({
            test_id: t.test_id!,
            sid: t.sid,
            path: t.path,
            name: t.name,
            line: t.line,
            instances: t.instances,
            reasons: ['missing_baseline', 'dynamic_dependency', 'stale_graph'],
          })),
        });
      }
      return json(route, {
        root: 'tests/e2e',
        framework: 'playwright',
        baseline: SHA_A_OLD,
        commit_sha: SHA_A_NEW,
        full: false,
        reasons: [],
        changes: ['tests/e2e/pages/OrderPage.ts', 'tests/e2e/pages/PromoBanner.ts'],
        candidates: ['tests/e2e/pages/PromoBanner.ts'],
        tests: [
          {
            test_id: TID_BUY_1,
            sid: SYM_A_TEST1,
            path: 'tests/e2e/specs/checkout.spec.ts',
            name: '下单成功流程',
            line: 9,
            instances: [INST_1],
            reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
          },
          {
            test_id: TID_BUY_2,
            sid: SYM_A_TEST2,
            path: 'tests/e2e/specs/coupon.spec.ts',
            name: '优惠券下单流程',
            line: 12,
            instances: [INST_2],
            reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
          },
        ],
      });
    }

    if (path === '/api/v1/repositories/202/impact' && method === 'GET') {
      return json(route, {
        root: 'browser',
        framework: 'playwright',
        baseline: SHA_B_OLD,
        commit_sha: SHA_B_NEW,
        full: false,
        reasons: [],
        changes: ['browser/support/OrderPage.ts'],
        candidates: [],
        tests: [
          {
            test_id: TID_MIN_1,
            sid: SYM_B_TEST,
            path: 'browser/e2e/cart.e2e.ts',
            name: 'minimal purchase',
            line: 4,
            instances: ['44'.repeat(32)],
            reasons: ['dependency:OrderPage.buy → git:browser/support/OrderPage.ts'],
          },
        ],
      });
    }

    if (path === '/api/v1/repositories/101/regressions' && method === 'GET') {
      return json(route, tasksA);
    }
    if (path === '/api/v1/repositories/202/regressions' && method === 'GET') {
      return json(route, []);
    }
    if (path === '/api/v1/repositories/101/regressions' && method === 'POST') {
      const body = req.postDataJSON() as { root: string; commit_sha: string; baseline?: string | null; extra?: string[] };
      const extra = body.extra ?? [];
      const selected = [
        {
          test_id: TID_BUY_1,
          sid: SYM_A_TEST1,
          path: 'tests/e2e/specs/checkout.spec.ts',
          name: '下单成功流程',
          line: 9,
          instances: [INST_1],
          reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
        },
        {
          test_id: TID_BUY_2,
          sid: SYM_A_TEST2,
          path: 'tests/e2e/specs/coupon.spec.ts',
          name: '优惠券下单流程',
          line: 12,
          instances: [INST_2],
          reasons: ['dependency:OrderPage.buy → git:tests/e2e/pages/OrderPage.ts'],
        },
        ...(extra.includes(TID_OTHER)
          ? [
              {
                test_id: TID_OTHER,
                sid: SYM_A_OTHER,
                path: 'tests/e2e/specs/profile.spec.ts',
                name: '个人资料查看',
                line: 5,
                instances: [INST_OTHER],
                reasons: ['manual'],
              },
            ]
          : []),
      ];
      const created = {
        id: nextTaskId++,
        status: 'waiting',
        group_id: null,
        expires_at: null,
        selection: {
          root: body.root,
          framework: 'playwright',
          baseline: body.baseline ?? SHA_A_OLD,
          commit_sha: body.commit_sha,
          full: false,
          reasons: [],
          changes: ['tests/e2e/pages/OrderPage.ts'],
          candidates: ['tests/e2e/pages/PromoBanner.ts'],
          tests: selected,
        },
      };
      tasksA.unshift(created);
      return json(route, created, 201);
    }

    if (path === '/api/v1/build-groups/77') {
      return json(route, {
        id: 77,
        project_id: 1,
        repository_id: 101,
        repo: 'devflow/app',
        branch: 'main',
        commit_sha: SHA_A_NEW,
        external_run_id: 'gh-77',
        attempt: 1,
        pr_number: null,
        created_at: new Date().toISOString(),
        finalized_at: new Date().toISOString(),
        status: 'failed',
        conclusion: { should_fail: true },
        reasons: ['case_failed'],
        missing: [],
        summary: { total: 2, passed: 1, failed: 1, error: 0, skipped: 0, flaky: 0, retries: 0, quarantined: 0, quarantined_failed: 0, teardown_failed: 0, repairable: 1 },
        jobs: [
          {
            build_id: 7701,
            run_id: 901,
            job: 'e2e',
            root: 'tests/e2e',
            format: 'playwright-json',
            matrix: { browser: 'chromium' },
            shard: 1,
            status: 'failed',
            exit_code: 1,
            reasons: ['case_failed'],
            original_report_url: 'https://github.com/devflow/app/actions/runs/7701',
            execution_url: 'https://github.com/devflow/app/actions/runs/7701',
            summary: { total: 2, passed: 1, failed: 1, error: 0, skipped: 0, flaky: 0, retries: 0, quarantined: 0, quarantined_failed: 0, teardown_failed: 0, repairable: 1 },
          },
        ],
      });
    }

    if (path === '/api/v1/runs/901/report') {
      return json(route, {
        run: {
          id: 901,
          trigger: 'ci',
          status: 'failed',
          started_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
          duration_ms: 12400,
          env_snapshot: { faults: {}, spec_version: '1.0' },
        },
        ci: {
          build_id: 7701,
          repo: 'devflow/app',
          branch: 'main',
          commit_sha: SHA_A_NEW,
          pr_number: null,
          gate: { should_fail: true, reasons: ['case_failed'] },
          files: { allure123: 'allure-results/attachment.html' },
        },
        overview: {
          total: 2,
          passed: 1,
          healed: 0,
          failed: 1,
          skipped: 0,
          pass_rate: 0.5,
          pass_rate_after_heal: 0.5,
          p95_case_ms: 4200,
          by_type: { api: { total: 0, failed: 0 }, ui: { total: 2, failed: 1 } },
          by_category: { positive: { total: 2, failed: 1 }, boundary: { total: 0, failed: 0 }, negative: { total: 0, failed: 0 }, auth: { total: 0, failed: 0 } },
        },
        selection: null,
        analysis: { status: 'skipped', clusters: [], summary: null },
        heals: [],
        ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
        share_url: '/r/00000000-0000-0000-0000-000000000901',
        results: [
          {
            id: 1001,
            case_id: null,
            title: '下单成功流程',
            case_type: 'ui',
            category: 'positive',
            triage: { category: 'script_outdated', repairable: true },
            retry_count: 0,
            quarantined: false,
            test_key: 'checkout.spec.ts::下单成功流程',
            data_row: null,
            status: 'failed',
            duration_ms: 4200,
            error_type: 'locator_not_found',
            error_message: 'locator button[name=提交订单] not found',
            cluster_id: null,
            screenshot: null,
          },
          {
            id: 1002,
            case_id: null,
            title: '优惠券下单流程',
            case_type: 'ui',
            category: 'positive',
            triage: null,
            retry_count: 0,
            quarantined: false,
            test_key: 'coupon.spec.ts::优惠券下单流程',
            data_row: null,
            status: 'passed',
            duration_ms: 2100,
            error_type: null,
            error_message: null,
            cluster_id: null,
            screenshot: null,
          },
        ],
        repairs: [
          {
            id: 301,
            result_id: 1001,
            layer: 'L1',
            parent_id: null,
            status: 'pr_opened',
            ops: [
              {
                op: 'replace_locator',
                file: 'tests/e2e/pages/OrderPage.ts',
                line: 18,
                fingerprint: HASH_2,
                strategy: 'button',
                value: '确认下单',
                within: null,
                symbol: SYM_A_LOC,
              },
            ],
            evidence: {
              reason: '定位器文案变更，已定位到唯一 PO 动作定位器',
              trace: ['解析错误帧 OrderPage.ts:18', '验证全部 2 个调用方'],
              scope: {
                repository_id: 101,
                root: 'tests/e2e',
                workdir: 'tests/e2e',
                cleanup: 'tracked',
                test_path: 'tests/e2e/specs/checkout.spec.ts',
                name: '下单成功流程',
                test_id: TID_BUY_1,
                symbol: SYM_A_LOC,
                path: 'tests/e2e/pages/OrderPage.ts',
                line: 18,
                fingerprint: HASH_2,
                method: 'OrderPage.buy',
                callers: [TID_BUY_1, TID_BUY_2],
                files: ['tests/e2e/specs/checkout.spec.ts', 'tests/e2e/specs/coupon.spec.ts'],
                instances: [INST_1, INST_2],
              },
              publication: {
                project_id: 1,
                repository_id: 101,
                github_id: '901001',
                repo: 'devflow/app',
                workflow: '.github/workflows/quality.yml',
                branch: 'main',
                repair_id: 301,
                baseline: SHA_A_NEW,
                candidate_sha256: HASH_1,
                artifact_sha256: HASH_1,
                approval_digest: HASH_2,
                evidence_digest: HASH_CLEAN,
                head_branch: 'aitp/repair/7701',
                root: 'tests/e2e',
                workdir: 'tests/e2e',
                path: 'tests/e2e/pages/OrderPage.ts',
                test_path: 'tests/e2e/specs/checkout.spec.ts',
                test_id: TID_BUY_1,
                name: '下单成功流程',
                callers: [TID_BUY_1, TID_BUY_2],
                status: 'admitted',
                pr_url: 'https://github.com/devflow/app/pull/108',
                merge_sha: SHA_MERGE,
                sid: SYM_A_TEST1,
                source_url: `https://github.com/devflow/app/blob/${SHA_MERGE}/tests/e2e/specs/checkout.spec.ts#L9`,
                events: [
                  {
                    github_id: '901001',
                    workflow: '.github/workflows/quality.yml',
                    branch: 'main',
                    event: 'workflow_dispatch',
                    commit_sha: SHA_A_NEW,
                    run_id: 8801,
                    run_number: 10,
                    attempt: 1,
                    action: 'publish',
                    number: 108,
                    head_branch: 'aitp/repair/7701',
                    head_sha: SHA_HEAD,
                    candidate_sha256: HASH_1,
                    state: 'draft',
                    full_regression: false,
                  },
                  {
                    github_id: '901001',
                    workflow: '.github/workflows/quality.yml',
                    branch: 'main',
                    event: 'push',
                    commit_sha: SHA_MERGE,
                    run_id: 8802,
                    run_number: 11,
                    attempt: 1,
                    action: 'observe',
                    number: 108,
                    head_branch: 'aitp/repair/7701',
                    head_sha: SHA_HEAD,
                    merge_sha: SHA_MERGE,
                    candidate_sha256: HASH_1,
                    state: 'merged',
                    group_id: 77,
                    ancestry: 'identical',
                    full_regression: true,
                  },
                ],
                regressions: [
                  {
                    group_id: 77,
                    commit_sha: SHA_MERGE,
                    outcome: 'passed',
                    run_id: 901,
                    result_id: 1001,
                  },
                ],
              },
            },
            usage: { prompt_tokens: 1200, completion_tokens: 180, duration_ms: 4200, tool_steps: 4 },
            verify: {
              passed: 3,
              file_passed: true,
              invariant: true,
              covered: [INST_1, INST_2],
              clean: true,
              cleanup_sha256: HASH_CLEAN,
              candidate_sha256: HASH_1,
            },
            pr_url: 'https://github.com/devflow/app/pull/108',
            diff: "--- a/tests/e2e/pages/OrderPage.ts\n+++ b/tests/e2e/pages/OrderPage.ts\n@@ -18 +18 @@\n-  return page.getByRole('button', { name: '提交订单' });\n+  return page.getByRole('button', { name: '确认下单' });",
            created_at: new Date().toISOString(),
          },
          {
            id: 302,
            result_id: 1001,
            layer: 'L2',
            parent_id: 301,
            status: 'abandoned',
            ops: [],
            evidence: {
              reason: 'ambiguous_locator',
              trace: ['发现 2 个同名提交按钮且涉及断言共用'],
              scope: { blocked: 'no_unique_action_or_missing_callers' },
            },
            usage: { prompt_tokens: 0, completion_tokens: 0, duration_ms: 120, tool_steps: 1 },
            verify: {},
            pr_url: null,
            diff: '',
            created_at: new Date().toISOString(),
          },
          {
            id: 303,
            result_id: 1001,
            layer: 'L2',
            parent_id: 301,
            status: 'abandoned',
            ops: [],
            evidence: {
              reason: 'no_repair_permission: ci:repair 未授权',
              trace: [],
              scope: null,
            },
            usage: { prompt_tokens: 0, completion_tokens: 0, duration_ms: 0, tool_steps: 0 },
            verify: {},
            pr_url: null,
            diff: '',
            created_at: new Date().toISOString(),
          },
          {
            id: 304,
            result_id: 1001,
            layer: 'L2',
            parent_id: 301,
            status: 'abandoned',
            ops: [],
            evidence: {
              reason: 'model_unavailable: 修复模型不可用',
              trace: [],
              scope: null,
            },
            usage: { prompt_tokens: 0, completion_tokens: 0, duration_ms: 0, tool_steps: 0 },
            verify: {},
            pr_url: null,
            diff: '',
            created_at: new Date().toISOString(),
          },
          {
            id: 305,
            result_id: 1001,
            layer: 'L2',
            parent_id: 301,
            status: 'abandoned',
            ops: [],
            evidence: {
              reason: 'missing_cleanup_proof',
              trace: [],
              scope: { blocked: 'missing_snapshot_or_cleanup' },
            },
            usage: { prompt_tokens: 0, completion_tokens: 0, duration_ms: 0, tool_steps: 0 },
            verify: {},
            pr_url: null,
            diff: '',
            created_at: new Date().toISOString(),
          },
        ],
      });
    }

    // Fallback empty 200 for unrelated background calls
    return json(route, {});
  });

  return fixtures;
}

test.describe('V4-8 Project Integration, PO Scoped Repair & Git Change Regression', () => {
  test('1. isolates two distinct projects with same-name different-signature symbols and cleans stale state on switch', async ({
    page,
  }) => {
    await setupCommonMocks(page, 1);

    await page.goto('/knowledge');
    await page.getByRole('tab', { name: '自动化资源' }).click();

    // UX-5: the list only shows name, type and directory; path and signature moved to the drawer
    const resource = page.getByRole('row', { name: /^OrderPage\.buy 方法/ });
    const drawer = page.locator('.ant-drawer-open');
    await expect(resource).toContainText('tests/e2e/pages', { timeout: 15_000 });
    await resource.getByRole('button', { name: '查看「OrderPage.buy」的详情' }).click();
    await expect(drawer.getByText('tests/e2e/pages/OrderPage.ts').first()).toBeVisible();
    await expect(drawer.getByText('(sku: string, qty: number)').first()).toBeVisible();
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toHaveCount(0);

    // Switch to Project B (Minimal) via top switcher
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'Minimal', exact: true }).click();

    await expect(resource).toContainText('browser/support', { timeout: 15_000 });
    await expect(page.getByText('tests/e2e/pages')).toHaveCount(0);
    await resource.getByRole('button', { name: '查看「OrderPage.buy」的详情' }).click();
    await expect(drawer.getByText('browser/support/OrderPage.ts').first()).toBeVisible();
    await expect(page.getByText('tests/e2e/pages/OrderPage.ts')).toHaveCount(0);
    await expect(drawer.getByText('(itemCode: number, express: boolean)').first()).toBeVisible();
    await expect(page.getByText('(sku: string, qty: number)')).toHaveCount(0);

    // Switch back on /regression?tab=git and verify clean repo switch
    await page.goto('/regression?tab=git');
    await page.getByRole('button', { name: '查看变更文件' }).click({ timeout: 15_000 });
    await expect(page.getByText('browser/support/OrderPage.ts').first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'DevFlow', exact: true }).click();
    await expect(page.getByText('minimal purchase')).toHaveCount(0);
    await page.getByRole('button', { name: '查看变更文件' }).click({ timeout: 15_000 });
    await expect(page.getByText('tests/e2e/pages/OrderPage.ts').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('browser/support/OrderPage.ts')).toHaveCount(0);
  });

  test('2. deduplicates report counts, displays PO scoped repair details, refusal reasons, PR/merge/regression, and preserves original failure', async ({
    page,
  }) => {
    await setupCommonMocks(page, 1);

    await page.goto('/build-groups/77');
    await expect(page.getByText('门禁阻断').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Playwright JSON').first()).toBeVisible();
    await expect(page.getByText('PO：OrderPage.buy').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('已入库').first()).toBeVisible();

    // Open run report from build group
    await page.getByRole('button', { name: /查看运行报告/ }).first().click();
    await expect(page).toHaveURL(/\/runs\/901\/report\?groupId=77/, { timeout: 15_000 });

    // Original build gate must STAY failed despite admitted repair PR
    await expect(page.getByText('CI 门禁阻断').first()).toBeVisible();
    await expect(page.getByText('原构建失败仍保留').first()).toBeVisible();

    // PO scoped repair link, callers, coverage, cleanup proof
    const attempt301 = page.getByTestId('repair-attempt-301');
    await expect(attempt301.getByText('PO 方法修复：OrderPage.buy')).toBeVisible();
    await expect(attempt301.getByText('受影响调用方 2 个')).toBeVisible();
    await expect(attempt301.getByText('2 / 2 完整')).toBeVisible();
    await expect(attempt301.getByText(/清理已验证/)).toBeVisible();
    await expect(attempt301.getByRole('button', { name: '自动合并' })).toHaveCount(0);

    // Publication lifecycle
    const pub = page.getByTestId('repair-publication-301');
    await expect(pub.getByText('PR #108')).toBeVisible();
    await expect(pub.getByText('已入库')).toBeVisible();
    await expect(pub.getByRole('link', { name: /合并提交 5555555/ })).toBeVisible();
    await expect(pub.getByText('常规回归通过')).toBeVisible();

    // Open PO symbol drawer from repair card
    await attempt301.getByRole('button', { name: '查看 PO 符号定义' }).click();
    await expect(page.locator('.ant-drawer-open')).toBeVisible({ timeout: 15_000 });
    await page.locator('.ant-drawer-close').click();

    // Refusal / blocked states
    await expect(page.getByTestId('repair-refusal-302').getByText(/无唯一动作定位器或缺失调用方/)).toBeVisible();
    await expect(page.getByTestId('repair-refusal-303').getByText(/无修复权限/)).toBeVisible();
    await expect(page.getByTestId('repair-refusal-304').getByText('模型不可用（未执行修复）')).toBeVisible();
    await expect(page.getByTestId('repair-refusal-305').getByText(/缺少快照或清理机制未知/)).toBeVisible();
  });

  test('3. verifies Git impact, fallback expansion, conservative extra selection, partial vs incomplete task status, and dark/light themes', async ({
    page,
  }) => {
    await setupCommonMocks(page, 1);

    await page.goto('/regression?tab=git');
    await expect(page.getByText(/通过后不能代替默认分支的完整回归/)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: '查看原因' }).first().click();
    await expect(page.getByText('依赖了有改动的代码').first()).toBeVisible();
    await expect(page.getByText('OrderPage.buy → tests/e2e/pages/OrderPage.ts').first()).toBeVisible();
    await page.getByRole('tab', { name: '建议补测 1' }).click();
    await expect(page.getByText('tests/e2e/pages/PromoBanner.ts').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '去设计补测' })).toBeVisible();

    // Existing tasks distinguish partial passed vs incomplete
    await expect(page.getByTestId('git-regression-task-501').getByText('部分回归通过')).toBeVisible();
    await expect(page.getByTestId('git-regression-task-502').getByText('结果不完整', { exact: true })).toBeVisible();

    // Conservative extra selection
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await page.getByText('个人资料查看').first().click();
    await page.getByRole('button', { name: '提交回归任务（3）' }).click();
    await expect(page.getByText('已提交回归任务 #503，等待仓库 CI 执行')).toBeVisible({ timeout: 15_000 });

    // Trigger fallback expansion via custom unknown baseline SHA
    await page.getByLabel('基线', { exact: true }).selectOption('custom');
    await page.getByLabel('基线提交号').fill('0'.repeat(40));
    await page.getByRole('button', { name: '重新分析' }).click();
    await page.getByRole('button', { name: '查看详细原因' }).click();
    await expect(page.getByTestId('git-impact-expansion-alert')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('缺少可用的对比版本').first()).toBeVisible();
    await expect(page.getByText('部分依赖关系无法确认').first()).toBeVisible();
    await expect(page.getByText('依赖关系待更新').first()).toBeVisible();

    // Verify Dark default & Light toggle
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('git-impact-expansion-alert')).toBeVisible();
    await page.getByRole('button', { name: '切换深色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Jump to scenario prefill from unmapped candidate
    await page.getByRole('tab', { name: '建议补测 1' }).click();
    await page.getByRole('button', { name: '去设计补测' }).click();
    await expect(page).toHaveURL(/\/design\?repoId=101/, { timeout: 15_000 });
  });

  test('4. verifies scenario approval, blocks Draft PR when cleanup proof fails, and enforces regression admission for pytest and playwright', async ({
    page,
  }) => {
    const repo = makeProjectFixtures().repoA;
    let apiStatus: 'blocked' | 'draft' | 'merged' | 'admitted' = 'blocked';
    let uiStatus: 'verified' | 'draft' | 'merged' | 'admitted' = 'verified';
    let lastOutcome: 'skipped' | 'passed' = 'skipped';
    let publishCalls = 0;

    const makeGenPayload = (
      id: number,
      framework: 'pytest' | 'playwright',
      status: 'blocked' | 'verified' | 'draft' | 'merged' | 'admitted',
    ) => {
      const isUi = framework === 'playwright';
      const pub =
        status === 'blocked' || status === 'verified'
          ? null
          : {
              project_id: 1,
              repository_id: 101,
              github_id: '901001',
              repo: 'devflow/app',
              workflow: '.github/workflows/quality.yml',
              branch: 'main',
              generation_id: id,
              scenario_id: 41,
              version: 2,
              attempt: 1,
              baseline: SHA_A_OLD,
              candidate_sha256: HASH_1,
              artifact_sha256: HASH_2,
              approval_digest: HASH_3,
              evidence_digest: HASH_CLEAN,
              head_branch: `aitp/101-${id}-aaaaaaaaaaaa`,
              root: isUi ? 'tests/e2e' : 'tests/api',
              workdir: isUi ? 'tests/e2e' : 'tests/api',
              path: isUi ? 'tests/e2e/specs/post.spec.ts' : 'tests/api/tests/test_perm.py',
              name: isUi ? '未登录发帖 UI 拦截' : 'test_unauth_post',
              status,
              pr_url: `https://github.com/devflow/app/pull/${isUi ? 121 : 120}`,
              merge_sha: status === 'draft' ? null : SHA_MERGE,
              sid: status === 'admitted' ? SYM_A_TEST1 : null,
              test_id: status === 'admitted' ? TID_BUY_1 : null,
              source_url: null,
              events: [],
              regressions:
                status === 'merged' || status === 'admitted'
                  ? [{ group_id: 77, commit_sha: SHA_MERGE, outcome: lastOutcome, run_id: 901, result_id: 1001 }]
                  : [],
            };
      return {
        id,
        scenario_id: 41,
        repository_id: 101,
        snapshot_id: 1,
        request: {
          root: isUi ? 'tests/e2e' : 'tests/api',
          framework,
          target_path: isUi ? 'tests/e2e/specs/post.spec.ts' : 'tests/api/tests/test_perm.py',
          kind: 'change',
          commit_sha: SHA_A_OLD,
          requirement: isUi ? '未登录用户无法点击发帖并提示登录' : '未登录发帖返回 401',
          approved_refs: [],
        },
        approval: {
          version: 2,
          author_id: 1001,
          created_at: new Date().toISOString(),
          action: 'confirm',
          status: 'confirmed',
          evidence: {
            native: isUi
              ? {
                  intent: {
                    entry: SYM_A_TEST1,
                    fixture: SYM_A_PO,
                    page: SYM_A_PO,
                    field: null,
                    component: null,
                    method: SYM_A_METHOD,
                    data_fixture: null,
                    track: null,
                    arguments: [],
                    expected: '提示登录',
                    regression: SYM_A_TEST1,
                  },
                  hashes: {},
                }
              : {
                  intent: {
                    fixture: SYM_A_PO,
                    client: SYM_A_PO,
                    method: SYM_A_METHOD,
                    regression: SYM_A_TEST1,
                    assertion: null,
                    receiver: 'fixture',
                    arguments: {},
                    expected_status: 401,
                  },
                  hashes: {},
                },
            design: {
              goal: isUi ? '未登录用户无法点击发帖并提示登录' : '未登录发帖返回 401',
              preconditions: [],
              operation: '发帖',
              condition: '匿名',
              partition: '未登录',
              expectations: [{ expected: isUi ? '提示登录' : '401', source: 'request' }],
              symbol_ids: [],
              cleanup: '只读',
              gaps: [],
            },
            coverage: 'candidate',
            confidence_reason: '候选',
            matches: [],
            references: [],
            symbols: [],
            blockers: [],
            knowledge_digest: HASH_1,
            model_status: 'manual',
          },
        },
        expected_collection: 1,
        attempts: [
          {
            number: 1,
            status: status === 'blocked' ? 'failed' : 'verified',
            created_at: new Date().toISOString(),
            expires_at: null,
            report_url: null,
            evidence: {
              collection: { exit_code: 0, collected: 1, passed: 0, skipped: 0, retries: 0, failure: null },
              project_exit_code: status === 'blocked' ? 1 : 0,
              targets: [{ exit_code: 0, collected: 1, passed: 1, skipped: 0, retries: 0, failure: null }],
              regression: { exit_code: 0, collected: 1, passed: 1, skipped: 0, retries: 0, failure: null },
              counterexample: { exit_code: 1, collected: 1, passed: 0, skipped: 0, retries: 0, failure: 'assertion' },
              registered_count: 1,
              cleanup: [{ kind: 'environment', resource_hash: HASH_1, removed: status !== 'blocked', residue: status === 'blocked' ? 'present' : 'absent' }],
              interruption: null,
              added_lines: 10,
              candidate_sha256: HASH_1,
              artifact_sha256: HASH_2,
              diff: {},
              ui: [],
              ui_blocker: null,
            },
          },
        ],
        stale: false,
        retryable: false,
        publish_blockers: status === 'blocked' ? ['verification_required'] : [],
        publication: pub,
      };
    };

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();

      if (path === '/api/v1/me') {
        return json(route, {
          user: { id: 1001, username: 'integrator', is_guest: false },
          project_id: 1,
          sandbox_id: 'devflow01',
          expires_at: null,
          settings: { internal_target_base: 'http://target', public_target_base: '/target', allowed_hosts: ['target'], step_timeout_ms: 10000 },
          quota: { ai_remaining: 20, runs_remaining: 20 },
          llm_mode: 'live',
        });
      }
      if (path === '/api/v1/projects') return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow01' }]);
      if (path === '/api/v1/projects/1/repositories') return json(route, [repo]);
      if (path === '/api/v1/projects/1/cases') return json(route, []);
      if (path === '/api/v1/scenarios/41' && method === 'GET') {
        return json(route, {
          id: 41,
          repository_id: 101,
          snapshot_id: 1,
          stale: false,
          request: {
            root: 'tests/api',
            framework: 'pytest',
            target_path: 'tests/api/tests/test_perm.py',
            kind: 'change',
            commit_sha: SHA_A_OLD,
            requirement: '未登录发帖返回 401',
            approved_refs: [],
          },
          current: {
            version: 2,
            author_id: 1001,
            created_at: new Date().toISOString(),
            action: 'confirm',
            status: 'confirmed',
            evidence: {
              native: null,
              design: { goal: '未登录发帖返回 401', preconditions: [], operation: '发帖', condition: '匿名', partition: '未登录', expectations: [{ expected: '401', source: 'request' }], symbol_ids: [], cleanup: '只读', gaps: [] },
              coverage: 'candidate',
              confidence_reason: '候选',
              matches: [],
              references: [],
              symbols: [],
              blockers: [],
              knowledge_digest: HASH_1,
              model_status: 'manual',
            },
          },
          history: [],
        });
      }
      if (path === '/api/v1/scenarios/41/generations' && method === 'GET') {
        return json(route, {
          enabled: true,
          reasons: [],
          generation_id: 701,
        });
      }
      if (path === '/api/v1/generations/701' && method === 'GET') {
        return json(route, makeGenPayload(701, 'pytest', apiStatus));
      }
      if (path === '/api/v1/generations/702' && method === 'GET') {
        return json(route, makeGenPayload(702, 'playwright', uiStatus));
      }
      if (path === '/api/v1/generations/702/publish' && method === 'POST') {
        publishCalls += 1;
        uiStatus = 'draft';
        return json(route, makeGenPayload(702, 'playwright', uiStatus));
      }
      return json(route, {});
    });

    // 0. Scenario approval page shows confirmed status
    await page.goto('/scenarios/41');
    await expect(page.getByText('已确认').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('未登录发帖返回 401').first()).toBeVisible();

    // 1. pytest API generation: cleanup residue blocks Draft PR
    await page.goto('/generations/701');
    await expect(page.getByText('还没有通过验证').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: '申请创建 Draft PR' })).toBeDisabled();

    // 2. pytest merged with skipped regression is NOT admitted
    apiStatus = 'merged';
    lastOutcome = 'skipped';
    await page.reload();
    await expect(page.getByText('已合并待回归').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('仅跳过（未入库）').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '自动合并' })).toHaveCount(0);

    // 3. pytest default-branch full regression passed => admitted
    apiStatus = 'admitted';
    lastOutcome = 'passed';
    await page.reload();
    await expect(page.getByText('已入库').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('常规回归通过').first()).toBeVisible();

    // 4. Playwright UI generation: request Draft PR (idempotent, no auto-merge) -> merged -> admitted
    await page.goto('/generations/702');
    await expect(page.getByRole('button', { name: '申请创建 Draft PR' })).toBeEnabled({ timeout: 15_000 });
    await page.getByRole('button', { name: '申请创建 Draft PR' }).click();
    const confirmModal = page.locator('.ant-modal').last();
    await expect(confirmModal).toBeVisible({ timeout: 10_000 });
    await confirmModal.getByRole('button', { name: /确认申请|创建 Draft PR|确定/ }).click();
    await expect(page.getByText(/Draft PR|已申请待发布/).first()).toBeVisible({ timeout: 15_000 });
    expect(publishCalls).toBe(1);
    await expect(page.getByRole('button', { name: '自动合并' })).toHaveCount(0);

    uiStatus = 'admitted';
    lastOutcome = 'passed';
    await page.reload();
    await expect(page.getByText('已入库').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('常规回归通过').first()).toBeVisible();
  });

  test('5. (live backend) verifies real two-project isolation, Git impact & regression task creation', async ({
    page,
  }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD to run live V4-8 integration test');

    const suffix = Date.now().toString(36);
    const numBase = String(Date.now()).slice(-8);
    const shaOld = 'a'.repeat(40);
    const shaNew = 'b'.repeat(40);

    await page.goto('/settings');
    await page.getByRole('button', { name: /^登录$|登录正式账号|登录账号/ }).first().click();
    const loginModal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await loginModal.getByPlaceholder('输入正式账号用户名').fill(USERNAME);
    await loginModal.getByPlaceholder('输入密码').fill(PASSWORD);
    await loginModal.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByText('免登录模式')).toHaveCount(0, { timeout: 15_000 });

    const projRes = await page.request.post('/api/v1/projects', {
      data: { name: `V48-Live-${suffix}`, from_template: false },
    });
    expect(projRes.ok()).toBeTruthy();
    const proj = await projRes.json();
    const repoRes = await page.request.post(`/api/v1/projects/${proj.project_id}/repositories`, {
      data: {
        github_id: `88${numBase}`,
        full_name: `acme/v48-${suffix}`,
        default_branch: 'main',
        workflow: '.github/workflows/ci.yml',
      },
    });
    expect(repoRes.ok()).toBeTruthy();
    const repo = await repoRes.json();
    const tokRes = await page.request.post(`/api/v1/projects/${proj.project_id}/tokens`, {
      data: { name: 'sync-v48', scopes: ['ci:sync'], repository_id: repo.id },
    });
    const tok = (await tokRes.json()).token;

    const poPath = 'browser/support/OrderPage.ts';
    const methodKey = symKey(poPath, 'method', 'OrderPage.buy');
    const testId = sha256(`test-v48-${suffix}`);
    const items = [
      { path: poPath, name: 'OrderPage.buy', kind: 'method', line: 1, scope: poPath, signature: '()', content_hash: sha256('m'), dependencies: [], unresolved: [], collected: false, instances: [] },
      { path: 'browser/e2e/order.spec.ts', name: 'buy flow', kind: 'test', line: 1, scope: 'browser/e2e/order.spec.ts', signature: '()', content_hash: sha256('t'), dependencies: [methodKey], unresolved: [], collected: true, instances: [sha256('inst1')], test_id: testId },
    ];
    for (const [sha, runNum, changes] of [
      [shaOld, 1, undefined],
      [shaNew, 2, { baseline: shaOld, paths: [poPath] }],
    ] as const) {
      const snapRes = await page.request.post(`/api/v1/ci/repositories/${repo.id}/snapshots`, {
        headers: { Authorization: `Bearer ${tok}` },
        data: {
          version: 1,
          github_id: `88${numBase}`,
          workflow: '.github/workflows/ci.yml',
          branch: 'main',
          commit_sha: sha,
          pr_number: 0,
          run_number: runNum,
          attempt: 1,
          root: 'browser',
          framework: 'playwright',
          part: 0,
          total: 1,
          issues: [],
          items,
          ...(changes ? { changes } : {}),
        },
      });
      expect(snapRes.ok()).toBeTruthy();
    }

    await page.goto(`/regression?tab=git&repoId=${repo.id}`);
    await expect(page.getByText('buy flow').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /提交回归任务/ }).click();
    await expect(page.getByText(/等待仓库 CI 执行/).first()).toBeVisible({ timeout: 15_000 });
  });
});
