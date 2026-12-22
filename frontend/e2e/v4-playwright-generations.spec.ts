import { expect, test, type Locator, type Page } from '@playwright/test';

async function selectAntdOption(page: Page, trigger: Locator, optionText: string) {
  await trigger
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
    .locator('.ant-select-selector')
    .click();
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: optionText })
    .first()
    .click();
}

const SHA_LATEST = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SYM_ENTRY = `20-${'1'.repeat(64)}`;
const SYM_FIXTURE = `20-${'2'.repeat(64)}`;
const SYM_PAGE = `20-${'3'.repeat(64)}`;
const SYM_PAGE_DUP = `20-${'4'.repeat(64)}`;
const SYM_FIELD = `20-${'5'.repeat(64)}`;
const SYM_COMP = `20-${'6'.repeat(64)}`;
const SYM_METHOD = `20-${'7'.repeat(64)}`;
const SYM_DATA_FIX = `20-${'8'.repeat(64)}`;
const SYM_DATA_HELPER = `20-${'9'.repeat(64)}`;
const SYM_TRACK = `20-${'a'.repeat(64)}`;
const SYM_REG = `20-${'b'.repeat(64)}`;

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function makeMultiRootRepo(projectId: number) {
  return [
    {
      id: 20,
      project_id: projectId,
      github_id: '900200',
      full_name: 'acme/devflow-ui',
      default_branch: 'main',
      workflow: '.github/workflows/quality.yml',
      status: 'ready',
      commit_sha: SHA_LATEST,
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
          cleanup: 'read_only',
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
          preview_environment: 'preview',
          cleanup: 'tracked',
          source: 'detected',
          issues: [],
        },
        {
          root: 'portal',
          framework: 'playwright',
          workdir: 'portal',
          case_paths: ['portal/specimens'],
          helper_paths: ['portal/lib'],
          discovery: ['*.check.ts'],
          reports: [{ format: 'playwright-json', path: 'portal-report.json' }],
          preview_environment: null,
          cleanup: 'read_only',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];
}

function makePureApiRepo(projectId: number) {
  return [
    {
      id: 21,
      project_id: projectId,
      github_id: '900201',
      full_name: 'acme/orders-api-only',
      default_branch: 'main',
      workflow: '.github/workflows/api.yml',
      status: 'ready',
      commit_sha: SHA_LATEST,
      synced_at: new Date().toISOString(),
      workflows: ['.github/workflows/api.yml'],
      issues: [],
      roots: [
        {
          root: 'tests/api',
          framework: 'pytest',
          workdir: 'tests/api',
          case_paths: ['tests/api'],
          helper_paths: ['tests/api/conftest.py'],
          discovery: ['test_*.py'],
          reports: [{ format: 'allure', path: 'allure-results' }],
          preview_environment: null,
          cleanup: 'read_only',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];
}

function makePlaywrightSymbols(opts: { missingAction?: boolean; ambiguousPage?: boolean } = {}) {
  const base = [
    {
      sid: SYM_ENTRY,
      name: 'appTest',
      kind: 'custom_test',
      path: 'tests/e2e/src/fixtures.ts',
      signature: '()',
      scope: 'tests/e2e/src/fixtures.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/src/fixtures.ts#L6',
      dependency_ids: [SYM_FIXTURE, SYM_DATA_FIX],
      cleanup: [],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_FIXTURE,
      name: 'feedPage',
      kind: 'fixture',
      path: 'tests/e2e/src/fixtures.ts',
      signature: '(page)',
      scope: 'tests/e2e/src/fixtures.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/src/fixtures.ts#L10',
      dependency_ids: opts.ambiguousPage ? [SYM_PAGE, SYM_PAGE_DUP] : [SYM_PAGE],
      cleanup: [],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_PAGE,
      name: 'FeedPage',
      kind: 'page',
      path: 'tests/e2e/pages/FeedPage.ts',
      signature: '(page)',
      scope: 'tests/e2e/pages/FeedPage.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/FeedPage.ts#L4',
      dependency_ids: opts.missingAction ? [] : [SYM_FIELD],
      cleanup: [],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_FIELD,
      name: 'composer',
      kind: 'locator',
      path: 'tests/e2e/pages/FeedPage.ts',
      signature: '()',
      scope: 'tests/e2e/pages/FeedPage.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/FeedPage.ts#L7',
      dependency_ids: [SYM_COMP],
      cleanup: [],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_COMP,
      name: 'ComposerModal',
      kind: 'component',
      path: 'tests/e2e/pages/ComposerModal.ts',
      signature: '(root)',
      scope: 'tests/e2e/pages/ComposerModal.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/ComposerModal.ts#L3',
      dependency_ids: opts.missingAction ? [] : [SYM_METHOD],
      cleanup: [],
      cleanup_status: 'verified',
    },
    ...(opts.missingAction
      ? []
      : [
          {
            sid: SYM_METHOD,
            name: 'ComposerModal.submitDraft',
            kind: 'method',
            path: 'tests/e2e/pages/ComposerModal.ts',
            signature: '(title)',
            scope: 'tests/e2e/pages/ComposerModal.ts',
            source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/ComposerModal.ts#L12',
            dependency_ids: [],
            cleanup: [],
            cleanup_status: 'verified',
          },
        ]),
    {
      sid: SYM_DATA_FIX,
      name: 'data',
      kind: 'fixture',
      path: 'tests/e2e/src/fixtures.ts',
      signature: '()',
      scope: 'tests/e2e/src/fixtures.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/src/fixtures.ts#L16',
      dependency_ids: [SYM_DATA_HELPER],
      cleanup: ['trackPost'],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_DATA_HELPER,
      name: 'DataHelper',
      kind: 'class',
      path: 'tests/e2e/pages/DataHelper.ts',
      signature: '()',
      scope: 'tests/e2e/pages/DataHelper.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/DataHelper.ts#L3',
      dependency_ids: [SYM_TRACK],
      cleanup: ['trackPost'],
      cleanup_status: 'verified',
    },
    {
      sid: SYM_TRACK,
      name: 'DataHelper.trackPost',
      kind: 'method',
      path: 'tests/e2e/pages/DataHelper.ts',
      signature: '(id)',
      scope: 'tests/e2e/pages/DataHelper.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/pages/DataHelper.ts#L8',
      dependency_ids: [],
      cleanup: ['deletePost'],
      cleanup_status: 'verified',
    },
  ];
  if (opts.ambiguousPage) {
    base.push({
      sid: SYM_PAGE_DUP,
      name: 'FeedPage',
      kind: 'page',
      path: 'tests/e2e/legacy/FeedPage.ts',
      signature: '(page)',
      scope: 'tests/e2e/legacy/FeedPage.ts',
      source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/legacy/FeedPage.ts#L4',
      dependency_ids: [],
      cleanup: [],
      cleanup_status: 'verified',
    });
  }
  return base;
}

function makePlaywrightIntent() {
  return {
    framework: 'playwright' as const,
    entry: SYM_ENTRY,
    fixture: SYM_FIXTURE,
    page: SYM_PAGE,
    component: SYM_COMP,
    field: SYM_FIELD,
    method: SYM_METHOD,
    arguments: ['草稿标题'],
    expected: '已发布',
    data_fixture: SYM_DATA_FIX,
    track: SYM_TRACK,
    regression: SYM_REG,
  };
}

function makePlaywrightScenario(
  id: number,
  opts: {
    status?: 'pending' | 'confirmed';
    withNative?: boolean;
    missingAction?: boolean;
    ambiguousPage?: boolean;
  } = {},
) {
  const symbols = makePlaywrightSymbols({
    missingAction: opts.missingAction,
    ambiguousPage: opts.ambiguousPage,
  });
  const status = opts.status ?? 'pending';
  const native = opts.withNative
    ? {
        intent: makePlaywrightIntent(),
        hashes: Object.fromEntries(symbols.map((s) => [s.sid, 'a'.repeat(64)])),
      }
    : null;
  return {
    id,
    repository_id: 20,
    snapshot_id: 11,
    request: {
      root: 'tests/e2e',
      framework: 'playwright' as const,
      commit_sha: SHA_LATEST,
      target_path: 'tests/e2e/specs/composer.spec.ts',
      kind: 'requirement' as const,
      requirement: '用户在信息流打开编辑器提交草稿后显示已发布',
      approved_refs: [],
    },
    stale: false,
    current: {
      version: status === 'confirmed' ? 2 : 1,
      author_id: 1001,
      created_at: new Date().toISOString(),
      action: status === 'confirmed' ? 'confirm' : 'create',
      status,
      evidence: {
        native,
        design: {
          goal: '验证编辑器提交草稿显示已发布',
          preconditions: ['使用隔离预览环境与跟踪清理数据助手'],
          operation: '打开编辑器并提交草稿',
          condition: '已登录用户',
          partition: '合法标题',
          expectations: [{ expected: '已发布', source: 'request' }],
          symbol_ids: symbols.map((s) => s.sid),
          cleanup: '调用 trackPost 并在结束后确认服务端资源已消失',
          gaps: [],
        },
        coverage: 'candidate',
        confidence_reason: '候选新增 UI 场景',
        matches: [],
        references: [
          {
            ref: 'request',
            text: '用户在信息流打开编辑器提交草稿后显示已发布',
            origin: 'requirement',
            sid: null,
            source_url: null,
          },
        ],
        symbols,
        blockers: [],
        knowledge_digest: 'digest-v46',
        duplicate_sid: null,
        model_status: 'manual',
        ai: null,
      },
    },
    history: [],
  };
}

function makePassedCheck() {
  return {
    exit_code: 0,
    collected: 1,
    passed: 1,
    skipped: 0,
    retries: 0,
    failure: null,
  };
}

function makeVerifiedUiEvidence() {
  return {
    diff: {
      intent_sha256: 'e'.repeat(64),
      method: SYM_METHOD,
      tracked: true,
    },
    ui_blocker: null,
    ui: [
      { phase: 'collecting', report_sha256: '1'.repeat(64), screenshot_sha256: null, failure_step: null, residue: null },
      { phase: 'validating', report_sha256: '2'.repeat(64), screenshot_sha256: null, failure_step: null, residue: 'absent' },
      { phase: 'validating', report_sha256: '3'.repeat(64), screenshot_sha256: null, failure_step: null, residue: 'absent' },
      { phase: 'validating', report_sha256: '4'.repeat(64), screenshot_sha256: null, failure_step: null, residue: 'absent' },
      { phase: 'regression', report_sha256: '5'.repeat(64), screenshot_sha256: null, failure_step: null, residue: 'absent' },
      { phase: 'counterexample', report_sha256: '6'.repeat(64), screenshot_sha256: '7'.repeat(64), failure_step: 'assertion', residue: 'absent' },
    ],
    candidate_sha256: '1'.repeat(64),
    artifact_sha256: '2'.repeat(64),
    added_lines: 22,
    collection: { ...makePassedCheck(), passed: 0 },
    project_exit_code: 0,
    targets: [makePassedCheck(), makePassedCheck(), makePassedCheck()],
    regression: makePassedCheck(),
    counterexample: {
      exit_code: 1,
      collected: 1,
      passed: 0,
      skipped: 0,
      retries: 0,
      failure: 'assertion',
    },
    interruption: null,
    registered_count: 2,
    cleanup: [
      { kind: 'post', resource_hash: '3'.repeat(64), removed: true, residue: 'absent' },
      { kind: 'environment', resource_hash: '4'.repeat(64), removed: true, residue: 'absent' },
    ],
  };
}

function makeGen(
  id: number,
  scenario: ReturnType<typeof makePlaywrightScenario>,
  attempts: unknown[],
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    scenario_id: scenario.id,
    repository_id: scenario.repository_id,
    snapshot_id: scenario.snapshot_id,
    request: scenario.request,
    approval: scenario.current,
    expected_collection: 1,
    attempts,
    stale: false,
    retryable: false,
    ...overrides,
  };
}

test.describe('V4-6 Playwright native test generation & PO reuse', () => {
  test('pure API notice, multi-root switch, PO/action gaps, Playwright intent auth, UI evidence/screenshots/expiry, dual theme, and project switch abort', async ({
    page,
  }) => {
    let activeProjectId = 1;
    let startCalls = 0;
    let sc10GenId: number | null = null;
    let gen500Once = true;

    const scenarios: Record<number, ReturnType<typeof makePlaywrightScenario>> = {
      101: makePlaywrightScenario(101, { status: 'pending', withNative: false }),
      102: makePlaywrightScenario(102, { status: 'pending', missingAction: true }),
      103: makePlaywrightScenario(103, { status: 'pending', ambiguousPage: true }),
    };

    const generations: Record<number, ReturnType<typeof makeGen>> = {
      // TypeScript tsc failure
      701: makeGen(701, makePlaywrightScenario(11, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'failed',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/801',
          evidence: {
            ...makeVerifiedUiEvidence(),
            project_exit_code: 2,
            targets: [],
            regression: null,
            counterexample: null,
            ui: [makeVerifiedUiEvidence().ui[0]],
          },
        },
      ], { retryable: true }),
      // Preview startup failure
      702: makeGen(702, makePlaywrightScenario(12, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'failed',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/802',
          evidence: {
            ...makeVerifiedUiEvidence(),
            targets: [{ exit_code: 1, collected: 0, passed: 0, skipped: 0, retries: 0, failure: 'runner' }],
            regression: null,
            counterexample: null,
            ui: [
              makeVerifiedUiEvidence().ui[0],
              { phase: 'validating', report_sha256: null, screenshot_sha256: null, failure_step: 'preview', residue: 'absent' },
            ],
          },
        },
      ], { retryable: true }),
      // Action failure with valid private screenshot + step mapping
      703: makeGen(703, makePlaywrightScenario(13, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'blocked',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/803',
          evidence: {
            ...makeVerifiedUiEvidence(),
            targets: [{ exit_code: 1, collected: 1, passed: 0, skipped: 0, retries: 0, failure: 'runner' }],
            regression: null,
            counterexample: null,
            ui: [
              makeVerifiedUiEvidence().ui[0],
              { phase: 'validating', report_sha256: '2'.repeat(64), screenshot_sha256: 'f'.repeat(64), failure_step: 'action', residue: 'absent' },
            ],
          },
        },
      ]),
      // Expired private screenshot (>7 days)
      704: makeGen(704, makePlaywrightScenario(14, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'verified',
          created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/804',
          evidence: makeVerifiedUiEvidence(),
        },
      ]),
      // Related regression failure
      705: makeGen(705, makePlaywrightScenario(15, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'assertion_failed',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/805',
          evidence: {
            ...makeVerifiedUiEvidence(),
            regression: { exit_code: 1, collected: 1, passed: 0, skipped: 0, retries: 0, failure: 'assertion' },
            ui: [
              ...makeVerifiedUiEvidence().ui.slice(0, 4),
              { phase: 'regression', report_sha256: '5'.repeat(64), screenshot_sha256: '8'.repeat(64), failure_step: 'assertion', residue: 'absent' },
            ],
          },
        },
      ]),
      // UI residue cleanup blocked (3/3 passed)
      706: makeGen(706, makePlaywrightScenario(16, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'cleanup_blocked',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/806',
          evidence: {
            ...makeVerifiedUiEvidence(),
            ui: [
              ...makeVerifiedUiEvidence().ui.slice(0, 5),
              { phase: 'counterexample', report_sha256: '6'.repeat(64), screenshot_sha256: null, failure_step: 'assertion', residue: 'present' },
            ],
          },
        },
      ]),
      // ui_blocker missing_residue_probe
      707: makeGen(707, makePlaywrightScenario(17, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'blocked',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: null,
          evidence: {
            ...makeVerifiedUiEvidence(),
            ui_blocker: 'missing_residue_probe',
            ui: [],
            collection: null,
            targets: [],
            regression: null,
            counterexample: null,
          },
        },
      ]),
      // Full Playwright verified pass
      708: makeGen(708, makePlaywrightScenario(18, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'verified',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-ui/actions/runs/808',
          evidence: makeVerifiedUiEvidence(),
        },
      ]),
      // Missing screenshot link (report_url is null while screenshot_sha256 exists)
      709: makeGen(709, makePlaywrightScenario(19, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'verified',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: null,
          evidence: makeVerifiedUiEvidence(),
        },
      ]),
    };

    await page.route('**/api/v1/me', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1001, username: 'qa_ui', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v46-a' : 'v46-b',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v46',
            public_target_base: '/target/s/v46',
            allowed_hosts: ['target'],
            step_timeout_ms: 10000,
          },
          quota: { ai_remaining: 100, runs_remaining: 100 },
          llm_mode: 'live',
        }),
      }),
    );

    await page.route('**/api/v1/projects', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 1, name: 'V46-Multi-Root', sandbox_id: 'v46-a' },
          { id: 2, name: 'V46-Pure-API', sandbox_id: 'v46-b' },
        ]),
      }),
    );

    await page.route('**/api/v1/projects/*/select', async (route) => {
      const m = route.request().url().match(/\/projects\/(\d+)\/select/);
      activeProjectId = m ? Number(m[1]) : 2;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1001, username: 'qa_ui', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v46-a' : 'v46-b',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v46',
            public_target_base: '/target/s/v46',
            allowed_hosts: ['target'],
            step_timeout_ms: 10000,
          },
          quota: { ai_remaining: 100, runs_remaining: 100 },
          llm_mode: 'live',
        }),
      });
    });

    await page.route('**/api/v1/projects/*/cases', async (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/projects/*/repositories', async (route) => {
      const isB = route.request().url().includes('/projects/2/');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(isB ? makePureApiRepo(2) : makeMultiRootRepo(1)),
      });
    });

    await page.route('**/api/v1/repositories/*/syncs**', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 11,
            repository_id: 20,
            root: 'tests/e2e',
            framework: 'playwright',
            commit_sha: SHA_LATEST,
            pr_number: 0,
            status: 'published',
            received: 1,
            total: 1,
            issues: [],
            created_at: new Date().toISOString(),
            run_number: 4,
            attempt: 1,
          },
        ]),
      }),
    );

    await page.route('**/api/v1/repositories/*/knowledge**', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbols: makePlaywrightSymbols(),
          notes: [],
        }),
      }),
    );

    await page.route('**/api/v1/repositories/20/tests**', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            sid: SYM_REG,
            name: 'existing feed flow',
            kind: 'test',
            path: 'tests/e2e/tests/feed.spec.ts',
            signature: '()',
            scope: 'tests/e2e/tests/feed.spec.ts',
            line: 5,
            framework: 'playwright',
            commit_sha: SHA_LATEST,
            content_hash: 'b'.repeat(64),
            source_url: 'https://github.com/acme/devflow-ui/blob/main/tests/e2e/tests/feed.spec.ts#L5',
            dependency_ids: [SYM_ENTRY, SYM_FIXTURE],
            dependencies: [],
            cleanup: [],
            cleanup_status: 'verified',
            collected: true,
            evidence: 'collection',
            needs_review: false,
            parameterized: false,
            instances: [],
            symbol_ids: [],
          },
        ]),
      }),
    );

    await page.route('**/api/v1/scenarios/*/generations', async (route) => {
      const m = route.request().url().match(/\/scenarios\/(\d+)\/generations/);
      const sid = m ? Number(m[1]) : 0;
      const sc = scenarios[sid];
      if (!sc) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      if (route.request().method() === 'GET') {
        const reasons: string[] = [];
        if (!sc.current.evidence.native) reasons.push('native_generation_not_authorized');
        if (sc.current.status !== 'confirmed') reasons.push('approval_required');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            enabled: reasons.length === 0,
            reasons,
            generation_id: sid === 101 ? sc10GenId : null,
          }),
        });
        return;
      }
      startCalls += 1;
      if (!sc10GenId) {
        sc10GenId = 710;
        generations[710] = makeGen(710, sc, [
          {
            number: 1,
            status: 'waiting',
            created_at: new Date().toISOString(),
            expires_at: null,
            report_url: null,
            evidence: null,
          },
        ]);
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(generations[710]),
      });
    });

    await page.route('**/api/v1/scenarios/*/review', async (route) => {
      const m = route.request().url().match(/\/scenarios\/(\d+)\/review/);
      const sid = m ? Number(m[1]) : 0;
      const sc = scenarios[sid];
      const body = route.request().postDataJSON() as {
        version: number;
        action: string;
        native?: Record<string, unknown>;
      };
      if (sc && body.action === 'confirm' && body.native?.framework === 'playwright') {
        const updated = {
          ...sc,
          history: [sc.current],
          current: {
            ...sc.current,
            version: sc.current.version + 1,
            action: 'confirm' as const,
            status: 'confirmed' as const,
            evidence: {
              ...sc.current.evidence,
              native: {
                intent: body.native,
                hashes: Object.fromEntries(sc.current.evidence.symbols.map((s) => [s.sid, 'a'.repeat(64)])),
              },
            },
          },
        };
        scenarios[sid] = updated as unknown as ReturnType<typeof makePlaywrightScenario>;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(updated),
        });
        return;
      }
      await route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
    });

    await page.route('**/api/v1/scenarios/*', async (route) => {
      if (route.request().url().includes('/review') || route.request().url().includes('/generations')) {
        await route.fallback();
        return;
      }
      const m = route.request().url().match(/\/scenarios\/(\d+)/);
      const sid = m ? Number(m[1]) : 0;
      const sc = scenarios[sid];
      await route.fulfill({
        status: sc ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(sc ?? { detail: 'Unknown scenario' }),
      });
    });

    await page.route('**/api/v1/generations/*', async (route) => {
      const m = route.request().url().match(/\/generations\/(\d+)/);
      const gid = m ? Number(m[1]) : 0;
      if (gid === 403) {
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ detail: 'Forbidden' }) });
        return;
      }
      if (gid === 404) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: 'Not found' }) });
        return;
      }
      if (gid === 500) {
        if (gen500Once) {
          gen500Once = false;
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'Temp error' }) });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(generations[708]) });
        return;
      }
      if (gid === 999) {
        await new Promise((r) => setTimeout(r, 1200));
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(generations[708]) });
        return;
      }
      const g = generations[gid];
      await route.fulfill({
        status: g ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(g ?? {}),
      });
    });

    // 1. Multi-root switching on /scenarios (dark theme default)
    await page.goto('/scenarios');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // 选择 UI 自动化测试后自动匹配目录；有多个时提示用户
    await page.getByRole('button', { name: 'UI 自动化测试' }).click();
    await expect(page.getByTestId('ambiguous-root-hint')).toContainText('有 2 个目录支持「UI 自动化测试」，当前使用 tests/e2e');
    await page.getByRole('button', { name: '高级设置' }).click();
    await expect(page.getByText('该仓库共有 3 个测试目录')).toBeVisible();
    await expect(page.getByTestId('playwright-capability-preview')).toBeVisible();
    await expect(page.getByLabel('目标文件路径')).toHaveValue('tests/e2e/specs/new_scenario.spec.ts');

    // Switch to second Playwright root (*.check.ts)
    await selectAntdOption(page, page.getByRole('combobox', { name: '测试目录' }), 'portal（UI 自动化测试）');
    await expect(page.getByLabel('目标文件路径')).toHaveValue('portal/specimens/new_scenario.check.ts');

    // 2. Missing page action gap
    await page.goto('/scenarios/102');
    await expect(page.getByTestId('playwright-capability-gaps')).toBeVisible();
    await expect(page.getByText('「FeedPage」没有可用的页面操作')).toBeVisible();
    await expect(page.getByText('tests/e2e/pages/FeedPage.ts').first()).toBeVisible();

    // 3. Ambiguous PO gap
    await page.goto('/scenarios/103');
    await expect(page.getByText('有多个同名的页面对象：FeedPage')).toBeVisible();
    await expect(page.getByText('tests/e2e/legacy/FeedPage.ts').first()).toBeVisible();

    // 4. Full Playwright authorization -> start -> idempotent replay
    await page.goto('/scenarios/101');
    await page.getByRole('button', { name: '验证与提交' }).click();
    await expect(page.getByText('场景还没有确认')).toBeVisible();
    await page.getByRole('button', { name: '生成条件' }).click();
    await expect(page.getByRole('button', { name: '修复已有脚本' })).toBeVisible();
    await page.getByRole('button', { name: '返回审核场景' }).click();
    await page.getByRole('button', { name: '确认并授权生成' }).first().click();

    const modal = page.locator('.ant-modal').filter({ hasText: '确认并授权生成 UI 自动化测试' });
    await expect(modal).toBeVisible();
    await selectAntdOption(page, modal.locator('#pw-component'), 'composer → ComposerModal');
    await selectAntdOption(page, modal.locator('#pw-data-fixture'), 'data · tests/e2e/src/fixtures.ts');
    await modal.getByRole('button', { name: '添加参数' }).click();
    await modal.getByLabel('参数 1 值').fill('草稿标题');
    await expect(modal.getByText('existing feed flow')).toBeVisible();
    await modal.getByRole('button', { name: '确认并授权' }).click();
    await expect(page.getByText('可以生成测试了')).toBeVisible();
    await expect(page.getByText(/新增一个测试文件并反复验证，不会修改已有文件/)).toBeVisible();

    await page.getByRole('button', { name: '生成并验证' }).click();
    await expect(page.getByRole('heading', { name: '生成任务 #710' })).toBeVisible();
    await page.getByRole('button', { name: '生成任务技术信息' }).click();
    await expect(page.getByTestId('frozen-playwright-intent')).toBeVisible();
    await expect(page.getByTestId('frozen-playwright-intent').getByText('位置参数数：1')).toBeVisible();
    await expect(page.getByTestId('frozen-playwright-intent').getByText('草稿标题')).toHaveCount(0);
    await page.getByRole('button', { name: '生成条件' }).click();
    await page.getByRole('button', { name: '重新提交生成请求' }).click();
    await expect(page.getByText('已返回现有的生成任务 #710，同一版本不会重复创建')).toBeVisible();
    expect(startCalls).toBe(2);

    // 5. TypeScript type check failure
    await page.goto('/generations/701');
    await expect(page.getByText('TypeScript 类型检查失败 (2)')).toBeVisible();
    await expect(page.getByText('tsc --noEmit 返回退出码 2')).toBeVisible();

    // 6. Preview startup failure (distinct from assertion failure)
    await page.goto('/generations/702');
    await expect(page.getByText('预览环境没有启动成功，还没有执行到检查步骤')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeEnabled();

    // 7. Action failure mapped to scenario step with valid private screenshot link
    await page.goto('/generations/703');
    await expect(page.getByTestId('playwright-ui-evidence')).toBeVisible();
    await expect(page.getByText('定位步骤：').first()).toBeVisible();
    await expect(page.getByText('场景操作：打开编辑器并提交草稿')).toBeVisible();
    await expect(page.getByText('私有制品可访问')).toBeVisible();
    await expect(page.getByRole('link', { name: '前往 CI 私有制品查看截图' })).toBeVisible();

    // 8. Expired private screenshot (>7 days)
    await page.goto('/generations/704');
    await page.getByRole('button', { name: '执行详情' }).click();
    await expect(page.getByTestId('ui-screenshot-5').getByText('私有截图链接已过期', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '前往 CI 私有制品查看截图' })).toHaveCount(0);

    // 8b. Expired/missing private screenshot link (report_url null)
    await page.goto('/generations/709');
    await page.getByRole('button', { name: '执行详情' }).click();
    await expect(page.getByTestId('ui-screenshot-5').getByText('私有截图链接已过期', { exact: true })).toBeVisible();
    await expect(page.getByTestId('ui-screenshot-5').getByText('链接不可用（请重新验证获取）')).toBeVisible();
    await expect(page.getByRole('link', { name: '前往 CI 私有制品查看截图' })).toHaveCount(0);

    // 9. Related regression failure
    await page.goto('/generations/705');
    await expect(page.getByText('关联流程回归验证')).toBeVisible();
    await expect(page.getByText('首次失败：关联流程回归')).toBeVisible();

    // 10. UI tracked residue cleanup blocked (no skip cleanup control)
    await page.goto('/generations/706');
    await expect(page.getByText('UI 写入操作服务端残留核验（track）')).toBeVisible();
    await expect(page.getByText('存在残留或未核验 · 阻断')).toBeVisible();
    await expect(page.getByRole('button', { name: /跳过清理/ })).toHaveCount(0);

    // 11. ui_blocker missing_residue_probe
    await page.goto('/generations/707');
    await expect(page.getByText('缺少服务端残留校验探针').first()).toBeVisible();

    // 12. Full verified pass + switch to light theme
    await page.goto('/generations/708');
    await expect(page.getByTestId('verify-state')).toHaveText('通过');
    await expect(page.getByText('验证通过', { exact: true })).toBeVisible();
    await expect(page.getByTestId('verify-summary').getByText('已清理')).toBeVisible();
    await page.getByRole('button', { name: '执行详情' }).click();
    await expect(page.getByText('6/6 阶段记录')).toBeVisible();
    await expect(page.getByText('已启用 (tracked)')).toBeVisible();
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('heading', { name: '生成任务 #708' })).toBeVisible();

    // 13. 403 / 404 / 500 retry
    await page.goto('/generations/403');
    await expect(page.getByText('无权限查看该生成任务', { exact: true })).toBeVisible();
    await page.goto('/generations/404');
    await expect(page.getByText('生成任务不存在或不属于当前项目', { exact: true })).toBeVisible();
    await page.goto('/generations/500');
    await expect(page.getByText('加载生成任务失败', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('heading', { name: '生成任务 #708' })).toBeVisible();

    // 14. Project switch aborts in-flight generation & shows pure API notice
    await page.goto('/generations/999');
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'V46-Pure-API' }).click();
    await expect(page).toHaveURL(/\/design$/);
    await expect(page.getByTestId('pure-api-ui-notice')).toBeVisible();
    await expect(page.getByText('当前项目没有 UI 测试目录，只能设计接口测试')).toBeVisible();
    await expect(page.getByText('生成任务 #708')).toHaveCount(0);
  });

  test('live backend smoke test (requires E2E_USERNAME and E2E_PASSWORD)', async ({ page }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD for live backend integration');
    await page.goto('/scenarios');
    await expect(page.getByRole('heading', { name: 'AI 用例设计', exact: true })).toBeVisible();
  });
});
