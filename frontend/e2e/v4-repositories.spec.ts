import { expect, test } from '@playwright/test';

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

test.describe('V4-1 Repository Onboarding & Inspection', () => {
  test('validates pure API repo, unknown framework manual correction, multi-root API+UI repo, project isolation, ci:sync token revocation, and theme toggle', async ({
    page,
  }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD to run live V4-1 E2E');

    const suffix = Date.now().toString(36);
    const numBase = String(Date.now()).slice(-8);
    const apiProjName = `V4-API-${suffix}`;
    const fullProjName = `V4-Full-${suffix}`;
    const apiRepoName = `acme/v4-api-${suffix}`;
    const apiGithubId = `71${numBase}`;
    const fullRepoName = `acme/v4-full-${suffix}`;
    const fullGithubId = `72${numBase}`;
    let apiRepoId = 0;
    let apiSyncToken = '';
    let fullRepoId = 0;
    let fullSyncToken = '';

    await test.step('1. 登录正式账号并创建纯 API 项目与 API+UI 项目', async () => {
      await page.goto('/settings');
      await page.getByRole('button', { name: /^登录$|登录正式账号|登录账号/ }).first().click();
      const loginModal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
      await loginModal.getByPlaceholder('输入正式账号用户名').fill(USERNAME);
      await loginModal.getByPlaceholder('输入密码').fill(PASSWORD);
      await loginModal.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page.getByText('免登录模式')).toHaveCount(0, { timeout: 15_000 });

      // Create API-only project
      await page.getByRole('button', { name: '新建项目' }).first().click();
      const modalA = page.locator('.ant-modal').filter({ hasText: '新建项目' });
      await modalA.getByPlaceholder('例如：支付结算服务').fill(apiProjName);
      await modalA.getByRole('checkbox').uncheck();
      await modalA.getByRole('button', { name: '创建项目' }).click();
      await expect(page.locator('.workspace').getByText(apiProjName)).toBeVisible({ timeout: 20_000 });

      // Create API+UI project
      await page.getByRole('button', { name: '新建项目' }).first().click();
      const modalB = page.locator('.ant-modal').filter({ hasText: '新建项目' });
      await modalB.getByPlaceholder('例如：支付结算服务').fill(fullProjName);
      await modalB.getByRole('checkbox').uncheck();
      await modalB.getByRole('button', { name: '创建项目' }).click();
      await expect(page.locator('.workspace').getByText(fullProjName)).toBeVisible({ timeout: 20_000 });

      // Switch back to API-only project
      const rowA = page.locator('.listrow').filter({ hasText: apiProjName });
      await rowA.getByRole('button', { name: '切换至此项目' }).click();
      await expect(page.locator('.workspace').getByText(apiProjName)).toBeVisible({ timeout: 15_000 });
    });

    await test.step('2. 纯 API 项目：未接入 → 绑定 → 等待首次同步 → 占位符指引 → 签发 ci:sync', async () => {
      await page.getByRole('tab', { name: /仓库接入/ }).click();
      await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible({ timeout: 10_000 });

      await page.getByRole('button', { name: '接入仓库' }).click();
      const createModal = page.locator('.ant-modal').filter({ hasText: '接入 GitHub 仓库' });
      await createModal.getByPlaceholder('例如：123456789').fill(apiGithubId);
      await createModal.getByPlaceholder('例如：acme/devflow-test').fill(apiRepoName);
      await createModal.getByPlaceholder('main').fill('main');
      await createModal.getByPlaceholder('.github/workflows/quality.yml').fill('.github/workflows/api.yml');
      await createModal.getByRole('button', { name: '确认绑定' }).click();

      // Guide modal opens automatically with placeholder-only YAML
      const guideModal = page.locator('.ant-modal').filter({ hasText: 'CI 接入与重新同步指引' });
      await expect(guideModal).toBeVisible({ timeout: 10_000 });
      const yamlText = await guideModal.locator('pre').innerText();
      expect(yamlText).toContain('${{ secrets.AITP_SYNC_TOKEN }}');
      expect(yamlText).toContain('${{ vars.AITP_URL }}');
      expect(yamlText).not.toContain('aitp_');

      // Issue ci:sync token directly from guide modal
      await guideModal.getByRole('button', { name: '签发同步凭证' }).click();
      const tokenModal = page.locator('.ant-modal').filter({ hasText: '签发同步凭证（ci:sync）' });
      await expect(tokenModal).toBeVisible();
      await tokenModal.getByRole('button', { name: '生成同步凭证' }).click();

      const saveModal = page.locator('.ant-modal').filter({ hasText: '请立即保存你的仓库同步凭证' });
      await expect(saveModal).toBeVisible({ timeout: 10_000 });
      apiSyncToken = await saveModal.locator('textarea').inputValue();
      expect(apiSyncToken.startsWith('aitp_')).toBeTruthy();
      await saveModal.getByRole('button', { name: '我已保存，关闭' }).click();
      await expect(saveModal).toBeHidden();
      await expect(page.getByText(apiSyncToken)).toHaveCount(0);
      await guideModal.locator('.ant-modal-close').click();

      await expect(page.getByText('等待首次同步')).toBeVisible();
      await page.getByRole('button', { name: '技术信息' }).click();
      const idText = await page.locator('dd').filter({ hasText: /^#\d+$/ }).first().innerText();
      apiRepoId = Number(idText.slice(1));
      expect(apiRepoId).toBeGreaterThan(0);
    });

    await test.step('3. 上报纯 pytest 识别结果 → 已可用；再验证未识别框架与人工校正', async () => {
      const sha1 = '1'.repeat(40);
      const inspectResp = await page.request.post(`/api/v1/ci/repositories/${apiRepoId}/inspect`, {
        headers: { Authorization: `Bearer ${apiSyncToken}` },
        data: {
          github_id: apiGithubId,
          branch: 'main',
          workflow: '.github/workflows/api.yml',
          event: 'push',
          commit_sha: sha1,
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
                helper_paths: ['tests/api/clients'],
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
      expect(inspectResp.ok()).toBeTruthy();

      await page.getByRole('button', { name: '刷新' }).first().click();
      await expect(page.getByText('已可用')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('自动识别', { exact: true })).toBeVisible();
      await expect(page.getByText('只读识别就绪', { exact: true })).toBeVisible();
      await expect(page.getByText('allure:allure-results')).toBeVisible();

      // Upload unknown framework -> partial, then manual correction
      const sha2 = '2'.repeat(40);
      const unknownResp = await page.request.post(`/api/v1/ci/repositories/${apiRepoId}/inspect`, {
        headers: { Authorization: `Bearer ${apiSyncToken}` },
        data: {
          github_id: apiGithubId,
          branch: 'main',
          workflow: '.github/workflows/api.yml',
          event: 'push',
          commit_sha: sha2,
          run_number: 2,
          attempt: 1,
          description: {
            version: 1,
            workflows: ['.github/workflows/api.yml'],
            issues: ['unsupported_framework'],
            roots: [],
          },
        },
      });
      expect(unknownResp.ok()).toBeTruthy();
      await page.getByRole('button', { name: '刷新' }).first().click();
      await expect(page.getByText('部分识别')).toBeVisible({ timeout: 10_000 });

      // Manual correction via Drawer
      await page.getByRole('button', { name: '编辑 / 校正' }).click();
      const drawer = page.locator('.ant-drawer-open');
      await expect(drawer).toBeVisible();
      await drawer.getByRole('button', { name: '+ 添加测试根' }).click();
      await drawer.getByPlaceholder('tests/api').nth(0).fill('api-suite');
      await drawer.getByPlaceholder('tests/api').nth(1).fill('api-suite');
      await drawer.getByPlaceholder('tests/api/tests').fill('api-suite/cases');
      await drawer.getByPlaceholder('allure-results 或 aitp-report.json').fill('allure-results');
      await drawer.getByRole('button', { name: '保存变更' }).click();
      await expect(drawer).toBeHidden({ timeout: 10_000 });

      await expect(page.getByText('人工校正', { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('api-suite', { exact: true })).toBeVisible();
    });

    await test.step('4. 切换至 API+UI 项目确认隔离 → 绑定双测试根仓库 → 验证浅色主题切换', async () => {
      await page.getByRole('tab', { name: /项目列表/ }).click();
      const rowB = page.locator('.listrow').filter({ hasText: fullProjName });
      await rowB.getByRole('button', { name: '切换至此项目' }).click();
      await expect(page.locator('.workspace').getByText(fullProjName)).toBeVisible({ timeout: 15_000 });

      await page.getByRole('tab', { name: /仓库接入/ }).click();
      // Must NOT show Project A's repo
      await expect(page.getByText(apiRepoName)).toHaveCount(0);
      await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible({ timeout: 10_000 });

      // Bind multi-root repo via API helper using authenticated session
      const createRes = await page.request.post(`/api/v1/projects/${(await (await page.request.get('/api/v1/me')).json()).project_id}/repositories`, {
        data: {
          github_id: fullGithubId,
          full_name: fullRepoName,
          default_branch: 'main',
          workflow: '.github/workflows/quality.yml',
        },
      });
      expect(createRes.ok()).toBeTruthy();
      const fullRepo = await createRes.json();
      fullRepoId = fullRepo.id;

      const tokRes = await page.request.post(`/api/v1/projects/${fullRepo.project_id}/tokens`, {
        data: { name: 'sync-full', scopes: ['ci:sync'], repository_id: fullRepoId },
      });
      expect(tokRes.ok()).toBeTruthy();
      fullSyncToken = (await tokRes.json()).token;

      const insp = await page.request.post(`/api/v1/ci/repositories/${fullRepoId}/inspect`, {
        headers: { Authorization: `Bearer ${fullSyncToken}` },
        data: {
          github_id: fullGithubId,
          branch: 'main',
          workflow: '.github/workflows/quality.yml',
          event: 'workflow_dispatch',
          commit_sha: '3'.repeat(40),
          run_number: 1,
          attempt: 1,
          description: {
            version: 1,
            workflows: ['.github/workflows/quality.yml'],
            issues: [],
            roots: [
              {
                root: 'tests/api',
                framework: 'pytest',
                workdir: 'tests/api',
                case_paths: ['tests/api/tests'],
                helper_paths: ['tests/api/clients'],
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
                case_paths: ['tests/e2e/tests'],
                helper_paths: ['tests/e2e/src/pages'],
                discovery: ['*.spec.ts'],
                reports: [{ format: 'playwright-json', path: 'aitp-report.json' }],
                preview_environment: 'staging',
                cleanup: 'tracked',
                source: 'detected',
                issues: [],
              },
            ],
          },
        },
      });
      expect(insp.ok()).toBeTruthy();

      await page.getByRole('button', { name: '刷新' }).first().click();
      await expect(page.getByText(fullRepoName)).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('tests/api', { exact: true })).toBeVisible();
      await expect(page.getByText('tests/e2e', { exact: true })).toBeVisible();
      await expect(page.getByText('Playwright TS')).toBeVisible();

      // Toggle light theme and back
      await page.getByRole('button', { name: /切换浅色主题/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.getByRole('button', { name: /切换深色主题/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });

    await test.step('5. 解绑仓库确认影响 → 仓库移除且关联 ci:sync 凭证自动吊销', async () => {
      await page.getByRole('button', { name: `解绑 ${fullRepoName}` }).click();
      const pop = page.locator('.ant-popconfirm');
      await expect(pop.getByText(/自动吊销|吊销/)).toBeVisible();
      await pop.getByRole('button', { name: '确认解绑' }).click();
      await expect(page.getByText(fullRepoName)).toHaveCount(0, { timeout: 10_000 });

      await page.getByRole('tab', { name: /CI 凭证/ }).click();
      const tokRow = page.locator('.listrow').filter({ hasText: 'sync-full' });
      await expect(tokRow.getByText('已吊销')).toBeVisible({ timeout: 10_000 });
    });
  });
});
