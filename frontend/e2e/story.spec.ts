import { expect, test } from '@playwright/test';

test.describe('TestPilot AI 9-step demo playbook', () => {
  test('walks through auto-loaded project, RAG, cases, datasets, baseline, faults, regression, report, and read-only share', async ({
    page,
    browser,
  }) => {
    let reportShareUrl = '';
    let reportRunId = '';

    await test.step('1. 进站自动加载示例项目数据', async () => {
      await page.goto('/');
      // 沙箱编号从顶部栏胶囊迁到「账号菜单 → 服务状态与配额」
      await page.getByRole('button', { name: '账号菜单' }).click({ timeout: 20_000 });
      await page.getByRole('button', { name: '服务状态与配额' }).click();
      const statsDrawer = page.locator('.ant-drawer-open');
      await expect(statsDrawer.getByTestId('sandbox-id')).toBeVisible();
      await expect(statsDrawer.getByTestId('sandbox-id')).not.toHaveText('');
      await statsDrawer.locator('.ant-drawer-close').click();
      await expect(statsDrawer).toBeHidden();
    });

    await test.step('2. RAG 知识库检索「订单数量上限」命中规则与 BUG-0312', async () => {
      await page.goto(`/knowledge?q=${encodeURIComponent('订单数量上限')}`);
      await expect(page.getByText('BUG-0312').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/\d+\.\d+%/).first()).toBeVisible();
    });

    await test.step('3. 用例库列表可见并可打开 AI 生成抽屉', async () => {
      await page.goto('/cases');
      await expect(page.locator('.ant-table-tbody tr').first()).toBeVisible({ timeout: 20_000 });
      const genBtn = page.getByRole('button', { name: /AI 生成用例/ });
      await expect(genBtn).toBeVisible();
      await genBtn.click();
      const drawer = page.locator('.ant-drawer-open');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText('POST /api/orders').first()).toBeVisible();
      await drawer.getByRole('button', { name: 'Close' }).or(drawer.locator('.ant-drawer-close')).click();
      await expect(drawer).toBeHidden();
    });

    await test.step('4. 测试数据 Tab 可展示边界行', async () => {
      await page.goto('/cases?action=datasets');
      const drawer = page.locator('.ant-drawer-open');
      await expect(drawer).toBeVisible({ timeout: 20_000 });
      await expect(
        drawer.getByText(/边界|qty|生成测试数据|quantity/).first(),
      ).toBeVisible({ timeout: 15_000 });
      await drawer.locator('.ant-drawer-close').click();
      await expect(drawer).toBeHidden();
    });

    await test.step('5. 运行全量基准测试并等待结束', async () => {
      await page.goto('/runs?mode=baseline');
      const runBtn = page.getByRole('button', { name: /立即运行/ });
      await expect(runBtn).toBeEnabled({ timeout: 20_000 });
      await runBtn.click();
      await expect(
        page.locator('.aitp-terminal').getByText('run_finished'),
      ).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('.ant-table-tbody tr').first()).toBeVisible({ timeout: 20_000 });
    });

    await test.step('6. 故障模拟打开演示 4 故障并确认被测页面 iframe 刷新', async () => {
      await page.goto('/target?preset=demo4');
      const enableBtn = page.getByRole('button', { name: '一键开启演示 4 故障' });
      await expect(enableBtn).toBeVisible({ timeout: 20_000 });
      await enableBtn.click();
      await expect(page.getByText('故障开关已更新')).toBeVisible({ timeout: 15_000 });
      const checkoutFrame = page.frameLocator('iframe.aitp-browser-iframe');
      await expect(checkoutFrame.locator('#btn-confirm-v2')).toBeVisible({ timeout: 15_000 });
    });

    await test.step('7. 精准回归选集计算并展示压缩比', async () => {
      await page.goto('/regression');
      const calcBtn = page.getByRole('button', { name: '计算精准选集' });
      await expect(calcBtn).toBeEnabled({ timeout: 20_000 });
      await calcBtn.click();
      const compressionCard = page
        .locator('.aitp-kpi-card')
        .filter({ hasText: '压缩比' });
      await expect(compressionCard.locator('.kpi-value')).toHaveText(/\d+\.\d+%/, {
        timeout: 20_000,
      });
      await expect(
        page.getByRole('button', { name: /运行选中回归集/ }),
      ).toBeEnabled();
    });

    await test.step('8. 运行回归选集并等待结束', async () => {
      await page.getByRole('button', { name: /运行选中回归集/ }).click();
      await expect(page).toHaveURL(/\/runs\?runId=\d+/, { timeout: 20_000 });
      await expect(
        page.locator('.aitp-terminal').getByText('run_finished'),
      ).toBeVisible({ timeout: 90_000 });
    });

    await test.step('9. 打开在线测试报告、验证 Markdown 导出与无痕只读分享页', async () => {
      await page.getByRole('button', { name: '查看在线报告' }).click();
      await expect(page).toHaveURL(/\/runs\/(\d+)\/report/, { timeout: 20_000 });

      const match = /\/runs\/(\d+)\/report/.exec(page.url());
      expect(match).not.toBeNull();
      reportRunId = match![1];

      await expect(page.getByText(`测试报告 · Run #${reportRunId}`)).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole('button', { name: '导出 Markdown' })).toBeVisible();
      await expect(page.getByRole('button', { name: '复制 Markdown 摘要' })).toBeVisible();
      await expect(page.getByRole('button', { name: '复制只读分享链接' })).toBeVisible();

      const reportResp = await page.request.get(`/api/v1/runs/${reportRunId}/report`);
      expect(reportResp.ok()).toBeTruthy();
      const reportJson = (await reportResp.json()) as { share_url: string };
      reportShareUrl = reportJson.share_url;
      expect(reportShareUrl).toMatch(/^\/r\/[0-9a-f-]+$/i);

      const mdResp = await page.request.get(`/api/v1/runs/${reportRunId}/report.md`);
      expect(mdResp.ok()).toBeTruthy();
      const mdText = await mdResp.text();
      for (const heading of [
        '## 1. 概览',
        '## 2. 精准选集',
        '## 3. 失败根因聚类',
        '## 4. 自愈记录',
        '## 5. 失败用例明细',
        '## 6. AI 用量',
      ]) {
        expect(mdText).toContain(heading);
      }

      // Open public read-only share page in a clean cookie-less context
      const incognito = await browser.newContext();
      try {
        const sharePage = await incognito.newPage();
        await sharePage.goto(reportShareUrl);
        await expect(sharePage.getByText('只读分享视图')).toBeVisible({ timeout: 20_000 });
        await expect(sharePage.getByRole('button', { name: '导出 Markdown' })).toBeVisible();
        await expect(sharePage.getByRole('button', { name: '一键回写用例库' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '驳回' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '写入 RAG 知识库' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '重新分析' })).toHaveCount(0);
        await expect(
          sharePage.getByRole('button', { name: '复制只读分享链接' }),
        ).toHaveCount(0);
      } finally {
        await incognito.close();
      }
    });
  });
});
