import { expect, test, type Page } from '@playwright/test';
import {
  describeReportConclusion,
  describeResultReason,
  selectResults,
} from '../src/components/report/reportUtils';
import { SHA_NEW } from './support/knowledgeMocks';
import {
  ciReport,
  ciSuiteReport,
  CLUSTERS,
  detailOf,
  GROUP_ID,
  HEAL,
  overview,
  platformReport,
  publicReport,
  result,
  RESULTS,
  RUN_ID,
  setupReport,
  TOKEN,
  type Report,
} from './support/reportMocks';

/**
 * UX-6 测试报告：结论前置、失败用例排在最前、状态与属性分开显示，以及只读访客和公开分享页的内容。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev。
 */

const REPORT_URL = `/runs/${RUN_ID}/report`;
const main = (page: Page) => page.locator('main');
const conclusion = (page: Page) => page.getByTestId('report-conclusion');
const list = (page: Page) => page.getByTestId('report-results');
const rows = (page: Page) => list(page).locator('.listrow');
const titles = (page: Page) => list(page).locator('.ds-list-title');
const causes = (page: Page) => page.getByTestId('report-causes');
const tech = (page: Page) => page.getByTestId('report-tech');
const filters = (page: Page) => page.getByRole('group', { name: '按状态筛选' });
const drawer = (page: Page) => page.locator('.ant-drawer-open');
const openTech = (page: Page) =>
  tech(page).getByRole('button', { name: '技术信息', exact: true }).click();
const techItem = (page: Page, label: string) =>
  tech(page).locator('.ui-meta-item').filter({ hasText: label });

const FAILED_FIRST = ['提交订单', '删除测试数据', '修改收货地址'];

/** 提示几秒后自动消失，要在它显示时核对全文；只检查英文原文不存在，等它消失后也会通过 */
async function expectToast(page: Page, text: string) {
  await expect(page.locator('.ant-message-notice-content').filter({ hasText: text })).toHaveText(text);
}

async function expectNoPills(page: Page) {
  await expect(main(page).locator('.pill, [class*="pill-"], .ant-tag')).toHaveCount(0);
  await expect(main(page).locator('.ant-alert')).toHaveCount(0);
}

const conclude = (report: Report, reasons?: string[]) => describeReportConclusion(report, reasons);
const withRun = (report: Report, status: Report['run']['status']): Report => ({
  ...report,
  run: { ...report.run, status },
});

test.describe('UX-6 测试报告：数据处理', () => {
  test('任何筛选条件下失败的用例都在最前，其余保持接口返回的顺序', () => {
    const names = (key: Parameters<typeof selectResults>[1]) =>
      selectResults(RESULTS, key).map((item) => item.title);
    expect(names('all')).toEqual([...FAILED_FIRST, '查看订单列表', '使用优惠券', '仅限 Linux']);
    expect(names('failed')).toEqual(FAILED_FIRST);
    expect(names('quarantined_failed')).toEqual(['修改收货地址']);
    expect(names('flaky')).toEqual(['使用优惠券']);
    expect(names('passed')).toEqual(['查看订单列表', '使用优惠券']);
  });

  test('结论：以门禁和运行状态为准，执行没有结束时不下结论', () => {
    const failed = ciReport();
    expect(conclude(failed)).toEqual({
      tone: 'danger',
      headline: 'CI 门禁阻断',
      reason: '3 条用例失败（含 1 条已隔离），归为 2 类原因。',
    });
    // 已隔离的用例执行异常时，接口的 quarantined_failed 不计入，页面按「失败」的范围统计
    expect(
      conclude({
        ...failed,
        overview: overview({ quarantined_failed: 0 }),
        results: RESULTS.map((item) =>
          item.quarantined ? { ...item, status: 'error', error_type: 'environment' } : item,
        ),
      }).reason,
    ).toBe('3 条用例失败（含 1 条已隔离），归为 2 类原因。');
    expect(conclude(withRun({ ...failed, ci: null }, 'running')).headline).toBe('正在执行');
    expect(conclude(withRun({ ...failed, ci: null }, 'queued')).tone).toBe('neutral');

    // 失败都已隔离：门禁放行。分享页没有 ci 字段，也要得出同样的结论
    const quarantined = withRun(
      {
        ...failed,
        ci: { ...failed.ci!, gate: { should_fail: false } },
        overview: overview({ failed: 1, passed: 4 }),
      },
      'passed',
    );
    for (const report of [quarantined, publicReport(quarantined)]) {
      expect(conclude(report)).toEqual({
        tone: 'positive',
        headline: 'CI 门禁放行',
        reason: '1 条失败用例都已隔离，不影响结论。失败记录仍然保留。',
      });
    }
  });

  test('结论：没有用例失败、全部跳过或没有结果时，说明实际情况', () => {
    const failed = ciReport();
    const stats = (over: Partial<Report['overview']>) => ({
      ...failed,
      overview: overview({ failed: 0, quarantined_failed: 0, flaky: 0, ...over }),
    });
    const noCaseFailure = conclude(stats({ passed: 5 }), ['nonzero_exit']).reason;
    expect(noCaseFailure).toContain('没有用例失败，但执行没有正常完成');
    expect(noCaseFailure).toContain('门禁原因：进程非零退出。');
    expect(conclude(stats({ passed: 0, skipped: 6 })).reason).toBe(
      '全部 6 条用例都被跳过，没有实际执行。',
    );
    const empty = stats({ total: 0, passed: 0, skipped: 0 });
    expect(conclude(empty).reason).toBe('没有收到测试结果，按不通过处理。');
    expect(conclude(withRun({ ...empty, ci: null }, 'passed')).headline).toBe('暂无测试结果');
    // 有跳过的用例时，不能写成「全部通过」
    expect(conclude(withRun({ ...stats({ passed: 5 }), ci: null }, 'passed')).reason).toBe(
      '5 条用例通过，1 条跳过，没有失败。',
    );
    // 未收录的门禁原因不显示代码
    expect(conclude(failed, ['new_reason_code']).reason).not.toContain('new_reason_code');
  });

  test('失败原因：不与详情矛盾，不重复主状态，通过的用例没有原因', () => {
    const reason = (over: Parameters<typeof result>[2]) =>
      describeResultReason(result(1, 'x', { status: 'failed', ...over }));
    const triage = (category: 'code_bug' | 'unknown') => ({ category, repairable: false });
    expect(reason({ error_type: 'assertion', triage: triage('code_bug') })).toBe('疑似产品缺陷');
    expect(reason({ error_type: 'teardown', triage: triage('unknown') })).toBe('数据清理失败');
    expect(reason({ error_type: 'timeout', triage: null })).toBe('执行超时');
    expect(reason({ error_type: null, triage: triage('unknown') })).toBeNull();
    expect(reason({ status: 'error', error_type: 'environment', triage: null })).toBeNull();
    expect(reason({ status: 'passed', error_type: 'timeout' })).toBeNull();
  });
});

test.describe('UX-6 测试报告：页面', () => {
  test('结论、门禁原因和 Job 信息直接显示，全页没有胶囊，只有一个主按钮', async ({ page }) => {
    await setupReport(page);
    await page.goto(`${REPORT_URL}?groupId=${GROUP_ID}`);
    await expect(page.locator('h1')).toHaveText(['测试报告 · Run #901']);
    await expect(
      main(page).getByText(/CI 执行 · 用例累计耗时 1 分 2 秒 · devflow\/app · main@b2b2b2b · PR #12/),
    ).toBeVisible();
    await expect(main(page).locator('.btn.primary')).toHaveText(['导出 Markdown']);

    await expect(conclusion(page).getByRole('heading', { name: 'CI 门禁阻断' })).toBeVisible();
    await expect(
      conclusion(page).getByText(/3 条用例失败（含 1 条已隔离）.*存在未隔离失败、进程非零退出/),
    ).toBeVisible();
    await expect(
      conclusion(page).locator('.ui-conclusion-metric').filter({ hasText: '通过率' }),
    ).toContainText('33.3%');

    const job = page.getByTestId('report-job');
    for (const text of ['e2e-tests', 'tests/e2e', 'Playwright JSON', 'browser=chromium', '第 2 片']) {
      await expect(job.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(job.getByRole('link', { name: 'CI 执行记录' })).toBeVisible();
    await expect(job.getByRole('link', { name: '原始报告入口' })).toBeVisible();
    await expectNoPills(page);

    await page.getByRole('button', { name: `返回测试任务 #${GROUP_ID}` }).click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${GROUP_ID}$`));
  });

  test('用例明细：每行一个主状态，隔离是唯一的辅助状态，其余属性用文字', async ({ page }) => {
    await setupReport(page);
    await page.goto(REPORT_URL);
    await expect(titles(page)).toHaveText([
      ...FAILED_FIRST,
      '查看订单列表',
      '使用优惠券',
      '仅限 Linux',
    ]);
    for (const [index, badges, facts] of [
      [0, ['失败'], '疑似产品缺陷 · 1.20 秒 · 见失败原因 2'],
      [1, ['执行异常'], '数据清理失败 · 1.20 秒 · 执行 2 次 · 见失败原因 2'],
      [2, ['失败', '已隔离'], '测试脚本需更新 · 1.20 秒 · 见失败原因 1'],
      [3, ['通过'], '1.20 秒'],
      [4, ['重试后通过'], '1.20 秒 · 执行 2 次'],
      [5, ['已跳过'], '1.20 秒'],
    ] as Array<[number, string[], string]>) {
      await expect(rows(page).nth(index).locator('.ui-status-badge')).toHaveText(badges);
      await expect(rows(page).nth(index).locator('.ds-list-sub')).toHaveText(facts);
    }

    // 没有对应结果的状态不显示筛选项
    await expect(filters(page).getByRole('button')).toHaveText([
      '全部 6',
      '失败 3',
      '隔离失败 1',
      '重试后通过 1',
      '通过 2',
      '已跳过 1',
    ]);

    // 窗口较矮时用例明细在屏幕之外，点击后才滚动到顶部栏下方
    await page.setViewportSize({ width: 1280, height: 340 });
    const detail = page.locator('#detail');
    await expect(detail).not.toBeInViewport();
    await conclusion(page).getByRole('button', { name: '查看失败项' }).click();
    await expect(filters(page).getByRole('button', { name: '失败 3', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(titles(page)).toHaveText(FAILED_FIRST);
    await expect(detail).toBeInViewport();
    await expect
      .poll(() => detail.evaluate((element) => Math.round(element.getBoundingClientRect().top)))
      .toBeLessThan(120);
  });

  test('失败原因：分类为中文，展开后可以打开受影响的用例', async ({ page }) => {
    await setupReport(page);
    await page.goto(REPORT_URL);
    await expect(
      causes(page).getByText('初步判断：测试脚本需更新 · 影响 1 条用例 · 置信度 80%'),
    ).toBeVisible();
    await expect(causes(page).getByText('相关缺陷：BUG-1024')).toBeVisible();
    await expect(main(page)).not.toContainText(/code_bug|script_outdated|根因簇|降噪率/);

    const cause = causes(page).getByRole('button', { name: /创建订单返回 409/ });
    await expect(cause).toHaveAttribute('aria-expanded', 'false');
    await cause.click();
    await expect(cause).toHaveAttribute('aria-expanded', 'true');
    const affected = causes(page).getByRole('list', { name: '受影响的用例' });
    await expect(affected.getByRole('listitem')).toHaveText(['提交订单', /删除测试数据\s*受其他失败影响/]);
    await affected.getByRole('button', { name: '删除测试数据' }).click();
    await expect(
      drawer(page).getByRole('heading', { name: '删除测试数据', exact: true }),
    ).toBeVisible();
  });

  test('写入知识库：可以先修改原因，完成后显示已写入', async ({ page }) => {
    let written = false;
    await setupReport(page, {
      report: () => {
        const report = ciReport();
        const clusters = CLUSTERS.map((item) =>
          item.cluster_id === 'c1' && written ? { ...item, kb_doc_id: 31 } : item,
        );
        return { ...report, analysis: { ...report.analysis, clusters } };
      },
    });
    await page.goto(REPORT_URL);
    await causes(page).getByRole('button', { name: '写入知识库' }).first().click();
    const dialog = page.getByRole('dialog', { name: '写入知识库' });
    await expect(dialog.getByLabel('失败原因')).toHaveValue('地址表单的保存按钮已改名');
    await dialog.getByLabel('失败原因').fill('保存按钮改名为「保存地址」');
    written = true;
    const [request] = await Promise.all([
      page.waitForRequest((item) => item.url().endsWith('/clusters/c1/to-kb')),
      dialog.getByRole('button', { name: '确认写入' }).click(),
    ]);
    expect(request.postDataJSON()).toEqual({ edited_root_cause: '保存按钮改名为「保存地址」' });
    await expect(causes(page).getByText('已写入知识库')).toBeVisible();
    await expect(causes(page).getByRole('button', { name: '写入知识库' })).toHaveCount(1);
  });

  test('重新分析：完成后保留当前筛选；失败时显示中文说明', async ({ page }) => {
    const options: Parameters<typeof setupReport>[1] = {};
    await setupReport(page, options);
    await page.goto(REPORT_URL);
    await filters(page).getByRole('button', { name: '失败 3', exact: true }).click();
    const again = main(page).getByRole('button', { name: '重新分析' });
    await again.click();
    await expect(page.getByText('分析完成，失败归为 2 类原因')).toBeVisible();
    // 分析后会刷新 AI 配额，页面不能因此重新加载
    await expect(filters(page).getByRole('button', { name: '失败 3', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    options.analysisError = { status: 409, message: 'Run still active' };
    await again.click();
    await expectToast(page, '测试还在执行，结束后再分析。');
  });

  test('有失败但没有分析过时如实说明，不写成「没有失败用例」', async ({ page }) => {
    await setupReport(page, {
      report: () => ciReport({ analysis: { status: 'skipped', clusters: [], summary: null } }),
    });
    await page.goto(REPORT_URL);
    await expect(main(page).getByText('还没有分析失败原因')).toBeVisible();
    await expect(main(page).getByText(/无失败|没有失败/)).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: '重新分析' })).toBeVisible();
  });

  test('SHA、退出码、P95 与 AI 用量在技术信息中，默认收起', async ({ page }) => {
    await setupReport(page);
    await page.goto(`${REPORT_URL}?groupId=${GROUP_ID}`);
    await expect(page.getByTestId('report-job')).toBeVisible();
    await expect(page.getByText(SHA_NEW)).toHaveCount(0);
    await expect(main(page).getByText(/AI 调用次数|进程退出码|P95/)).toHaveCount(0);
    await openTech(page);
    await expect(techItem(page, '提交 SHA')).toContainText(SHA_NEW);
    await expect(techItem(page, '进程退出码')).toContainText('3');
    await expect(techItem(page, 'P95 用例耗时')).toContainText('2.10 秒');
    await expect(techItem(page, 'AI 调用次数')).toContainText('2');
    await expect(techItem(page, 'Token 用量')).toContainText('输入 1500 / 输出 300');
    await expect(techItem(page, '缓存命中率')).toContainText('50.0%');
    // 外部 CI 没有接口版本，不显示占位值
    await expect(techItem(page, '接口定义版本')).toHaveCount(0);
  });

  test('平台执行：展示修复记录，不提供已停用的写回与驳回', async ({ page }) => {
    const requests = await setupReport(page, { report: () => platformReport() });
    await page.goto(REPORT_URL);
    await expect(conclusion(page).getByRole('heading', { name: '允许发布' })).toBeVisible();
    await expect(
      conclusion(page).getByText('全部 1 条用例通过。其中 1 条修复后通过。'),
    ).toBeVisible();
    await expect(main(page).getByText(/执行时开启了 1 项模拟故障/)).toBeVisible();
    const heals = page.getByTestId('report-heals');
    await expect(heals.getByText(HEAL.case_title, { exact: true })).toBeVisible();
    await expect(heals.getByText('第 2 步 · 页面元素定位 · 没有写回用例')).toBeVisible();
    await expect(heals.getByText(/css=#confirm-order/)).toBeVisible();
    await expect(heals.locator('.ui-status-badge')).toHaveText(['验证通过']);
    await expect(page.getByRole('button', { name: /驳回|回写/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '失败原因', exact: true })).toHaveCount(0);
    expect(requests.filter((item) => item.includes('/heals'))).toEqual([]);

    await openTech(page);
    await expect(techItem(page, '接口定义版本')).toContainText('1.2.0');
    await expect(techItem(page, '模拟故障')).toContainText('页面定位变化');
    await expectNoPills(page);
  });

  for (const path of [REPORT_URL, `/r/${TOKEN}`]) {
    test(`CI 触发的平台执行按平台规则显示：通过率计入修复后通过（${path}）`, async ({ page }) => {
      const report = ciSuiteReport();
      await setupReport(page, { report: () => report, shared: () => publicReport(report) });
      await page.goto(path);
      await expect(conclusion(page).getByRole('heading', { name: '允许发布' })).toBeVisible();
      await expect(
        conclusion(page).locator('.ui-conclusion-metric').filter({ hasText: '通过率' }),
      ).toHaveText('通过率100.0%修复前 25.0%');
      // 平台执行的耗时是从开始到结束的时间，不是各条用例之和
      await expect(page.locator('.ui-page-header-desc')).toContainText('· 耗时 9.00 秒');
    });
  }

  test('执行中不提前给出「允许发布」，结束后自动更新结论', async ({ page }) => {
    let finished = false;
    await setupReport(page, {
      report: () => {
        const report = platformReport();
        return finished
          ? report
          : {
              ...withRun(report, 'running'),
              analysis: { status: 'running', clusters: [], summary: null },
            };
      },
    });
    await page.goto(REPORT_URL);
    await expect(conclusion(page).getByRole('heading', { name: '正在执行' })).toBeVisible();
    await expect(page.getByText('允许发布')).toHaveCount(0);
    finished = true;
    await expect(conclusion(page).getByRole('heading', { name: '允许发布' })).toBeVisible();
  });

  test('附件：可以预览和下载，失败后重试能够恢复', async ({ page }) => {
    let status = 200;
    await setupReport(page, { artifactStatus: () => status });
    await page.goto(REPORT_URL);
    const attachments = page.getByTestId('report-attachments');
    await expect(
      attachments.getByRole('heading', { name: '私有附件（需项目会话）' }),
    ).toBeVisible();
    const item = (name: string) => attachments.locator('.att-item').filter({ hasText: name });
    await item('error-context.md').getByRole('button', { name: '预览附件' }).click();
    await expect(item('error-context.md').getByText('# 页面快照')).toBeVisible();

    status = 500;
    await item('trace.zip').getByRole('button', { name: '下载', exact: true }).click();
    await expect(item('trace.zip').getByText('附件加载失败，请重试。')).toBeVisible();
    status = 200;
    const download = page.waitForEvent('download');
    await item('trace.zip').getByRole('button', { name: '重试', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('trace.zip');
    await expect(item('trace.zip').getByText('附件加载失败，请重试。')).toHaveCount(0);
  });

  test('结果详情：响应内容被截断时用普通文字说明', async ({ page }) => {
    const target = RESULTS.find((item) => item.title === '提交订单')!;
    await setupReport(page, {
      details: [
        detailOf(target, {
          failed_step: 1,
          http_trace: [
            {
              step: 1,
              req: { method: 'POST', url: '/api/orders', headers: {}, body: {} },
              resp: { status: 409, headers: {}, body: '库存不足', truncated: true },
              elapsed_ms: 41,
              error_type: null,
            },
          ],
        }),
      ],
    });
    await page.goto(REPORT_URL);
    await rows(page).filter({ hasText: target.title }).click();
    await drawer(page).getByRole('button', { name: '执行详情' }).click();
    await expect(drawer(page).getByText('响应内容超过 8 KB，只保存了开头部分。')).toBeVisible();
    await expect(drawer(page).locator('.ant-alert')).toHaveCount(0);
  });

  test('导出 Markdown；刷新失败时保留已有内容并提示', async ({ page }) => {
    let broken = false;
    await setupReport(page, { report: () => (broken ? 500 : ciReport()) });
    await page.goto(REPORT_URL);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出 Markdown' }).click();
    expect((await download).suggestedFilename()).toBe('testpilot-report-run-901.md');

    await expect(rows(page)).toHaveCount(6);
    broken = true;
    await page.getByRole('button', { name: '刷新报告' }).click();
    await expectToast(page, '刷新失败，请稍后重试');
    await expect(rows(page)).toHaveCount(6);
  });

  test('任务信息还在加载时刷新报告，Job 信息和门禁原因仍会显示', async ({ page }) => {
    let release: () => void = () => undefined;
    const groupReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setupReport(page, { groupReady });
    await page.goto(`${REPORT_URL}?groupId=${GROUP_ID}`);
    await expect(rows(page)).toHaveCount(6);
    await expect(page.getByTestId('report-job')).toHaveCount(0);
    const refreshed = page.waitForResponse((res) => res.url().endsWith(`/runs/${RUN_ID}/report`));
    await page.getByRole('button', { name: '刷新报告' }).click();
    await refreshed;
    release();
    await expect(page.getByTestId('report-job')).toBeVisible();
    await expect(conclusion(page)).toContainText('门禁原因：存在未隔离失败、进程非零退出。');
  });
});

test.describe('UX-6 测试报告：加载失败与空状态', () => {
  test('接口出错时说明原因，重试后恢复', async ({ page }) => {
    let broken = true;
    await setupReport(page, { report: () => (broken ? 500 : ciReport()) });
    await page.goto(REPORT_URL);
    await expect(page.locator('h1')).toHaveText(['测试报告']);
    await expect(main(page).getByText('报告加载失败')).toBeVisible();
    await expect(main(page).getByText('未找到对应的测试报告')).toHaveCount(0);
    await expect(page.getByText(/Internal error/)).toHaveCount(0);
    broken = false;
    await main(page).getByRole('button', { name: '重试' }).click();
    await expect(page.locator('h1')).toHaveText(['测试报告 · Run #901']);
  });

  test('登录过期：重新登录后回到同一份报告', async ({ page }) => {
    let expired = true;
    await setupReport(page, { report: () => (expired ? 401 : ciReport()) });
    await page.goto(REPORT_URL);
    await expect(main(page).getByText('登录已过期，请重新登录后查看报告。')).toBeVisible();
    expired = false;
    await main(page).getByRole('button', { name: '登录', exact: true }).click();
    const modal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await modal.getByPlaceholder('输入正式账号用户名').fill('tester');
    await modal.getByPlaceholder('输入密码').fill('test-only');
    await modal.getByRole('button', { name: '登录', exact: true }).click();
    await expect(conclusion(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${REPORT_URL}$`));
  });

  test('没有报告时：访客不出现操作按钮；列表加载失败不冒充「还没有报告」', async ({ page }) => {
    const options: Parameters<typeof setupReport>[1] = { session: 'readonly', runs: [] };
    await setupReport(page, options);
    await page.goto('/runs/latest/report');
    await expect(main(page).getByText('还没有测试报告')).toBeVisible();
    await expect(main(page).getByRole('button')).toHaveCount(0);

    options.runs = 500;
    await page.reload();
    await expect(main(page).getByText('报告加载失败')).toBeVisible();
    await expect(main(page).getByText('还没有测试报告')).toHaveCount(0);
  });
});

test.describe('UX-6 测试报告：访客与分享', () => {
  test('只读访客：可以查看详情，不开放私有附件下载，也不显示无法使用的操作', async ({ page }) => {
    await setupReport(page, { session: 'readonly' });
    await page.goto(`${REPORT_URL}?groupId=${GROUP_ID}`);
    await expect(page.getByTestId('report-job')).toBeVisible();
    await expect(page.getByRole('link', { name: 'CI 执行记录' })).toBeVisible();
    await expect(page.getByRole('link', { name: '原始报告入口' })).toHaveCount(0);
    await expect(
      main(page).getByRole('button', { name: /只读预览|重新分析|写入知识库|驳回|回写|预览附件|下载/ }),
    ).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: '复制只读分享链接' })).toBeVisible();
    await expect(main(page).getByRole('heading', { name: '附件', exact: true })).toBeVisible();
    await expect(main(page).getByText('登录后可查看私有附件')).toHaveCount(2);
    await expect(main(page).getByText(/只读模式/)).toHaveCount(0);
    await expectNoPills(page);

    await rows(page).first().click();
    await expect(drawer(page).getByRole('heading', { name: '提交订单', exact: true })).toBeVisible();
  });

  test('公开分享页：未登录可以打开，只展示接口返回的事实', async ({ page }) => {
    const requests = await setupReport(page, { session: 'none' });
    await page.goto(`/r/${TOKEN}`);
    await expect(page.locator('h1')).toHaveText(['测试报告 · Run #901']);
    await expect(conclusion(page).getByRole('heading', { name: 'CI 门禁阻断' })).toBeVisible();

    // 顶部栏、标题下和说明各一处，不再重复
    await expect(page.getByText(/只读/)).toHaveText([
      '只读模式',
      '只读分享视图',
      /^公开只读摘要：/,
    ]);
    // 接口没有返回的内容不写成「没有」
    await expect(main(page).getByText(/CI 触发|接口 v|无故障|自愈|修复记录/)).toHaveCount(0);

    // 不能打开详情的行不渲染成按钮
    await expect(rows(page)).toHaveCount(6);
    await expect(list(page).getByRole('button')).toHaveCount(0);
    await expect(rows(page).first()).toContainText('Test #5');

    // 分享页的原因只有分类代码，显示为中文
    await expect(causes(page).locator('.rp-cause-text')).toHaveText(['测试脚本需更新', '疑似产品缺陷']);
    await causes(page).getByRole('button', { name: /疑似产品缺陷/ }).click();
    const affected = causes(page).getByRole('list', { name: '受影响的用例' });
    await expect(affected.getByRole('listitem')).toHaveCount(2);
    await expect(affected.getByRole('button')).toHaveCount(0);

    await expect(
      main(page).getByRole('button', { name: /刷新|分享链接|重新分析|写入知识库/ }),
    ).toHaveCount(0);
    await expect(page.getByTestId('report-attachments')).toHaveCount(0);
    await expect(page.locator('#ci-repair')).toHaveCount(0);
    await expectNoPills(page);
    expect(requests.filter((item) => /\/api\/v1\/(runs|build-groups)\//.test(item))).toEqual([]);
  });

  test('分享链接不正确或已失效时，说明原因并提供返回入口', async ({ page }) => {
    await setupReport(page, { session: 'none', shared: () => 404 });
    await page.goto('/r/not-a-token');
    await expect(main(page).getByText('报告链接不正确')).toBeVisible();
    await page.goto(`/r/${TOKEN}`);
    await expect(main(page).getByText('未找到对应的测试报告')).toBeVisible();
    await expect(main(page).getByRole('button')).toHaveText(['返回平台首页']);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`390px 宽时不横向滚动（${theme}）`, async ({ page }) => {
      const long = `checkout_${'very_long_name_'.repeat(8)}end`;
      const base = ciReport();
      const report: Report = {
        ...base,
        results: base.results.map((item) => ({ ...item, title: `${item.title} ${long}` })),
        analysis: {
          ...base.analysis,
          clusters: base.analysis.clusters.map((item) => ({ ...item, root_cause: `原因 ${long}` })),
        },
      };
      await page.addInitScript((value) => localStorage.setItem('aitp-theme', value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await setupReport(page, { report: () => report, shared: () => publicReport(report) });
      const overflow = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      for (const path of [`${REPORT_URL}?groupId=${GROUP_ID}`, `/r/${TOKEN}`]) {
        await page.goto(path);
        await expect(rows(page)).toHaveCount(6);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await causes(page).locator('.rp-cause-title').first().click();
        await openTech(page);
        expect(await overflow(), path).toBeLessThanOrEqual(0);
      }
    });
  }
});
