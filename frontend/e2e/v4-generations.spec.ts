import { expect, test } from '@playwright/test';

const SHA_LATEST = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SYM_FIXTURE = `10-${'1'.repeat(64)}`;
const SYM_CLIENT = `10-${'2'.repeat(64)}`;
const SYM_METHOD = `10-${'3'.repeat(64)}`;
const SYM_REG = `10-${'4'.repeat(64)}`;
const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function makeBaseRepos(projectId: number) {
  return [
    {
      id: 10,
      project_id: projectId,
      github_id: '900100',
      full_name: 'acme/devflow-v45',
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
          preview_environment: null,
          cleanup: 'fixture',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];
}

function makeNativeIntent() {
  return {
    fixture: SYM_FIXTURE,
    client: SYM_CLIENT,
    method: SYM_METHOD,
    regression: SYM_REG,
    assertion: null,
    receiver: 'fixture',
    arguments: { material: 'silver' },
    expected_status: 404,
  };
}

function makeScenario(id: number, opts: {
  framework?: 'pytest' | 'playwright';
  status?: 'draft' | 'pending' | 'confirmed';
  blockers?: string[];
  withNative?: boolean;
  stale?: boolean;
} = {}) {
  const framework = opts.framework ?? 'pytest';
  const status = opts.status ?? 'pending';
  const blockers = opts.blockers ?? [];
  const native = opts.withNative
    ? {
        intent: makeNativeIntent(),
        hashes: {
          [SYM_FIXTURE]: 'a'.repeat(64),
          [SYM_CLIENT]: 'b'.repeat(64),
          [SYM_METHOD]: 'c'.repeat(64),
          [SYM_REG]: 'd'.repeat(64),
        },
      }
    : null;

  const current = {
    version: status === 'confirmed' ? 2 : 1,
    author_id: 1001,
    created_at: new Date().toISOString(),
    action: status === 'confirmed' ? 'confirm' : 'create',
    status,
    evidence: {
      native,
      design: {
        goal: '验证未知物料查询返回404',
        preconditions: [],
        operation: '查询物料',
        condition: '匿名访问',
        partition: '边界不存在值',
        expectations: [{ expected: '404', source: 'request' }],
        symbol_ids: [SYM_FIXTURE, SYM_CLIENT, SYM_METHOD],
        cleanup: '只读请求，无写入',
        gaps: [],
      },
      coverage: blockers.length > 0 ? 'insufficient' : 'candidate',
      confidence_reason: '候选新增场景',
      matches: [],
      references: [
        {
          ref: 'request',
          text: '查询不存在的物料应返回 404',
          origin: 'api',
          sid: null,
          source_url: null,
        },
      ],
      symbols: [
        {
          sid: SYM_FIXTURE,
          name: 'client',
          kind: 'fixture',
          path: 'tests/api/conftest.py',
          signature: '()',
          scope: 'tests/api',
          source_url: 'https://github.com/acme/devflow-v45/blob/main/tests/api/conftest.py#L1',
          dependency_ids: [],
          cleanup: [],
          cleanup_status: 'verified',
        },
        {
          sid: SYM_CLIENT,
          name: 'Inventory',
          kind: 'class',
          path: 'tests/api/conftest.py',
          signature: '()',
          scope: 'tests/api',
          source_url: 'https://github.com/acme/devflow-v45/blob/main/tests/api/conftest.py#L10',
          dependency_ids: [],
          cleanup: [],
          cleanup_status: 'verified',
        },
        {
          sid: SYM_METHOD,
          name: 'Inventory.lookup',
          kind: 'method',
          path: 'tests/api/conftest.py',
          signature: '(self, material)',
          scope: 'tests/api',
          source_url: 'https://github.com/acme/devflow-v45/blob/main/tests/api/conftest.py#L12',
          dependency_ids: [],
          cleanup: [],
          cleanup_status: 'verified',
        },
      ],
      blockers,
      knowledge_digest: 'digest-v45',
      duplicate_sid: null,
      model_status: 'manual',
      ai: null,
    },
  };

  return {
    id,
    repository_id: 10,
    snapshot_id: 7,
    request: {
      root: framework === 'pytest' ? 'tests/api' : 'tests/e2e',
      framework,
      commit_sha: SHA_LATEST,
      target_path: framework === 'pytest' ? 'tests/api/tests/test_inventory_read.py' : 'tests/e2e/specs/inventory.spec.ts',
      kind: 'api',
      requirement: '查询不存在的物料应返回 404',
      approved_refs: [],
    },
    stale: Boolean(opts.stale),
    current,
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

function makeVerifiedEvidence() {
  return {
    diff: {
      fixture: 'client',
      method: 'lookup',
      parameters: ['material'],
      expected_status: 404,
      selection: 'reviewed',
    },
    candidate_sha256: '1'.repeat(64),
    artifact_sha256: '2'.repeat(64),
    added_lines: 14,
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
      { kind: 'item', resource_hash: '3'.repeat(64), removed: true, residue: 'absent' },
      { kind: 'environment', resource_hash: '4'.repeat(64), removed: true, residue: 'absent' },
    ],
  };
}

function makeGenerationDetail(id: number, scenario: ReturnType<typeof makeScenario>, attempts: unknown[], overrides: Record<string, unknown> = {}) {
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

test.describe('V4-5 pytest native generation & isolation verification', () => {
  test('availability reasons, native confirm, replay, all attempt verdicts, error/project-switch, dual theme, and ci:generate token validation', async ({
    page,
  }) => {
    let activeProjectId = 1;
    let projectBRepos: unknown[] = [];
    const scenarios: Record<number, ReturnType<typeof makeScenario>> = {
      1: makeScenario(1, { status: 'confirmed', withNative: false }),
      2: makeScenario(2, { framework: 'playwright', status: 'confirmed', withNative: false }),
      3: makeScenario(3, { status: 'draft', blockers: ['missing_cleanup'], withNative: false }),
      4: makeScenario(4, { status: 'pending', withNative: false }),
    };

    const generations: Record<number, ReturnType<typeof makeGenerationDetail>> = {
      // Zero collection blocked
      601: makeGenerationDetail(601, makeScenario(10, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'blocked',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-v45/actions/runs/701',
          evidence: {
            ...makeVerifiedEvidence(),
            collection: { exit_code: 0, collected: 0, passed: 0, skipped: 0, retries: 0, failure: null },
            targets: [],
            regression: null,
            counterexample: null,
          },
        },
      ]),
      // Assertion failed (product bug)
      602: makeGenerationDetail(602, makeScenario(11, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'assertion_failed',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-v45/actions/runs/702',
          evidence: {
            ...makeVerifiedEvidence(),
            targets: [
              { exit_code: 1, collected: 1, passed: 0, skipped: 0, retries: 0, failure: 'assertion' },
            ],
          },
        },
      ]),
      // Targets passed 3/3 but cleanup blocked
      603: makeGenerationDetail(603, makeScenario(12, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'cleanup_blocked',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-v45/actions/runs/703',
          evidence: {
            ...makeVerifiedEvidence(),
            cleanup: [
              { kind: 'item', resource_hash: '3'.repeat(64), removed: false, residue: 'present' },
              { kind: 'environment', resource_hash: '4'.repeat(64), removed: true, residue: 'unknown' },
            ],
          },
        },
      ]),
      // Expired lease (retryable)
      604: makeGenerationDetail(
        604,
        makeScenario(13, { status: 'confirmed', withNative: true }),
        [
          {
            number: 1,
            status: 'expired',
            created_at: new Date(Date.now() - 3600_000).toISOString(),
            expires_at: new Date(Date.now() - 60_000).toISOString(),
            report_url: null,
            evidence: null,
          },
        ],
        { retryable: true },
      ),
      // Stale generation
      605: makeGenerationDetail(
        605,
        makeScenario(14, { status: 'confirmed', withNative: true }),
        [
          {
            number: 1,
            status: 'expired',
            created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() - 60_000).toISOString(),
            report_url: null,
            evidence: null,
          },
        ],
        { stale: true, retryable: false },
      ),
      // Verified pass
      606: makeGenerationDetail(606, makeScenario(15, { status: 'confirmed', withNative: true }), [
        {
          number: 1,
          status: 'verified',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: 'https://github.com/acme/devflow-v45/actions/runs/706',
          evidence: makeVerifiedEvidence(),
        },
      ]),
    };

    let scenario4GenId: number | null = null;
    let startCalls = 0;
    let retryCalls = 0;
    let gen500Once = true;

    await page.route('**/api/v1/me', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1001, username: 'qa_lead', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v45-a' : 'v45-b',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v45',
            public_target_base: '/target/s/v45',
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
          { id: 1, name: 'V45-Project-A', sandbox_id: 'v45-a' },
          { id: 2, name: 'V45-Project-B', sandbox_id: 'v45-b' },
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
          user: { id: 1001, username: 'qa_lead', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v45-a' : 'v45-b',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v45',
            public_target_base: '/target/s/v45',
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
    await page.route('**/api/v1/projects/*/environments', async (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/projects/*/suites', async (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/projects/*/flaky', async (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/projects/*/notifications/webhook', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: false, enabled: false, url: null, deliveries: [] }),
      }),
    );
    await page.route('**/api/v1/projects/*/tokens', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }
      const body = route.request().postDataJSON() as {
        name: string;
        scopes: string[];
        repository_id?: number | null;
      };
      if (
        body.scopes.includes('ci:generate') &&
        (body.scopes.length !== 1 || !body.repository_id)
      ) {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'ci:generate requires a dedicated repository token' }),
        });
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 90,
          name: body.name,
          repository_id: body.repository_id ?? null,
          scopes: body.scopes,
          prefix: 'aitp_gen',
          expires_at: null,
          revoked_at: null,
          created_at: new Date().toISOString(),
          token: 'aitp_gen_secret_once_only',
        }),
      });
    });

    await page.route('**/api/v1/projects/*/repositories', async (route) => {
      const pid = route.request().url().includes('/projects/2/') ? 2 : 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(pid === 1 ? makeBaseRepos(1) : projectBRepos),
      });
    });

    await page.route('**/api/v1/repositories/10/tests**', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            sid: SYM_REG,
            name: 'test_lookup',
            kind: 'test',
            path: 'tests/api/tests/test_old.py',
            signature: '(client)',
            scope: 'tests/api',
            line: 5,
            framework: 'pytest',
            commit_sha: SHA_LATEST,
            content_hash: 'd'.repeat(64),
            source_url: 'https://github.com/acme/devflow-v45/blob/main/tests/api/tests/test_old.py#L5',
            dependency_ids: [SYM_FIXTURE],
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
        if (sc.current.status !== 'confirmed' || sc.current.evidence.blockers.length > 0) {
          reasons.push('approval_required');
        }
        if (sc.request.framework !== 'pytest') reasons.push('unsupported_framework');
        if (sc.stale) reasons.push('stale');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            enabled: reasons.length === 0,
            reasons,
            generation_id: sid === 4 ? scenario4GenId : null,
          }),
        });
        return;
      }
      // POST start/replay
      startCalls += 1;
      if (sid === 4) {
        if (!scenario4GenId) {
          scenario4GenId = 501;
          generations[501] = makeGenerationDetail(501, sc, [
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
          body: JSON.stringify(generations[501]),
        });
        return;
      }
      await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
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
      if (sc && body.action === 'confirm' && body.native) {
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
                hashes: {
                  [SYM_FIXTURE]: 'a'.repeat(64),
                  [SYM_CLIENT]: 'b'.repeat(64),
                  [SYM_METHOD]: 'c'.repeat(64),
                  [SYM_REG]: 'd'.repeat(64),
                },
              },
            },
          },
        };
        scenarios[sid] = updated as unknown as ReturnType<typeof makeScenario>;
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
      if (!sc) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Unknown scenario' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sc),
      });
    });

    await page.route('**/api/v1/generations/*/retry', async (route) => {
      const m = route.request().url().match(/\/generations\/(\d+)\/retry/);
      const gid = m ? Number(m[1]) : 0;
      retryCalls += 1;
      const g = generations[gid];
      if (!g || !g.retryable) {
        await route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
        return;
      }
      const next = {
        ...g,
        retryable: false,
        attempts: [
          ...g.attempts,
          {
            number: g.attempts.length + 1,
            status: 'waiting',
            created_at: new Date().toISOString(),
            expires_at: null,
            report_url: null,
            evidence: null,
          },
        ],
      };
      generations[gid] = next;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(next),
      });
    });

    await page.route('**/api/v1/generations/*', async (route) => {
      if (route.request().url().includes('/retry')) {
        await route.fallback();
        return;
      }
      const m = route.request().url().match(/\/generations\/(\d+)/);
      const gid = m ? Number(m[1]) : 0;
      if (gid === 403) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Forbidden' }),
        });
        return;
      }
      if (gid === 404) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Unknown generation' }),
        });
        return;
      }
      if (gid === 500) {
        if (gen500Once) {
          gen500Once = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Temporary error' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(generations[606]),
        });
        return;
      }
      if (gid === 999) {
        await new Promise((r) => setTimeout(r, 1500));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(generations[606]),
        });
        return;
      }
      const g = generations[gid];
      if (!g) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(g),
      });
    });

    // 1. Unauthorized confirmed scenario shows disabled reason & default dark theme
    await page.goto('/scenarios/1');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('确认时没有授权生成测试代码')).toBeVisible();
    await expect(page.getByRole('button', { name: '生成并验证' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '编辑场景' })).toBeVisible();
    await page.getByRole('button', { name: '生成条件' }).click();
    await expect(page.getByText('acme/devflow-v45 · 快照 #7')).toBeVisible();
    await expect(page.getByText('native_generation_not_authorized')).toBeVisible();

    // 2. Playwright scenario shows unsupported_framework
    await page.goto('/scenarios/2');
    await expect(page.getByText('暂不支持这种测试框架')).toBeVisible();
    await page.getByRole('button', { name: '生成条件' }).click();
    await expect(page.getByText('unsupported_framework')).toBeVisible();

    // 3. Draft scenario shows approval_required
    await page.goto('/scenarios/3');
    await expect(page.getByText('缺少数据清理方案')).toBeVisible();
    await page.getByRole('button', { name: '验证与提交' }).click();
    await expect(page.getByText('场景还没有确认')).toBeVisible();
    await expect(page.getByRole('button', { name: '生成并验证' })).toHaveCount(0);
    await page.getByRole('button', { name: '返回审核场景' }).click();
    await expect(page.getByText('缺少数据清理方案')).toBeVisible();

    // 4. Authorize pytest native intent -> start generation (waiting) -> idempotent replay
    await page.goto('/scenarios/4');
    await page.getByRole('button', { name: '确认并授权生成' }).first().click();
    const modal = page.locator('.ant-modal').filter({ hasText: '确认并授权生成接口测试' });
    await expect(modal).toBeVisible();
    await expect(modal.locator('#native-status')).toHaveValue('404');
    await modal.getByRole('button', { name: '添加参数' }).click();
    await modal.getByLabel('参数名').fill('material');
    await modal.getByLabel('参数值').fill('silver');
    await expect(modal.getByText('test_lookup')).toBeVisible();
    await modal.getByRole('button', { name: '确认并授权' }).click();
    await expect(page.getByText('可以生成测试了')).toBeVisible();

    await page.getByRole('button', { name: '生成并验证' }).click();
    await expect(page.getByRole('heading', { name: '生成任务 #501' })).toBeVisible();
    await expect(page.getByTestId('verify-state')).toHaveText('等待 CI');
    await expect(page.getByText('等待仓库 CI 开始执行')).toBeVisible();
    await expect(page.getByText('还没有验证结果')).toBeVisible();

    await page.getByRole('button', { name: '生成条件' }).click();
    await page.getByRole('button', { name: '重新提交生成请求' }).click();
    await expect(page.getByText('已返回现有的生成任务 #501，同一版本不会重复创建')).toBeVisible();
    expect(startCalls).toBe(2);

    // 5. Zero collection blocked
    await page.goto('/generations/601');
    await expect(page.getByText('收集为零 · 阻断')).toBeVisible();
    await expect(page.getByText('收集为零：预计收集 1 条，实际收集 0 条')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeDisabled();

    // 6. Assertion failed (product bug)
    await page.goto('/generations/602');
    await expect(page.getByTestId('verify-state')).toHaveText('失败');
    await expect(page.getByText('测试没有通过，可能是产品缺陷')).toBeVisible();
    await expect(page.getByText('首次失败：第 1 次验证')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeDisabled();

    // 7. Targets passed 3/3 but cleanup blocked (no skip cleanup control)
    await page.goto('/generations/603');
    await expect(
      page.getByText('测试已通过，但测试数据没有清理干净，不能提交'),
    ).toBeVisible();
    await expect(page.getByTestId('verify-summary').getByText('3/3 次通过')).toBeVisible();
    await expect(page.getByText('清理阻断 · 不可跳过')).toBeVisible();
    await expect(page.getByText('存在残留 (present)')).toBeVisible();
    await expect(page.getByText('残留未知 (unknown)')).toBeVisible();
    await expect(page.getByRole('button', { name: /跳过清理/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeDisabled();

    // 8. Expired lease -> retry creates attempt #2 waiting
    await page.goto('/generations/604');
    await expect(page.getByText('CI 没有在规定时间内返回结果')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeEnabled();
    await page.getByRole('button', { name: '重试生成任务' }).click();
    expect(retryCalls).toBe(1);
    await expect(page.getByRole('tab', { name: /#2/ })).toBeVisible();
    await expect(page.getByText('等待仓库 CI 开始执行')).toBeVisible();
    await page.getByRole('tab', { name: /#1/ }).click();
    await expect(page.getByText('CI 没有在规定时间内返回结果')).toBeVisible();

    // 9. Stale generation locks retry
    await page.goto('/generations/605');
    await expect(page.getByText('场景或知识版本已更新，这次验证不再有效')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试生成任务' })).toBeDisabled();

    // 10. Verified pass & switch to light theme
    await page.goto('/generations/606');
    await expect(page.getByTestId('verify-state')).toHaveText('通过');
    await expect(page.getByText('验证通过', { exact: true })).toBeVisible();
    await expect(page.getByTestId('verify-summary').getByText('已清理')).toBeVisible();
    // 通过时技术证据默认收起
    await expect(page.getByText('清理通过 · 无残留')).toHaveCount(0);
    await page.getByRole('button', { name: '执行详情' }).click();
    await expect(page.getByText('清理通过 · 无残留')).toBeVisible();
    await expect(page.getByText('已检出断言失败')).toBeVisible();
    await expect(page.getByRole('link', { name: '查看 CI 运行报告' })).toHaveAttribute(
      'href',
      'https://github.com/acme/devflow-v45/actions/runs/706',
    );
    await expect(page.getByText('material').first()).toBeVisible();
    await expect(page.getByText('silver')).toHaveCount(0);
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('heading', { name: '生成任务 #606' })).toBeVisible();

    // 11. 403 / 404 / 500 retry
    await page.goto('/generations/403');
    await expect(page.getByText('无权限查看该生成任务', { exact: true })).toBeVisible();
    await page.goto('/generations/404');
    await expect(page.getByText('生成任务不存在或不属于当前项目', { exact: true })).toBeVisible();
    await page.goto('/generations/500');
    await expect(page.getByText('加载生成任务失败', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('heading', { name: '生成任务 #606' })).toBeVisible();

    // 12. Project settings ci:generate dedicated token validation
    await page.goto('/settings');
    await page.getByRole('tab', { name: /CI 凭证/ }).click();
    await page.getByRole('button', { name: '新建凭证' }).click();
    const tokenModal = page.locator('.ant-modal').filter({ hasText: '新建 CI 凭证' });
    await tokenModal.getByLabel('凭证名称').fill('gen-token');
    await tokenModal.locator('.ant-select-selector').first().click();
    await page.locator('.ant-select-item-option').filter({ hasText: '原生生成 (ci:generate' }).click();
    await tokenModal.getByRole('button', { name: '生成凭证' }).click();
    await expect(
      tokenModal.getByText('ci:sync、ci:generate 与 ci:publish 必须为专用凭证，不能与其他权限混选'),
    ).toBeVisible();

    // 13. Switching project clears in-flight generation request
    projectBRepos = [];
    await page.goto('/generations/999');
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'V45-Project-B' }).click();
    await expect(page).toHaveURL(/\/design$/);
    await expect(page.getByText('当前项目尚未接入任何 GitHub 仓库')).toBeVisible();
    await expect(page.getByText('生成任务 #606')).toHaveCount(0);
  });

  test('guest mode shows guidance on /generations/:id', async ({ page }) => {
    await page.route('**/api/v1/me', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 99, username: 'guest_demo', is_guest: true },
          project_id: 99,
          sandbox_id: 'demo-001',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/demo',
            public_target_base: '/target/s/demo',
            allowed_hosts: ['target'],
            step_timeout_ms: 10000,
          },
          quota: { ai_remaining: 20, runs_remaining: 10 },
          llm_mode: 'live',
        }),
      }),
    );
    await page.route('**/api/v1/projects', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 99, name: '示例项目', sandbox_id: 'demo-001' }]),
      }),
    );
    await page.route('**/api/v1/projects/99/cases', async (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.goto('/generations/501');
    // 免登录演示账号已停用，按未登录处理：由应用框架统一引导登录
    await expect(page.getByText('欢迎使用 TestPilot AI')).toBeVisible();
    await expect(page.getByRole('button', { name: '登录账号' })).toBeVisible();
    await expect(page.getByTestId('verify-state')).toHaveCount(0);
  });

  test('live backend smoke test (requires E2E_USERNAME and E2E_PASSWORD)', async ({ page }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD for live backend integration');
    await page.goto('/scenarios');
    await expect(page.getByRole('heading', { name: 'AI 用例设计', exact: true })).toBeVisible();
  });
});
