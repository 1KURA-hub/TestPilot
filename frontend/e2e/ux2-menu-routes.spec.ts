import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { components } from '../src/api/schema';

/**
 * UX-2：菜单分组与产品术语、旧路由重定向、靶场下线。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev（不要开启 VITE_USE_MSW）。
 */

const SHA = 'b2'.repeat(20);
const TOKEN = '00000000-0000-4000-8000-000000000901';

const MENU = [
  { group: null, items: [['工作台', '/']] },
  {
    group: '测试管理',
    items: [
      ['测试用例', '/cases'],
      ['AI 用例设计', '/design'],
      ['知识库', '/knowledge'],
    ],
  },
  {
    group: '测试执行',
    items: [
      ['测试任务', '/tasks'],
      ['智能回归', '/regression'],
    ],
  },
  { group: '质量分析', items: [['测试报告', '/runs/latest/report']] },
  { group: null, items: [['项目设置', '/settings']] },
] as const;
const MENU_ITEMS = MENU.flatMap((group) => group.items.map(([label, path]) => ({ label, path })));

/** 卡片要求主界面不得残留的旧术语 */
const RETIRED_TERMS = /RAG|增量测试设计|变更回归|Git 用例|构建报告|靶场/;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

type Schemas = components['schemas'];

const REPOSITORY = {
  id: 101,
  project_id: 1,
  github_id: '1',
  full_name: 'devflow/app',
  default_branch: 'main',
  workflow: '.github/workflows/quality.yml',
  status: 'ready',
  commit_sha: SHA,
  synced_at: '2026-12-20T08:00:00Z',
  workflows: [],
  issues: [],
  roots: [
    {
      root: 'tests/e2e',
      framework: 'playwright',
      workdir: 'tests/e2e',
      case_paths: ['tests/e2e/specs'],
      helper_paths: [],
      discovery: ['*.spec.ts'],
      reports: [],
      preview_environment: null,
      cleanup: 'tracked',
      source: 'detected',
      issues: [],
    },
  ],
};
const TEST_ENTRY = {
  sid: `7-${'1'.repeat(64)}`,
  root: 'tests/e2e',
  framework: 'playwright',
  commit_sha: SHA,
  pr_number: 0,
  path: 'tests/e2e/specs/checkout.spec.ts',
  line: 9,
  kind: 'test',
  name: '下单成功流程',
  signature: '',
  scope: 'tests/e2e',
  content_hash: '1'.repeat(64),
  dependencies: [],
  dependency_ids: [],
  unresolved: [],
  setup: [],
  resources: [],
  cleanup: [],
  cleanup_check: null,
  parameterized: false,
  fixture_scope: null,
  instances: ['1'.repeat(64)],
  collected: true,
  evidence: 'collection',
  cleanup_status: 'unknown',
  needs_review: false,
  test_id: '1'.repeat(64),
  source_url: 'https://github.com/devflow/app',
} as Schemas['Entry'];
const DOCUMENT: Schemas['Document'] = {
  id: 11,
  doc_type: 'requirement',
  title: '下单流程需求',
  source_name: '下单流程需求.md',
  status: 'ready',
  created_at: '2026-12-20T08:00:00Z',
  meta: {},
};
const IMPACT: Schemas['Impact'] = {
  root: 'tests/e2e',
  framework: 'playwright',
  baseline: 'a1'.repeat(20),
  commit_sha: SHA,
  full: false,
  reasons: [],
  changes: ['tests/e2e/pages/OrderPage.ts'],
  candidates: [],
  tests: [],
};

const SUMMARY = {
  total: 1,
  passed: 1,
  failed: 0,
  error: 0,
  skipped: 0,
  flaky: 0,
  retries: 0,
  quarantined: 0,
  quarantined_failed: 0,
  teardown_failed: 0,
  repairable: 0,
};
const GROUP = {
  id: 77,
  project_id: 1,
  repository_id: 101,
  repo: 'devflow/app',
  branch: 'main',
  commit_sha: SHA,
  external_run_id: '7701',
  attempt: 1,
  pr_number: null,
  created_at: '2026-12-20T08:00:00Z',
  finalized_at: '2026-12-20T08:01:00Z',
  status: 'passed',
  conclusion: { should_fail: false },
  reasons: [],
  missing: [],
  summary: SUMMARY,
  jobs: [],
};
const REPORT = {
  run: {
    id: 901,
    trigger: 'ci',
    status: 'passed',
    started_at: '2026-12-20T08:00:00Z',
    finished_at: '2026-12-20T08:01:00Z',
    duration_ms: 60000,
    env_snapshot: { faults: {}, spec_version: '1.0' },
  },
  ci: null,
  overview: {
    total: 0,
    passed: 0,
    healed: 0,
    failed: 0,
    skipped: 0,
    flaky: 0,
    quarantined_failed: 0,
    pass_rate: 1,
    pass_rate_after_heal: 1,
    p95_case_ms: 0,
    by_type: { api: { total: 0, failed: 0 }, ui: { total: 0, failed: 0 } },
    by_category: {
      positive: { total: 0, failed: 0 },
      boundary: { total: 0, failed: 0 },
      negative: { total: 0, failed: 0 },
      auth: { total: 0, failed: 0 },
    },
  },
  selection: null,
  analysis: { status: 'skipped', clusters: [], summary: null },
  heals: [],
  repairs: [],
  ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
  share_url: `/r/${TOKEN}`,
  results: [],
};

async function setupMocks(page: Page, options: { session?: 'user' | 'readonly' | 'none' } = {}) {
  const session = options.session ?? 'user';
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me') {
      if (session === 'none') {
        return json(route, { error: { code: 'http_401', message: 'x', request_id: 'r' } }, 401);
      }
      const visitor = session === 'readonly';
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: 1,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 0, runs_remaining: 0 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' }]);
    }
    if (path === '/api/v1/projects/1/repositories') return json(route, [REPOSITORY]);
    if (path === '/api/v1/repositories/101/syncs') {
      return json(route, [
        {
          id: 7,
          root: 'tests/e2e',
          framework: 'playwright',
          commit_sha: SHA,
          status: 'published',
          run_number: 12,
          attempt: 1,
          issues: [],
        },
      ]);
    }
    if (path === '/api/v1/repositories/101/tests') return json(route, [TEST_ENTRY]);
    if (path === '/api/v1/repositories/101/knowledge') {
      return json(route, { symbols: [TEST_ENTRY], notes: [], documents: [] });
    }
    if (path === '/api/v1/projects/1/kb/documents') return json(route, [DOCUMENT]);
    if (path === '/api/v1/repositories/101/impact') return json(route, IMPACT);
    if (path === '/api/v1/projects/1/build-groups') return json(route, [GROUP]);
    if (path === '/api/v1/build-groups/77') return json(route, GROUP);
    if (path === '/api/v1/projects/1/runs') {
      return json(route, [{ id: 901, status: 'passed', trigger: 'ci' }]);
    }
    if (path === '/api/v1/runs/901/report') return json(route, REPORT);
    if (path.startsWith('/api/v1/public/reports/')) return json(route, REPORT);
    if (/^\/api\/v1\/(scenarios|generations)\/\d+$/.test(path)) {
      return json(route, { error: { code: 'http_404', message: 'x', request_id: 'r' } }, 404);
    }
    return json(route, []);
  });
}

/** 每个页面真实内容已渲染的标志，避免只检查到空状态或加载中的画面 */
const CONTENT_READY: Record<string, (page: Page) => Locator> = {
  '/': (page) => page.getByText('devflow/app').last(),
  '/cases': (page) => page.getByText('下单成功流程'),
  '/design': (page) => page.locator('main section').last(),
  '/knowledge': (page) => page.getByRole('row', { name: /下单流程需求/ }),
  '/tasks': (page) => page.getByText('devflow/app').last(),
  '/regression': (page) => page.getByTestId('git-impact-conclusion'),
  '/runs/latest/report': (page) => page.getByText('Run #901').last(),
  '/settings': (page) => page.locator('main [role="tablist"]').first(),
};

/** 可见文字以及读屏、悬停、占位文字都不得出现旧术语 */
async function expectNoRetiredTerms(page: Page) {
  await expect(page.locator('body')).not.toHaveText(RETIRED_TERMS);
  const attributes = await page
    .locator('[aria-label], [title], [placeholder]')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) =>
        ['aria-label', 'title', 'placeholder'].map((name) => node.getAttribute(name) ?? ''),
      ),
    );
  expect(attributes.filter((text) => RETIRED_TERMS.test(text))).toEqual([]);
}

const nav = (page: Page) => page.getByRole('complementary', { name: '主导航' }).locator('nav');
const crumb = (page: Page) => page.locator('header.top .crumb');

test.describe('UX-2 菜单与术语', () => {
  test('菜单按新分组和顺序展示，不上线没有数据来源的「修复记录」', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/');
    await expect(nav(page).locator('.navtitle')).toHaveText(
      MENU.filter((group) => group.group).map((group) => group.group!),
    );
    await expect(nav(page).getByRole('button')).toHaveText(MENU_ITEMS.map((item) => item.label));
    await expect(nav(page).getByRole('button', { name: '修复记录' })).toHaveCount(0);
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`菜单、面包屑与页面标题一致，且没有旧术语（${session}）`, async ({ page }) => {
      await setupMocks(page, { session });
      await page.goto('/');
      for (const { label, path } of MENU_ITEMS) {
        await nav(page).getByRole('button', { name: label, exact: true }).click();
        await expect(page).toHaveURL(
          path === '/runs/latest/report' ? /\/runs\/901\/report$/ : new RegExp(`${path}$`),
        );
        await expect(crumb(page).locator('b')).toHaveText(label);
        await expect(nav(page).getByRole('button', { name: label, exact: true })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(page.locator('main h1')).toContainText(label);
        await expect(CONTENT_READY[path](page)).toBeVisible();
        await expectNoRetiredTerms(page);
      }
    });
  }

  // 「同步快照」标签页在 UX-5 中移到「项目设置 → 仓库接入 → 同步记录」
  test('知识库各标签页与仓库同步记录没有旧术语', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge');
    await page.getByRole('tab', { name: '业务资料', exact: true }).click();
    await expect(page.getByLabel('搜索知识库')).toBeVisible();
    await expect(page.getByRole('row', { name: /下单流程需求/ })).toBeVisible();
    await expectNoRetiredTerms(page);
    for (const [tab, content] of [
      ['接口文档', '还没有接口文档'],
      ['历史缺陷', '还没有历史缺陷'],
      ['自动化资源', '下单成功流程'],
    ]) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await expect(page.getByText(content)).toBeVisible();
      await expectNoRetiredTerms(page);
    }
    await expect(page.getByRole('tab', { name: '同步快照' })).toHaveCount(0);

    await page.goto('/settings?tab=repositories');
    await page.getByRole('button', { name: '同步记录' }).click();
    const drawer = page.locator('.ant-drawer-open');
    await expect(drawer.getByText('已发布', { exact: true })).toBeVisible();
    await expect(page.getByLabel('搜索知识库')).toHaveCount(0);
    await expectNoRetiredTerms(page);
  });

  test('命令面板按新名称搜索并跳转', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/');
    await page.getByRole('button', { name: '快速跳转' }).click();
    const palette = page.locator('.ant-modal').filter({ hasText: '快速跳转' });
    await expect(palette.locator('.listrow')).toHaveText(MENU_ITEMS.map((item) => item.label));
    await palette.getByPlaceholder('输入页面名称').fill('回归');
    await expect(palette.locator('.listrow')).toHaveText(['智能回归']);
    await palette.getByPlaceholder('输入页面名称').fill('不存在的页面');
    await expect(palette.getByText('没有匹配的页面')).toBeVisible();
    await palette.getByPlaceholder('输入页面名称').fill('用例设计');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/design$/);
    await expect(palette).toBeHidden();
  });

  test('详情页面包屑归属正确', async ({ page }) => {
    await setupMocks(page);
    for (const [path, label, detail] of [
      ['/tasks/77', '测试任务', '#77'],
      ['/design/41', 'AI 用例设计', '场景 #41'],
      ['/generations/701', 'AI 用例设计', '生成任务 #701'],
      ['/runs/901/report', '测试报告', 'Run #901'],
      // 末尾斜杠同样匹配到页面，面包屑不能误报「页面不存在」
      ['/tasks/77/', '测试任务', '#77'],
      ['/cases/', '测试用例', ''],
    ]) {
      await page.goto(path);
      await expect(crumb(page).locator('b')).toHaveText(label);
      await expect(crumb(page)).toContainText(detail);
      await expect(nav(page).getByRole('button', { name: label, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  });
});

test.describe('UX-2 旧路由', () => {
  for (const [from, to] of [
    ['/scenarios', '/design'],
    ['/scenarios/41', '/design/41'],
    [
      '/scenarios?repoId=101&root=tests%2Fe2e&change=a%2Fb.ts',
      '/design?repoId=101&root=tests%2Fe2e&change=a%2Fb.ts',
    ],
    ['/build-groups', '/tasks'],
    ['/build-groups/77', '/tasks/77'],
    ['/build-groups/77?from=mail#jobs', '/tasks/77?from=mail#jobs'],
    ['/runs', '/tasks'],
  ]) {
    test(`${from} → ${to}`, async ({ page }) => {
      await setupMocks(page);
      await page.goto('/cases');
      await page.goto(from);
      await expect(page).toHaveURL(new RegExp(`^https?://[^/]+${to.replace(/[?.]/g, '\\$&')}$`));
      await expect(page.getByText('未找到对应的页面路由')).toHaveCount(0);
      // replace 重定向：后退回到上一页，而不是再次进入旧路由
      await page.goBack();
      await expect(page).toHaveURL(/\/cases$/);
    });
  }

  test('旧任务链接打开的是同一条任务', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/build-groups/77');
    await expect(page.getByRole('heading', { name: '测试任务 · #77' })).toBeVisible();
    await page.getByRole('button', { name: '返回测试任务列表' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
  });

  test('靶场已下线：/target 显示 404，面包屑不冒充其他页面', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/target?preset=demo4');
    await expect(page.getByText('未找到对应的页面路由')).toBeVisible();
    await expect(crumb(page).locator('b')).toHaveText('页面不存在');
    await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(0);
  });

  test('未登录访客打开 /r/:token 分享链接仍然可用', async ({ page }) => {
    await setupMocks(page, { session: 'none' });
    await page.goto(`/r/${TOKEN}`);
    await expect(page.getByText('只读分享视图').first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/r/${TOKEN}$`));
    await expectNoRetiredTerms(page);
  });
});
