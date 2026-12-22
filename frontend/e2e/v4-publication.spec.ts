import { expect, test } from '@playwright/test';

const SHA_BASE = '1111111111111111111111111111111111111111';
const SHA_HEAD = 'cccccccccccccccccccccccccccccccccccccccc';
const SHA_MERGE = '2222222222222222222222222222222222222222';
const SHA_AFTER = '3333333333333333333333333333333333333333';
const CANDIDATE_HASH = 'a'.repeat(64);
const ARTIFACT_HASH = 'b'.repeat(64);
const APPROVAL_HASH = 'c'.repeat(64);
const EVIDENCE_HASH = 'd'.repeat(64);
const TEST_ID = 'e'.repeat(64);

const SYM_FIXTURE = `10-${'1'.repeat(64)}`;
const SYM_CLIENT = `10-${'2'.repeat(64)}`;
const SYM_METHOD = `10-${'3'.repeat(64)}`;
const SYM_REG = `10-${'4'.repeat(64)}`;
const SYM_ENTRY = `10-${'5'.repeat(64)}`;
const SYM_PAGE = `10-${'6'.repeat(64)}`;
const SYM_ADMITTED = `20-${'f'.repeat(64)}`;

function makeRepos(projectId: number) {
  return [
    {
      id: 10,
      project_id: projectId,
      github_id: '900100',
      full_name: 'acme/shop-v47',
      default_branch: 'main',
      workflow: '.github/workflows/quality.yml',
      status: 'ready',
      commit_sha: SHA_BASE,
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
          cleanup: 'read_only',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];
}

function makeCheck(overrides: Record<string, unknown> = {}) {
  return {
    exit_code: 0,
    collected: 1,
    passed: 1,
    skipped: 0,
    retries: 0,
    failure: null,
    ...overrides,
  };
}

function makeVerifiedEvidence(framework: 'pytest' | 'playwright') {
  if (framework === 'playwright') {
    return {
      collection: makeCheck({ passed: 0 }),
      project_exit_code: 0,
      targets: [makeCheck(), makeCheck(), makeCheck()],
      regression: makeCheck(),
      counterexample: makeCheck({ exit_code: 1, passed: 0, failure: 'assertion' }),
      registered_count: 1,
      cleanup: [{ kind: 'environment', resource_hash: '9'.repeat(64), removed: true, residue: 'absent' }],
      interruption: null,
      added_lines: 18,
      candidate_sha256: CANDIDATE_HASH,
      artifact_sha256: ARTIFACT_HASH,
      diff: {
        entry: SYM_ENTRY,
        fixture: SYM_FIXTURE,
        page: SYM_PAGE,
        field: null,
        component: null,
        method: SYM_METHOD,
        tracked: false,
        intent_sha256: '8'.repeat(64),
      },
      ui: [
        { phase: 'collecting', report_sha256: '1'.repeat(64), failure_step: null, residue: null, screenshot_sha256: null },
        { phase: 'validating', report_sha256: '2'.repeat(64), failure_step: null, residue: null, screenshot_sha256: null },
        { phase: 'validating', report_sha256: '3'.repeat(64), failure_step: null, residue: null, screenshot_sha256: null },
        { phase: 'validating', report_sha256: '4'.repeat(64), failure_step: null, residue: null, screenshot_sha256: null },
        { phase: 'regression', report_sha256: '5'.repeat(64), failure_step: null, residue: null, screenshot_sha256: null },
        { phase: 'counterexample', report_sha256: '6'.repeat(64), failure_step: 'assertion', residue: null, screenshot_sha256: null },
      ],
      ui_blocker: null,
    };
  }
  return {
    collection: makeCheck({ passed: 0 }),
    project_exit_code: 0,
    targets: [makeCheck(), makeCheck(), makeCheck()],
    regression: makeCheck(),
    counterexample: makeCheck({ exit_code: 1, passed: 0, failure: 'assertion' }),
    registered_count: 1,
    cleanup: [{ kind: 'environment', resource_hash: '9'.repeat(64), removed: true, residue: 'absent' }],
    interruption: null,
    added_lines: 12,
    candidate_sha256: CANDIDATE_HASH,
    artifact_sha256: ARTIFACT_HASH,
    diff: {
      fixture: 'anonymous_client',
      method: 'lookup',
      parameters: ['material'],
      expected_status: 404,
      selection: 'reviewed',
    },
    ui: [],
    ui_blocker: null,
  };
}

function makePublication(overrides: Record<string, unknown> = {}) {
  const framework = (overrides.framework as 'pytest' | 'playwright' | undefined) ?? 'pytest';
  delete overrides.framework;
  return {
    project_id: 1,
    repository_id: 10,
    github_id: '900100',
    repo: 'acme/shop-v47',
    workflow: '.github/workflows/quality.yml',
    branch: 'main',
    generation_id: 701,
    scenario_id: 41,
    version: 2,
    attempt: 1,
    baseline: SHA_BASE,
    candidate_sha256: CANDIDATE_HASH,
    artifact_sha256: ARTIFACT_HASH,
    approval_digest: APPROVAL_HASH,
    evidence_digest: EVIDENCE_HASH,
    head_branch: `aitp/10-701-${CANDIDATE_HASH.slice(0, 20)}`,
    root: framework === 'playwright' ? 'tests/e2e' : 'tests/api',
    workdir: framework === 'playwright' ? 'tests/e2e' : 'tests/api',
    path: framework === 'playwright' ? 'tests/e2e/specs/card.spec.ts' : 'tests/api/tests/test_read.py',
    name: framework === 'playwright' ? 'aitp scenario 41 version 2' : 'test_reviewed_status',
    status: 'requested',
    pr_url: null,
    merge_sha: null,
    sid: null,
    test_id: null,
    source_url: null,
    events: [],
    regressions: [],
    ...overrides,
  };
}

function makeGeneration(opts: {
  id?: number;
  framework?: 'pytest' | 'playwright';
  attemptStatus?: string;
  evidence?: unknown;
  publishBlockers?: string[];
  publication?: Record<string, unknown> | null;
  stale?: boolean;
}) {
  const framework = opts.framework ?? 'pytest';
  const id = opts.id ?? 701;
  const attemptStatus = opts.attemptStatus ?? 'verified';
  const evidence = opts.evidence === undefined ? makeVerifiedEvidence(framework) : opts.evidence;
  const symbols =
    framework === 'playwright'
      ? [
          { sid: SYM_ENTRY, name: 'test', kind: 'custom_test', path: 'tests/e2e/fixtures.ts', signature: 'test', scope: 'tests/e2e', dependency_ids: [] },
          { sid: SYM_FIXTURE, name: 'actor', kind: 'fixture', path: 'tests/e2e/fixtures.ts', signature: 'actor', scope: 'tests/e2e', dependency_ids: [] },
          { sid: SYM_PAGE, name: 'FeedPage', kind: 'page', path: 'tests/e2e/pages/feed.ts', signature: 'class FeedPage', scope: 'tests/e2e', dependency_ids: [] },
          { sid: SYM_METHOD, name: 'FeedPage.open', kind: 'method', path: 'tests/e2e/pages/feed.ts', signature: 'open()', scope: 'tests/e2e', dependency_ids: [] },
          { sid: SYM_REG, name: 'existing flow', kind: 'test', path: 'tests/e2e/specs/feed.spec.ts', signature: 'test()', scope: 'tests/e2e', dependency_ids: [] },
        ]
      : [
          { sid: SYM_FIXTURE, name: 'anonymous_client', kind: 'fixture', path: 'tests/api/conftest.py', signature: 'anonymous_client()', scope: 'tests/api', dependency_ids: [] },
          { sid: SYM_CLIENT, name: 'InventoryClient', kind: 'class', path: 'tests/api/client.py', signature: 'class InventoryClient', scope: 'tests/api', dependency_ids: [] },
          { sid: SYM_METHOD, name: 'InventoryClient.lookup', kind: 'method', path: 'tests/api/client.py', signature: 'lookup(material)', scope: 'tests/api', dependency_ids: [] },
          { sid: SYM_REG, name: 'test_old', kind: 'test', path: 'tests/api/tests/test_old.py', signature: 'test_old()', scope: 'tests/api', dependency_ids: [] },
        ];

  const native =
    framework === 'playwright'
      ? {
          intent: {
            framework: 'playwright',
            entry: SYM_ENTRY,
            fixture: SYM_FIXTURE,
            page: SYM_PAGE,
            field: null,
            component: null,
            method: SYM_METHOD,
            data_fixture: null,
            track: null,
            arguments: [],
            expected: '404',
            regression: SYM_REG,
          },
          hashes: {
            [SYM_ENTRY]: '1'.repeat(64),
            [SYM_FIXTURE]: '2'.repeat(64),
            [SYM_PAGE]: '3'.repeat(64),
            [SYM_METHOD]: '4'.repeat(64),
            [SYM_REG]: '5'.repeat(64),
          },
        }
      : {
          intent: {
            fixture: SYM_FIXTURE,
            client: SYM_CLIENT,
            method: SYM_METHOD,
            regression: SYM_REG,
            assertion: null,
            receiver: 'fixture',
            arguments: { material: 'silver' },
            expected_status: 404,
          },
          hashes: {
            [SYM_FIXTURE]: '1'.repeat(64),
            [SYM_CLIENT]: '2'.repeat(64),
            [SYM_METHOD]: '3'.repeat(64),
            [SYM_REG]: '4'.repeat(64),
          },
        };

  return {
    id,
    scenario_id: 41,
    repository_id: 10,
    snapshot_id: 20,
    request: {
      root: framework === 'playwright' ? 'tests/e2e' : 'tests/api',
      framework,
      target_path: framework === 'playwright' ? 'tests/e2e/specs/card.spec.ts' : 'tests/api/tests/test_read.py',
      kind: 'change',
      commit_sha: SHA_BASE,
      requirement: '查询不存在资源返回 404',
      approved_refs: [],
    },
    approval: {
      version: 2,
      author_id: 1001,
      created_at: new Date().toISOString(),
      action: 'confirm',
      status: 'confirmed',
      evidence: {
        native,
        design: {
          goal: '查询不存在资源返回 404',
          preconditions: [],
          operation: '查询资源',
          condition: '匿名访问',
          partition: '不存在资源',
          expectations: [{ expected: '404', source: 'request' }],
          symbol_ids: [SYM_FIXTURE, SYM_METHOD],
          cleanup: '只读请求',
          gaps: [],
        },
        coverage: 'candidate',
        confidence_reason: '候选新增场景',
        matches: [],
        references: [],
        symbols,
        blockers: [],
        knowledge_digest: '7'.repeat(64),
      },
    },
    expected_collection: 1,
    attempts: [
      {
        number: 1,
        status: attemptStatus,
        created_at: new Date().toISOString(),
        expires_at: null,
        report_url: 'https://github.com/acme/shop-v47/actions/runs/555',
        evidence,
      },
    ],
    stale: opts.stale ?? false,
    retryable: false,
    publish_blockers: opts.publishBlockers ?? [],
    publication: opts.publication ?? null,
  };
}

function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    github_id: '900100',
    workflow: '.github/workflows/quality.yml',
    branch: 'main',
    event: 'workflow_dispatch',
    commit_sha: SHA_BASE,
    run_id: 601,
    run_number: 1,
    attempt: 1,
    action: 'publish',
    number: 71,
    head_branch: `aitp/10-701-${CANDIDATE_HASH.slice(0, 20)}`,
    head_sha: SHA_HEAD,
    candidate_sha256: CANDIDATE_HASH,
    state: 'draft',
    merge_sha: null,
    group_id: null,
    ancestry: null,
    full_regression: false,
    ...overrides,
  };
}

async function mockStandardSession(page: import('@playwright/test').Page, projectId = 1) {
  await page.route('**/api/v1/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { id: 1001, username: 'qa_owner', is_guest: false },
        project_id: projectId,
        sandbox_id: null,
        expires_at: null,
        settings: {},
        quota: { ai_remaining: 50, runs_remaining: 50 },
        llm_mode: 'live',
      }),
    });
  });
  await page.route('**/api/v1/projects', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 1, name: 'Shop API', sandbox_id: null },
        { id: 2, name: 'Other Project', sandbox_id: null },
      ]),
    });
  });
  await page.route('**/api/v1/projects/*/repositories', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(makeRepos(projectId)),
    });
  });
}

test.describe('V4-7 Draft PR publication & regression admission', () => {
  test('explains publish blockers and blocks unverified / drifted / out-of-root generations', async ({ page }) => {
    await mockStandardSession(page);
    await page.route('**/api/v1/generations/701', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          makeGeneration({
            attemptStatus: 'cleanup_blocked',
            publishBlockers: ['verification_required', 'source_changed', 'outside_test_root'],
          }),
        ),
      });
    });

    await page.goto('/generations/701');
    await expect(page.getByTestId('publish-blocked-pill')).toContainText('3 项');
    await expect(page.getByTestId('publish-blockers-list')).toContainText('还没有通过验证');
    await expect(page.getByTestId('publish-blockers-list')).toContainText('仓库代码已更新，需要重新验证');
    await expect(page.getByTestId('publish-blockers-list')).toContainText('目标文件不在允许的目录内');
    await expect(page.getByTestId('request-draft-pr-btn')).toBeDisabled();
    await expect(page.getByTestId('candidate-excluded-badge')).toBeVisible();
  });

  test('confirms Draft PR creation for pytest & playwright, prevents auto-merge, and is idempotent', async ({ page }) => {
    for (const framework of ['pytest', 'playwright'] as const) {
      await mockStandardSession(page);
      let publishCalls = 0;
      let current = makeGeneration({ id: framework === 'pytest' ? 701 : 702, framework });

      await page.route(`**/api/v1/generations/${current.id}`, async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
      });
      await page.route(`**/api/v1/generations/${current.id}/publish`, async (route) => {
        publishCalls += 1;
        current = {
          ...current,
          publish_blockers: ['already_requested'],
          publication: makePublication({ generation_id: current.id, framework, status: 'requested' }),
        };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
      });

      await page.goto(`/generations/${current.id}`);
      await expect(page.getByTestId('publish-ready-pill')).toBeVisible();
      await expect(page.getByRole('button', { name: /自动合并|合并 PR/ })).toHaveCount(0);

      await page.getByTestId('request-draft-pr-btn').click();
      const modal = page.getByRole('dialog');
      await expect(modal).toContainText('仅创建 Draft PR，不会自动合并');
      // 哈希与凭证等技术字段默认收起
      await expect(modal).not.toContainText('candidate_sha256');
      await modal.getByRole('button', { name: '技术信息' }).click();
      await expect(modal).toContainText('ci:publish');
      await expect(modal).toContainText('candidate_sha256');
      await modal.getByTestId('confirm-draft-pr-btn').click();

      await expect(page.getByTestId('publication-status-pill')).toContainText('已申请待发布');
      await expect(page.getByTestId('publication-banner')).toContainText('不会自动合并');
      await expect(page.getByTestId('request-draft-pr-btn')).toHaveCount(0);
      expect(publishCalls).toBe(1);
    }
  });

  test('shows recoverable errors on 409 conflict and 500 failure', async ({ page }) => {
    await mockStandardSession(page);
    let current = makeGeneration({ id: 703 });
    let failMode: 500 | 409 | 200 = 500;

    await page.route('**/api/v1/generations/703', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
    });
    await page.route('**/api/v1/generations/703/publish', async (route) => {
      if (failMode === 500) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'internal_error', message: '发布服务暂时不可用' } }),
        });
        return;
      }
      if (failMode === 409) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'conflict', message: 'source_changed' } }),
        });
        return;
      }
      current = {
        ...current,
        publish_blockers: ['already_requested'],
        publication: makePublication({ generation_id: 703, status: 'requested' }),
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
    });

    await page.goto('/generations/703');
    await page.getByTestId('request-draft-pr-btn').click();
    await page.getByTestId('confirm-draft-pr-btn').click();
    await expect(page.getByTestId('publish-error-alert')).toContainText('发布服务暂时不可用');

    failMode = 409;
    await page.getByRole('button', { name: '重试申请' }).click();
    await expect(page.getByTestId('publish-error-alert')).toContainText('仓库代码已更新，需要重新验证');
    await expect(page.getByRole('button', { name: '刷新最新状态' })).toBeVisible();

    failMode = 200;
    await page.getByTestId('request-draft-pr-btn').click();
    await page.getByTestId('confirm-draft-pr-btn').click();
    await expect(page.getByTestId('publication-status-pill')).toContainText('已申请待发布');
  });

  test('distinguishes draft, rejected, closed, changed, merged (missing/uncollected/skipped), admitted (passed/failed), and removed', async ({ page }) => {
    await mockStandardSession(page);

    const cases: Array<{
      name: string;
      publication: Record<string, unknown>;
      pillText: string;
      bannerText: string;
      excludedVisible: boolean;
    }> = [
      {
        name: 'draft PR',
        publication: makePublication({
          status: 'draft',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          events: [makeEvent({ state: 'draft' })],
        }),
        pillText: 'Draft PR',
        bannerText: 'Draft PR #71 已创建',
        excludedVisible: true,
      },
      {
        name: 'rejected PR',
        publication: makePublication({
          status: 'rejected',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          events: [makeEvent({ state: 'draft' }), makeEvent({ state: 'rejected', action: 'observe', run_number: 2, run_id: 602 })],
        }),
        pillText: '审核已驳回',
        bannerText: '已驳回',
        excludedVisible: true,
      },
      {
        name: 'closed PR',
        publication: makePublication({
          status: 'closed',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          events: [makeEvent({ state: 'closed', action: 'observe', run_number: 2, run_id: 602 })],
        }),
        pillText: 'PR 已关闭',
        bannerText: '未合并已关闭',
        excludedVisible: true,
      },
      {
        name: 'changed PR',
        publication: makePublication({
          status: 'changed',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          events: [makeEvent({ state: 'changed', action: 'observe', run_number: 2, run_id: 602, head_sha: 'f'.repeat(40) })],
        }),
        pillText: 'PR 已变更待重验',
        bannerText: '旧验证结果失效',
        excludedVisible: true,
      },
      {
        name: 'merged with missing test',
        publication: makePublication({
          status: 'merged',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          regressions: [{ group_id: 90, commit_sha: SHA_MERGE, outcome: 'missing', run_id: null, result_id: null }],
        }),
        pillText: '已合并待回归',
        bannerText: '未发现新增用例 · 尚未入库',
        excludedVisible: true,
      },
      {
        name: 'merged with uncollected test',
        publication: makePublication({
          status: 'merged',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          regressions: [{ group_id: 91, commit_sha: SHA_MERGE, outcome: 'uncollected', run_id: null, result_id: null }],
        }),
        pillText: '已合并待回归',
        bannerText: '未收集到该用例',
        excludedVisible: true,
      },
      {
        name: 'merged with skipped test',
        publication: makePublication({
          status: 'merged',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          regressions: [{ group_id: 92, commit_sha: SHA_MERGE, outcome: 'skipped', run_id: null, result_id: null }],
        }),
        pillText: '已合并待回归',
        bannerText: '仅跳过 · 尚未入库',
        excludedVisible: true,
      },
      {
        name: 'admitted with failed regular regression',
        publication: makePublication({
          status: 'admitted',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          sid: SYM_ADMITTED,
          test_id: TEST_ID,
          source_url: `https://github.com/acme/shop-v47/blob/${SHA_AFTER}/tests/api/tests/test_read.py#L1`,
          regressions: [{ group_id: 93, commit_sha: SHA_AFTER, outcome: 'failed', run_id: 401, result_id: 801 }],
        }),
        pillText: '已入库',
        bannerText: '最近常规回归执行失败',
        excludedVisible: false,
      },
      {
        name: 'admitted with passed regular regression',
        publication: makePublication({
          status: 'admitted',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          sid: SYM_ADMITTED,
          test_id: TEST_ID,
          source_url: `https://github.com/acme/shop-v47/blob/${SHA_AFTER}/tests/api/tests/test_read.py#L1`,
          events: [
            makeEvent({
              state: 'merged',
              action: 'observe',
              event: 'push',
              run_number: 3,
              run_id: 603,
              commit_sha: SHA_AFTER,
              merge_sha: SHA_MERGE,
              group_id: 94,
              ancestry: 'ahead',
              full_regression: true,
            }),
          ],
          regressions: [{ group_id: 94, commit_sha: SHA_AFTER, outcome: 'passed', run_id: 402, result_id: 802 }],
        }),
        pillText: '已入库',
        bannerText: '默认分支常规回归已确认执行',
        excludedVisible: false,
      },
      {
        name: 'removed preserving history',
        publication: makePublication({
          status: 'removed',
          pr_url: 'https://github.com/acme/shop-v47/pull/71',
          merge_sha: SHA_MERGE,
          test_id: TEST_ID,
          regressions: [
            { group_id: 94, commit_sha: SHA_AFTER, outcome: 'passed', run_id: 402, result_id: 802 },
            { group_id: 95, commit_sha: '4'.repeat(40), outcome: 'missing', run_id: null, result_id: null },
          ],
        }),
        pillText: '已移除',
        bannerText: '历史记录已保留',
        excludedVisible: true,
      },
    ];

    for (const item of cases) {
      await page.route('**/api/v1/generations/704', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeGeneration({ id: 704, publishBlockers: ['already_requested'], publication: item.publication }),
          ),
        });
      });
      await page.goto('/generations/704');
      await expect(page.getByTestId('publication-status-pill')).toContainText(item.pillText);
      await expect(page.getByTestId('publication-banner')).toContainText(item.bannerText);
      if (item.excludedVisible) {
        await expect(page.getByTestId('candidate-excluded-badge')).toBeVisible();
      } else {
        await expect(page.getByTestId('candidate-excluded-badge')).toHaveCount(0);
      }
      await page.unroute('**/api/v1/generations/704');
    }
  });

  test('supports reverse traceability from GitTestsPanel to Scenario/Generation/PR/Report and dual themes', async ({ page }) => {
    await mockStandardSession(page);

    const admittedPub = makePublication({
      status: 'admitted',
      pr_url: 'https://github.com/acme/shop-v47/pull/71',
      merge_sha: SHA_MERGE,
      sid: SYM_ADMITTED,
      test_id: TEST_ID,
      source_url: `https://github.com/acme/shop-v47/blob/${SHA_AFTER}/tests/api/tests/test_read.py#L1`,
      regressions: [{ group_id: 94, commit_sha: SHA_AFTER, outcome: 'passed', run_id: 402, result_id: 802 }],
    });

    await page.route('**/api/v1/projects/1/cases', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
    await page.route('**/api/v1/projects/1/specs', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
    await page.route('**/api/v1/repositories/10/syncs*', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
    await page.route('**/api/v1/repositories/10/tests*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            sid: SYM_ADMITTED,
            kind: 'test',
            name: 'test_reviewed_status',
            path: 'tests/api/tests/test_read.py',
            line: 1,
            signature: 'def test_reviewed_status()',
            scope: 'tests/api',
            content_hash: '1'.repeat(64),
            root: 'tests/api',
            framework: 'pytest',
            commit_sha: SHA_AFTER,
            pr_number: 0,
            source_url: `https://github.com/acme/shop-v47/blob/${SHA_AFTER}/tests/api/tests/test_read.py#L1`,
            test_id: TEST_ID,
            needs_review: false,
            evidence: 'collection',
            cleanup_status: 'verified',
            dependency_ids: [],
            dependencies: [],
            parameterized: false,
            instances: ['default'],
            collected: true,
            setup: [],
            resources: [],
            cleanup: [],
            unresolved: [],
          },
        ]),
      });
    });
    await page.route(`**/api/v1/repositories/10/symbols/${SYM_ADMITTED}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbol: {
            sid: SYM_ADMITTED,
            kind: 'test',
            name: 'test_reviewed_status',
            path: 'tests/api/tests/test_read.py',
            line: 1,
            signature: 'def test_reviewed_status()',
            scope: 'tests/api',
            content_hash: '1'.repeat(64),
            root: 'tests/api',
            framework: 'pytest',
            commit_sha: SHA_AFTER,
            pr_number: 0,
            source_url: `https://github.com/acme/shop-v47/blob/${SHA_AFTER}/tests/api/tests/test_read.py#L1`,
            test_id: TEST_ID,
            needs_review: false,
            evidence: 'collection',
            cleanup_status: 'verified',
            dependency_ids: [],
            dependencies: [],
            parameterized: false,
            instances: ['default'],
            collected: true,
            setup: [],
            resources: [],
            cleanup: [],
            unresolved: [],
          },
          notes: [],
          publications: [admittedPub],
        }),
      });
    });
    await page.route('**/api/v1/generations/701', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeGeneration({ id: 701, publishBlockers: ['already_requested'], publication: admittedPub })),
      });
    });

    await page.goto('/cases');
    await expect(page.getByRole('heading', { name: '测试用例', exact: true })).toBeVisible();
    await expect(page.getByTestId('git-official-regression-count')).toContainText('正式回归用例数：1');
    await page.getByText('test_reviewed_status').click();

    const pubCard = page.getByTestId('symbol-publications-card');
    await expect(pubCard).toContainText('已入库');
    await expect(pubCard).toContainText('追溯场景 #41');
    await expect(pubCard.getByRole('link', { name: /查看 PR #71/ })).toHaveAttribute(
      'href',
      'https://github.com/acme/shop-v47/pull/71',
    );
    await expect(pubCard.getByRole('button', { name: '测试任务 #94' })).toBeVisible();
    await expect(pubCard.getByRole('button', { name: '报告 #402' })).toBeVisible();

    // Jump to Generation #701 and verify both Dark (default) and Light themes
    await pubCard.getByRole('button', { name: '查看生成任务 #701' }).click();
    await expect(page).toHaveURL(/\/generations\/701$/);
    await expect(page.getByTestId('publication-status-pill')).toContainText('已入库');

    const initialTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    expect(initialTheme).toBe('dark');

    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await expect(page.getByTestId('publication-section')).toBeVisible();
    const lightBg = await page
      .getByTestId('publication-section')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightBg).toBe('rgb(255, 255, 255)');
  });
});
