import { expect, test, type Page } from '@playwright/test';

const SHA_LATEST = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA_OLD = '1111111111111111111111111111111111111111';
const TEST_SID_EQ = `10-${'1'.repeat(64)}`;
const SYM_CLIENT = `10-${'2'.repeat(64)}`;
const SYM_CLEANUP = `10-${'3'.repeat(64)}`;
const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function makeBaseRepos(projectId: number) {
  return [
    {
      id: 10,
      project_id: projectId,
      github_id: '900100',
      full_name: 'acme/devflow-v44',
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
          cleanup: 'fixture',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];
}

function makeScenarioBase(id: number, overrides: Record<string, unknown> = {}) {
  const baseEv: {
    design: Record<string, unknown> | null;
    coverage: string;
    confidence_reason: string;
    matches: Array<Record<string, unknown>>;
    references: Array<Record<string, unknown>>;
    symbols: Array<Record<string, unknown>>;
    blockers: string[];
    knowledge_digest: string;
    duplicate_sid: string | null;
    model_status: string;
    ai: Record<string, unknown> | null;
  } = {
    design: {
      goal: '验证未登录用户发帖返回401',
      preconditions: ['使用匿名客户端发起请求'],
      operation: '发帖',
      condition: '未登录',
      partition: '普通标题',
      expectations: [{ expected: '401', source: 'request' }],
      symbol_ids: [SYM_CLIENT],
      cleanup: '只读失败请求，无业务写入',
      gaps: [],
    },
    coverage: 'candidate',
    confidence_reason: '未发现同条件的完整覆盖，仅为候选，需人工复核',
    matches: [],
    references: [
      {
        ref: 'request',
        text: '未登录用户发帖应返回 401',
        origin: 'requirement',
        sid: null,
        source_url: null,
      },
      {
        ref: 'note:7',
        text: '操作=发帖；条件=未登录；输入=普通标题；预期=401',
        origin: 'human',
        sid: TEST_SID_EQ,
        source_url: 'https://github.com/acme/devflow-v44/blob/main/tests/api/tests/test_posts.py#L12',
      },
    ],
    symbols: [
      {
        sid: SYM_CLIENT,
        name: 'anonymous_client',
        kind: 'fixture',
        path: 'tests/api/conftest.py',
        signature: '()',
        scope: 'tests/api',
        source_url: 'https://github.com/acme/devflow-v44/blob/main/tests/api/conftest.py#L8',
        dependency_ids: [],
        cleanup: ['close session'],
        cleanup_status: 'unknown',
      },
      {
        sid: SYM_CLEANUP,
        name: 'post_cleaner',
        kind: 'fixture',
        path: 'tests/api/conftest.py',
        signature: '()',
        scope: 'tests/api',
        source_url: 'https://github.com/acme/devflow-v44/blob/main/tests/api/conftest.py#L25',
        dependency_ids: [],
        cleanup: ['delete created posts', 'assert 404'],
        cleanup_status: 'verified',
      },
    ],
    blockers: [],
    knowledge_digest: 'digest-v44',
    duplicate_sid: null,
    model_status: 'manual',
    ai: null,
  };

  const mergedEv = {
    ...baseEv,
    ...((overrides.evidence as Record<string, unknown>) || {}),
  };

  return {
    id,
    repository_id: 10,
    snapshot_id: 1,
    request: {
      root: 'tests/api',
      framework: 'pytest',
      commit_sha: SHA_LATEST,
      target_path: 'tests/api/tests/test_posts.py',
      kind: 'requirement',
      requirement: '未登录用户发帖应返回 401',
      approved_refs: [],
      ...((overrides.request as Record<string, unknown>) || {}),
    },
    stale: Boolean(overrides.stale ?? false),
    current: {
      version: Number(overrides.version ?? 1),
      author_id: 1001,
      created_at: new Date().toISOString(),
      action: (overrides.action as string) ?? 'create',
      status: (overrides.status as string) ?? 'pending',
      evidence: mergedEv,
    },
    history: (overrides.history as unknown[]) ?? [],
  };
}

async function setupMockSession(page: Page) {
  let activeProjectId = 1;
  const projects = [
    { id: 1, name: 'V44-Project-A', sandbox_id: 'v44-a001' },
    { id: 2, name: 'V44-Project-B', sandbox_id: 'v44-b002' },
  ];

  const scenarioStore = new Map<number, ReturnType<typeof makeScenarioBase>>();
  // 1: equivalent + already_covered
  scenarioStore.set(
    1,
    makeScenarioBase(1, {
      status: 'draft',
      evidence: {
        coverage: 'equivalent',
        confidence_reason: '同一用例备注的操作、条件、输入分区和预期全部一致',
        blockers: ['already_covered'],
        matches: [
          {
            sid: TEST_SID_EQ,
            name: 'test_anonymous_post_denied',
            source_url:
              'https://github.com/acme/devflow-v44/blob/main/tests/api/tests/test_posts.py#L12',
            matched: ['operation', 'condition', 'partition', 'expectations'],
            note_id: 7,
          },
        ],
      },
    }),
  );
  // 2: partial coverage + reference trace
  scenarioStore.set(
    2,
    makeScenarioBase(2, {
      status: 'pending',
      evidence: {
        coverage: 'partial',
        confidence_reason: '同一用例有 2/4 项一致，需复核差异及用例身份',
        matches: [
          {
            sid: TEST_SID_EQ,
            name: 'test_anonymous_post_denied',
            source_url:
              'https://github.com/acme/devflow-v44/blob/main/tests/api/tests/test_posts.py#L12',
            matched: ['operation', 'condition'],
            note_id: 7,
          },
        ],
      },
    }),
  );
  // 3: conflicting requirements
  scenarioStore.set(
    3,
    makeScenarioBase(3, {
      status: 'draft',
      request: {
        requirement: '未登录用户发帖返回 401 且同时要求返回 403',
      },
      evidence: {
        coverage: 'insufficient',
        confidence_reason: '需求、引用或快照不完整，需人工核实',
        blockers: ['conflicting_requirements'],
        references: [
          {
            ref: 'request',
            text: '未登录用户发帖返回 401 且同时要求返回 403',
            origin: 'requirement',
            sid: null,
            source_url: null,
          },
        ],
      },
    }),
  );
  // 4: missing_cleanup -> editable -> pending -> confirm -> edit invalidates approval
  scenarioStore.set(
    4,
    makeScenarioBase(4, {
      status: 'draft',
      evidence: {
        coverage: 'insufficient',
        confidence_reason: '缺少可核实的覆盖或依赖证据',
        blockers: ['missing_cleanup'],
      },
    }),
  );
  // 5: stale snapshot
  scenarioStore.set(
    5,
    makeScenarioBase(5, {
      stale: true,
      status: 'confirmed',
      request: { commit_sha: SHA_OLD },
      evidence: {
        coverage: 'candidate',
      },
    }),
  );
  // 6: model unavailable (design null)
  scenarioStore.set(
    6,
    makeScenarioBase(6, {
      status: 'draft',
      evidence: {
        design: null,
        coverage: 'insufficient',
        confidence_reason: '需求、引用或快照不完整，需人工核实',
        blockers: ['missing_design'],
        model_status: 'unavailable',
        matches: [
          {
            sid: TEST_SID_EQ,
            name: 'test_anonymous_post_denied',
            source_url:
              'https://github.com/acme/devflow-v44/blob/main/tests/api/tests/test_posts.py#L12',
            matched: ['operation'],
            note_id: 7,
          },
        ],
      },
    }),
  );
  // 9: 409 version conflict on confirm
  let conflict9Once = true;
  scenarioStore.set(
    9,
    makeScenarioBase(9, {
      status: 'pending',
      evidence: {
        coverage: 'candidate',
      },
    }),
  );

  // 7: 403 forbidden
  // 8: 500 then retry ok
  let fail8Once = true;

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === '/api/v1/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1001, username: 'v44_tester', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v44-a001' : 'v44-b002',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v44',
            public_target_base: '/target/s/v44',
            allowed_hosts: ['target'],
            step_timeout_ms: 10000,
          },
          quota: { ai_remaining: 20, runs_remaining: 10 },
          llm_mode: 'live',
        }),
      });
    }

    if (path === '/api/v1/projects' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(projects),
      });
    }

    const selectMatch = /^\/api\/v1\/projects\/(\d+)\/select$/.exec(path);
    if (selectMatch && method === 'POST') {
      activeProjectId = Number(selectMatch[1]);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1001, username: 'v44_tester', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v44-a001' : 'v44-b002',
          expires_at: null,
          settings: {
            internal_target_base: 'http://target:8001/s/v44',
            public_target_base: '/target/s/v44',
            allowed_hosts: ['target'],
            step_timeout_ms: 10000,
          },
          quota: { ai_remaining: 20, runs_remaining: 10 },
          llm_mode: 'live',
        }),
      });
    }

    if (/^\/api\/v1\/projects\/\d+\/cases$/.test(path)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }

    const reposMatch = /^\/api\/v1\/projects\/(\d+)\/repositories$/.exec(path);
    if (reposMatch && method === 'GET') {
      const pid = Number(reposMatch[1]);
      if (pid === 2) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeBaseRepos(pid)),
      });
    }

    if (/^\/api\/v1\/repositories\/10\/syncs$/.test(path)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 1,
            repository_id: 10,
            root: 'tests/api',
            framework: 'pytest',
            branch: 'main',
            workflow: '.github/workflows/quality.yml',
            commit_sha: SHA_LATEST,
            run_number: 12,
            attempt: 1,
            status: 'published',
            issues: [],
            received: 1,
            total: 1,
            pr_number: 0,
            created_at: new Date().toISOString(),
          },
        ]),
      });
    }

    if (/^\/api\/v1\/repositories\/10\/knowledge$/.test(path)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbols: [
            {
              sid: SYM_CLIENT,
              name: 'anonymous_client',
              kind: 'fixture',
              path: 'tests/api/conftest.py',
              line: 8,
              scope: 'tests/api',
              signature: '()',
              source_url:
                'https://github.com/acme/devflow-v44/blob/main/tests/api/conftest.py#L8',
              dependency_ids: [],
              cleanup: ['close session'],
              cleanup_status: 'unknown',
              resources: [],
              unresolved: false,
              needs_review: false,
              collected: true,
              instances: [],
            },
          ],
          notes: [
            {
              id: 7,
              sid: TEST_SID_EQ,
              content: '操作=发帖；条件=未登录；输入=普通标题；预期=401',
              author_id: 1001,
              created_at: new Date().toISOString(),
              source: 'human',
            },
          ],
          documents: [],
        }),
      });
    }

    const reviewMatch = /^\/api\/v1\/scenarios\/(\d+)\/review$/.exec(path);
    if (reviewMatch && method === 'POST') {
      const id = Number(reviewMatch[1]);
      const body = req.postDataJSON() as {
        version: number;
        action: 'edit' | 'confirm' | 'reject' | 'duplicate';
        design?: Record<string, unknown>;
        duplicate_sid?: string;
      };
      const prev = scenarioStore.get(id);
      if (!prev) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'not_found', message: 'Unknown scenario', request_id: 'r' } }),
        });
      }
      if (prev.current.version !== body.version) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'conflict', message: 'Review version changed', request_id: 'r-409' },
          }),
        });
      }
      if (id === 9 && body.action === 'confirm' && conflict9Once) {
        conflict9Once = false;
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'conflict', message: 'Review version changed', request_id: 'r-409-9' },
          }),
        });
      }

      const nextEv = { ...prev.current.evidence };
      let nextStatus = 'pending';
      if (body.action === 'edit' && body.design) {
        const cleanupStr = String(body.design.cleanup ?? '');
        const hasMissingCleanup = /未知|待定|unknown/i.test(cleanupStr);
        nextEv.design = body.design as typeof nextEv.design;
        nextEv.blockers = hasMissingCleanup ? ['missing_cleanup'] : [];
        nextEv.coverage = hasMissingCleanup ? 'insufficient' : 'candidate';
        nextEv.model_status = 'manual';
        nextStatus = hasMissingCleanup ? 'draft' : 'pending';
      } else if (body.action === 'confirm') {
        nextStatus = 'confirmed';
      } else if (body.action === 'reject') {
        nextStatus = 'rejected';
      } else if (body.action === 'duplicate') {
        nextEv.duplicate_sid = body.duplicate_sid ?? null;
        nextStatus = 'duplicate';
      }

      const next = {
        ...prev,
        history: [...prev.history, prev.current],
        current: {
          ...prev.current,
          version: prev.current.version + 1,
          action: body.action,
          status: nextStatus,
          created_at: new Date().toISOString(),
          evidence: nextEv,
        },
      };
      scenarioStore.set(id, next);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(next),
      });
    }

    const getMatch = /^\/api\/v1\/scenarios\/(\d+)$/.exec(path);
    if (getMatch && method === 'GET') {
      const id = Number(getMatch[1]);
      if (id === 7) {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'forbidden', message: '无权限查看此场景', request_id: 'r-403' },
          }),
        });
      }
      if (id === 8) {
        if (fail8Once) {
          fail8Once = false;
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 'server_error', message: '模拟服务端异常', request_id: 'r-500' },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeScenarioBase(8)),
        });
      }
      if (id === 999) {
        // Delayed response for project-switch cancellation test
        await new Promise((r) => setTimeout(r, 800));
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeScenarioBase(999)),
        });
      }
      const item = scenarioStore.get(id);
      if (!item) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'not_found', message: 'Unknown scenario', request_id: 'r-404' },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(item),
      });
    }

    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

test.describe('V4-4 Incremental Test Design (Mocked Contract Verification)', () => {
  test('covers equivalent, partial trace, conflict, missing cleanup -> confirm -> edit invalidates approval, stale, model unavailable, errors, project switch, and dual themes', async ({
    page,
  }) => {
    await setupMockSession(page);

    // 1. Dark default & design form
    await page.goto('/scenarios');
    await expect(page.getByRole('heading', { name: 'AI 用例设计', exact: true })).toBeVisible();
    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(initialTheme).toBe('dark');
    await expect(page.getByRole('heading', { name: '描述需求' })).toBeVisible();

    // Toggle to light theme and confirm attribute updates
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe('light');
    await page.getByRole('button', { name: '切换深色主题' }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe('dark');

    // 2. Equivalent coverage -> confirm disabled -> mark duplicate
    await page.goto('/scenarios/1');
    await expect(page.getByText('已有等价用例').first()).toBeVisible();
    await expect(page.getByText('已有相似用例：test_anonymous_post_denied')).toBeVisible();
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText('already_covered', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '确认场景' })).toBeDisabled();
    await page.getByRole('button', { name: '标记为此用例重复' }).click();
    const dupModal = page.locator('.ant-modal').filter({ hasText: '标记为重复场景' });
    await dupModal.getByRole('button', { name: '确认标记重复' }).click();
    await expect(page.getByText('已标记重复').first()).toBeVisible();

    // 3. Partial coverage & expectation source trace highlight
    await page.goto('/scenarios/2');
    await expect(page.getByText('部分覆盖').first()).toBeVisible();
    await expect(page.getByText(/2\/4 项一致/)).toBeVisible();
    await page.getByRole('button', { name: '查看依据' }).click();
    await expect(page.getByText(/当前依据/)).toBeVisible();

    // 4. Conflicting requirements -> blocked as draft
    await page.goto('/scenarios/3');
    await expect(page.getByText('需求或期望存在冲突')).toBeVisible();
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText('conflicting_requirements', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '确认场景' })).toBeDisabled();

    // 5. Missing cleanup -> edit -> pending -> confirm -> edit again invalidates approval
    await page.goto('/scenarios/4');
    await expect(page.getByText('缺少数据清理方案')).toBeVisible();
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText('missing_cleanup', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '确认场景' })).toBeDisabled();
    await page.getByRole('button', { name: '编辑设计' }).click();
    const drawer = page.locator('.ant-drawer').filter({ hasText: '编辑场景设计' });
    await drawer.getByLabel('清理方式').fill('通过已验证的 post_cleaner 清理并校验 404');
    await drawer.getByRole('button', { name: '保存并重新检查' }).click();
    await expect(page.getByText(/第 2 版/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: '确认场景' })).toBeEnabled();
    await page.getByRole('button', { name: '确认场景' }).click();
    await expect(page.getByText('已确认').first()).toBeVisible();
    await expect(
      page.getByText('确认只代表内容审核完成，测试代码还需要经过 CI 生成和验证'),
    ).toBeVisible();
    // Edit confirmed scenario -> v4 pending, v3 confirmed preserved in history
    await page.getByRole('button', { name: '编辑设计' }).click();
    await expect(drawer.getByText('保存后会产生第 4 版，需要重新审核')).toBeVisible();
    await drawer.getByLabel('条件', { exact: true }).fill('未登录且无令牌');
    await drawer.getByRole('button', { name: '保存并重新检查' }).click();
    await expect(page.getByText(/第 4 版/).first()).toBeVisible();
    await expect(page.getByText('待审核').first()).toBeVisible();
    await expect(page.getByText('审核记录（共 4 个版本）')).toBeVisible();

    // 6. Stale snapshot locks actions & offers redesign
    await page.goto('/scenarios/5');
    await expect(page.getByText('知识版本已更新').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '编辑设计' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '确认场景' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '用最新版本重新设计' })).toBeVisible();

    // 7. Model unavailable fallback preserves evidence and allows manual edit
    await page.goto('/scenarios/6');
    await expect(page.getByText(/AI 暂不可用/).first()).toBeVisible();
    await expect(page.getByText('test_anonymous_post_denied')).toBeVisible();
    await expect(page.getByRole('button', { name: '手工补充设计' })).toBeVisible();

    // 8. 403 Forbidden & 500 Retry
    await page.goto('/scenarios/7');
    await expect(page.getByText('无权限查看该场景', { exact: true })).toBeVisible();
    await page.goto('/scenarios/8');
    await expect(page.getByText('加载场景失败', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '重试' })).toBeVisible();
    await page.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('heading', { name: '场景 #8' })).toBeVisible();

    // 8b. 409 Version conflict on confirm -> shows refresh action
    await page.goto('/scenarios/9');
    await page.getByRole('button', { name: '确认场景' }).click();
    await expect(page.getByText('场景状态已变化')).toBeVisible();
    await page.getByRole('button', { name: '刷新最新状态' }).click();
    await expect(page.getByRole('heading', { name: '场景 #9' })).toBeVisible();

    // 9. Switch project cancels in-flight scenario request and shows empty repo state
    await page.goto('/scenarios/999');
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'V44-Project-B' }).click();
    await expect(page).toHaveURL(/\/design$/);
    await expect(page.getByText('当前项目尚未接入任何 GitHub 仓库')).toBeVisible();
    await expect(page.getByText('场景 #999')).toHaveCount(0);
  });

  test('guest mode shows guidance instead of scenario workspace', async ({ page }) => {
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
    await page.goto('/scenarios');
    // 免登录演示账号已停用，按未登录处理：由应用框架统一引导登录
    await expect(page.getByText('欢迎使用 TestPilot AI')).toBeVisible();
    await expect(page.getByRole('button', { name: '登录账号' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '你想测试什么？' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '生成测试场景' })).toHaveCount(0);
  });

  test('live backend smoke test (requires E2E_USERNAME and E2E_PASSWORD)', async ({ page }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD for live backend integration');
    await page.goto('/scenarios');
    await expect(page.getByRole('heading', { name: 'AI 用例设计', exact: true })).toBeVisible();
  });
});
