import { expect, test, type Page } from '@playwright/test';
import {
  createJobNamer,
  describeConclusion,
  formatGateReasons,
  sortFailuresFirst,
} from '../src/components/buildGroups/buildGroupUtils';
import { describeJobRepair } from '../src/components/buildGroups/groupRepairs';
import { apiError, SHA_OLD } from './support/knowledgeMocks';
import {
  FAILED_GROUP,
  group,
  job,
  repair,
  report,
  REPORTS,
  result,
  setupTasks,
} from './support/tasksMocks';

/**
 * UX-6：测试任务列表与任务详情。每行一个主状态，其余信息用文字显示；失败的用例始终排在最前。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev。
 */

const main = (page: Page) => page.locator('main');
const tasks = (page: Page) =>
  page.getByRole('list', { name: '测试任务列表' }).getByRole('listitem');
const jobs = (page: Page) => page.getByRole('list', { name: 'Job 列表' }).getByRole('listitem');
const resultList = (page: Page) => page.getByRole('list', { name: '用例结果列表' });
const results = (page: Page) => resultList(page).getByRole('listitem');
const filter = (page: Page, name: string) =>
  page.getByRole('group', { name: '结果状态筛选' }).getByRole('button', { name, exact: true });
const metric = (page: Page, label: string) =>
  page.locator('.ui-conclusion-metric').filter({ has: page.getByText(label, { exact: true }) });
const emptyResults = (page: Page) =>
  page.getByRole('region', { name: '用例结果' }).locator('.ui-empty-state');

/** 页面中没有胶囊和提示框，并且只有一个 h1 */
async function expectPlainPage(page: Page) {
  await expect(main(page).locator('.pill, [class*="pill-"], .ant-alert, .ant-tag')).toHaveCount(0);
  await expect(main(page).locator('h1')).toHaveCount(1);
}

const listRequests = (requests: string[]) =>
  requests.filter((item) => item.includes('/projects/1/build-groups'));

/** 最近一次读取任务列表时的查询参数 */
function lastQuery(requests: string[]): Record<string, string> {
  const last = listRequests(requests).pop() ?? '';
  return Object.fromEntries(new URLSearchParams(last.split('?')[1]));
}

test.describe('UX-6 测试任务：数据计算', () => {
  test('失败的用例排在最前，已隔离的失败其次，其余保持原来的顺序', () => {
    const items = [
      result(1, '通过'),
      result(2, '隔离失败', { status: 'failed', quarantined: true }),
      result(3, '跳过', { status: 'skipped' }),
      result(4, '异常', { status: 'error' }),
      result(5, '失败', { status: 'failed' }),
      result(6, '隔离但通过', { quarantined: true }),
      // 已隔离的用例执行异常时仍会阻断门禁，不排到后面
      result(7, '隔离且异常', { status: 'error', quarantined: true }),
    ];
    expect(sortFailuresFirst(items, (item) => item).map((item) => item.id)).toEqual([4, 5, 7, 2, 1, 3, 6]);
  });

  test('结论：收集中不下结论；放行时说明隔离的失败；没有失败用例时只说明原因', () => {
    const waiting = { job: 'e2e', root: 'tests/e2e', format: 'playwright-json', shard: 1 } as const;
    const collecting = { status: 'collecting', finalized_at: null, conclusion: null } as const;
    expect(
      describeConclusion(group(1, { ...collecting, missing: [waiting], summary: { failed: 1, error: 1 } }), false),
    ).toEqual({
      tone: 'neutral',
      headline: '构建收集中（自动轮询中）',
      reason: '已收到 1 / 2 个 Job 的结果，其余 Job 上报后页面会自动更新。目前有 2 条用例没有通过。',
    });
    expect(describeConclusion(group(1, collecting), false).reason).toBe(
      '1 个 Job 的结果已全部收到，正在等待 CI 确认执行结束。',
    );
    expect(describeConclusion(group(1, { summary: { failed: 2, quarantined_failed: 2 } }), true)).toEqual({
      tone: 'positive',
      headline: 'CI 门禁放行',
      reason: '全部 1 个 Job 已上报，没有阻断项。2 条失败来自已隔离的用例，不影响门禁。',
    });
    expect(describeConclusion(group(1, { status: 'failed', reasons: ['empty_report'], summary: {} }), false)).toEqual({
      tone: 'danger',
      headline: 'CI 门禁阻断',
      reason: '原因：空报告。',
    });
  });

  test('阻断结论只计入会阻断门禁的用例：不含隔离的失败，包含隔离用例的执行异常', () => {
    const blocked = (reasons: string[], summary: Record<string, number>) => {
      const { headline, reason } = describeConclusion(group(1, { status: 'failed', reasons, summary }), false);
      return [headline, reason];
    };
    expect(blocked(['missing_job'], { total: 5, failed: 2, error: 0, quarantined: 2, quarantined_failed: 2 })).toEqual([
      'CI 门禁阻断',
      '原因：缺少预期 Job。另有 2 条失败的用例已隔离。',
    ]);
    expect(blocked(['test_failed'], { total: 5, failed: 3, error: 0, quarantined: 1, quarantined_failed: 1 })).toEqual([
      'CI 门禁阻断：2 条用例没有通过',
      '原因：存在未隔离失败。另有 1 条失败的用例已隔离。',
    ]);
    expect(blocked(['execution_error'], { total: 1, failed: 0, error: 1, quarantined: 1, quarantined_failed: 0 })).toEqual([
      'CI 门禁阻断：1 条用例没有通过',
      '原因：执行异常。',
    ]);
  });

  test('没有收录的门禁原因只显示一次「其他原因」，不显示代码', () => {
    expect(formatGateReasons(['new_a', 'all_skipped', 'new_b'])).toBe('其他原因、全部用例跳过');
  });

  test('Job 名称带上区分用的环境和分片', () => {
    const e2e = { job: 'e2e', matrix: { os: 'linux', browser: 'chromium' } };
    const nameOf = createJobNamer({ jobs: [job(1), job(2, e2e)], missing: [{ ...job(3, e2e), shard: 2 }] });
    expect(nameOf(job(1))).toBe('api-tests');
    expect(nameOf(job(2, e2e))).toBe('e2e（browser=chromium，os=linux，分片 1）');
  });

  test('Job 的修复状态、方法和 PR 来自同一条记录', () => {
    const scoped = repair(1, 7, {
      status: 'pr_opened',
      pr_url: 'https://github.com/devflow/app/pull/88',
      evidence: {
        reason: '',
        trace: [],
        scope: {
          repository_id: 101,
          root: 'tests/e2e',
          path: 'tests/e2e/pages/OrderPage.ts',
          symbol: 's',
          test_path: 'tests/e2e/a.spec.ts',
          name: '提交订单',
          method: 'OrderPage.buy',
        },
      },
    });
    expect(describeJobRepair([scoped, repair(2, 7, { status: 'abandoned' })])).toEqual({
      status: { kind: 'passed', label: '已开 PR' },
      poMethod: 'OrderPage.buy',
      prUrl: 'https://github.com/devflow/app/pull/88',
    });
    expect(describeJobRepair([repair(3, 7), repair(4, 7, { status: 'verify_failed' })])).toEqual({
      status: { kind: 'failed', label: '验证失败' },
      poMethod: null,
      prUrl: null,
    });
    expect(describeJobRepair([])).toBeNull();
  });
});

test.describe('UX-6 测试任务列表', () => {
  test('每行一个状态，来源、数量和原因用文字显示；数量为 0 时不着色', async ({ page }) => {
    await setupTasks(page, {
      groups: [
        group(103, {
          status: 'collecting',
          finalized_at: null,
          conclusion: null,
          jobs: [],
          missing: FAILED_GROUP.missing,
          summary: {},
        }),
        FAILED_GROUP,
        group(101),
      ],
    });
    await page.goto('/tasks');
    await expect(tasks(page)).toHaveCount(3);
    await expectPlainPage(page);
    await expect(tasks(page).locator('.ui-status-badge')).toHaveText(['收集中', '门禁阻断', '门禁放行']);

    await expect(tasks(page).nth(0)).toContainText('Job 0/1');
    await expect(tasks(page).nth(0)).toContainText('原始结果：未知（等待 Job 上报）');

    const failed = tasks(page).nth(1);
    await expect(failed.getByRole('link')).toHaveText('devflow/app #102');
    await expect(failed).toContainText(`release · ${SHA_OLD.slice(0, 7)} · PR #43 · Job 2/3（缺失 1）`);
    for (const text of ['共 7 条', '通过 3', '跳过 1', '重试后通过 1', '已隔离 1（失败 1）', '通过率 42.9%']) {
      await expect(failed.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(failed.locator('.tk-bad')).toHaveText(['失败 2', '异常 1', '清理失败 1']);
    await expect(failed).toContainText(
      '门禁原因：其他原因、执行异常、CI 执行中断、缺少预期 Job、Runner 运行器失败、清理 / Teardown 失败、存在未隔离失败',
    );
    await expect(page.getByText('brand_new_code')).toHaveCount(0);

    const passed = tasks(page).nth(2);
    await expect(passed).toContainText('失败 0');
    await expect(passed).not.toContainText('门禁原因');
    await expect(passed.locator('.tk-bad, .tk-warn')).toHaveCount(0);

    // 点击行内任意位置都能打开任务
    await failed.click();
    await expect(page).toHaveURL(/\/tasks\/102$/);
  });

  test('登录用户只有一个主按钮「发起测试」；配置入口直达仓库接入', async ({ page }) => {
    await setupTasks(page);
    await page.goto('/tasks');
    await expect(tasks(page)).toHaveCount(1);
    await expect(main(page).locator('.btn.primary')).toHaveText(['发起测试']);
    await page.getByRole('button', { name: '发起测试' }).click();
    await expect(page).toHaveURL(/\/cases$/);
    await page.goto('/tasks');
    await page.getByRole('button', { name: '配置构建 Job', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories$/);
  });

  for (const groups of [[FAILED_GROUP], []]) {
    test(`只读访客没有不可用的操作（${groups.length} 个任务）`, async ({ page }) => {
      await setupTasks(page, { session: 'readonly', groups });
      await page.goto('/tasks');
      if (groups.length > 0) {
        await expect(tasks(page)).toHaveCount(1);
      } else {
        await expect(page.getByRole('heading', { name: '还没有测试任务' })).toBeVisible();
        await expect(main(page).getByText('当前为只读模式，登录账号后可继续操作。')).toBeVisible();
      }
      await expect(main(page).getByRole('button', { name: /发起测试|配置构建 Job/ })).toHaveCount(0);
      await expect(main(page).locator('.btn.primary')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '查询' })).toBeVisible();
    });
  }

  test('按仓库、分支和提交筛选；条件不变时重新加载；没有结果时可以清空', async ({ page }) => {
    const requests = await setupTasks(page, { groups: [FAILED_GROUP, group(101)] });
    await page.goto('/tasks');
    await expect(tasks(page)).toHaveCount(2);
    expect(lastQuery(requests)).toEqual({ offset: '0', limit: '20' });

    await page.getByLabel('仓库筛选').selectOption({ label: 'devflow/app' });
    await page.getByLabel('分支筛选').fill(' release ');
    await page.getByRole('button', { name: '查询' }).click();
    await expect(tasks(page)).toHaveCount(1);
    expect(lastQuery(requests)).toEqual({ repository_id: '101', branch: 'release', offset: '0', limit: '20' });

    const before = listRequests(requests).length;
    await page.getByRole('button', { name: '查询' }).click();
    await expect.poll(() => listRequests(requests).length).toBe(before + 1);

    await page.getByLabel('提交 SHA 前缀筛选').fill('B2B2');
    await page.getByLabel('提交 SHA 前缀筛选').press('Enter');
    await expect(page.getByRole('heading', { name: '没有符合条件的测试任务' })).toBeVisible();
    expect(lastQuery(requests)).toMatchObject({ commit_sha: 'b2b2' });

    await page.getByRole('button', { name: '清空筛选' }).click();
    await expect(tasks(page)).toHaveCount(2);
    await expect(page.getByLabel('分支筛选')).toHaveValue('');
    expect(lastQuery(requests)).toEqual({ offset: '0', limit: '20' });
  });

  test('翻页后再筛选，从第一页开始', async ({ page }) => {
    const requests = await setupTasks(page, {
      groups: Array.from({ length: 21 }, (_, index) => group(200 - index)),
    });
    await page.goto('/tasks');
    await expect(tasks(page)).toHaveCount(20);
    await expect(page.getByRole('button', { name: '上一页' })).toBeDisabled();
    await page.getByRole('button', { name: '下一页' }).click();
    await expect(tasks(page)).toHaveCount(1);
    await expect(tasks(page)).toContainText('#180');
    await expect(page.getByText('第 2 页，每页 20 条')).toBeVisible();
    await expect(page.getByRole('button', { name: '下一页' })).toBeDisabled();
    await page.getByLabel('分支筛选').fill('main');
    await page.getByRole('button', { name: '查询' }).click();
    await expect(tasks(page)).toHaveCount(20);
    expect(lastQuery(requests)).toEqual({ branch: 'main', offset: '0', limit: '20' });
  });

  test('加载失败时说明原因并可以重试，不显示为没有任务', async ({ page }) => {
    let failing = true;
    await setupTasks(page, {
      override: async (route, path) => {
        if (!failing || !path.endsWith('/projects/1/build-groups')) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/tasks');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('测试任务加载失败，请稍后重试。');
    await expect(page.getByText('还没有测试任务')).toHaveCount(0);
    failing = false;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(tasks(page)).toHaveCount(1);
    await expect(alert).toHaveCount(0);
  });
});

test.describe('UX-6 任务详情', () => {
  test('先显示门禁结论和失败数量；内部编号和代码收在技术信息中', async ({ page }) => {
    await setupTasks(page);
    await page.goto('/tasks/102');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('测试任务 · #102');
    await expect(page.getByRole('heading', { name: 'CI 门禁阻断：2 条用例没有通过' })).toBeVisible();
    await expect(page.locator('.ui-conclusion-reason')).toContainText('另有 1 条失败的用例已隔离。');
    await expect(page.locator('.ui-page-header-desc')).toContainText('devflow/app · release · PR #43 · 创建于');
    await expect(
      page.getByText('收到 CI 中断信号和 Runner 失败信号，本次结果可能不完整。原始失败构建不会因后续修复或 PR 变绿。'),
    ).toBeVisible();
    await expect(page.locator('.ui-conclusion-metric').first()).toHaveText(/^未通过3失败 2 · 异常 1$/);
    await expect(metric(page, '通过率')).toContainText('42.9%3 / 7');
    await expect(metric(page, 'Job')).toContainText('2/3缺失 1 个');
    await expect(metric(page, '修复记录')).toContainText('2已开 PR 1 · 验证失败 1');
    await expectPlainPage(page);

    await page.getByRole('button', { name: '查看详细原因' }).click();
    await expect(page.getByText('请查看 CI 执行记录确认具体原因。')).toBeVisible();

    for (const text of [SHA_OLD, 'gh-102（第 2 次执行）', /brand_new_code/, /^退出码 1 · 运行 #801/]) {
      await expect(page.getByText(text)).toHaveCount(0);
    }
    await main(page).getByRole('button', { name: '技术信息' }).click();
    for (const text of [SHA_OLD, 'gh-102（第 2 次执行）', /brand_new_code/, /^退出码 1 · 运行 #801/]) {
      await expect(page.getByText(text)).toBeVisible();
    }
  });

  test('Job 列表包含没有上报的 Job，每行最多一个主状态和一个辅助状态', async ({ page }) => {
    await setupTasks(page);
    await page.goto('/tasks/102');
    await expect(jobs(page)).toHaveCount(3);
    await expect(jobs(page).locator('.tk-status')).toHaveText(['门禁阻断', '门禁阻断', '缺失上报（门禁阻断）']);
    await expect(jobs(page).nth(0)).toContainText('api-teststests/api · Allure (pytest)');
    await expect(jobs(page).nth(0)).toContainText('门禁原因：执行异常、清理 / Teardown 失败');
    await expect(jobs(page).nth(1)).toContainText('e2e（browser=chromium）tests/e2e · Playwright JSON');
    await expect(jobs(page).nth(1)).toContainText('修复记录 2 条：已开 PR 1 · 验证失败 1');
    await expect(jobs(page).nth(1).locator('.ui-status-badge')).toHaveText(['门禁阻断', '已开 PR']);
    await expect(jobs(page).nth(1).getByRole('link', { name: '查看修复 PR' })).toHaveAttribute(
      'href',
      'https://github.com/devflow/app/pull/88',
    );
    await expect(jobs(page).nth(2)).toContainText('smoke（分片 2）');
    await jobs(page).nth(0).getByRole('button', { name: '查看运行报告' }).click();
    await expect(page).toHaveURL(/\/runs\/801\/report\?groupId=102$/);
  });

  test('任何筛选下失败的用例都排在最前，每行状态和原因清楚', async ({ page }) => {
    await setupTasks(page);
    await page.goto('/tasks/102');
    const titles = resultList(page).getByRole('button');
    await expect(titles).toHaveText(['test_cleanup_order', '提交订单', '已隔离的支付流程']);
    await expect(filter(page, '未通过 3')).toHaveAttribute('aria-pressed', 'true');

    await expect(results(page).nth(0)).toContainText('api-tests · 数据清理失败 · 执行 2 次');
    await expect(results(page).nth(0)).toContainText('DELETE /orders failed');
    await expect(results(page).nth(0)).toContainText('2.10 秒');
    await expect(results(page).nth(1)).toContainText('e2e（browser=chromium） · 测试脚本需更新');
    await expect(results(page).nth(1).locator('.ui-status-badge')).toHaveText(['失败', '修复：已开 PR']);
    await expect(results(page).nth(2).locator('.ui-status-badge')).toHaveText(['失败', '已隔离']);

    await filter(page, '全部 7').click();
    await expect(titles).toHaveText([
      'test_cleanup_order',
      '提交订单',
      '已隔离的支付流程',
      'test_list_orders',
      'test_retry_order',
      'test_skip_order',
      '打开首页',
    ]);
    await expect(results(page).locator('.tk-status')).toHaveText([
      '执行异常',
      '失败',
      '失败',
      '通过',
      '重试后通过',
      '已跳过',
      '通过',
    ]);

    await filter(page, '已隔离未通过 1').click();
    await expect(titles).toHaveText(['已隔离的支付流程']);
    await filter(page, '跳过 1').click();
    await expect(titles).toHaveText(['test_skip_order']);
    await filter(page, '全部 7').click();
    await page.getByLabel('按 Job 筛选').selectOption({ label: 'e2e（browser=chromium）' });
    await expect(titles).toHaveText(['提交订单', '已隔离的支付流程', '打开首页']);
    await expect(filter(page, '跳过 0')).toHaveCount(0);
  });

  test('打开结果详情，并从修复记录跳转到报告中的修复部分', async ({ page }) => {
    await setupTasks(page);
    await page.goto('/tasks/102');
    const drawer = page.locator('.ant-drawer-open');
    // 点击行内任意位置都能打开
    await results(page).nth(0).click();
    await expect(drawer.getByTestId('result-view-failed')).toContainText('test_cleanup_order');
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toHaveCount(0);
    await resultList(page).getByRole('button', { name: '提交订单', exact: true }).click();
    await drawer.getByTestId('result-view-healed').getByRole('button', { name: '查看修复记录' }).click();
    await expect(page).toHaveURL(/\/runs\/802\/report\?groupId=102#ci-repair$/);
  });

  test('一个 Job 的结果加载失败时可以重试，数量不完整时不说没有失败', async ({ page }) => {
    let failing = true;
    await setupTasks(page, {
      groups: [group(102, { status: 'failed', jobs: [job(801), job(802, { job: 'e2e' })], reasons: ['test_failed'] })],
      reports: { 801: report(801, [result(1, 'test_list_orders')]), 802: REPORTS[802] },
      override: async (route, path) => {
        if (!failing || !path.endsWith('/runs/802/report')) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/tasks/102');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('e2e 的用例结果加载失败：请稍后重试。');
    await expect(page.getByText('已加载的 Job 中没有符合条件的用例。')).toBeVisible();
    await expect(page.getByText('没有未通过的用例')).toHaveCount(0);
    await expect(filter(page, '未通过')).toBeVisible();
    failing = false;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(results(page)).toHaveCount(2);
    await expect(filter(page, '未通过 2')).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('收集中的任务会自动更新，直到得出结论', async ({ page }) => {
    const waiting = { ...FAILED_GROUP.missing[0], job: 'e2e', shard: 1 };
    const groups = [
      group(103, { status: 'collecting', finalized_at: null, conclusion: null, jobs: [job(801)], missing: [waiting] }),
    ];
    await setupTasks(page, {
      groups,
      reports: {
        801: report(801, [result(1, 'test_list_orders')]),
        802: report(802, [result(2, '打开首页')]),
      },
    });
    await page.goto('/tasks/103');
    await expect(page.getByRole('heading', { name: '构建收集中（自动轮询中）' })).toBeVisible();
    await expect(jobs(page).locator('.tk-status')).toHaveText(['门禁通过', '等待上报（收集中）']);
    await expect(metric(page, 'Job')).toContainText('1/2等待 1 个');
    // 只收到部分 Job 时，不能说整个任务没有失败
    await expect(emptyResults(page)).toHaveText('已上报的 Job 中没有未通过的用例还有 1 个 Job 没有上报结果。');
    groups[0] = group(103, { jobs: [job(801), job(802, { job: 'e2e' })] });
    await expect(page.getByRole('heading', { name: 'CI 门禁放行' })).toBeVisible();
    await expect(jobs(page).locator('.tk-status')).toHaveText(['门禁通过', '门禁通过']);
    // 新到达的 Job 会自动加载结果
    await expect(filter(page, '全部 2')).toBeVisible();
    await expect(emptyResults(page)).toHaveText('没有未通过的用例');
  });

  test('失败原因采用分诊结论，与报告页一致，不直接翻译 CI 上报的粗分类', async ({ page }) => {
    // 字段组合与后端解析 Playwright JSON 的结果一致
    const failed = (id: number, title: string, over: Parameters<typeof result>[2]) =>
      result(id, title, { status: 'failed', ...over });
    await setupTasks(page, {
      groups: [group(102, { status: 'failed', jobs: [job(801)], reasons: ['test_failed'] })],
      reports: {
        801: report(801, [
          failed(1, 'open home', {
            error_type: 'timeout',
            error_message: 'Error: page.goto: net::ERR_CONNECTION_REFUSED',
            triage: { category: 'env_timeout', repairable: false },
          }),
          failed(2, 'submit order', {
            error_type: 'assertion',
            error_message: 'locator.click: Timeout 30000ms exceeded.',
            triage: { category: 'code_bug', repairable: false },
          }),
        ]),
      },
    });
    await page.goto('/tasks/102');
    await expect(results(page).nth(0).locator('.ds-list-sub').first()).toHaveText('环境或网络异常');
    await expect(results(page).nth(1).locator('.ds-list-sub').first()).toHaveText('疑似产品缺陷');
    await expect(resultList(page)).not.toContainText(/执行超时|断言未通过/);
  });

  test('没有未通过的用例时，按当前所选 Job 的实际结果说明', async ({ page }) => {
    const jobFilter = page.getByLabel('按 Job 筛选');
    // 任务的门禁原因合并了所有 Job：一个 Job 全部跳过或为空，另一个全部通过
    const mixed = (id: number, runId: number, reason: string) =>
      group(id, {
        status: 'failed',
        jobs: [job(runId, { status: 'failed', reasons: [reason] }), job(802, { job: 'e2e' })],
        reasons: [reason],
      });
    await setupTasks(page, {
      groups: [mixed(102, 801, 'all_skipped'), mixed(103, 803, 'empty_report')],
      reports: {
        801: report(801, [1, 2].map((id) => result(id, `跳过 ${id}`, { status: 'skipped' }))),
        802: report(802, [3, 4, 5].map((id) => result(id, `通过 ${id}`))),
        803: report(803, []),
      },
    });

    await page.goto('/tasks/102');
    await expect(filter(page, '全部 5')).toBeVisible();
    await expect(emptyResults(page)).toHaveText('没有未通过的用例');
    await jobFilter.selectOption({ label: 'e2e' });
    await expect(filter(page, '全部 3')).toBeVisible();
    await expect(emptyResults(page)).toHaveText('没有未通过的用例');
    await jobFilter.selectOption({ label: 'api-tests' });
    await expect(emptyResults(page)).toHaveText('所有用例都被跳过可以切换到「跳过」或「全部」查看。');
    await filter(page, '跳过 2').click();
    await expect(results(page)).toHaveCount(2);

    await page.goto('/tasks/103');
    await expect(filter(page, '全部 3')).toBeVisible();
    await expect(emptyResults(page)).toHaveText('没有未通过的用例');
    await jobFilter.selectOption({ label: 'api-tests' });
    await expect(emptyResults(page)).toHaveText('没有收到用例结果已上报的报告中没有任何用例。');
  });

  test('任务结束后仍缺少 Job 时，只说明已上报的部分', async ({ page }) => {
    await setupTasks(page, {
      groups: [
        group(102, {
          status: 'failed',
          jobs: [job(801), job(802, { job: 'e2e' })],
          missing: FAILED_GROUP.missing,
          reasons: ['missing_job'],
        }),
      ],
      reports: {
        801: report(801, [result(1, 'test_list_orders')]),
        802: report(802, [result(2, '仅限 Linux', { status: 'skipped' })]),
      },
    });
    await page.goto('/tasks/102');
    await expect(emptyResults(page)).toHaveText('已上报的 Job 中没有未通过的用例还有 1 个 Job 没有上报结果。');
    // 选择某个 Job 后，缺少的 Job 不在范围内
    await page.getByLabel('按 Job 筛选').selectOption({ label: 'api-tests' });
    await expect(emptyResults(page)).toHaveText('没有未通过的用例');
  });

  test('已隔离的用例执行异常：数量前后一致，并说明为什么仍然阻断', async ({ page }) => {
    const summary = { total: 2, passed: 1, failed: 0, error: 1, skipped: 0, quarantined: 1, quarantined_failed: 0 };
    await setupTasks(page, {
      groups: [
        group(102, {
          status: 'failed',
          jobs: [job(801, { status: 'failed', reasons: ['execution_error'], summary })],
          reasons: ['execution_error'],
          summary,
        }),
      ],
      reports: {
        801: report(801, [
          result(1, 'test_list_orders'),
          result(2, 'test_pay', {
            status: 'error',
            quarantined: true,
            error_type: 'environment',
            triage: { category: 'unknown', repairable: false },
          }),
        ]),
      },
    });
    await page.goto('/tasks/102');
    await expect(page.getByRole('heading', { name: 'CI 门禁阻断：1 条用例没有通过' })).toBeVisible();
    await expect(metric(page, '已隔离')).toHaveText('已隔离1其中失败 0 · 异常 1');
    await expect(filter(page, '已隔离未通过 1')).toBeVisible();
    await page.getByRole('button', { name: '查看详细原因' }).click();
    await expect(page.getByText(/已隔离的用例出错，同样会阻断。/)).toBeVisible();
  });

  test('重试次数是全部用例的合计，单独显示，不写在「重试后通过」下面', async ({ page }) => {
    // 2 条失败用例各重试 2 次，1 条重试 1 次后通过
    const summary = { total: 3, passed: 1, failed: 2, error: 0, skipped: 0, flaky: 1, retries: 5 };
    await setupTasks(page, {
      groups: [
        group(102, { status: 'failed', reasons: ['test_failed'], jobs: [job(801)], summary }),
        group(103, {
          status: 'failed',
          reasons: ['test_failed'],
          jobs: [job(802)],
          summary: { ...summary, passed: 0, failed: 3, flaky: 0, retries: 4 },
        }),
      ],
      reports: { 801: report(801, []), 802: report(802, []) },
    });
    await page.goto('/tasks/102');
    await expect(metric(page, '重试后通过')).toHaveText('重试后通过1');
    await expect(metric(page, '重试次数')).toHaveText('重试次数5全部用例合计');
    // 没有重试后通过的用例时，也能看到重试次数
    await page.goto('/tasks/103');
    await expect(metric(page, '重试次数')).toHaveText('重试次数4全部用例合计');
    await expect(metric(page, '重试后通过')).toHaveCount(0);
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`访客能看到全部结果，需要仓库权限的入口只对登录用户显示（${session}）`, async ({ page }) => {
      const requests = await setupTasks(page, { session });
      await page.goto('/tasks/102');
      await expect(results(page)).toHaveCount(3);
      await expect(page.getByRole('link', { name: 'CI 执行记录' })).toHaveCount(1);
      await expect(page.getByRole('link', { name: '原始报告入口' })).toHaveCount(session === 'user' ? 1 : 0);
      await expect(main(page).locator('.btn.primary')).toHaveCount(0);
      expect(requests.filter((item) => !item.startsWith('GET'))).toEqual([]);
    });
  }

  test('任务不存在、链接无效和服务异常分别说明', async ({ page }) => {
    let failing = true;
    const requests = await setupTasks(page, {
      override: async (route, path) => {
        if (!failing || !path.endsWith('/build-groups/102')) return false;
        await apiError(route, 503, 'boom');
        return true;
      },
    });
    const alert = main(page).getByRole('alert');
    await page.goto('/tasks/999');
    await expect(alert.getByRole('heading', { name: '未找到测试任务' })).toBeVisible();
    await expect(alert).toContainText('任务不存在，或者不属于当前项目。');
    await expect(alert.getByRole('button', { name: '重试' })).toHaveCount(0);

    await page.goto('/tasks/abc');
    await expect(page.getByRole('heading', { name: '无效的测试任务链接' })).toBeVisible();
    expect(requests.filter((item) => item.includes('/build-groups/NaN') || item.includes('/abc'))).toEqual([]);

    await page.goto('/tasks/102');
    await expect(alert.getByRole('heading', { name: '测试任务加载失败' })).toBeVisible();
    failing = false;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(results(page)).toHaveCount(3);
    await page.getByRole('button', { name: '返回测试任务列表' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
  });

  test('390px 宽度下列表和详情都不出现横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupTasks(page);
    for (const [path, ready] of [
      ['/tasks', tasks(page)],
      ['/tasks/102', results(page)],
    ] as const) {
      await page.goto(path);
      await expect(ready.first()).toBeVisible();
      expect(
        await main(page).evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });
});
