import { expect, test } from '@playwright/test';

/**
 * V4 主链路冒烟（替代已下线的 DSL 靶场演示流程）。
 *
 * 覆盖：工作台 → 测试用例 → AI 用例设计 → 知识库 → 智能回归 → 在线测试报告与 /r/:token 公开只读分享。
 * 需要连接到真实运行中的后端（默认指向公开只读展示项目，或通过会话 Cookie 登录正式项目）。
 */
test.describe('TestPilot AI V4 smoke walkthrough', () => {
  test('walks through workbench, cases, AI design, knowledge, regression, latest report, and public share', async ({
    page,
    browser,
  }) => {
    let reportShareUrl = '';

    await test.step('1. 打开项目工作台并确认核心入口可见', async () => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: '项目工作台' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole('navigation').getByText('测试用例')).toBeVisible();
      await expect(page.getByRole('navigation').getByText('AI 用例设计')).toBeVisible();
      await expect(page.getByRole('navigation').getByText('智能回归')).toBeVisible();
      await expect(page.getByRole('navigation').getByText('知识库')).toBeVisible();
    });

    await test.step('2. 打开测试用例页', async () => {
      await page.goto('/cases');
      await expect(page.getByRole('heading', { name: '测试用例' })).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step('3. 打开 AI 用例设计页（旧路由 /scenarios 应重定向到 /design）', async () => {
      await page.goto('/scenarios');
      await expect(page).toHaveURL(/\/design$/);
      await expect(page.getByRole('heading', { name: 'AI 用例设计' })).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step('4. 打开知识库页并确认分层页签', async () => {
      await page.goto('/knowledge');
      await expect(page.getByRole('heading', { name: '知识库' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole('tab', { name: '自动化资源' })).toBeVisible();
    });

    await test.step('5. 打开智能回归页', async () => {
      await page.goto('/regression');
      await expect(page.getByRole('heading', { name: '智能回归' })).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step('6. 打开测试报告并验证 /r/:token 无痕只读分享页（若已有报告）', async () => {
      await page.goto('/runs/latest/report');
      await expect(page.getByRole('heading', { name: /测试报告/ })).toBeVisible({
        timeout: 20_000,
      });

      const runsResp = await page.request.get('/api/v1/projects/1/runs');
      if (!runsResp.ok()) return;
      const runs = (await runsResp.json()) as Array<{ id: number; report_token?: string }>;
      if (!runs.length || !runs[0].report_token) return;

      reportShareUrl = `/r/${runs[0].report_token}`;
      const incognito = await browser.newContext();
      try {
        const sharePage = await incognito.newPage();
        await sharePage.goto(reportShareUrl);
        await expect(sharePage.getByText('只读分享视图')).toBeVisible({ timeout: 20_000 });
        await expect(sharePage.getByRole('button', { name: '导出 Markdown' })).toBeVisible();
        await expect(sharePage.getByRole('button', { name: '写入知识库' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '重新分析' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '一键回写用例库' })).toHaveCount(0);
        await expect(sharePage.getByRole('button', { name: '驳回' })).toHaveCount(0);
      } finally {
        await incognito.close();
      }
    });
  });
});
