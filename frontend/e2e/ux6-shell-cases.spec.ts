import { expect, test, type Page, type Route } from '@playwright/test';
import type { components } from '../src/api/schema';
import {
  apiError,
  document as doc,
  entry,
  ENTRIES,
  json,
  key,
  repository,
  setupMocks,
  SHA_NEW,
  SHA_OLD,
  sid,
  type Entry,
  type MockOptions,
} from './support/knowledgeMocks';
import { recordToasts } from './support/toasts';

/**
 * UX-6：页面框架、测试用例列表，以及访客在智能回归和知识库看到的默认内容。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev。
 */

type Schemas = components['schemas'];
type Impact = Schemas['Impact'];
type Task = Schemas['Task'];
type Override = NonNullable<MockOptions['override']>;

const main = (page: Page) => page.locator('main');
const drawerOf = (page: Page) => page.locator('.ant-drawer-open');
const pills = (page: Page) => page.locator('.pill, [class*="pill-"]');
const rows = (page: Page) => page.getByRole('list', { name: '测试用例列表' }).getByRole('listitem');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const caseButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const caseCheckbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const CASES: Entry[] = [
  // test_create_order：文件移动待确认、参数化、有一处依赖无法识别
  ENTRIES[2],
  entry(5, {
    name: 'test_refund',
    kind: 'test',
    path: 'tests/api/orders/test_refund.py',
    instances: [key(905)],
    collected: true,
    evidence: 'collection',
    needs_review: true,
    cleanup_status: 'residue',
    test_id: key(305),
  }),
  // CI 还没有收集过，不能执行
  entry(6, {
    name: 'checkout flow',
    kind: 'test',
    root: 'tests/e2e',
    framework: 'playwright',
    path: 'tests/e2e/checkout.spec.ts',
    cleanup_status: 'unknown',
    test_id: key(306),
  }),
];

function impact(over: Partial<Impact> = {}): Impact {
  return {
    root: 'tests/api',
    framework: 'pytest',
    baseline: SHA_OLD,
    commit_sha: SHA_NEW,
    full: false,
    reasons: [],
    changes: ['backend/app/orders.py'],
    candidates: [],
    tests: [
      {
        test_id: key(303),
        sid: sid(7, 3),
        path: 'tests/api/orders/test_create.py',
        name: 'test_create_order',
        line: 3,
        instances: [key(901)],
        reasons: ['git:backend/app/orders.py'],
      },
    ],
    ...over,
  };
}
const NO_BASELINE = impact({ baseline: null, full: true, reasons: ['missing_baseline'], changes: [] });

const task = (id: number, selection: Impact, over: Partial<Task> = {}): Task => ({
  id,
  status: 'passed',
  group_id: null,
  expires_at: null,
  selection,
  ...over,
});

const me = (over: Partial<Schemas['Me']> = {}): Schemas['Me'] => ({
  user: { id: 1, username: 'tester', is_guest: false },
  readonly: false,
  project_id: 1,
  sandbox_id: 'devflow-a001',
  expires_at: null,
  settings: null,
  quota: { ai_remaining: 0, runs_remaining: 5 },
  llm_mode: 'live',
  ...over,
});

/** 测试用例页的接口；override 先于默认内容处理 */
function setupCases(page: Page, options: MockOptions = {}, cases: Entry[] = CASES) {
  return setupMocks(page, {
    ...options,
    entries: [...ENTRIES, ...CASES.slice(1)],
    override: async (route, path, method) => {
      if (options.override && (await options.override(route, path, method))) return true;
      if (!/\/repositories\/\d+\/tests$/.test(path)) return false;
      const { searchParams } = new URL(route.request().url());
      const query = searchParams.get('q') ?? '';
      await json(route, cases.filter((item) => item.name.includes(query)));
      return true;
    },
  });
}

/** 覆盖当前账号信息 */
const withMe =
  (respond: (route: Route) => Promise<void>): Override =>
  async (route, path) => {
    if (path !== '/api/v1/me') return false;
    await respond(route);
    return true;
  };

/** 主题变量在当前主题下的实际颜色 */
const token = (page: Page, name: string) =>
  page.evaluate((value) => {
    const probe = document.createElement('div');
    probe.style.color = `var(${value})`;
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, name);

test.describe('UX-6 测试用例列表', () => {
  test('每行最多一个主状态和一个辅助状态，其余是普通文字；技术属性在详情中', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await expect(page.getByTestId('git-official-regression-count')).toHaveText('正式回归用例数：3');

    const created = row(page, 'test_create_order');
    await expect(created.locator('.ui-status-badge')).toHaveText(['文件移动/重命名待确认']);
    await expect(created.getByText('接口测试', { exact: true })).toBeVisible();
    await expect(created.getByText('参数化 · 2 实例', { exact: true })).toBeVisible();
    await expect(created.getByText('1 处依赖无法识别', { exact: true })).toBeVisible();
    await expect(created.getByText('tests/api/orders/test_create.py:3', { exact: true })).toBeVisible();
    await expect(created.getByRole('link', { name: '查看源码' })).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/devflow\/app\//,
    );
    await expect(row(page, 'test_refund').locator('.ui-status-badge')).toHaveText([
      '文件移动/重命名待确认',
      '检测到数据残留',
    ]);
    const checkout = row(page, 'checkout flow');
    await expect(checkout.locator('.ui-status-badge')).toHaveCount(0);
    await expect(checkout.getByText('UI 自动化测试', { exact: true })).toBeVisible();

    await expect(rows(page).filter({ hasText: /收集验证|静态推断|test_id|b2b2b2b|依赖 \d/ })).toHaveCount(0);
    await expect(pills(page)).toHaveCount(0);
    await expect(page.locator('main .ant-alert')).toHaveCount(0);
    await expect(page.locator('main h1')).toHaveText(['测试用例']);
    await expect(page.locator('main .btn.primary')).toHaveText(['执行所选（0）']);

    await caseButton(page, 'test_create_order').click();
    const drawer = drawerOf(page);
    await expect(drawer.getByText(SHA_NEW)).toHaveCount(0);
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText(SHA_NEW, { exact: true })).toBeVisible();
    await expect(drawer.getByText(key(303), { exact: true })).toBeVisible();
    await expect(drawer.getByText('收集验证（collection）')).toBeVisible();
  });

  test('机制说明收进标题旁的帮助', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await expect(page.getByText(/历史版本只能查看/)).toHaveCount(0);
    await main(page).getByRole('button', { name: '查看说明' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('历史版本只能查看，不能执行');
  });

  test('只用键盘可以勾选用例、打开详情，关闭后回到原来的用例', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    const checkbox = caseCheckbox(page, 'test_create_order');
    await expect(checkbox).toBeEnabled();
    await checkbox.focus();
    await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(drawerOf(page)).toHaveCount(0);

    await page.keyboard.press('Tab');
    const name = caseButton(page, 'test_create_order');
    await expect(name).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawerOf(page).getByText('test_create_order · 测试用例')).toBeVisible();
    // 等入场动画结束后再关闭
    const panel = page.locator('.ant-drawer-open .ant-drawer-content-wrapper');
    await expect(panel).not.toHaveClass(/motion/);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(name).toBeFocused();
    await expect(checkbox).toBeChecked();
  });

  test('只能勾选当前版本中可以执行的用例，提交后说明任务编号', async ({ page }) => {
    const submitted: unknown[] = [];
    await setupCases(page, {
      override: async (route, path, method) => {
        if (method !== 'POST' || !/\/regressions$/.test(path)) return false;
        submitted.push(route.request().postDataJSON());
        await json(route, task(88, impact({ reasons: ['exact'] }), { status: 'waiting' }), 201);
        return true;
      },
    });
    await page.goto('/cases');
    await page.getByRole('button', { name: '全选当前列表' }).click();
    await expect(caseCheckbox(page, 'test_create_order')).toBeChecked();
    await expect(caseCheckbox(page, 'test_refund')).toBeChecked();
    await expect(caseCheckbox(page, 'checkout flow')).toBeDisabled();
    await expect(caseCheckbox(page, 'checkout flow')).not.toBeChecked();
    await caseCheckbox(page, 'test_refund').uncheck();
    await page.getByRole('button', { name: '执行所选（1）' }).click();
    await expect(page.getByText('已提交回归任务 #88，等待仓库 CI 执行。')).toBeVisible();
    expect(submitted).toEqual([
      { root: 'tests/api', commit_sha: SHA_NEW, exact: true, extra: [key(303)] },
    ]);
    await expect(caseCheckbox(page, 'test_create_order')).not.toBeChecked();
  });

  test('提交失败时说明是哪个目录，保留已勾选的用例，不显示接口的英文原因', async ({ page }) => {
    await setupCases(page, {
      override: async (route, path, method) => {
        if (method !== 'POST' || !/\/regressions$/.test(path)) return false;
        await apiError(route, 409, 'Sync target first');
        return true;
      },
    });
    await page.goto('/cases');
    await caseCheckbox(page, 'test_create_order').check();
    await page.getByRole('button', { name: '执行所选（1）' }).click();
    await expect(main(page).getByRole('alert')).toContainText(
      'tests/api 中的用例没有提交成功。请刷新后重新选择用例。',
    );
    await expect(caseCheckbox(page, 'test_create_order')).toBeChecked();
    await expect(page.getByText('Sync target first')).toHaveCount(0);
  });

  test('提交时服务器出错：不让用户重新选择用例，并给出请求编号', async ({ page }) => {
    const toasts = await recordToasts(page);
    await setupCases(page, {
      override: async (route, path, method) => {
        if (method !== 'POST' || !/\/regressions$/.test(path)) return false;
        await apiError(route, 500, 'Internal server error');
        return true;
      },
    });
    await page.goto('/cases');
    await caseCheckbox(page, 'test_create_order').check();
    await page.getByRole('button', { name: '执行所选（1）' }).click();
    await expect(main(page).getByRole('alert')).toHaveText(
      'tests/api 中的用例没有提交成功。服务器暂时出错，请稍后重试；仍然失败时请联系管理员。（请求编号 r）',
    );
    await expect(caseCheckbox(page, 'test_create_order')).toBeChecked();
    expect(await toasts()).toEqual([]);
  });

  test('部分用例没有收集清单：说明哪些不能勾选和怎样处理', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await expect(caseCheckbox(page, 'checkout flow')).toBeDisabled();
    await expect(caseCheckbox(page, 'checkout flow')).toHaveAccessibleDescription(
      'CI 还没有上传收集清单，暂时不能执行。',
    );
    await expect(row(page, 'checkout flow').getByText('CI 还没有上传收集清单')).toBeVisible();
    await expect(rows(page).filter({ hasText: '收集清单' })).toHaveCount(1);
    await expect(caseCheckbox(page, 'test_refund')).toBeEnabled();
    await expect(caseCheckbox(page, 'test_refund')).toHaveAccessibleDescription('');
    await expect(main(page).getByText('部分用例还没有收集清单，不能勾选。')).toBeVisible();
    await main(page).getByRole('button', { name: '怎样上传收集清单' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('--collection');
  });

  test('全部用例都没有收集清单时只说明一次', async ({ page }) => {
    const state = await setupCases(page, {}, [
      CASES[2],
      entry(8, { name: 'login flow', kind: 'test', test_id: key(308) }),
    ]);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(2);
    const reason = 'CI 还没有上传收集清单，暂时不能执行。';
    await expect(main(page).getByText(reason)).toHaveCount(1);
    for (const name of ['checkout flow', 'login flow']) {
      await expect(caseCheckbox(page, name)).toBeDisabled();
      await expect(caseCheckbox(page, name)).toHaveAccessibleDescription(reason);
    }
    await expect(page.getByRole('button', { name: '全选当前列表' })).toBeDisabled();

    // 访客没有勾选框，也不需要知道怎样处理
    state.session = 'readonly';
    await page.reload();
    await expect(rows(page)).toHaveCount(2);
    await expect(main(page).getByText(/收集清单/)).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: '怎样上传收集清单' })).toHaveCount(0);
  });

  test('历史版本说明不能执行；版本信息加载失败时仍可以勾选正在使用的版本', async ({ page }) => {
    let failing = false;
    await setupCases(page, {
      override: async (route, path) => {
        if (failing && /\/repositories\/101\/syncs$/.test(path)) {
          await apiError(route, 500, 'boom');
          return true;
        }
        const sha = new URL(route.request().url()).searchParams.get('commit_sha');
        if (sha !== SHA_OLD || !/\/repositories\/101\/tests$/.test(path)) return false;
        await json(route, [{ ...CASES[1], sid: sid(5, 5), commit_sha: SHA_OLD }]);
        return true;
      },
    });
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await page.getByLabel('历史版本追溯').selectOption(SHA_OLD);
    await expect(rows(page)).toHaveCount(1);
    await expect(caseCheckbox(page, 'test_refund')).toBeDisabled();
    await expect(caseCheckbox(page, 'test_refund')).toHaveAccessibleDescription(
      '历史版本只能查看，不能执行。',
    );

    failing = true;
    await page.reload();
    await expect(main(page).getByRole('alert')).toContainText('版本信息加载失败，暂时不能查看历史版本。');
    await expect(caseCheckbox(page, 'test_refund')).toBeEnabled();
  });

  test('加载失败时可以重试，不会误报没有仓库或没有用例', async ({ page }) => {
    const toasts = await recordToasts(page);
    let failing: RegExp | null = /\/projects\/1\/repositories$/;
    await setupCases(page, {
      override: async (route, path) => {
        if (!failing?.test(path)) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/cases');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('仓库加载失败，请稍后重试。');
    await expect(page.getByText('还没有接入仓库')).toHaveCount(0);
    failing = /\/repositories\/101\/tests$/;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(alert).toContainText('测试用例加载失败，请稍后重试。');
    await expect(page.getByText('还没有测试用例')).toHaveCount(0);
    await expect(page.getByTestId('git-official-regression-count')).toHaveCount(0);
    failing = null;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(alert).toHaveCount(0);
    // 页面内已经说明，不再另外弹出提示
    expect(await toasts()).toEqual([]);
  });

  test('搜索和版本筛选；没有结果时与没有用例区分开', async ({ page }) => {
    const state = await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await page.getByLabel('搜索测试用例').fill('不存在');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: '没有符合条件的测试用例' })).toBeVisible();
    await page.getByLabel('搜索测试用例').fill('refund');
    await page.keyboard.press('Enter');
    await expect(rows(page)).toHaveCount(1);

    // 版本用同步时间表示，不要求用户认识提交号
    const versions = page.getByLabel('历史版本追溯');
    await expect(versions.locator('option')).toHaveText([
      '最新版本',
      /^\d\d-\d\d \d\d:\d\d · 正在使用$/,
      /^\d\d-\d\d \d\d:\d\d · 历史版本$/,
    ]);
    await versions.selectOption(SHA_OLD);
    await expect
      .poll(() =>
        state.requests.some(
          (item) =>
            item.includes('/repositories/101/tests?') && item.includes(`commit_sha=${SHA_OLD}`),
        ),
      )
      .toBe(true);
  });

  test('达到单次读取上限时，不把已显示的数量当作总数', async ({ page }) => {
    const many = Array.from({ length: 100 }, (_, index) =>
      entry(1000 + index, { kind: 'test', name: `case_${index}` }),
    );
    await setupCases(page, {}, many);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(100);
    await expect(page.getByTestId('git-official-regression-count')).toHaveText(
      '正式回归用例数：至少 100',
    );
    await expect(page.getByText('最多显示 100 条，请用搜索或筛选查找其他用例。')).toBeVisible();
  });

  test('访客：可以查看用例和详情，只有一处登录提示，没有勾选和提交', async ({ page }) => {
    await setupCases(page, { session: 'readonly' });
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await expect(main(page).getByText(/只读/)).toHaveCount(1);
    await expect(main(page).getByText('当前为只读模式，登录后可以勾选用例并提交 CI 执行。')).toBeVisible();
    await expect(main(page).getByRole('button', { name: '登录', exact: true })).toHaveCount(1);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /执行所选|全选/ })).toHaveCount(0);
    await expect(page.locator('main .btn.primary')).toHaveCount(0);
    await expect(pills(page)).toHaveCount(0);
    await caseButton(page, 'test_refund').click();
    await expect(drawerOf(page).getByText('test_refund · 测试用例')).toBeVisible();
  });

  test('访客：没有用例或没有仓库时只说明现状，不要求访客操作', async ({ page }) => {
    await setupCases(page, { session: 'readonly' }, []);
    await page.goto('/cases');
    await expect(page.getByRole('heading', { name: '还没有测试用例' })).toBeVisible();
    await expect(main(page).getByText(/只读模式/)).toHaveCount(1);
    await expect(page.getByRole('button', { name: '查看同步记录' })).toHaveCount(0);

    await page.unrouteAll();
    await setupCases(page, { session: 'readonly', repos: [] });
    await page.goto('/cases');
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
    await expect(page.getByRole('button', { name: '去接入仓库' })).toHaveCount(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`390px 宽时长名称和长路径不撑开页面（${theme}）`, async ({ page }) => {
      const long = `test_${'very_long_name_'.repeat(8)}end`;
      await page.addInitScript((value) => localStorage.setItem('aitp-theme', value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await setupCases(page, { repos: [repository({ full_name: `devflow/${long}` })] }, [
        { ...CASES[1], name: long, path: `tests/api/${long}/test_refund.py` },
      ]);
      await page.goto('/cases');
      await expect(caseButton(page, long)).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await fits(page)).toBe(true);
      await expect(caseButton(page, long)).toHaveCSS('color', await token(page, '--text-primary'));
    });
  }
});

test.describe('UX-6 页面框架', () => {
  test('登录用户可以切换项目；没有仓库的项目给出下一步', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await expect(page.locator('header.top')).toHaveCSS('height', '56px');
    await page.getByRole('button', { name: '切换项目' }).click();
    const menu = page.locator('.ant-popover');
    await expect(menu.getByRole('button')).toHaveText(['DevFlow', 'Minimal', '新建项目', '项目设置']);
    await expect(menu.getByRole('button', { name: 'DevFlow' })).toHaveAttribute('aria-current', 'true');
    await menu.getByRole('button', { name: 'Minimal' }).click();
    await expect(page.locator('.workspace')).toHaveText('Minimal');
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
    await page.getByRole('button', { name: '去接入仓库' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories$/);
  });

  test('访客：项目名称只是文字，没有切换菜单', async ({ page }) => {
    await setupCases(page, { session: 'readonly' });
    await page.goto('/cases');
    const project = page.locator('.workspace');
    await expect(project).toHaveText('DevFlow');
    await expect(page.getByRole('button', { name: '切换项目' })).toHaveCount(0);
    await project.click();
    await expect(page.locator('.ant-popover')).toHaveCount(0);
  });

  test('登录失败时按原因说明；服务器出错时不说成账号或密码错误', async ({ page }) => {
    const toasts = await recordToasts(page);
    let respond: (route: Route) => Promise<void> = (route) =>
      apiError(route, 500, 'Internal server error');
    await setupCases(page, {
      session: 'readonly',
      override: async (route, path) => {
        if (path !== '/api/v1/auth/login') return false;
        await respond(route);
        return true;
      },
    });
    await page.goto('/cases');
    await page.locator('header.top').getByRole('button', { name: '登录', exact: true }).click();
    const login = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await login.getByPlaceholder('输入正式账号用户名').fill('tester');
    await login.getByPlaceholder('输入密码').fill('example-password');
    const submit = login.getByRole('button', { name: '登录', exact: true });
    const reason = login.getByRole('alert');
    const serverError = '服务器暂时出错，请稍后重试；仍然失败时请联系管理员。';

    await submit.click();
    await expect(reason).toHaveText(`${serverError}（请求编号 r）`);
    respond = (route) => apiError(route, 401, 'Invalid credentials');
    await submit.click();
    await expect(reason).toHaveText('账号或密码错误');
    respond = (route) =>
      route.fulfill({ status: 503, contentType: 'text/html', body: '<h1>Service Unavailable</h1>' });
    await submit.click();
    await expect(reason).toHaveText(serverError);
    respond = (route) =>
      apiError(route, 422, 'body.username String should have at most 100 characters');
    await submit.click();
    await expect(reason).toHaveText('用户名或密码的格式不正确，请检查后重试');
    // 原因已经显示在窗口内
    expect(await toasts()).toEqual([]);
  });

  test('退出登录：注销会话，之后没有可以修改内容的入口', async ({ page }) => {
    let signedIn = true;
    const state = await setupCases(page, {
      override: async (route, path, method) => {
        if (path === '/api/v1/auth/logout' && method === 'POST') {
          signedIn = false;
          await route.fulfill({ status: 204 });
          return true;
        }
        if (signedIn || path !== '/api/v1/me') return false;
        await apiError(route, 401, 'Login required');
        return true;
      },
    });
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await page.getByRole('button', { name: '账号菜单' }).click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page.locator('main h1')).toHaveText(['欢迎使用 TestPilot AI']);
    expect(state.requests.filter((item) => item.includes('/auth/logout'))).toEqual([
      'POST /api/v1/auth/logout',
    ]);
    await expect(page.locator('header.top').getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '账号菜单' })).toHaveCount(0);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /执行所选/ })).toHaveCount(0);
    await page.reload();
    await expect(page.locator('main h1')).toHaveText(['欢迎使用 TestPilot AI']);
  });

  test('只用键盘操作菜单：焦点进入菜单，按 Esc 后回到打开它的按钮', async ({ page }) => {
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);

    const account = page.getByRole('button', { name: '账号菜单' });
    await account.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '切换账号' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '切换账号' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    await expect(account).toBeFocused();

    // 侧栏的菜单渲染在页面末尾，打开后焦点直接进入菜单
    for (const [name, first] of [
      ['切换项目', 'DevFlow'],
      ['账号与服务', '切换账号'],
    ]) {
      const trigger = page.getByRole('button', { name, exact: true });
      await trigger.focus();
      await page.keyboard.press('Enter');
      const item = page.locator('.ant-popover').getByRole('button', { name: first, exact: true });
      await expect(item).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
    }
  });

  test('手机导航：从弹层中的链接离开后，导航一起关闭', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupCases(page, {
      override: async (route, path) => {
        if (path === '/api/v1/system/health') await json(route, { db: 'ok', redis: 'ok', worker: 'ok', target: 'ok' });
        else if (path === '/api/v1/system/stats') {
          await json(route, { queue_length: 0, ui_in_use: 0, ui_concurrency: 4, tokens_today: 0, online_guests: 0 });
        } else return false;
        return true;
      },
    });
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    await page.getByRole('button', { name: '打开导航' }).click();
    await page.getByRole('button', { name: '账号与服务' }).click();
    await page.getByRole('button', { name: '服务状态与配额' }).click();
    await page.locator('.ant-drawer-open').getByRole('link', { name: '测试报告' }).click();
    await expect(page).toHaveURL(/\/runs\//);
    await expect(page.locator('.cx-aside')).toBeHidden();
    await expect(page.locator('#frame[inert]')).toHaveCount(0);
  });

  test('手机导航：打开后焦点只在导航中移动，关闭后回到「打开导航」', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupCases(page);
    await page.goto('/cases');
    await expect(rows(page)).toHaveCount(3);
    const aside = page.locator('.cx-aside');
    const trigger = page.getByRole('button', { name: '打开导航' });
    const inPage = () =>
      page.evaluate(() => Boolean(document.activeElement?.closest('#frame')));
    await expect(aside).toBeHidden();
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(aside.getByRole('button', { name: '工作台', exact: true })).toBeFocused();
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press('Tab');
      expect(await inPage()).toBe(false);
    }
    await aside.getByRole('button', { name: '知识库', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(aside).toBeHidden();
    await expect(trigger).toBeFocused();

    // 从导航中打开的菜单先关闭，再关闭导航
    await page.keyboard.press('Enter');
    await aside.getByRole('button', { name: '切换项目' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.ant-popover').getByRole('button', { name: 'DevFlow' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(aside.getByRole('button', { name: '切换项目' })).toBeFocused();
    await expect(aside).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(aside).toBeHidden();
    await expect(trigger).toBeFocused();

    // 打开页面后导航关闭
    await page.keyboard.press('Enter');
    await aside.getByRole('button', { name: '知识库', exact: true }).click();
    await expect(page).toHaveURL(/\/knowledge$/);
    await expect(aside).toBeHidden();
    await expect(trigger).toBeFocused();

    // 导航打开时窗口变宽，页面仍然可以操作
    await page.keyboard.press('Enter');
    await expect(page.locator('#frame')).toHaveAttribute('inert', '');
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator('#frame')).not.toHaveAttribute('inert');
    await page.getByRole('button', { name: '账号菜单' }).click();
    await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
  });

  test('未登录：项目设置同样先引导登录，菜单中的登录入口清晰可见', async ({ page }) => {
    await setupMocks(page, { override: withMe((route) => apiError(route, 401, 'Login required')) });
    for (const path of ['/settings', '/settings/', '/cases']) {
      await page.goto(path);
      await expect(page.locator('main h1')).toHaveText(['欢迎使用 TestPilot AI']);
      await expect(page.locator('main [role="tablist"]')).toHaveCount(0);
    }
    // 报告是网关返回的静态页面，必须由浏览器整页打开；走前端路由时会显示工作台
    await page.route(
      (url) => url.pathname === '/aitp' && url.searchParams.get('view') === 'demo',
      (route) =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<h1>DevFlow 评测报告（静态）</h1>',
        }),
    );
    await page.getByRole('link', { name: '查看 DevFlow 只读报告' }).click();
    await expect(page.getByRole('heading', { name: 'DevFlow 评测报告（静态）' })).toBeVisible();
    await expect(page).toHaveURL(/\/aitp\?view=demo$/);
    await page.goto('/cases');
    await page.getByRole('button', { name: '切换项目' }).click();
    const login = page.locator('.ant-popover').getByRole('button');
    await expect(login).toHaveText(['登录正式账号管理多项目']);
    await expect(login).toHaveCSS('color', await token(page, '--accent-indigo-text'));
    await login.click();
    const modal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await expect(modal).toBeVisible();
    // 窗口关闭后，焦点回到打开菜单的按钮
    await expect
      .poll(() => modal.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(page.getByRole('button', { name: '切换项目' })).toBeFocused();
  });

  test('没有项目时引导创建，仍可以打开项目设置', async ({ page }) => {
    await setupMocks(page, { override: withMe((route) => json(route, me({ project_id: null }))) });
    await page.goto('/cases');
    await expect(page.locator('main h1')).toHaveText(['还没有任何项目']);
    await expect(page.getByRole('button', { name: '创建第一个项目' })).toBeVisible();
    await page.goto('/settings/');
    await expect(page.locator('main [role="tablist"]').first()).toBeVisible();
    await expect(page.getByText('还没有任何项目')).toHaveCount(0);
  });

  test('AI 只能返回缓存结果时，用通俗的说明提示', async ({ page }) => {
    await setupCases(page, {
      override: withMe((route) => json(route, me({ llm_mode: 'cache_only' }))),
    });
    await page.goto('/cases');
    await expect(
      page.getByText('AI 服务目前只能返回已缓存的结果（今日额度已用完，或服务器还没有配置 AI 服务）。'),
    ).toBeVisible();
    await expect(page.getByText(/cache_only|Token 预算|回放/)).toHaveCount(0);
  });

  test('请求过于频繁：说明原因和等待时间，不显示内部代码', async ({ page }) => {
    let reply = { message: 'cache_only', retryAfter: '5400' };
    await setupCases(page, {
      override: async (route, path) => {
        if (!/\/repositories\/101\/tests$/.test(path)) return false;
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'Retry-After': reply.retryAfter, 'X-RateLimit-Remaining': '0' },
          body: JSON.stringify({
            error: { code: 'http_429', message: reply.message, request_id: 'req-7f3a' },
          }),
        });
        return true;
      },
    });
    await page.goto('/cases');
    const notice = page.locator('.ant-notification-notice');
    await expect(notice).toContainText('AI 额度已用完');
    await expect(notice).toContainText('今天的 AI 额度已用完，请明天再试。');
    await expect(notice).not.toContainText('请求过于频繁');
    await expect(notice).toContainText('约 2 小时后可以重试。');
    await expect(notice).toContainText('请求编号 req-7f3a');
    await expect(notice).not.toContainText(/cache_only|429|配额/);
    await expect(pills(page)).toHaveCount(0);

    await expect(main(page).getByRole('alert')).toContainText('测试用例加载失败，请稍后重试。');
    reply = { message: 'Request rate exceeded', retryAfter: '3' };
    await main(page).getByRole('button', { name: '刷新' }).click();
    await expect(notice).toContainText('短时间内的操作太多，请稍等片刻再试。');
    await expect(notice).toContainText(/[1-3] 秒后可以重试。/);
    await expect(notice).toContainText('现在可以重试。');
    await expect(notice).not.toContainText('Request rate exceeded');
  });

  test('页面不存在：说明原因并可以返回工作台', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/no-such-page');
    await expect(page.locator('main h1')).toHaveText(['页面不存在']);
    await expect(page.getByText('未找到对应的页面路由')).toBeVisible();
    await page.getByRole('button', { name: '返回工作台' }).click();
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  });
});

test.describe('UX-6 访客的智能回归', () => {
  const REPOS = [repository(), repository({ id: 102, full_name: 'devflow/web' })];
  const conclusion = (page: Page) => page.getByTestId('git-impact-conclusion');

  /** 按仓库返回历史任务；重新分析时没有可用基线 */
  const history =
    (tasks: Record<number, Task[]>): Override =>
    async (route, path, method) => {
      const repo = /\/repositories\/(\d+)\/regressions$/.exec(path)?.[1];
      if (repo && method === 'GET') await json(route, tasks[Number(repo)] ?? []);
      else if (/\/impact$/.test(path)) await json(route, NO_BASELINE);
      else return false;
      return true;
    };
  const TASKS = { 101: [task(41, NO_BASELINE)], 102: [task(43, impact())] };

  test('第一个仓库没有可用的历史分析时，打开有历史分析的仓库；指定了仓库时不改变', async ({ page }) => {
    await setupMocks(page, { session: 'readonly', repos: REPOS, override: history(TASKS) });
    await page.goto('/regression');
    await expect(page.getByText('正在查看回归任务 #43 当时的分析。')).toBeVisible();
    await expect(page.getByLabel('仓库', { exact: true })).toHaveValue('102');
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'precise');
    await expect(pills(page)).toHaveCount(0);

    await page.goto('/regression?repoId=101');
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'conservative_full');
    await expect(page.getByLabel('仓库', { exact: true })).toHaveValue('101');
  });

  test('所有仓库都没有可用的历史分析时，打开第一个仓库', async ({ page }) => {
    await setupMocks(page, {
      session: 'readonly',
      repos: REPOS,
      override: history({ 101: [task(41, NO_BASELINE)] }),
    });
    await page.goto('/regression');
    await expect(conclusion(page)).toHaveAttribute('data-conclusion', 'conservative_full');
    await expect(page.getByLabel('仓库', { exact: true })).toHaveValue('101');
  });

  test('登录用户仍打开第一个仓库，不读取其他仓库的历史', async ({ page }) => {
    const state = await setupMocks(page, { repos: REPOS, override: history(TASKS) });
    await page.goto('/regression');
    await expect(conclusion(page)).toBeVisible();
    await expect(page.getByLabel('仓库', { exact: true })).toHaveValue('101');
    expect(state.requests.filter((item) => item.includes('/repositories/102/'))).toEqual([]);
  });

  test('只说明现状，不要求访客运行工作流', async ({ page }) => {
    const state = await setupMocks(page, {
      session: 'readonly',
      syncs: [],
      override: history({ 101: [task(44, NO_BASELINE, { status: 'expired' })] }),
    });
    await page.goto('/regression');
    await expect(page.getByRole('heading', { name: '这个测试目录还没有同步过代码' })).toBeVisible();
    await expect(page.getByText('仓库 CI 完成同步后，这里会显示变更分析。')).toBeVisible();
    const expired = page.getByTestId('git-regression-task-44');
    await expect(expired).toContainText('CI 没有在规定时间内返回结果。');
    await expect(page.getByText(/运行同步工作流|重新运行工作流/)).toHaveCount(0);

    state.session = 'user';
    await page.reload();
    await expect(page.getByText(/请先在仓库 CI 中运行同步工作流/)).toBeVisible();
    await expect(expired).toContainText('可以在仓库中重新运行工作流');
  });
});

test.describe('UX-6 访客的知识库', () => {
  const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

  test('没有任何资料时默认打开自动化资源，仍可以切换到业务资料', async ({ page }) => {
    const state = await setupMocks(page, { session: 'readonly', documents: [], specs: [] });
    await page.goto('/knowledge');
    await expect(tab(page, '自动化资源')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('row', { name: /^auth_client/ })).toBeVisible();

    await tab(page, '业务资料').click();
    await expect(page).toHaveURL(/\/knowledge\?tab=business$/);
    await expect(page.getByRole('heading', { name: '还没有业务资料' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: '还没有业务资料' })).toBeVisible();
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');

    // 登录用户可以上传资料，默认分类不变
    state.session = 'user';
    await page.goto('/knowledge');
    await expect(page.getByRole('heading', { name: '还没有业务资料' })).toBeVisible();
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');
  });

  test('只有接口定义时不算没有资料，默认分类不变', async ({ page }) => {
    await setupMocks(page, { session: 'readonly', documents: [] });
    await page.goto('/knowledge');
    await expect(page.getByRole('heading', { name: '还没有业务资料' })).toBeVisible();
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');
  });

  test('处理失败的资料：访客只看到结果，不提示删除后重新上传', async ({ page }) => {
    const state = await setupMocks(page, {
      session: 'readonly',
      documents: [doc(11, { title: '坏文件', status: 'failed' })],
    });
    await page.goto('/knowledge');
    const open = () => page.getByRole('button', { name: '查看「坏文件」的详情' }).click();
    await open();
    await expect(drawerOf(page).getByText('这份资料没有处理成功，不能选为参考资料。')).toBeVisible();
    await expect(drawerOf(page).getByText(/重新上传/)).toHaveCount(0);

    state.session = 'user';
    await page.reload();
    await open();
    await expect(drawerOf(page).getByText(/删除后重新上传/)).toBeVisible();
  });
});
