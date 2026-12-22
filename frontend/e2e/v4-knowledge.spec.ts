import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function symKey(path: string, kind: string, name: string): string {
  return sha256(`${path}\0${kind}\0${name}`);
}

test.describe('V4-2 Engineering Knowledge & Git Test Sync', () => {
  test('validates same-name different-signature isolation, cleanup risk, dependency jump, sensitive note rejection, pending snapshot preservation, rename review, read-only Git tests, and theme toggle', async ({
    page,
  }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD to run live V4-2 E2E');

    const suffix = Date.now().toString(36);
    const numBase = String(Date.now()).slice(-8);
    const projAName = `V42-A-${suffix}`;
    const projBName = `V42-B-${suffix}`;
    const repoAGid = `81${numBase}`;
    const repoBGid = `82${numBase}`;
    const repoAName = `acme/v42-a-${suffix}`;
    const repoBName = `acme/v42-b-${suffix}`;
    const shaA1 = 'a'.repeat(40);
    const shaA2 = 'b'.repeat(40);
    const shaA3 = 'c'.repeat(40);
    const shaB1 = 'd'.repeat(40);

    await test.step('1. 登录并初始化两个隔离项目、仓库与真实工程快照', async () => {
      await page.goto('/settings');
      await page.getByRole('button', { name: /^登录$|登录正式账号|登录账号/ }).first().click();
      const loginModal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
      await loginModal.getByPlaceholder('输入正式账号用户名').fill(USERNAME);
      await loginModal.getByPlaceholder('输入密码').fill(PASSWORD);
      await loginModal.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page.getByText('e2e_v3_tester', { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('免登录模式')).toHaveCount(0, { timeout: 15_000 });

      // Create Project A
      const projARes = await page.request.post('/api/v1/projects', {
        data: { name: projAName, from_template: false },
      });
      expect(projARes.ok()).toBeTruthy();
      const projA = await projARes.json();
      const repoARes = await page.request.post(`/api/v1/projects/${projA.project_id}/repositories`, {
        data: {
          github_id: repoAGid,
          full_name: repoAName,
          default_branch: 'main',
          workflow: '.github/workflows/api.yml',
        },
      });
      expect(repoARes.ok()).toBeTruthy();
      const repoA = await repoARes.json();
      const tokARes = await page.request.post(`/api/v1/projects/${projA.project_id}/tokens`, {
        data: { name: 'sync-a', scopes: ['ci:sync'], repository_id: repoA.id },
      });
      const tokA = (await tokARes.json()).token;

      // Inspect A
      const inspectA = await page.request.post(`/api/v1/ci/repositories/${repoA.id}/inspect`, {
        headers: { Authorization: `Bearer ${tokA}` },
        data: {
          github_id: repoAGid,
          branch: 'main',
          workflow: '.github/workflows/api.yml',
          event: 'push',
          commit_sha: shaA1,
          run_number: 1,
          attempt: 1,
          description: {
            version: 1,
            workflows: ['.github/workflows/api.yml'],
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
        },
      });
      expect(inspectA.ok()).toBeTruthy();

      // Snapshot A v1 (published -> later archived)
      const fixAHash = sha256('fix-a-v1');
      const fixAKey = symKey('tests/api/conftest.py', 'fixture', 'auth_client');
      const oldTestHash = sha256('test-order-v1');
      const snapA1 = await page.request.post(`/api/v1/ci/repositories/${repoA.id}/snapshots`, {
        headers: { Authorization: `Bearer ${tokA}` },
        data: {
          version: 1,
          github_id: repoAGid,
          workflow: '.github/workflows/api.yml',
          branch: 'main',
          commit_sha: shaA1,
          pr_number: 0,
          run_number: 1,
          attempt: 1,
          root: 'tests/api',
          framework: 'pytest',
          part: 0,
          total: 1,
          issues: [],
          items: [
            {
              path: 'tests/api/conftest.py',
              line: 10,
              kind: 'fixture',
              name: 'auth_client',
              signature: 'def auth_client(order_token: str) OrderClient',
              scope: 'tests/api',
              content_hash: fixAHash,
              dependencies: [],
              unresolved: [],
              setup: ['register_user'],
              resources: ['user_account'],
              cleanup: [],
              cleanup_check: null,
              parameterized: false,
              fixture_scope: 'function',
              instances: [],
              collected: false,
            },
            {
              path: 'tests/api/tests/test_old_order.py',
              line: 5,
              kind: 'test',
              name: 'test_create_order',
              signature: 'def test_create_order(auth_client)',
              scope: 'tests/api/tests',
              content_hash: oldTestHash,
              dependencies: [fixAKey],
              unresolved: [],
              setup: ['auth_client'],
              resources: ['order'],
              cleanup: ['delete_order'],
              cleanup_check: null,
              parameterized: false,
              fixture_scope: null,
              instances: [],
              collected: false,
            },
          ],
        },
      });
      expect(snapA1.ok()).toBeTruthy();

      // Snapshot A v2: test_create_order moved file -> triggers needs_review=true; adds cleanup_check verified on fixture
      const fixAHash2 = sha256('fix-a-v2');
      const newTestHash = sha256('test-order-v2');
      const snapA2 = await page.request.post(`/api/v1/ci/repositories/${repoA.id}/snapshots`, {
        headers: { Authorization: `Bearer ${tokA}` },
        data: {
          version: 1,
          github_id: repoAGid,
          workflow: '.github/workflows/api.yml',
          branch: 'main',
          commit_sha: shaA2,
          pr_number: 0,
          run_number: 2,
          attempt: 1,
          root: 'tests/api',
          framework: 'pytest',
          part: 0,
          total: 1,
          issues: [],
          items: [
            {
              path: 'tests/api/conftest.py',
              line: 10,
              kind: 'fixture',
              name: 'auth_client',
              signature: 'def auth_client(order_token: str) OrderClient',
              scope: 'tests/api',
              content_hash: fixAHash2,
              dependencies: [],
              unresolved: [],
              setup: ['register_user'],
              resources: ['user_account'],
              cleanup: [],
              cleanup_check: null,
              parameterized: false,
              fixture_scope: 'function',
              instances: [],
              collected: false,
            },
            {
              path: 'tests/api/tests/test_new_order.py',
              line: 8,
              kind: 'test',
              name: 'test_create_order',
              signature: 'def test_create_order(auth_client)',
              scope: 'tests/api/tests',
              content_hash: newTestHash,
              dependencies: [fixAKey],
              unresolved: ['dynamic_header'],
              setup: ['auth_client'],
              resources: ['order'],
              cleanup: ['delete_order'],
              cleanup_check: {
                commit_sha: shaA2,
                content_hash: newTestHash,
                run_number: 2,
                attempt: 1,
                artifact_sha256: sha256('clean-proof'),
                result: 'verified',
              },
              parameterized: true,
              fixture_scope: null,
              instances: [sha256('case-1'), sha256('case-2')],
              collected: true,
            },
          ],
        },
      });
      expect(snapA2.ok()).toBeTruthy();

      // Snapshot A v3: interrupted (part 0 of 2 -> pending) must NOT hide v2 published snapshot
      const snapA3 = await page.request.post(`/api/v1/ci/repositories/${repoA.id}/snapshots`, {
        headers: { Authorization: `Bearer ${tokA}` },
        data: {
          version: 1,
          github_id: repoAGid,
          workflow: '.github/workflows/api.yml',
          branch: 'main',
          commit_sha: shaA3,
          pr_number: 0,
          run_number: 3,
          attempt: 1,
          root: 'tests/api',
          framework: 'pytest',
          part: 0,
          total: 2,
          issues: ['interrupted_scan'],
          items: [],
        },
      });
      expect(snapA3.ok()).toBeTruthy();

      // Create Project B with same-name DIFFERENT-signature auth_client
      const projBRes = await page.request.post('/api/v1/projects', {
        data: { name: projBName, from_template: false },
      });
      const projB = await projBRes.json();
      const repoBRes = await page.request.post(`/api/v1/projects/${projB.project_id}/repositories`, {
        data: {
          github_id: repoBGid,
          full_name: repoBName,
          default_branch: 'main',
          workflow: '.github/workflows/api.yml',
        },
      });
      const repoB = await repoBRes.json();
      const tokBRes = await page.request.post(`/api/v1/projects/${projB.project_id}/tokens`, {
        data: { name: 'sync-b', scopes: ['ci:sync'], repository_id: repoB.id },
      });
      const tokB = (await tokBRes.json()).token;

      await page.request.post(`/api/v1/ci/repositories/${repoB.id}/inspect`, {
        headers: { Authorization: `Bearer ${tokB}` },
        data: {
          github_id: repoBGid,
          branch: 'main',
          workflow: '.github/workflows/api.yml',
          event: 'push',
          commit_sha: shaB1,
          run_number: 1,
          attempt: 1,
          description: {
            version: 1,
            workflows: ['.github/workflows/api.yml'],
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
                cleanup: 'tracked',
                source: 'detected',
                issues: [],
              },
            ],
          },
        },
      });

      await page.request.post(`/api/v1/ci/repositories/${repoB.id}/snapshots`, {
        headers: { Authorization: `Bearer ${tokB}` },
        data: {
          version: 1,
          github_id: repoBGid,
          workflow: '.github/workflows/api.yml',
          branch: 'main',
          commit_sha: shaB1,
          pr_number: 0,
          run_number: 1,
          attempt: 1,
          root: 'tests/api',
          framework: 'pytest',
          part: 0,
          total: 1,
          issues: [],
          items: [
            {
              path: 'tests/api/conftest.py',
              line: 20,
              kind: 'fixture',
              name: 'auth_client',
              signature: 'def auth_client(merchant_id: int) BillingClient',
              scope: 'tests/api',
              content_hash: sha256('fix-b'),
              dependencies: [],
              unresolved: [],
              setup: ['create_merchant'],
              resources: ['billing_token'],
              cleanup: ['delete_merchant'],
              cleanup_check: null,
              parameterized: false,
              fixture_scope: 'module',
              instances: [],
              collected: false,
            },
          ],
        },
      });

      // Select Project A before browser checks
      await page.request.post(`/api/v1/projects/${projA.project_id}/select`);
    });

    await test.step('2. 工程符号检索：中断快照不覆盖旧数据、清理未知风险、依赖跳转、敏感约定拦截与正常提交', async () => {
      await page.goto('/knowledge');
      await page.getByRole('tab', { name: '自动化资源' }).click();

      // Pending interrupted snapshot notice visible, while published snapshot still readable
      await expect(page.getByTestId('knowledge-sync-notice')).toContainText(
        /最近一次同步还没有完成，当前显示的是 .+ 同步的内容/,
        { timeout: 15_000 },
      );
      const fixtureRow = page.getByRole('row', { name: /^auth_client 测试夹具 tests\/api / });
      await expect(fixtureRow).toBeVisible();

      // Signature and cleanup risk moved from the list to the drawer
      const drawer = page.locator('.ant-drawer-open');
      await fixtureRow.getByRole('button', { name: '查看「auth_client」的详情' }).click();
      await expect(drawer.getByText('def auth_client(order_token: str) OrderClient')).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByLabel('需要处理').getByText('需确认数据清理')).toBeVisible();
      await drawer.locator('.ant-drawer-close').click();
      await expect(drawer).toHaveCount(0);

      // Search exact symbol with no vector/doc match
      const searchInput = page.getByLabel('搜索知识库');
      await searchInput.fill('auth_client');
      await searchInput.press('Enter');
      await expect(page.getByText(/^「auth_client」：共 \d+ 项$/)).toBeVisible({ timeout: 10_000 });
      await expect(fixtureRow).toBeVisible();
      await expect(page.getByText('知识库文档中也有相关内容')).toHaveCount(0);

      // Open symbol detail drawer
      await page.getByRole('button', { name: '返回全部资源' }).click();
      await page.getByRole('button', { name: '查看「test_create_order」的详情' }).click();
      await expect(drawer.getByText(/已验证无残留/)).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByText('dynamic_header')).toBeVisible();

      // Jump to dependency auth_client
      await drawer.getByRole('button', { name: '查看依赖「auth_client」' }).click();
      await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByLabel('需要处理').getByText('需确认数据清理')).toBeVisible();

      // Reject sensitive note (422) and preserve text
      const noteBox = drawer.locator('textarea');
      await noteBox.fill('my secret token abcdef');
      await drawer.getByRole('button', { name: '补充约定' }).click();
      await expect(drawer.getByRole('alert')).toContainText('请删除后再提交', { timeout: 10_000 });
      await expect(noteBox).toHaveValue('my secret token abcdef');

      // Submit valid team note
      await noteBox.fill('仅供集成测试使用，跑完需确认订单已回收');
      await drawer.getByRole('button', { name: '补充约定' }).click();
      await expect(drawer.getByText('仅供集成测试使用，跑完需确认订单已回收', { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByText(/^人工确认 · /).first()).toBeVisible();
      await drawer.locator('.ant-drawer-close').click();
      await expect(drawer).toHaveCount(0);

      // Sync history (moved to project settings) shows published, archived, pending
      await page.getByRole('button', { name: '查看同步记录' }).click();
      await expect(page).toHaveURL(/\/settings\?tab=repositories&syncs=\d+$/);
      await expect(drawer.getByText('同步中', { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByText('已发布', { exact: true })).toBeVisible();
      await expect(drawer.getByText('已归档', { exact: true })).toBeVisible();
      await drawer.getByRole('button', { name: '技术信息' }).first().click();
      await expect(drawer.getByText(shaA3)).toBeVisible();
    });

    await test.step('3. Git 测试索引（只读）：验证移动待确认、参数化实例、历史版本追溯及无编辑入口', async () => {
      await page.goto('/cases');
      await expect(page.getByRole('heading', { name: '测试用例', exact: true })).toBeVisible({ timeout: 15_000 });
      await page.locator('main').getByRole('button', { name: '查看说明' }).hover();
      await expect(page.getByRole('tooltip')).toContainText('用例来自仓库代码');
      await expect(page.getByText('test_create_order')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('文件移动/重命名待确认')).toBeVisible();
      await expect(page.getByText('参数化 · 2 实例')).toBeVisible();
      await expect(page.getByText('tests/api/tests/test_new_order.py:8')).toBeVisible();

      // Switch to archived v1 commit -> traces old path
      await page.getByLabel('历史版本追溯').selectOption(shaA1);
      await expect(page.getByText('tests/api/tests/test_old_order.py:5')).toBeVisible({ timeout: 10_000 });
    });

    await test.step('4. 切换项目验证同名 auth_client 隔离 + 浅色/暗色主题切换', async () => {
      await page.getByRole('button', { name: '切换项目' }).click();
      await page.locator('.ant-popover').getByRole('button', { name: projBName }).click();
      await expect(page.locator('.workspace').getByText(projBName)).toBeVisible({ timeout: 15_000 });

      await page.goto('/knowledge');
      await page.getByRole('tab', { name: '自动化资源' }).click();
      await page.getByRole('button', { name: '查看「auth_client」的详情' }).click({ timeout: 15_000 });
      const drawer = page.locator('.ant-drawer-open');
      await expect(drawer.getByText('def auth_client(merchant_id: int) BillingClient')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('def auth_client(order_token: str) OrderClient')).toHaveCount(0);
      await drawer.locator('.ant-drawer-close').click();
      await expect(drawer).toHaveCount(0);

      await page.getByRole('button', { name: /切换浅色主题/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.getByRole('button', { name: /切换深色主题/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });
  });
});
