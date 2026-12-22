import { expect, test, type Page } from '@playwright/test';
import { describeSubmitFailure } from '../src/api/requestErrors';
import {
  describeRepoStatus,
  emptyEditableRoot,
  parseRoots,
} from '../src/components/settings/repoConfig';
import { repository, SHA_FAILED, SHA_NEW, sync, SYNCS } from './support/knowledgeMocks';
import { ENVS, ISSUED_TOKEN, setupSettings } from './support/settingsMocks';
import { recordToasts } from './support/toasts';

/**
 * UX-6 项目设置：标签页与访客体验、仓库卡片、系统统计，以及用状态点和文字代替胶囊。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev。
 */

const main = (page: Page) => page.locator('main');
const tabs = (page: Page) => main(page).getByRole('tab');
const tab = (page: Page, name: RegExp) => main(page).getByRole('tab', { name });
const card = (page: Page, name = 'devflow/app') => page.getByRole('region', { name, exact: true });
const badges = (page: Page, list: string) =>
  page.getByRole('list', { name: list, exact: true }).locator('.ui-status-badge');
const drawerOf = (page: Page) => page.locator('.ant-drawer-open');
const modal = (page: Page, title: string) => page.locator('.ant-modal').filter({ hasText: title });
const confirm = (page: Page, name: string) =>
  page.locator('.ant-popconfirm').getByRole('button', { name, exact: true }).click();
/** 当前展开的下拉框中的选项 */
const option = (page: Page, text: string) =>
  page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: text });

const SERVER_ERROR = '服务器暂时出错，请稍后重试；仍然失败时请联系管理员。';

const HOOK = {
  configured: true,
  enabled: true,
  deliveries: [
    { event: 'group:9', status: 'sent', attempts: 1, error: null },
    { event: 'failed:7', status: 'failed', attempts: 4, error: 'ConnectTimeout' },
    { event: 'repair:7', status: 'pending', attempts: 0, error: null },
  ],
};

test.describe('UX-6 项目设置：表单转换', () => {
  test('测试根的路径、重复与必填检查，按接口格式输出', () => {
    const valid = { ...emptyEditableRoot(), root: ' tests/api ', workdir: '.', casePaths: 'tests/api/a，tests/api/b' };
    expect(parseRoots([valid])).toEqual({
      roots: [
        {
          root: 'tests/api',
          framework: 'pytest',
          workdir: '.',
          case_paths: ['tests/api/a', 'tests/api/b'],
          helper_paths: [],
          discovery: ['test_*.py'],
          reports: [{ format: 'allure', path: 'allure-results' }],
          preview_environment: null,
          cleanup: 'unknown',
        },
      ],
    });
    for (const root of ['/etc', '../x', 'a/.env', '.git/hooks', 'a//b', '']) {
      expect(parseRoots([{ ...valid, root }]), root).toHaveProperty('error');
    }
    expect(parseRoots([valid, valid])).toEqual({
      error: '第 2 个测试根：目录「tests/api」重复，每个测试根只能填写一次。',
    });
    expect(parseRoots([{ ...valid, casePaths: '' }])).toHaveProperty('error');
    expect(parseRoots([{ ...valid, casePaths: '', framework: 'unknown' }])).toHaveProperty('roots');
  });

  test('服务器出错或限流时，不说成是填写的内容有问题；服务器出错时附上请求编号', () => {
    const payload = (message: string) => ({ error: { code: 'x', message, request_id: 'req-9' } });
    const hint = '保存失败，请检查填写的内容。';
    expect(describeSubmitFailure(payload('Internal server error'), 500, hint)).toBe(
      `${SERVER_ERROR}（请求编号 req-9）`,
    );
    // 网关返回的错误页没有请求编号
    expect(describeSubmitFailure('<h1>Bad Gateway</h1>', 502, hint)).toBe(SERVER_ERROR);
    expect(describeSubmitFailure(payload('Configure APP_SECRET first'), 503, hint)).toBe(
      '服务器还没有配置加密密钥，请联系管理员。（请求编号 req-9）',
    );
    expect(describeSubmitFailure('<h1>Too Many Requests</h1>', 429, hint)).toBe('请求过于频繁，请稍后再试。');
    expect(describeSubmitFailure(payload('Invalid environment'), 422, hint)).toBe(hint);
    expect(describeSubmitFailure(payload('Duplicated'), 409, hint, [[/Duplicated/, '名称重复。']])).toBe('名称重复。');
  });

  test('访客看到的仓库说明只有现状，不提示使用看不到的按钮', () => {
    for (const status of ['waiting', 'partial', 'failed'] as const) {
      expect(describeRepoStatus(status, true)).not.toMatch(/「|请/);
      expect(describeRepoStatus(status, false)).toContain('请');
    }
    expect(describeRepoStatus('ready', false)).toBeNull();
  });
});

test.describe('UX-6 项目设置：标签页与访客', () => {
  test('访客只看到可以查看的标签页和一处登录提示，不请求需要登录的接口', async ({ page }) => {
    const { state } = await setupSettings(page, { session: 'readonly' });
    await page.goto('/settings');
    await expect(tabs(page)).toHaveText(['仓库接入 (1)', 'Flaky 治理', '系统统计']);
    await expect(tab(page, /仓库接入/)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('main h1')).toHaveText('项目设置');
    await expect(main(page).getByText('登录后可以管理测试环境、CI 凭证和通知配置。')).toBeVisible();
    await expect(main(page).getByRole('button', { name: '登录', exact: true })).toHaveCount(1);
    await expect(main(page).locator('.btn.primary')).toHaveCount(0);
    await expect(main(page).locator('.ant-alert, .pill')).toHaveCount(0);
    await expect(card(page).getByRole('button')).toHaveText(['同步记录', '技术信息']);
    expect(state.requests.filter((item) => /\/(environments|tokens|webhook)$/.test(item))).toEqual([]);
  });

  test('访客打开需要登录的标签页时显示仓库接入，登录后回到原来的标签页', async ({ page }) => {
    await setupSettings(page, { session: 'readonly' });
    await page.goto('/settings?tab=tokens');
    await expect(tab(page, /仓库接入/)).toHaveAttribute('aria-selected', 'true');
    await expect(card(page)).toBeVisible();

    await main(page).getByRole('button', { name: '登录', exact: true }).click();
    const login = modal(page, '登录 TestPilot AI');
    await expect(login.getByPlaceholder('输入密码')).toBeVisible();
    await expect(login.locator('a')).toHaveCount(0);
    await login.getByPlaceholder('输入正式账号用户名').fill('tester');
    await login.getByPlaceholder('输入密码').fill('example-password');
    await login.getByRole('button', { name: '登录', exact: true }).click();
    await expect(tab(page, /CI 凭证/)).toHaveAttribute('aria-selected', 'true');
    await expect(main(page).getByText('流水线上报')).toBeVisible();
    await expect(main(page).getByText(/^登录后可以管理/)).toHaveCount(0);
  });

  test('访客看到的空状态和未识别仓库不要求操作', async ({ page }) => {
    const waiting = repository({ status: 'waiting', commit_sha: null, synced_at: null, roots: [] });
    const { data } = await setupSettings(page, { session: 'readonly', repos: [waiting] });
    await page.goto('/settings');
    await expect(card(page).getByText('仓库还没有完成识别。', { exact: true })).toBeVisible();
    await expect(card(page).getByText('还没有识别过')).toBeVisible();
    await expect(main(page).getByText(/CI 指引|编辑 \/ 校正/)).toHaveCount(0);
    data.repos.length = 0;
    await main(page).getByRole('button', { name: '刷新' }).click();
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
    await expect(page.getByText('项目成员接入仓库后，这里会显示识别结果。')).toBeVisible();
    await expect(main(page).getByRole('button', { name: '接入仓库' })).toHaveCount(0);
  });

  test('每个标签页最多一个主按钮，没有胶囊和常驻提示框', async ({ page }) => {
    await setupSettings(page, { hook: HOOK });
    await page.goto('/settings');
    await expect(tabs(page)).toHaveText([
      '项目列表 (2)',
      '仓库接入 (1)',
      '测试环境 (2)',
      'CI 凭证 (2)',
      '通知配置',
      'Flaky 治理',
      '系统统计',
    ]);
    for (const [name, key, content, primary] of [
      [/项目列表/, '', '切换至此项目', ['新建项目']],
      [/仓库接入/, 'repositories', '只读识别就绪', ['接入仓库']],
      [/测试环境/, 'environments', '开发环境', ['新建环境']],
      [/CI 凭证/, 'tokens', '流水线上报', ['新建凭证']],
      [/通知配置/, 'webhook', '测试任务结束', ['更新 Webhook']],
      [/Flaky 治理/, 'flaky', '优惠券叠加', []],
      [/系统统计/, 'stats', 'PostgreSQL + pgvector', []],
    ] as const) {
      await tab(page, name).click();
      await expect(page).toHaveURL(key ? new RegExp(`/settings\\?tab=${key}$`) : /\/settings$/);
      await expect(main(page).getByText(content, { exact: true }).first()).toBeVisible();
      await expect(main(page).locator('.btn.primary')).toHaveText([...primary]);
      await expect(main(page).locator('.pill, .ant-alert')).toHaveCount(0);
      await expect(page.locator('main h1')).toHaveCount(1);
    }
  });
});

test.describe('UX-6 项目设置：仓库接入', () => {
  test('卡片显示状态和待处理的问题，编号、SHA 与问题代码在技术信息中', async ({ page }) => {
    const repo = repository({ status: 'partial', issues: ['dynamic_workflow'] });
    repo.roots = [repo.roots[0], { ...repo.roots[1], source: 'manual', issues: ['missing_report'] }];
    await setupSettings(page, { repos: [repo] });
    await page.goto('/settings?tab=repositories');
    await expect(card(page).locator('.ui-status-badge')).toHaveText([
      '部分识别',
      '只读识别就绪',
      '需要补充配置',
    ]);
    await expect(card(page).getByText('自动识别', { exact: true })).toBeVisible();
    await expect(card(page).getByText('人工校正', { exact: true })).toBeVisible();
    await expect(card(page).getByText('Playwright TS')).toBeVisible();
    await expect(card(page).getByText('工作流中有动态表达式，无法完整识别')).toBeVisible();
    await expect(card(page).getByText(/^没有找到主报告配置/)).toBeVisible();
    await expect(card(page).getByRole('button')).toHaveText([
      '同步记录',
      'CI 指引',
      '编辑 / 校正',
      '构建 Job 配置',
      '解绑',
      '技术信息',
    ]);
    for (const hidden of ['#101', SHA_NEW, 'dynamic_workflow', 'missing_report']) {
      await expect(card(page).getByText(hidden)).toHaveCount(0);
    }
    await card(page).getByRole('button', { name: '技术信息' }).click();
    for (const shown of ['#101', SHA_NEW, 'dynamic_workflow', 'missing_report']) {
      await expect(card(page).getByText(shown)).toBeVisible();
    }
  });

  test('接入仓库：重复时说明原因，成功后按指引签发凭证，原文只显示一次', async ({ page }) => {
    let duplicated = true;
    const { writes } = await setupSettings(page, {
      repos: [],
      reject: ({ path }) =>
        duplicated && path.endsWith('/projects/1/repositories')
          ? [409, 'Name or resource already in use']
          : undefined,
    });
    await page.goto('/settings?tab=repositories');
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
    await main(page).getByRole('button', { name: '接入仓库' }).click();
    const form = modal(page, '接入 GitHub 仓库（只读）');
    await form.getByPlaceholder('例如：123456789').fill('42');
    await form.getByPlaceholder('例如：acme/devflow-test').fill('devflow/web');
    await form.getByRole('button', { name: '确认绑定' }).click();
    await expect(form.getByRole('alert')).toContainText('这个仓库已经接入当前项目，不需要重复接入。');
    await expect(page.getByText(/already in use/)).toHaveCount(0);
    duplicated = false;
    await form.getByRole('button', { name: '确认绑定' }).click();

    const guide = modal(page, 'CI 接入与重新同步指引 · devflow/web');
    await expect(guide.locator('pre')).toContainText('aitp-ci inspect --checkout "$GITHUB_WORKSPACE" --upload 102');
    await expect(guide.locator('pre')).toContainText('${{ secrets.AITP_SYNC_TOKEN }}');
    await guide.getByRole('button', { name: '签发同步凭证' }).click();
    await modal(page, '签发同步凭证（ci:sync）').getByRole('button', { name: '生成同步凭证' }).click();
    const issued = modal(page, '请立即保存你的仓库同步凭证');
    await expect(issued.locator('textarea').first()).toHaveValue(ISSUED_TOKEN);
    await issued.getByRole('button', { name: '我已保存，关闭' }).click();
    await expect(issued).toHaveCount(0);
    expect(writes.at(-1)).toEqual({
      method: 'POST',
      path: '/api/v1/projects/1/tokens',
      body: { name: 'sync-web', scopes: ['ci:sync'], repository_id: 102, expires_in_days: 90 },
    });
    await guide.locator('.ant-modal-close').click();
    await expect(card(page, 'devflow/web').getByText('等待首次同步')).toBeVisible();
  });

  test('解绑仓库：确认后只解绑这个仓库', async ({ page }) => {
    const { writes } = await setupSettings(page, {
      repos: [repository({ id: 100, full_name: 'devflow/web' }), repository()],
    });
    await page.goto('/settings?tab=repositories');
    await card(page).getByRole('button', { name: '解绑 devflow/app' }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText('解绑仓库「devflow/app」？');
    expect(writes).toEqual([]);
    await confirm(page, '确认解绑');
    await expect(page.getByText('已解绑仓库 devflow/app')).toBeVisible();
    expect(writes).toEqual([{ method: 'DELETE', path: '/api/v1/repositories/101', body: null }]);
  });

  test('编辑 / 校正：只提交修改过的内容，路径不对时说明原因', async ({ page }) => {
    const repo = repository();
    repo.roots = [{ ...repo.roots[0], discovery: ['test_*.py'] }];
    const { writes } = await setupSettings(page, { repos: [repo] });
    await page.goto('/settings?tab=repositories');
    const open = () => card(page).getByRole('button', { name: '编辑 / 校正' }).click();
    const drawer = drawerOf(page);
    const save = () => drawer.getByRole('button', { name: '保存变更' }).click();

    await open();
    await drawer.getByLabel('目录', { exact: true }).fill('/etc');
    await save();
    await expect(drawer.getByRole('alert')).toContainText('第 1 个测试根：目录无效');
    expect(writes).toEqual([]);
    await drawer.getByLabel('目录', { exact: true }).fill('api-suite');
    await save();
    await expect(drawer).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'PATCH', path: '/api/v1/repositories/101' });
    expect(Object.keys(writes[0].body as object)).toEqual(['roots']);
    expect((writes[0].body as { roots: unknown[] }).roots[0]).toMatchObject({ root: 'api-suite', workdir: 'tests/api' });

    await open();
    await drawer.getByLabel('默认分支').fill('release');
    await expect(drawer.getByRole('alert')).toContainText('保存后需要重新识别');
    await save();
    await expect(drawer).toHaveCount(0);
    expect(writes[1].body).toEqual({ default_branch: 'release' });

    await open();
    await drawer.getByRole('button', { name: '清除人工校正' }).click();
    await expect(drawer.getByText('恢复为 CI 自动识别的结果')).toBeVisible();
    await save();
    await expect(drawer).toHaveCount(0);
    expect(writes[2].body).toEqual({ roots: [] });
  });

  test('构建 Job 配置：已有的分片与矩阵显示在折叠标题旁，保存失败时说明原因', async ({ page }) => {
    let rejected = true;
    const { writes } = await setupSettings(page, {
      jobs: [{ job: 'api-tests', root: 'tests/api', format: 'allure', shard: 2, matrix: { os: 'ubuntu' } }],
      reject: () => (rejected ? [422, 'Unknown test root'] : undefined),
    });
    await page.goto('/settings?tab=repositories');
    await card(page).getByRole('button', { name: '构建 Job 配置' }).click();
    const drawer = drawerOf(page);
    const items = drawer.getByRole('list', { name: '预期 Job' }).locator('> li');
    await expect(items).toHaveCount(1);
    await expect(items.first().getByText('分片 2 · os=ubuntu')).toBeVisible();
    await expect(drawer.locator('.ant-alert')).toHaveCount(0);
    const save = drawer.getByRole('button', { name: '保存配置' });

    await drawer.getByRole('button', { name: '+ 添加预期 Job' }).click();
    await save.click();
    await expect(drawer.getByRole('alert')).toContainText('第 2 个 Job：名称不能为空');
    await items.nth(1).getByLabel('Job 名称').fill('smoke');
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    await save.click();
    await expect(drawer.getByRole('alert')).toContainText('有测试根已不在当前仓库中');
    await expect(page.getByText(/Unknown test root/)).toHaveCount(0);
    rejected = false;
    await save.click();
    await expect(drawer).toHaveCount(0);
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/repositories/101/build-config',
        body: {
          jobs: [
            { job: 'api-tests', root: 'tests/api', format: 'allure', matrix: { os: 'ubuntu' }, shard: 2 },
            { job: 'smoke', root: 'tests/api', format: 'allure', matrix: {}, shard: 1 },
          ],
        },
      },
    ]);
  });
});

test.describe('UX-6 项目设置：抽屉', () => {
  test('构建 Job 配置使用仓库最新的测试根，仓库列表没有刷新成功也能选到', async ({ page }) => {
    let listFails = false;
    const repo = repository();
    const { data } = await setupSettings(page, {
      repos: [{ ...repo, roots: [repo.roots[0]] }],
      failGet: (path) => listFails && path.endsWith('/projects/1/repositories'),
    });
    await page.goto('/settings?tab=repositories');
    await expect(card(page).getByText('tests/api', { exact: true })).toBeVisible();
    await expect(card(page).getByText('tests/e2e', { exact: true })).toHaveCount(0);
    data.repos[0] = repo;
    listFails = true;
    await main(page).getByRole('button', { name: '刷新' }).click();
    await expect(main(page).getByRole('alert')).toContainText('仓库加载失败，请稍后重试。');

    await card(page).getByRole('button', { name: '构建 Job 配置' }).click();
    const drawer = drawerOf(page);
    await drawer.getByRole('button', { name: '+ 添加预期 Job' }).click();
    await drawer.locator('.ant-select').first().click();
    await expect(option(page, 'tests/api')).toHaveCount(1);
    await option(page, 'tests/e2e').click();
    // 测试根是 Playwright 项目，报告格式随之切换
    await expect(drawer.locator('.ant-select').nth(1)).toContainText('JSON（Playwright）');
  });

  test('用键盘移除内容后焦点留在抽屉和弹窗中，按 Esc 可以关闭', async ({ page }) => {
    const repo = repository();
    await setupSettings(page, {
      repos: [{ ...repo, roots: [repo.roots[0]] }],
      jobs: [
        { job: 'api-tests', root: 'tests/api', format: 'allure', shard: 1, matrix: {} },
        { job: 'smoke', root: 'tests/api', format: 'allure', shard: 1, matrix: {} },
      ],
    });
    await page.goto('/settings?tab=repositories');
    const drawer = drawerOf(page);
    const panel = page.locator('.ant-drawer-open .ant-drawer-content-wrapper');
    const press = async (name: string) => {
      const button = drawer.getByRole('button', { name, exact: true });
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(button).toHaveCount(0);
      await expect.poll(() => drawer.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    };
    const closeWithEsc = async () => {
      // 等入场动画结束后再关闭
      await expect(panel).not.toHaveClass(/motion/);
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
    };

    await card(page).getByRole('button', { name: '编辑 / 校正' }).click();
    await press('移除测试根 1');
    await expect(drawer.getByText('还没有测试根。')).toBeVisible();
    await closeWithEsc();

    await card(page).getByRole('button', { name: '构建 Job 配置' }).click();
    await press('移除 Job 2');
    await press('清空全部');
    await expect(drawer.getByText('还没有配置预期 Job')).toBeVisible();
    await closeWithEsc();

    await tab(page, /测试环境/).click();
    await page.getByRole('button', { name: '编辑 预发布环境' }).click();
    const form = modal(page, '编辑环境 · 预发布环境');
    const remove = form.getByRole('button', { name: '移除变量 API_KEY' });
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(remove).toHaveCount(0);
    await expect.poll(() => form.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
  });
});

test.describe('UX-6 项目设置：保存失败', () => {
  test('服务器出错时说明与填写的内容无关，并给出请求编号', async ({ page }) => {
    let failure: [number, string] = [500, 'Internal server error'];
    const { writes } = await setupSettings(page, { reject: () => failure });
    const expected = `${SERVER_ERROR}（请求编号 r）`;

    await page.goto('/settings?tab=environments');
    await main(page).getByRole('button', { name: '新建环境' }).click();
    const env = modal(page, '新建测试环境');
    await env.getByLabel('环境名称').fill('staging');
    await env.getByLabel('目标地址').fill('https://staging.example.com');
    await env.getByRole('button', { name: '保存环境' }).click();
    await expect(env.getByRole('alert')).toHaveText(expected);
    failure = [503, 'Configure APP_SECRET first'];
    await env.getByRole('button', { name: '保存环境' }).click();
    await expect(env.getByRole('alert')).toHaveText('服务器还没有配置加密密钥，请联系管理员。（请求编号 r）');

    await page.goto('/settings?tab=webhook');
    await main(page).getByRole('button', { name: '配置 Webhook' }).click();
    const hook = modal(page, '配置 Webhook 通知');
    await hook.getByLabel('Webhook 地址').fill('https://hooks.example.com/aitp');
    await hook.getByPlaceholder('输入至少 16 位的签名密钥').fill('0123456789abcdef');
    await hook.getByRole('button', { name: '保存配置' }).click();
    await expect(hook.getByRole('alert')).toHaveText('服务器还没有配置加密密钥，请联系管理员。（请求编号 r）');
    failure = [500, 'Internal server error'];
    await hook.getByRole('button', { name: '保存配置' }).click();
    await expect(hook.getByRole('alert')).toHaveText(expected);

    await page.goto('/settings?tab=repositories');
    await main(page).getByRole('button', { name: '接入仓库' }).click();
    const bind = modal(page, '接入 GitHub 仓库（只读）');
    await bind.getByPlaceholder('例如：123456789').fill('42');
    await bind.getByPlaceholder('例如：acme/devflow-test').fill('devflow/web');
    await bind.getByRole('button', { name: '确认绑定' }).click();
    await expect(bind.getByRole('alert')).toHaveText(expected);
    await bind.getByRole('button', { name: '取消' }).click();
    await expect(bind).toBeHidden();

    await card(page).getByRole('button', { name: '编辑 / 校正' }).click();
    const drawer = drawerOf(page);
    await drawer.getByLabel('仓库全名（owner/repo）').fill('devflow/renamed');
    await drawer.getByRole('button', { name: '保存变更' }).click();
    await expect(drawer.getByRole('alert')).toHaveText(expected);
    await drawer.getByRole('button', { name: '取消' }).click();
    await expect(drawer).toHaveCount(0);

    await card(page).getByRole('button', { name: '构建 Job 配置' }).click();
    await drawer.getByRole('button', { name: '保存配置' }).click();
    await expect(drawer.getByRole('alert')).toHaveText(expected);
    expect(writes).toEqual([]);
  });

  test('新建凭证时仓库没有加载成功：说明原因并可以重试，不提示去接入仓库', async ({ page }) => {
    let failing = true;
    await setupSettings(page, {
      failGet: (path) => failing && path.endsWith('/projects/1/repositories'),
    });
    await page.goto('/settings?tab=tokens');
    await main(page).getByRole('button', { name: '新建凭证' }).click();
    const form = modal(page, '新建 CI 凭证');
    await form.locator('.ant-select').first().click();
    await option(page, '(ci:report)').click();
    await option(page, '(ci:sync').click();
    await form.getByPlaceholder('例如：GitHub Actions 主分支').click();
    const repo = form.locator('.ant-select').nth(1);
    // 表单校验提示也使用 alert，这里只看仓库的加载结果
    const failure = form.locator('.ui-focus-slot').getByRole('alert');
    await expect(repo).toContainText('仓库没有加载成功');
    await expect(failure).toContainText('仓库加载失败，请稍后重试。');
    await expect(page.getByText('请先在「仓库接入」中接入仓库')).toHaveCount(0);
    failing = false;
    await form.getByRole('button', { name: '重试' }).click();
    await expect(repo).toContainText('选择目标仓库');
    await expect(failure).toHaveCount(0);
    await repo.click();
    await expect(option(page, 'devflow/app')).toBeVisible();
  });
});

test.describe('UX-6 项目设置：环境、凭证与通知', () => {
  test('修改目标地址时不带上原来的域名；其他域名不能访问时同时提示两处', async ({ page }) => {
    // 新项目自带的默认环境使用内部地址。接口会检查目标地址以外的每一个域名
    const internal = {
      ...ENVS[0],
      name: 'default',
      base_url: 'http://target:8001/s/9f2c',
      allowed_hosts: ['target'],
      variables: [],
    };
    const shared = {
      ...ENVS[1],
      base_url: 'https://dev.example.com:8443/app',
      allowed_hosts: ['api.internal', 'dev.example.com'],
    };
    const { writes } = await setupSettings(page, {
      envs: [internal, shared],
      reject: ({ body }) =>
        (body as { allowed_hosts: string[] }).allowed_hosts.some((host) => !host.includes('.com'))
          ? [422, 'Public host required']
          : undefined,
    });
    await page.goto('/settings?tab=environments');
    await page.getByRole('button', { name: '编辑 default' }).click();
    const form = modal(page, '编辑环境 · default');
    await expect(form.getByLabel(/允许访问的其他域名/)).toHaveValue('');
    await form.getByLabel('目标地址').fill('https://staging.mycorp.com');
    await form.getByRole('button', { name: '保存环境' }).click();
    await expect(form).toBeHidden();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/environments/3',
      body: { base_url: 'https://staging.mycorp.com', allowed_hosts: [] },
    });

    await page.getByRole('button', { name: '编辑 开发环境' }).click();
    const other = modal(page, '编辑环境 · 开发环境');
    await expect(other.getByLabel(/允许访问的其他域名/)).toHaveValue('api.internal');
    await other.getByRole('button', { name: '保存环境' }).click();
    await expect(other.getByRole('alert')).toContainText(
      '目标地址或允许访问的其他域名中，有域名不能从公网访问',
    );
    await other.getByLabel(/允许访问的其他域名/).fill('api.example.com');
    await other.getByRole('button', { name: '保存环境' }).click();
    await expect(other).toBeHidden();
    expect(writes[1].body).toMatchObject({ allowed_hosts: ['api.example.com'] });
  });

  test('设为默认和删除环境：请求对应选中的环境', async ({ page }) => {
    const { writes } = await setupSettings(page);
    await page.goto('/settings?tab=environments');
    const dev = page
      .getByRole('list', { name: '测试环境' })
      .getByRole('listitem')
      .filter({ hasText: '开发环境' });
    await dev.getByRole('button', { name: '设为默认' }).click();
    await expect(page.getByText('已将「开发环境」设为默认环境')).toBeVisible();
    expect(writes).toEqual([
      { method: 'PATCH', path: '/api/v1/environments/4', body: { is_default: true } },
    ]);
    await dev.getByRole('button', { name: '删除 开发环境' }).click();
    await confirm(page, '确认删除');
    await expect(page.getByText('测试环境已删除')).toBeVisible();
    expect(writes.slice(1)).toEqual([
      { method: 'DELETE', path: '/api/v1/environments/4', body: null },
    ]);
  });

  test('新建和吊销凭证：提交选中的权限和仓库，只吊销选中的凭证', async ({ page }) => {
    const { writes } = await setupSettings(page);
    await page.goto('/settings?tab=tokens');
    await main(page).getByRole('button', { name: '新建凭证' }).click();
    const form = modal(page, '新建 CI 凭证');
    await form.getByPlaceholder('例如：GitHub Actions 主分支').fill(' 同步 devflow ');
    await form.locator('.ant-select').first().click();
    await option(page, '(ci:report)').click();
    await option(page, '(ci:sync').click();
    await form.getByPlaceholder('例如：GitHub Actions 主分支').click();
    await form.locator('.ant-select').nth(1).click();
    await option(page, 'devflow/app').click();
    await form.getByRole('button', { name: '生成凭证' }).click();
    const issued = modal(page, '请立即保存你的 CI 凭证');
    await expect(issued.locator('textarea').first()).toHaveValue(ISSUED_TOKEN);
    await issued.getByRole('button', { name: '我已保存，关闭' }).click();
    await expect(issued).toHaveCount(0);
    expect(writes).toEqual([
      {
        method: 'POST',
        path: '/api/v1/projects/1/tokens',
        body: {
          name: '同步 devflow',
          scopes: ['ci:sync'],
          repository_id: 101,
          expires_in_days: 90,
        },
      },
    ]);

    await page.getByRole('button', { name: '吊销 流水线上报' }).click();
    await confirm(page, '确认吊销');
    await expect(page.getByText('CI 凭证已吊销')).toBeVisible();
    expect(writes.slice(1)).toEqual([{ method: 'DELETE', path: '/api/v1/tokens/5', body: null }]);
  });

  test('修改目标地址后必须重新填写密钥；默认环境不能删除', async ({ page }) => {
    const { writes } = await setupSettings(page);
    await page.goto('/settings?tab=environments');
    await page.getByRole('button', { name: '编辑 预发布环境' }).click();
    const form = modal(page, '编辑环境 · 预发布环境');
    await form.getByLabel('目标地址').fill('https://next.example.com');
    await expect(form.getByRole('alert')).toContainText('目标地址已修改，请重新填写密钥');
    await form.getByRole('button', { name: '保存环境' }).click();
    await expect(form.getByRole('alert')).toBeVisible();
    expect(writes).toEqual([]);
    await form.getByLabel('变量 1 的值').fill('new-value');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await form.getByRole('button', { name: '保存环境' }).click();
    await expect(form).toHaveCount(0);
    expect(writes[0]).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/environments/3',
      body: {
        base_url: 'https://next.example.com',
        variables: [{ key: 'API_KEY', value: 'new-value', secret: true }],
      },
    });
    await page.getByRole('button', { name: '删除 预发布环境' }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText('默认环境不能删除');
    await expect(page.locator('.ant-popconfirm').getByRole('button', { name: '确认删除' })).toBeDisabled();
  });

  test('凭证列表用文字说明权限和仓库，权限代码在技术信息中', async ({ page }) => {
    await setupSettings(page);
    await page.goto('/settings?tab=tokens');
    const rows = page.getByRole('list', { name: 'CI 凭证' }).getByRole('listitem');
    await expect(rows.nth(0)).toContainText('权限：上报结果、AI 修复 · 长期有效 · 还没有使用过');
    await expect(rows.nth(1)).toContainText('权限：仓库同步 · 仓库：devflow/app');
    await expect(badges(page, 'CI 凭证')).toHaveText(['已吊销']);
    await expect(rows.nth(1).getByRole('button')).toHaveCount(0);
    await expect(main(page).getByText(/ci:report/)).toHaveCount(0);
    await main(page).getByRole('button', { name: '技术信息' }).click();
    await expect(main(page).getByText('#5 · aitp_report1… · ci:report, ci:repair')).toBeVisible();
  });

  test('通知记录用文字说明事件和结果，事件编号与错误类型在技术信息中', async ({ page }) => {
    const { writes } = await setupSettings(page, { hook: HOOK });
    await page.goto('/settings?tab=webhook');
    await expect(main(page).getByText('通知投递失败不影响原始测试执行与门禁结果')).toBeVisible();
    await expect(main(page).getByText('已启用', { exact: true })).toBeVisible();
    await expect(badges(page, '最近的通知')).toHaveText(['已送达', '发送失败', '等待发送']);
    await expect(main(page).getByText(/ConnectTimeout|failed:7/)).toHaveCount(0);
    await main(page).getByRole('button', { name: '技术信息' }).click();
    await expect(main(page).getByText('failed:7 · failed · ConnectTimeout')).toBeVisible();

    await main(page).getByRole('button', { name: '删除', exact: true }).click();
    await confirm(page, '确认删除');
    await expect(page.getByRole('heading', { name: '还没有配置通知' })).toBeVisible();
    await expect(main(page).locator('.btn.primary')).toHaveText(['配置 Webhook']);
    expect(writes).toEqual([{ method: 'DELETE', path: '/api/v1/projects/1/webhook', body: null }]);
  });

  test('保存通知配置：提交填写的地址、密钥和启用状态', async ({ page }) => {
    const { writes } = await setupSettings(page);
    await page.goto('/settings?tab=webhook');
    await main(page).getByRole('button', { name: '配置 Webhook' }).click();
    const form = modal(page, '配置 Webhook 通知');
    await form.getByLabel('Webhook 地址').fill('https://hooks.example.com/aitp ');
    await form.getByPlaceholder('输入至少 16 位的签名密钥').fill('0123456789abcdef');
    await form.getByRole('switch').click();
    await form.getByRole('button', { name: '保存配置' }).click();
    await expect(form).toBeHidden();
    await expect(main(page).getByText('已停用', { exact: true })).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/projects/1/webhook',
        body: { url: 'https://hooks.example.com/aitp', secret: '0123456789abcdef', enabled: false },
      },
    ]);
  });
});

test.describe('UX-6 系统统计', () => {
  const services = (page: Page) => badges(page, '服务状态');

  test('显示服务状态、配额、用量和各仓库的同步情况', async ({ page }) => {
    await setupSettings(page, {
      repos: [repository(), repository({ id: 102, full_name: 'devflow/web' })],
      syncs: [sync(9, { status: 'failed', commit_sha: SHA_FAILED, created_at: '2026-12-21T08:00:00Z' }), ...SYNCS],
    });
    await page.goto('/settings?tab=stats');
    const panel = main(page).getByRole('tabpanel');
    await expect(services(page)).toHaveText(['正常', '正常', '正常', '正常']);
    await expect(panel.getByTestId('sandbox-id')).toHaveText('devflow-a001');
    await expect(panel.getByText('AI 剩余次数')).toBeVisible();
    await expect(panel.getByText('1 / 4', { exact: true })).toBeVisible();
    await expect(panel.getByText('12,345', { exact: true })).toBeVisible();
    await expect(panel.getByText('实时调用', { exact: true })).toBeVisible();
    await expect(panel.getByRole('link', { name: '测试报告' })).toHaveAttribute('href', '/runs/latest/report');
    await expect(panel.getByText(/arq:queue|信号量/)).toHaveCount(0);

    const rows = panel.getByRole('list', { name: '自动化资源同步' }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(badges(page, '自动化资源同步')).toHaveText(['同步失败', '同步失败']);
    await expect(rows.first()).toContainText('tests/api：最近一次同步失败');
    await expect(rows.first().getByRole('link')).toHaveAttribute('href', '/settings?tab=repositories&syncs=101');

    await panel.getByRole('button', { name: '技术信息' }).click();
    await expect(panel.getByText('arq:queue')).toBeVisible();
    await expect(panel.getByText('db=ok · redis=ok · worker=ok · target=ok')).toBeVisible();
  });

  test('手动刷新同时更新同步记录、剩余次数和 AI 模式；断网时保留登录状态和已有内容', async ({ page }) => {
    const toasts = await recordToasts(page);
    const { data } = await setupSettings(page, {
      syncs: [sync(9, { status: 'pending', received: 1 }), SYNCS[0]],
    });
    await page.goto('/settings?tab=stats');
    const panel = main(page).getByRole('tabpanel');
    await expect(badges(page, '自动化资源同步')).toHaveText(['同步中']);
    await expect(panel.getByText('实时调用', { exact: true })).toBeVisible();
    await expect(panel.getByText('20', { exact: true })).toBeVisible();

    data.syncs = [sync(9), SYNCS[0]];
    data.me = { quota: { ai_remaining: 3, runs_remaining: 5 }, llm_mode: 'cache_only' };
    data.repos.push(repository({ id: 102, full_name: 'devflow/web' }));
    await panel.getByRole('button', { name: '刷新', exact: true }).click();
    await expect(badges(page, '自动化资源同步')).toHaveText(['已发布', '已发布']);
    await expect(panel.getByText('仅使用缓存结果', { exact: true })).toBeVisible();
    await expect(panel.getByText('3', { exact: true })).toBeVisible();
    expect(await toasts()).toEqual([]);

    await page.route('**/api/v1/**', (route) => route.abort());
    await panel.getByRole('button', { name: '刷新', exact: true }).click();
    await expect(panel.getByRole('alert').first()).toHaveText(
      '有内容没有刷新成功，下面可能是较早的结果。',
    );
    await expect(badges(page, '自动化资源同步')).toHaveText(['已发布', '已发布']);
    await expect(page.locator('main h1')).toHaveText('项目设置');
    // 多个请求同时失败，只提示一次
    await expect.poll(toasts).toEqual(['网络请求失败，请检查服务连接后重试']);
  });

  test('每 10 秒自动刷新服务状态，不重复请求同步记录和账号信息；关闭后不再刷新', async ({ page }) => {
    const { state } = await setupSettings(page);
    await page.clock.install();
    await page.goto('/settings?tab=stats');
    await expect(services(page)).toHaveText(['正常', '正常', '正常', '正常']);
    await expect(badges(page, '自动化资源同步')).toHaveText(['已发布']);
    const count = (path: string) =>
      state.requests.filter((item) => item.split('?')[0].endsWith(path)).length;
    const others = () => [count('/syncs'), count('/me'), count('/projects/1/repositories')];
    const before = { health: count('/system/health'), stats: count('/system/stats'), others: others() };
    await page.clock.fastForward(10_000);
    await expect.poll(() => count('/system/health')).toBeGreaterThan(before.health);
    await expect.poll(() => count('/system/stats')).toBeGreaterThan(before.stats);
    expect(others()).toEqual(before.others);

    const auto = main(page).getByRole('switch', { name: '每 10 秒自动刷新' });
    await auto.click();
    await expect(auto).not.toBeChecked();
    const stopped = count('/system/health');
    await page.clock.fastForward(30_000);
    // 用一次手动刷新确认之前的请求都已计入
    await main(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect.poll(() => count('/syncs')).toBeGreaterThan(before.others[0]);
    await expect.poll(() => count('/system/health')).toBeGreaterThan(stopped);
    expect(count('/system/health')).toBe(stopped + 1);
  });

  test('已经不用的测试目录留下的同步记录，不影响仓库现在的状态', async ({ page }) => {
    const repo = repository();
    const legacy = { root: 'tests/legacy', created_at: '2026-12-21T08:00:00Z' };
    const { data } = await setupSettings(page, {
      repos: [{ ...repo, roots: [repo.roots[0]] }],
      syncs: [sync(10, { ...legacy, status: 'failed' }), sync(9)],
    });
    await page.goto('/settings?tab=stats');
    const row = main(page).getByRole('list', { name: '自动化资源同步' }).getByRole('listitem');
    await expect(badges(page, '自动化资源同步')).toHaveText(['已发布']);
    await expect(row).toContainText(/最近一次同步：2026\/12\/20/);
    data.syncs = [sync(10, { ...legacy, status: 'pending' })];
    await main(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(badges(page, '自动化资源同步')).toHaveText(['还没有同步过']);
    // 只取到最近一部分记录时，不能断定没有同步过
    data.syncs = Array.from({ length: 20 }, (_, index) =>
      sync(50 - index, { ...legacy, status: 'archived' }),
    );
    await main(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(badges(page, '自动化资源同步')).toHaveText(['最近没有同步']);
  });

  test('有服务异常时只标出异常的服务；取不到状态时不显示为异常', async ({ page }) => {
    const toasts = await recordToasts(page);
    const { data } = await setupSettings(page, {
      health: { db: 'ok', redis: 'ok', worker: 'error', target: 'ok' },
    });
    await page.goto('/settings?tab=stats');
    await expect(services(page)).toHaveText(['正常', '正常', '异常', '正常']);

    data.health = null;
    await main(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(main(page).getByRole('alert')).toHaveText('有内容没有刷新成功，下面可能是较早的结果。');
    await expect(services(page)).toHaveText(['正常', '正常', '异常', '正常']);
    // 页面内已经说明，不再另外弹出提示
    expect(await toasts()).toEqual([]);
    await page.reload();
    await expect(main(page).getByRole('alert')).toHaveText('有内容没有加载成功，请稍后刷新。');
    await expect(services(page)).toHaveText(['未获取到', '未获取到', '未获取到', '未获取到']);
  });

  test('访客可以查看运行情况，不显示占位的配额和 AI 模式', async ({ page }) => {
    await setupSettings(page, { session: 'readonly', repos: [], syncs: [] });
    await page.goto('/settings?tab=stats');
    await expect(services(page)).toHaveCount(4);
    await expect(main(page).getByText('排队任务')).toBeVisible();
    await expect(main(page).getByText(/剩余次数|AI 模式/)).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: '去接入仓库' })).toHaveCount(0);
    await main(page).getByRole('button', { name: '技术信息' }).click();
    await expect(main(page).getByText('arq:queue')).toBeVisible();
    await expect(main(page).getByText('AI 模式')).toHaveCount(0);
  });

  test('账号菜单的抽屉使用同样的内容，点击报告链接后关闭', async ({ page }) => {
    await setupSettings(page);
    await page.goto('/knowledge');
    await page.getByRole('button', { name: '账号菜单' }).click();
    await page.getByRole('button', { name: '服务状态与配额' }).click();
    const drawer = drawerOf(page);
    await expect(drawer.getByText('PostgreSQL + pgvector')).toBeVisible();
    await expect(drawer.getByTestId('sandbox-id')).toHaveText('devflow-a001');
    await expect(drawer.getByRole('heading', { name: '自动化资源同步' })).toHaveCount(0);
    await expect(drawer.locator('.pill, .ant-card')).toHaveCount(0);
    await drawer.getByRole('link', { name: '测试报告' }).click();
    await expect(page).toHaveURL(/\/runs\/latest\/report$/);
    await expect(drawer).toHaveCount(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`颜色使用主题变量，窄屏不撑开页面（${theme}）`, async ({ page }) => {
      const name = `devflow/${'very-long-name-'.repeat(6)}app`;
      await page.addInitScript((value) => localStorage.setItem('aitp-theme', value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await setupSettings(page, {
        repos: [repository({ full_name: name })],
        health: { db: 'error', redis: 'ok', worker: 'ok', target: 'ok' },
      });
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      for (const [key, content] of [
        ['repositories', '只读识别就绪'],
        ['environments', '开发环境'],
        ['tokens', '流水线上报'],
        ['stats', '异常'],
      ]) {
        await page.goto(`/settings?tab=${key}`);
        await expect(main(page).getByText(content, { exact: true }).first()).toBeVisible();
        expect(await fits(), key).toBe(true);
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const failed = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.color = 'var(--status-fail)';
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      await expect(services(page).first()).toHaveCSS('color', failed);
    });
  }
});
