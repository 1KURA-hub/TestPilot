import { expect, test, type Page, type Route } from '@playwright/test';
import type { components } from '../src/api/schema';
import {
  countCatalogTests,
  describeRegressionError,
  describeTaskStatus,
  hasUsableBaseline,
  isManualTask,
  parseSelectedReason,
} from '../src/components/regression/gitRegressionUtils';

/**
 * UX-4：智能回归结论前置、用例列表、历史分析与只读默认页。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev（不要开启 VITE_USE_MSW）。
 */

type Schemas = components['schemas'];
type Impact = Schemas['Impact'];
type Task = Schemas['Task'];
type Progress = Schemas['Progress'];
type Entry = Schemas['Entry'];
type Repository = Schemas['RepositoryView'];
type Selection = Schemas['Selection-Input'];

const SHA_1 = 'a1'.repeat(20);
const SHA_2 = 'b2'.repeat(20);
const SHA_3 = 'c3'.repeat(20);
const SHA_OLD = 'd4'.repeat(20);
const API = 'tests/api';
const UI = 'tests/e2e';

/* ---------- 数据构造 ---------- */

const hex = (n: number) => n.toString(16).padStart(64, '0');
const range = (count: number, from = 1) => Array.from({ length: count }, (_, i) => i + from);

function selected(n: number, reasons: string[] = ['git:backend/app/posts.py']): Impact['tests'][number] {
  return {
    test_id: hex(n),
    sid: `7-${hex(n)}`,
    path: `tests/api/test_${n}.py`,
    name: `用例 ${n}`,
    line: 5,
    instances: [hex(n)],
    reasons,
  };
}

function entry(n: number, overrides: Partial<Entry> = {}): Entry {
  return {
    sid: `7-${hex(n)}`,
    root: API,
    framework: 'pytest',
    commit_sha: SHA_3,
    pr_number: 0,
    path: `tests/api/test_${n}.py`,
    line: 5,
    kind: 'test',
    name: `用例 ${n}`,
    signature: '()',
    scope: API,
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
    source_url: `https://github.com/devflow/app/blob/${SHA_3}/tests/api/test_${n}.py#L5`,
    ...overrides,
  } as Entry;
}

function impact(overrides: Partial<Impact> = {}): Impact {
  return {
    root: API,
    framework: 'pytest',
    baseline: SHA_2,
    commit_sha: SHA_3,
    full: false,
    reasons: [],
    changes: ['backend/app/posts.py'],
    candidates: [],
    tests: range(3).map((n) => selected(n)),
    ...overrides,
  };
}

const FULL = impact({
  baseline: null,
  full: true,
  reasons: ['missing_baseline', 'missing_diff'],
  changes: [],
  tests: range(8).map((n) => selected(n, ['missing_baseline', 'missing_diff'])),
});
const NO_CHANGE = impact({ changes: [], tests: [] });

function task(id: number, overrides: Partial<Task> = {}): Task {
  return { id, status: 'passed', group_id: 70 + id, expires_at: null, selection: impact(), ...overrides };
}
const MANUAL = task(9, { selection: impact({ baseline: null, reasons: ['exact'], changes: [] }) });

function sync(sha: string, day: number, overrides: Partial<Progress> = {}): Progress {
  return {
    id: day,
    root: API,
    framework: 'pytest',
    commit_sha: sha,
    pr_number: 0,
    status: 'archived',
    received: 1,
    total: 1,
    issues: [],
    // 按本地时间构造，任何时区显示的日期都一致
    created_at: new Date(2026, 11, day, 9, 30).toISOString(),
    run_number: day,
    attempt: 1,
    ...overrides,
  };
}
const SYNCS = [sync(SHA_3, 20, { status: 'published' }), sync(SHA_2, 18), sync(SHA_1, 15), sync(SHA_OLD, 10, { status: 'failed' })];

function repository(id: number, name: string, roots: Array<[string, 'pytest' | 'playwright']>): Repository {
  return {
    id,
    project_id: 1,
    github_id: String(id),
    full_name: name,
    default_branch: 'main',
    workflow: '.github/workflows/quality.yml',
    status: 'ready',
    commit_sha: SHA_3,
    synced_at: '2026-12-20T08:00:00Z',
    workflows: [],
    issues: [],
    roots: roots.map(([root, framework]) => ({
      root,
      framework,
      workdir: root,
      case_paths: [root],
      helper_paths: [],
      discovery: [],
      reports: [],
      preview_environment: null,
      cleanup: 'fixture',
      source: 'detected',
      issues: [],
    })),
  } as Repository;
}

/* ---------- 接口模拟 ---------- */

interface MockOptions {
  readonly?: boolean;
  repos?: Repository[];
  syncs?: Progress[] | (() => Progress[] | null);
  /** 返回 string 时作为 409 的错误原因 */
  impact?: Impact | ((query: URLSearchParams) => Impact | string | Promise<Impact | string>);
  catalog?: Entry[];
  tasks?: Task[] | ((repo: number) => Task[] | null);
  submit?: { status: number; message: string };
  /** 等待对应的 Promise 完成后才返回，用于复现先后顺序 */
  gate?: { syncs?: Promise<void>; tasks?: () => Promise<void> | undefined; submit?: Promise<void> };
  /** 刷新单个任务时返回的内容 */
  refreshed?: Partial<Task>;
  catalogFails?: () => boolean;
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
const apiError = (route: Route, status: number, message: string) =>
  json(route, { error: { code: `http_${status}`, message, request_id: 'r' } }, status);

async function setupMocks(page: Page, options: MockOptions = {}) {
  const impactQueries: URLSearchParams[] = [];
  const submitted: Selection[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/api/v1/me') {
      const visitor = options.readonly ?? false;
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: 1,
        sandbox_id: null,
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 5, runs_remaining: 5 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: null }]);
    if (path === '/api/v1/projects/1/repositories') {
      return json(route, options.repos ?? [repository(101, 'devflow/app', [[API, 'pytest']])]);
    }
    const repo = Number(path.match(/\/repositories\/(\d+)\//)?.[1]);
    if (path.endsWith('/syncs')) {
      await options.gate?.syncs;
      const syncs = typeof options.syncs === 'function' ? options.syncs() : (options.syncs ?? SYNCS);
      return syncs ? json(route, syncs) : apiError(route, 500, 'Internal server error');
    }
    if (path.endsWith('/impact')) {
      impactQueries.push(url.searchParams);
      const result =
        typeof options.impact === 'function' ? await options.impact(url.searchParams) : (options.impact ?? impact());
      return typeof result === 'string' ? apiError(route, 409, result) : json(route, result);
    }
    if (path.endsWith('/knowledge')) {
      if (options.catalogFails?.()) return apiError(route, 500, 'Internal server error');
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const catalog = options.catalog ?? range(8).map((n) => entry(n));
      return json(route, { symbols: catalog.slice(offset, offset + 200), notes: [], documents: [] });
    }
    if (path.endsWith('/regressions') && request.method() === 'POST') {
      const body = request.postDataJSON() as Selection;
      submitted.push(body);
      await options.gate?.submit;
      if (options.submit) return apiError(route, options.submit.status, options.submit.message);
      return json(route, task(88, { status: 'waiting', group_id: null }), 201);
    }
    if (path.endsWith('/regressions')) {
      const waiting = options.gate?.tasks?.();
      const tasks = typeof options.tasks === 'function' ? options.tasks(repo) : (options.tasks ?? []);
      await waiting;
      return tasks ? json(route, tasks) : apiError(route, 500, 'Internal server error');
    }
    const one = path.match(/\/regressions\/(\d+)$/);
    if (one) return json(route, task(Number(one[1]), { status: 'passed', ...options.refreshed }));
    return json(route, []);
  });
  return { impactQueries, submitted };
}

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open: () => open() };
}

const conclusion = (page: Page) => page.getByTestId('git-impact-conclusion');
const submitButton = (page: Page) => page.getByRole('button', { name: /^提交回归任务/ });
const versionSelect = (page: Page, name: '基线' | '目标') => page.getByLabel(name, { exact: true });

/** 默认界面不得出现的内部字段；展开「技术信息」后才允许 */
const INTERNAL_TERMS =
  /受信|Runner|快照|租约|冻结|sha|commit|missing_|_graph|full\s*=|dependency:|git:|note:|\b[a-f0-9]{7,}\b/i;

/* ---------- 纯函数 ---------- */

test.describe('UX-4 数据推导', () => {
  test('只有找到基线并拿到变更清单的历史分析，才算有有效基线', () => {
    expect(hasUsableBaseline(task(1))).toBe(true);
    // 依赖关系过期不影响基线是否有效
    expect(hasUsableBaseline(task(1, { selection: impact({ full: true, reasons: ['stale_graph'] }) }))).toBe(true);
    expect(hasUsableBaseline(task(1, { selection: FULL }))).toBe(false);
    // 后端会返回请求的基线，同时说明没有找到它
    for (const code of ['missing_baseline', 'missing_diff']) {
      expect(hasUsableBaseline(task(1, { selection: impact({ full: true, reasons: [code] }) }))).toBe(false);
    }
    expect(hasUsableBaseline(MANUAL)).toBe(false);
    expect(isManualTask(MANUAL)).toBe(true);
  });

  test('入选原因去掉内部前缀，保留完整依赖路径', () => {
    expect(
      parseSelectedReason('dependency:OrderPage.buy → dependency:fillForm → git:tests/e2e/pages/OrderPage.ts'),
    ).toEqual({ label: '依赖了有改动的代码', detail: 'OrderPage.buy → fillForm → tests/e2e/pages/OrderPage.ts' });
    expect(parseSelectedReason('git:tests/api/test_1.py')).toEqual({
      label: '所在文件有改动',
      detail: 'tests/api/test_1.py',
    });
    // 约定带来的关联要说明来源，即使它在依赖路径的末端
    const note = { label: '团队约定关联了有改动的文件' };
    expect(parseSelectedReason('note:12 git:backend/app/posts.py')).toEqual({
      ...note,
      detail: 'backend/app/posts.py（团队约定 #12）',
    });
    expect(parseSelectedReason('dependency:createOrder → note:12 git:src/order.ts')).toEqual({
      ...note,
      detail: 'createOrder → src/order.ts（团队约定 #12）',
    });
    expect(parseSelectedReason('missing_baseline').label).toBe('缺少可用的对比版本');
    // 未收录的代码不直接显示
    expect(parseSelectedReason('brand_new_code').label).toBe('其他原因');
  });

  test('同一提交重新同步后快照编号会变，总数不重复计算', () => {
    const resynced = range(8).map((n) => entry(n, { sid: `9-${hex(n)}` }));
    expect(countCatalogTests(impact(), resynced)).toBe(8);
  });

  test('部分回归通过不写成全量通过；结果不完整按失败显示', () => {
    expect(describeTaskStatus(task(1))).toMatchObject({ label: '部分回归通过', hint: expect.stringContaining('不能代替') });
    expect(describeTaskStatus(task(1, { selection: FULL }))).toMatchObject({ label: '全量回归通过', kind: 'passed' });
    expect(describeTaskStatus(task(1, { status: 'incomplete' }))).toMatchObject({ label: '结果不完整', kind: 'failed' });
  });

  test('接口的英文原因换成可操作的说明', () => {
    const body = (message: string) => ({ error: { code: 'http_409', message, request_id: 'r' } });
    expect(describeRegressionError(body('Sync target first'), '兜底')).toContain('还没有完成同步');
    expect(describeRegressionError(body('Login required'), '兜底')).toContain('重新登录');
    expect(describeRegressionError(body('Something new'), '兜底')).toBe('兜底');
  });
});

/* ---------- 结论 ---------- */

test.describe('UX-4 结论前置', () => {
  test('精准：首屏给出数量、原因和唯一主按钮，内部字段都收起', async ({ page }) => {
    await setupMocks(page, { tasks: [task(5)] });
    await page.goto('/regression');
    await expect(conclusion(page).getByRole('heading')).toHaveText('本次建议执行 3 条测试用例（共 8 条，减少 62%）');
    await expect(conclusion(page).getByText('依据 1 个变更文件及其依赖关系选出。')).toBeVisible();
    await expect(page.locator('main .btn.primary')).toHaveText(['提交回归任务（3）']);
    await expect(page.locator('main .ant-alert')).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveText(INTERNAL_TERMS);
    // 结论在首屏内，位于用例列表和历史任务之前
    const box = await conclusion(page).boundingBox();
    expect(box!.y + box!.height).toBeLessThan(720);

    await page.getByRole('button', { name: '查看变更文件' }).click();
    await expect(conclusion(page).getByText('backend/app/posts.py')).toBeVisible();
    await expect(conclusion(page).getByText('已关联用例')).toBeVisible();

    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText(SHA_3)).toBeVisible();
    await expect(page.getByText(SHA_2)).toBeVisible();
    await expect(page.getByText(/不直接执行仓库代码/)).toBeVisible();
  });

  test('机制说明在标题旁的帮助气泡中', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/regression');
    await page.getByRole('button', { name: '查看说明' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('不直接执行仓库代码');
  });

  test('全量：不给出推断的数字，可以查看原因并选择对比版本', async ({ page }) => {
    await setupMocks(page, { impact: FULL });
    await page.goto('/regression');
    const banner = conclusion(page);
    await expect(banner.getByRole('heading')).toHaveText('本次建议执行全部 8 条用例');
    await expect(banner.locator('.ui-conclusion-metric')).toHaveText([
      '变更文件—未获取到变更记录',
      '受影响用例—按全量执行',
      '建议补测—无法判断',
    ]);
    await expect(page.locator('main')).not.toHaveText(INTERNAL_TERMS);
    await banner.getByRole('button', { name: '查看详细原因' }).click();
    await expect(banner.getByText('未找到可用于比对变更的历史版本，为避免漏测建议执行全量。')).toBeVisible();
    await banner.getByRole('button', { name: '选择对比版本' }).click();
    await expect(versionSelect(page, '基线')).toBeFocused();
    await expect(submitButton(page)).toHaveText('提交回归任务（8）');
  });

  test('没有代码变更：不能直接提交，手动补选后可以', async ({ page }) => {
    const { submitted } = await setupMocks(page, { impact: NO_CHANGE });
    await page.goto('/regression');
    await expect(conclusion(page).getByRole('heading')).toHaveText('与对比版本相比没有代码变更');
    await expect(submitButton(page)).toBeDisabled();
    await expect(page.getByRole('tab')).toHaveText(['推荐执行 0', '全部用例 8']);
    await page.getByRole('button', { name: '从全部用例中补选' }).click();
    await page.getByRole('checkbox', { name: /用例 6/ }).check();
    await expect(page.getByRole('tab').first()).toHaveText('推荐执行 1');
    await submitButton(page).click();
    await expect(page.getByText('已提交回归任务 #88，等待仓库 CI 执行')).toBeVisible();
    expect(submitted).toEqual([
      { root: API, commit_sha: SHA_3, baseline: null, exact: false, extra: [hex(6)] },
    ]);
  });

  test('当前版本没有用例时不能提交', async ({ page }) => {
    await setupMocks(page, { impact: impact({ ...FULL, tests: [] }), catalog: [] });
    await page.goto('/regression');
    await expect(conclusion(page).getByRole('heading')).toHaveText('当前版本没有可执行的测试用例');
    await expect(submitButton(page)).toBeDisabled();
  });
});

/* ---------- 用例列表 ---------- */

test.describe('UX-4 用例列表', () => {
  test('三个标签页的数量来自接口；有原因才显示「查看原因」', async ({ page }) => {
    await setupMocks(page, {
      impact: impact({
        candidates: ['backend/app/likes.py'],
        tests: [
          selected(1, ['dependency:post_client → git:backend/app/posts.py']),
          selected(2, []),
        ],
      }),
    });
    await page.goto('/regression');
    await expect(page.getByRole('tab')).toHaveText(['推荐执行 2', '建议补测 1', '全部用例 8']);
    const rows = page.getByRole('tabpanel').getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('用例 1接口测试');
    await expect(rows.nth(1).getByRole('button', { name: '查看原因' })).toHaveCount(0);
    await rows.nth(0).getByRole('button', { name: '查看原因' }).click();
    const reasons = page.getByRole('list', { name: '用例 1 的入选原因' });
    await expect(reasons).toContainText('依赖了有改动的代码post_client → backend/app/posts.py');
    await expect(reasons).toContainText('tests/api/test_1.py:5');

    await page.getByRole('tab', { name: '建议补测 1' }).click();
    await page.getByRole('button', { name: '去设计补测' }).click();
    await expect(page).toHaveURL(/\/design\?repoId=101&root=tests%2Fapi&commitSha=c3/);
    await expect(page.getByRole('textbox', { name: '你想测试什么？' })).toHaveValue(/likes\.py/);
  });

  test('全部用例：推荐的不能取消，无法执行的不能补选，可以清空补选', async ({ page }) => {
    await setupMocks(page, {
      catalog: [...range(5).map((n) => entry(n)), entry(6, { instances: [] })],
    });
    await page.goto('/regression');
    await page.getByRole('tab', { name: '全部用例 6' }).click();
    const box = (n: number) => page.getByRole('checkbox', { name: new RegExp(`用例 ${n}`) });
    await expect(box(1)).toBeChecked();
    await expect(box(1)).toBeDisabled();
    await expect(box(6)).toBeDisabled();
    await expect(page.getByText(/CI 没有识别到可执行的用例/)).toBeVisible();
    await box(4).check();
    await box(5).check();
    await expect(submitButton(page)).toHaveText('提交回归任务（5）');
    await expect(conclusion(page).getByText('另外手动补选 2 条')).toBeVisible();
    await page.getByRole('button', { name: '清空补选（2）' }).click();
    await expect(submitButton(page)).toHaveText('提交回归任务（3）');
  });

  test('同名用例显示所在文件，可以区分', async ({ page }) => {
    await setupMocks(page, {
      impact: NO_CHANGE,
      catalog: range(3).map((n) => entry(n, { name: 'test_create', path: `tests/api/test_${n}.py` })),
    });
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    const rows = page.getByRole('tabpanel').getByRole('listitem');
    await expect(rows).toHaveText([/test_1\.py:5/, /test_2\.py:5/, /test_3\.py:5/]);
  });

  test('提交后补选清空，搜索条件不会留在看不见的地方', async ({ page }) => {
    await setupMocks(page, {
      impact: impact({ tests: range(8).map((n) => selected(n)) }),
      catalog: range(12).map((n) => entry(n)),
    });
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    for (const n of [9, 10, 11]) await page.getByRole('checkbox', { name: new RegExp(`用例 ${n}\\D`) }).check();
    await page.getByRole('tab', { name: '推荐执行 11' }).click();
    const panel = page.getByRole('tabpanel');
    await panel.getByLabel('搜索用例').fill('用例 11');
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await submitButton(page).click();
    await expect(page.getByRole('tab', { name: '推荐执行 8' })).toBeVisible();
    await panel.getByLabel('搜索用例').clear();
    await expect(panel.getByRole('listitem')).toHaveCount(8);
  });

  test('用例列表加载失败时，说明还有补选的用例没有列出', async ({ page }) => {
    let fail = false;
    await setupMocks(page, { catalogFails: () => fail });
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await page.getByRole('checkbox', { name: /用例 7/ }).check();
    await page.getByRole('tab', { name: '推荐执行 4' }).click();
    fail = true;
    await page.getByRole('button', { name: '重新分析' }).click();
    await expect(page.getByText(/另有 1 条手动补选的用例暂时无法列出/)).toBeVisible();
    await expect(page.getByRole('tab', { name: '推荐执行 4' })).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: '重新加载用例列表' }).click();
    await expect(page.getByRole('tabpanel').getByText('用例 7')).toBeVisible();
  });

  test('用例很多时分批显示，并可以搜索', async ({ page }) => {
    await setupMocks(page, {
      impact: impact({ tests: range(120).map((n) => selected(n)) }),
      catalog: range(130).map((n) => entry(n)),
    });
    await page.goto('/regression');
    const rows = page.getByRole('tabpanel').getByRole('listitem');
    await expect(rows).toHaveCount(50);
    await expect(page.getByText('已显示 50 / 120 条')).toBeVisible();
    await page.getByRole('button', { name: '显示更多' }).click();
    await expect(rows).toHaveCount(100);
    await page.getByLabel('搜索用例').fill('用例 117');
    await expect(rows).toHaveCount(1);
  });
});

/* ---------- 对比版本 ---------- */

test.describe('UX-4 对比版本', () => {
  test('选项来自同步记录与历史回归，不显示提交号', async ({ page }) => {
    await setupMocks(page, {
      tasks: [task(4, { selection: impact({ commit_sha: SHA_OLD, baseline: SHA_1 }) })],
    });
    await page.goto('/regression');
    // 失败的同步不能作为版本；它的提交来自历史回归任务
    await expect(versionSelect(page, '目标').locator('option')).toHaveText([
      '最新 · 12-20',
      '12-18 09:30',
      '12-15 09:30',
      '回归任务 #4 的版本',
    ]);
    await expect(versionSelect(page, '基线').locator('option').first()).toHaveText('自动选择（12-18 09:30）');
    // 只有一个仓库和目录时不需要选择
    await expect(page.getByLabel('仓库', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('测试目录', { exact: true })).toHaveCount(0);
  });

  test('选择版本后自动分析；手动输入基线需要填写完整', async ({ page }) => {
    const { impactQueries } = await setupMocks(page, {
      impact: (query) =>
        query.get('baseline') ? impact({ ...FULL, baseline: query.get('baseline') }) : impact(),
    });
    await page.goto('/regression');
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'precise');
    await versionSelect(page, '基线').selectOption(SHA_1);
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'conservative_full');
    await expect(page.getByText(/只有自动选择的基线带有代码变更清单/)).toBeVisible();
    expect(impactQueries.at(-1)?.get('baseline')).toBe(SHA_1);

    await versionSelect(page, '基线').selectOption('custom');
    await expect(page.getByTestId('git-impact-stale')).toBeVisible();
    await expect(submitButton(page)).toHaveCount(0);
    const again = page.getByRole('button', { name: '重新分析' });
    await expect(again).toBeDisabled();
    await expect(page.getByTestId('git-impact-stale')).toHaveText(/请先填写完整的基线提交号/);
    await page.getByLabel('基线提交号').fill('abc');
    await expect(again).toBeDisabled();
    await expect(page.getByText(/请输入完整的 40 位提交号/)).toBeVisible();
    await page.getByLabel('基线提交号').fill(SHA_OLD.toUpperCase());
    await again.click();
    await expect(conclusion(page)).toBeVisible();
    expect(impactQueries.at(-1)?.get('baseline')).toBe(SHA_OLD);
  });

  test('连续切换版本时，较慢的旧结果不会覆盖新结果', async ({ page }) => {
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    await setupMocks(page, {
      impact: async (query) => {
        if (query.get('commit_sha') === SHA_2) {
          await slow;
          return impact({ commit_sha: SHA_2, tests: range(2).map((n) => selected(n)) });
        }
        return impact({ commit_sha: query.get('commit_sha')! });
      },
    });
    await page.goto('/regression');
    await expect(conclusion(page)).toBeVisible();
    await versionSelect(page, '目标').selectOption(SHA_2);
    await versionSelect(page, '目标').selectOption(SHA_1);
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    release();
    await page.waitForTimeout(300);
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    await expect(versionSelect(page, '目标')).toHaveValue(SHA_1);
  });

  test('切换目标版本会清空补选，避免提交不属于该版本的用例', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await page.getByRole('checkbox', { name: /用例 7/ }).check();
    await expect(submitButton(page)).toHaveText('提交回归任务（4）');
    await versionSelect(page, '目标').selectOption(SHA_2);
    await expect(submitButton(page)).toHaveText('提交回归任务（3）');
  });

  test('分析或加载失败时给出中文说明，可以重试', async ({ page }) => {
    let fail = true;
    await setupMocks(page, {
      syncs: () => (fail ? null : SYNCS),
      impact: () => 'Sync target first',
    });
    await page.goto('/regression');
    await expect(page.getByText('加载版本列表失败', { exact: true })).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: '重试' }).click();
    await expect(page.getByText(/目标版本还没有完成同步/)).toBeVisible();
    await expect(page.getByText('Sync target first')).toHaveCount(0);
  });

  test('版本列表加载失败后从历史版本中选择，分析失败的原因仍会显示', async ({ page }) => {
    await setupMocks(page, { syncs: () => null, tasks: [task(7)], impact: () => 'Sync target first' });
    await page.goto('/regression');
    await expect(page.getByText('加载版本列表失败', { exact: true })).toBeVisible();
    await versionSelect(page, '目标').selectOption(SHA_3);
    await expect(page.getByText(/目标版本还没有完成同步/)).toBeVisible();
    await expect(page.getByText('加载版本列表失败', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/目前只列出历史回归任务中的版本/)).toBeVisible();
  });

  test('有同步记录但都不可用时，说明真实状态', async ({ page }) => {
    let status: Progress['status'] = 'failed';
    await setupMocks(page, { syncs: () => [sync(SHA_3, 20, { status })] });
    await page.goto('/regression');
    await expect(page.getByText('这个测试目录还没有可用的版本')).toBeVisible();
    await expect(page.getByText(/最近一次同步没有成功/)).toBeVisible();
    status = 'pending';
    await page.reload();
    await expect(page.getByText(/最近一次同步还在进行中/)).toBeVisible();
  });

  test('提交被拒绝时说明原因，补选保留', async ({ page }) => {
    await setupMocks(page, { submit: { status: 422, message: 'Unknown Git identity' } });
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await page.getByRole('checkbox', { name: /用例 7/ }).check();
    await submitButton(page).click();
    await expect(page.getByText(/手动补选的用例已不在这个版本中/)).toBeVisible();
    await expect(submitButton(page)).toHaveText('提交回归任务（4）');
  });

  test('有多个仓库和目录时可以切换，历史任务随仓库更新', async ({ page }) => {
    await setupMocks(page, {
      repos: [
        repository(101, 'devflow/app', [[API, 'pytest'], [UI, 'playwright']]),
        repository(102, 'devflow/web', [[UI, 'playwright']]),
      ],
      impact: (query) => impact({ root: query.get('root')!, framework: query.get('root') === UI ? 'playwright' : 'pytest' }),
      tasks: (repo) => (repo === 101 ? [task(5)] : [task(6)]),
    });
    await page.goto('/regression?repoId=102');
    await expect(page.getByLabel('仓库', { exact: true })).toHaveValue('102');
    await expect(page.getByTestId('git-regression-task-6')).toBeVisible();
    await expect(page.getByLabel('测试目录', { exact: true })).toHaveCount(0);
    await page.getByLabel('仓库', { exact: true }).selectOption('101');
    await expect(page.getByTestId('git-regression-task-5')).toBeVisible();
    await expect(page.getByTestId('git-regression-task-6')).toHaveCount(0);
    await page.getByLabel('测试目录', { exact: true }).selectOption(UI);
    await expect(page.getByRole('tabpanel')).toContainText('UI 自动化测试');
  });
});

/* ---------- 历史任务 ---------- */

test.describe('UX-4 历史回归任务', () => {
  test('查看历史分析时使用当时保存的内容，不重新计算，也不能提交', async ({ page }) => {
    const { impactQueries } = await setupMocks(page, {
      tasks: [task(4, { selection: impact({ commit_sha: SHA_2, baseline: SHA_1, tests: [selected(2)] }) })],
    });
    await page.goto('/regression');
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    const before = impactQueries.length;
    const row = page.getByTestId('git-regression-task-4');
    await row.getByRole('button', { name: '查看当时的分析' }).click();
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 1 条');
    await expect(page.getByText('正在查看回归任务 #4 当时的分析。')).toBeVisible();
    await expect(versionSelect(page, '目标')).toHaveValue(SHA_2);
    await expect(versionSelect(page, '基线')).toHaveValue(SHA_1);
    await expect(submitButton(page)).toHaveCount(0);
    // 历史分析是固定的，全部用例中也不能补选
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await expect(page.getByRole('tabpanel').getByText('用例 6', { exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    expect(impactQueries).toHaveLength(before);

    await page.getByRole('button', { name: '查看最新版本' }).click();
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    await expect(submitButton(page)).toBeEnabled();
  });

  test('历史分析中手动补选的用例不算作受变更影响', async ({ page }) => {
    await setupMocks(page, {
      tasks: [task(4, { selection: impact({ tests: [selected(1), selected(2), selected(5, ['manual'])] }) })],
    });
    await page.goto('/regression');
    await page.getByTestId('git-regression-task-4').getByRole('button', { name: '查看当时的分析' }).click();
    await expect(conclusion(page).getByRole('heading')).toHaveText('本次建议执行 2 条测试用例（共 8 条，减少 75%）');
    await expect(conclusion(page).locator('.ui-conclusion-metric').nth(1)).toHaveText('受影响用例2另外手动补选 1 条');
    const row = page.getByTestId('git-regression-task-4');
    await row.getByRole('button', { name: '查看用例' }).click();
    await expect(row.getByText('按代码变更选取 2 条，手动补选 1 条')).toBeVisible();
    await expect(row.getByText('用例 5 · 手动补选')).toBeVisible();
  });

  test('点击后滚动到结论；版本列表较慢时，返回后也不会切回最新版本', async ({ page }) => {
    const syncs = gate();
    await setupMocks(page, {
      gate: { syncs: syncs.promise },
      tasks: [task(4, { selection: impact({ commit_sha: SHA_2, baseline: SHA_1, tests: range(60).map((n) => selected(n)) }) })],
    });
    await page.goto('/regression');
    await expect(versionSelect(page, '目标')).toBeDisabled();
    const view = page.getByTestId('git-regression-task-4').getByRole('button', { name: '查看当时的分析' });
    await view.click();
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 60 条');
    syncs.open();
    await expect(versionSelect(page, '目标')).toBeEnabled();
    await expect(versionSelect(page, '目标')).toHaveValue(SHA_2);
    await expect(page.getByText('正在查看回归任务 #4 当时的分析。')).toBeVisible();

    await page.getByRole('button', { name: '查看最新版本' }).click();
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    await page.setViewportSize({ width: 1280, height: 500 });
    await view.scrollIntoViewIfNeeded();
    await view.click();
    await expect(conclusion(page)).toBeInViewport();
  });

  test('任务的测试目录已移除时，可以回到现有目录', async ({ page }) => {
    await setupMocks(page, {
      tasks: [task(4, { selection: impact({ root: 'old/tests' }) })],
      impact: (query) => (query.get('root') === API ? impact() : 'Unknown root'),
    });
    await page.goto('/regression');
    await page.getByTestId('git-regression-task-4').getByRole('button', { name: '查看当时的分析' }).click();
    await expect(page.getByLabel('测试目录', { exact: true }).locator('option:checked')).toHaveText(
      'old/tests（已从仓库配置中移除）',
    );
    await page.getByRole('button', { name: '查看最新版本' }).click();
    await expect(page.getByLabel('测试目录', { exact: true })).toHaveCount(0);
    await expect(submitButton(page)).toHaveText('提交回归任务（3）');
  });

  test('切换仓库不会取消已经提交的请求', async ({ page }) => {
    const pending = gate();
    const failed: string[] = [];
    page.on('requestfailed', (request) => failed.push(`${request.method()} ${new URL(request.url()).pathname}`));
    const { submitted } = await setupMocks(page, {
      gate: { submit: pending.promise },
      repos: [repository(101, 'devflow/app', [[API, 'pytest']]), repository(102, 'devflow/web', [[API, 'pytest']])],
      tasks: (repo) => [task(repo)],
    });
    await page.goto('/regression');
    await submitButton(page).click();
    await expect.poll(() => submitted.length).toBe(1);
    await page.getByLabel('仓库', { exact: true }).selectOption('102');
    await expect(page.getByTestId('git-regression-task-102')).toBeVisible();
    pending.open();
    await expect(submitButton(page)).toBeEnabled();
    expect(failed.filter((item) => item.startsWith('POST'))).toEqual([]);
    // 结果属于上一个仓库，不写进当前页面，只用全局提示说明
    await expect(page.getByText('devflow/app 的回归任务 #88 已提交')).toBeVisible();
    await expect(page.getByText(/已提交回归任务/)).toHaveCount(0);
    await expect(page.getByTestId('git-regression-task-88')).toHaveCount(0);
  });

  test('提交未返回时切走再切回：不能重复提交，返回后显示结果', async ({ page }) => {
    const pending = gate();
    const { submitted } = await setupMocks(page, {
      gate: { submit: pending.promise },
      repos: [repository(101, 'devflow/app', [[API, 'pytest']]), repository(102, 'devflow/web', [[API, 'pytest']])],
      tasks: (repo) => [task(repo === 101 ? 5 : 6)],
    });
    await page.goto('/regression');
    await submitButton(page).click();
    await expect.poll(() => submitted.length).toBe(1);
    await page.getByLabel('仓库', { exact: true }).selectOption('102');
    await expect(submitButton(page)).toBeEnabled();
    await page.getByLabel('仓库', { exact: true }).selectOption('101');
    await expect(page.getByTestId('git-regression-task-5')).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
    pending.open();
    await expect(page.getByText('已提交回归任务 #88，等待仓库 CI 执行')).toBeVisible();
    await expect(page.getByTestId('git-regression-task-88')).toBeVisible();
    await expect(submitButton(page)).toBeEnabled();
    expect(submitted).toHaveLength(1);
  });

  test('离开页面后提交失败，仍会说明结果', async ({ page }) => {
    const pending = gate();
    const { submitted } = await setupMocks(page, {
      gate: { submit: pending.promise },
      submit: { status: 409, message: 'Sync target first' },
    });
    await page.goto('/regression');
    await submitButton(page).click();
    await expect.poll(() => submitted.length).toBe(1);
    await page.getByRole('button', { name: '测试用例', exact: true }).click();
    await expect(page).toHaveURL(/\/cases/);
    pending.open();
    await expect(page.getByText(/devflow\/app 的回归任务提交失败：目标版本还没有完成同步/)).toBeVisible();
  });

  test('提交期间新勾选的用例保留，不会被当作已提交', async ({ page }) => {
    const pending = gate();
    const { submitted } = await setupMocks(page, { gate: { submit: pending.promise } });
    await page.goto('/regression');
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await page.getByRole('checkbox', { name: /用例 7/ }).check();
    await submitButton(page).click();
    await expect.poll(() => submitted.length).toBe(1);
    await page.getByRole('checkbox', { name: /用例 6/ }).check();
    pending.open();
    await expect(page.getByText('已提交回归任务 #88，等待仓库 CI 执行')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /用例 7/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /用例 6/ })).toBeChecked();
    expect(submitted[0].extra).toEqual([hex(7)]);
  });

  test('较慢的任务列表不会覆盖刚提交的任务；任务执行后不再提示等待', async ({ page }) => {
    const slow = gate();
    await setupMocks(page, { gate: { tasks: () => slow.promise } });
    await page.goto('/regression');
    await submitButton(page).click();
    const row = page.getByTestId('git-regression-task-88');
    await expect(row).toBeVisible();
    slow.open();
    await expect(page.getByRole('button', { name: '刷新任务' })).toBeEnabled();
    await expect(row).toBeVisible();
    await expect(page.getByText('已提交回归任务 #88，等待仓库 CI 执行')).toBeVisible();
    await row.getByRole('button', { name: '刷新状态' }).click();
    await expect(row).toContainText('部分回归通过');
    await expect(page.getByText(/已提交回归任务 #88/)).toHaveCount(0);
  });

  test('正在查看的任务刷新后，结论随任务更新', async ({ page }) => {
    await setupMocks(page, {
      tasks: [task(4, { status: 'waiting', group_id: null })],
      refreshed: { status: 'running', selection: impact({ full: true, reasons: ['stale_graph'], tests: range(8).map((n) => selected(n)) }) },
    });
    await page.goto('/regression');
    const row = page.getByTestId('git-regression-task-4');
    await row.getByRole('button', { name: '查看当时的分析' }).click();
    await expect(conclusion(page).getByRole('heading')).toContainText('本次建议执行 3 条');
    await row.getByRole('button', { name: '刷新状态' }).click();
    await expect(row).toContainText('全量回归 · 8 条用例');
    await expect(conclusion(page).getByRole('heading')).toHaveText('本次建议执行全部 8 条用例');
    await expect(page.getByRole('tab').first()).toHaveText('推荐执行 8');
  });

  test('查看历史分析时改动版本后，可以从任务行回到这次分析', async ({ page }) => {
    await setupMocks(page, { tasks: [task(4)] });
    await page.goto('/regression');
    const row = page.getByTestId('git-regression-task-4');
    await row.getByRole('button', { name: '查看当时的分析' }).click();
    await expect(row.getByRole('button', { name: '正在查看' })).toBeDisabled();
    await versionSelect(page, '基线').selectOption('custom');
    await expect(page.getByTestId('git-impact-stale')).toBeVisible();
    await row.getByRole('button', { name: '查看当时的分析' }).click();
    await expect(page.getByText('正在查看回归任务 #4 当时的分析。')).toBeVisible();
  });

  test('任务列表首次加载失败时，不显示数量', async ({ page }) => {
    await setupMocks(page, { tasks: () => null });
    await page.goto('/regression');
    await expect(page.getByText('加载历史回归任务失败，请稍后重试。')).toBeVisible();
    await expect(page.getByRole('heading', { name: '历史回归任务', exact: true })).toBeVisible();
    await expect(page.getByText('还没有回归任务')).toHaveCount(0);
  });

  test('手动勾选的用例较多时可以全部查看；接口有数量上限时不写「全部」', async ({ page }) => {
    const many = task(40, { selection: impact({ baseline: null, reasons: ['exact'], changes: [], tests: range(80).map((n) => selected(n, ['manual'])) }) });
    await setupMocks(page, { tasks: [many, ...range(29).map((n) => task(n))] });
    await page.goto('/regression');
    await expect(page.getByRole('heading', { name: '历史回归任务（最近 30 条）' })).toBeVisible();
    await expect(page.getByRole('button', { name: '显示最近 30 条' })).toBeVisible();
    const row = page.getByTestId('git-regression-task-40');
    await row.getByRole('button', { name: '查看用例' }).click();
    await expect(row.getByText('已显示 50 / 80 条')).toBeVisible();
    await row.getByRole('button', { name: '显示更多' }).click();
    await expect(row.getByRole('list').getByRole('listitem')).toHaveCount(80);
  });

  test('手动勾选的任务没有分析可看；任务较多时先显示 5 条', async ({ page }) => {
    await setupMocks(page, { tasks: [MANUAL, ...range(6).map((n) => task(n))] });
    await page.goto('/regression');
    const manual = page.getByTestId('git-regression-task-9');
    await expect(manual).toContainText('手动勾选 · 3 条用例 · tests/api（接口测试）');
    await expect(manual.getByRole('button', { name: '查看当时的分析' })).toHaveCount(0);
    await expect(page.locator('[data-testid^=git-regression-task-]')).toHaveCount(5);
    await page.getByRole('button', { name: '显示全部 7 条' }).click();
    await expect(page.locator('[data-testid^=git-regression-task-]')).toHaveCount(7);
  });

  test('可以刷新单个任务；刷新列表失败时保留已有内容', async ({ page }) => {
    let fail = false;
    await setupMocks(page, {
      tasks: () => (fail ? null : [task(3, { status: 'waiting', group_id: null })]),
    });
    await page.goto('/regression');
    const row = page.getByTestId('git-regression-task-3');
    await expect(row).toContainText('等待执行');
    await row.getByRole('button', { name: '刷新状态' }).click();
    await expect(row).toContainText('部分回归通过');
    await expect(row.getByRole('button', { name: '刷新状态' })).toHaveCount(0);
    fail = true;
    await page.getByRole('button', { name: '刷新任务' }).click();
    await expect(page.getByText('加载历史回归任务失败，请稍后重试。')).toBeVisible();
    await expect(row).toBeVisible();
  });
});

/* ---------- 只读模式 ---------- */

test.describe('UX-4 只读模式', () => {
  test('默认打开最近一次有有效基线的分析，没有任何提交操作', async ({ page }) => {
    const { impactQueries } = await setupMocks(page, {
      readonly: true,
      impact: FULL,
      tasks: [
        MANUAL,
        task(8, { selection: FULL }),
        task(7, { selection: impact({ commit_sha: SHA_2, baseline: SHA_1, candidates: ['backend/app/likes.py'] }) }),
        task(6),
      ],
    });
    await page.goto('/regression');
    await expect(page.getByText('正在查看回归任务 #7 当时的分析。')).toBeVisible();
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'precise');
    expect(impactQueries).toHaveLength(0);
    await expect(submitButton(page)).toHaveCount(0);
    await page.getByRole('tab', { name: '建议补测 1' }).click();
    await expect(page.getByText('backend/app/likes.py').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '去设计补测' })).toHaveCount(0);
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await conclusion(page).getByRole('button', { name: '登录' }).click();
    await expect(page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' })).toBeVisible();
    await page.locator('.ant-modal-close').click();

    // 可以切换到最新版本，看到真实的全量结论
    await page.getByRole('button', { name: '查看最新版本' }).click();
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'conservative_full');
    await expect(submitButton(page)).toHaveCount(0);
  });

  test('最新版本可以精准分析时，同样没有补选和提交', async ({ page }) => {
    await setupMocks(page, { readonly: true });
    await page.goto('/regression');
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'precise');
    await expect(submitButton(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '从全部用例中补选' })).toHaveCount(0);
    await page.getByRole('tab', { name: /全部用例/ }).click();
    await expect(page.getByRole('tabpanel').getByText('用例 6', { exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
  });

  test('版本列表加载失败时说明，并可以单独重新加载', async ({ page }) => {
    let fail = true;
    await setupMocks(page, { readonly: true, syncs: () => (fail ? null : SYNCS), tasks: [task(7)] });
    await page.goto('/regression');
    await expect(page.getByText(/目前只列出历史回归任务中的版本/)).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.getByText(/目前只列出历史回归任务中的版本/)).toHaveCount(0);
    // 仍停留在历史分析
    await expect(page.getByText('正在查看回归任务 #7 当时的分析。')).toBeVisible();
  });

  test('等待历史任务时不能切换目录，避免选择被覆盖', async ({ page }) => {
    const tasks = gate();
    await setupMocks(page, {
      readonly: true,
      gate: { tasks: () => tasks.promise },
      repos: [repository(101, 'devflow/app', [[API, 'pytest'], [UI, 'playwright']])],
      tasks: [task(7)],
    });
    await page.goto('/regression');
    await expect(page.getByLabel('测试目录', { exact: true })).toBeDisabled();
    tasks.open();
    await expect(page.getByLabel('测试目录', { exact: true })).toBeEnabled();
    await expect(page.getByText('正在查看回归任务 #7 当时的分析。')).toBeVisible();
  });

  test('没有有效基线的历史时，展示真实的全量结论与原因', async ({ page }) => {
    const { impactQueries } = await setupMocks(page, {
      readonly: true,
      impact: FULL,
      tasks: [MANUAL, task(8, { selection: FULL })],
    });
    await page.goto('/regression');
    await expect(conclusion(page).getByRole('heading')).toHaveText('本次建议执行全部 8 条用例');
    await expect(conclusion(page).getByText(/原因：缺少可用的对比版本、未获取到有效代码变更记录。/)).toBeVisible();
    await expect(page.getByText(/当时的分析。/)).toHaveCount(0);
    expect(impactQueries).toHaveLength(1);
  });

  test('有效的历史分析在其他测试目录时，直接打开那个目录', async ({ page }) => {
    await setupMocks(page, {
      readonly: true,
      repos: [repository(101, 'devflow/app', [[API, 'pytest'], [UI, 'playwright']])],
      impact: FULL,
      tasks: [task(7, { selection: impact({ root: UI, framework: 'playwright' }) })],
    });
    await page.goto('/regression');
    await expect(page.getByLabel('测试目录', { exact: true })).toHaveValue(UI);
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'precise');
    await page.getByLabel('测试目录', { exact: true }).selectOption(API);
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'conservative_full');
  });
});

test('UX-4 390px 宽时页面不横向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMocks(page, {
    impact: impact({ candidates: ['backend/app/a/very/long/path/that/keeps/going/likes_and_comments_service.py'] }),
    tasks: [MANUAL, task(8, { selection: FULL }), task(7, { status: 'waiting', group_id: null })],
  });
  await page.goto('/regression');
  await expect(conclusion(page)).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  // 按钮多的行换行显示，文字不被挤成一列
  const text = await page.getByTestId('git-regression-task-8').locator('.ds-list-main').first().boundingBox();
  expect(text!.width).toBeGreaterThan(200);
  await page.getByRole('button', { name: '查看原因' }).first().click();
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.getByRole('tab', { name: '建议补测 1' }).click();
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.getByTestId('git-regression-task-7').getByRole('button', { name: '查看用例' }).click();
  await page.getByRole('button', { name: '技术信息', exact: true }).last().click();
  expect(await overflow()).toBeLessThanOrEqual(0);
});
