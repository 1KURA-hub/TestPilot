import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  analyzeEvidence,
  mapUiResultToScenarioStep,
} from '../src/components/generations/generationUtils';
import { publication, regression } from './support/designMocks';
import {
  attempt,
  check,
  evidence,
  generation,
  REPORT_URL,
  reuse,
  scenario,
  setupGeneration,
  uiResult,
  type Evidence,
} from './support/generationMocks';
import { recordToasts } from './support/toasts';
import { sid } from './support/knowledgeMocks';

/**
 * UX-6：生成任务详情与授权弹窗的视觉统一。
 * 状态用「状态点 + 文字」，证据用列表和分割线，只有需要处理的情况才用提示框；访客看不到无法执行的操作要求。
 */

const view = (page: Page) => page.getByTestId('generation-view');
/** 结论卡片：所有人第一眼看到的内容 */
const card = (page: Page) => view(page).locator('.ds-card').first();
const region = (page: Page, name: string) => view(page).getByRole('region', { name, exact: true });
const fold = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const badges = (scope: Locator) => scope.locator('.ui-status-badge');

/** CI 把断言以外的错误都记为 runner */
const ERRORED = check({ exit_code: 1, passed: 0, failure: 'runner' });
/** 第一次验证就停在页面操作 */
const ACTION_FAILED: Partial<Evidence> = {
  targets: [ERRORED],
  regression: null,
  counterexample: null,
  ui: [uiResult('collecting'), uiResult('validating', { failure_step: 'action' })],
};

async function expectNoPills(page: Page) {
  await expect(page.locator('main .pill, main [class*="pill-"]')).toHaveCount(0);
}

test.describe('UX-6 UI 步骤推导', () => {
  test('反例没有失败时判为未通过；已有测试失败时不归因到新场景', () => {
    const results = [
      uiResult('validating', { failure_step: 'assertion' }),
      uiResult('regression', { failure_step: 'assertion' }),
      uiResult('counterexample'),
      uiResult('counterexample', { failure_step: 'assertion' }),
    ];
    const steps = results.map((item, index) =>
      mapUiResultToScenarioStep(item, index, results, generation('playwright', [])),
    );
    expect(steps.map((item) => item.outcome)).toEqual([
      { kind: 'failed', label: '断言失败' },
      { kind: 'failed', label: '断言失败' },
      { kind: 'failed', label: '没有检出失败' },
      { kind: 'passed', label: '按预期检出失败' },
    ]);
    expect(steps[0].scenarioStep).toBe('场景期望：已发布');
    expect(steps[1].scenarioStep).toBe('已有的相关 UI 测试');
    expect(steps[1].symbols).toEqual([{ role: '关联测试', sid: sid(7, 18) }]);
  });

  test('检查出错时说明停在哪一步，不归因到执行环境', () => {
    const summary = (framework: 'pytest' | 'playwright', over: Partial<Evidence>) => {
      const item = attempt('failed', evidence(framework, over));
      return analyzeEvidence(generation(framework, [item]), item).firstFailure?.summary;
    };
    expect(summary('playwright', ACTION_FAILED)?.title).toBe('第 1 次验证：页面操作失败');
    expect(
      summary('playwright', {
        ...ACTION_FAILED,
        collection: ERRORED,
        targets: [],
        ui: [uiResult('collecting', { failure_step: 'collection' })],
      })?.title,
    ).toBe('测试收集失败');
    // CI 没有收集到测试时也会记为 preview，但收集阶段不启动预览服务
    const unloadable = {
      collection: ERRORED,
      targets: [],
      regression: null,
      counterexample: null,
      ui: [uiResult('collecting', { failure_step: 'preview' })],
    };
    expect(summary('playwright', unloadable)?.title).toBe('测试收集失败');
    expect(summary('playwright', unloadable)?.reason).toContain('文件无法加载');
    expect(
      summary('playwright', { ...unloadable, collection: check(), targets: [ERRORED], ui: [uiResult('collecting'), uiResult('validating', { failure_step: 'preview' })] }),
    ).toBeUndefined();
    // pytest 收集出错和被中断的退出码相同
    expect(
      summary('pytest', { collection: check({ exit_code: 2, collected: 0, passed: 0, failure: 'interrupted' }), targets: [] }),
    ).toEqual({
      title: '测试收集失败',
      reason: '可能是测试文件有导入或语法错误，也可能是执行被中断。',
    });
    // CI 不区分已有测试停在哪一步，断言失败也会记为 action
    const existing = summary('playwright', {
      regression: ERRORED,
      counterexample: null,
      ui: [
        uiResult('collecting'),
        ...Array.from({ length: 3 }, () => uiResult('validating')),
        uiResult('regression', { failure_step: 'action' }),
      ],
    });
    expect(existing?.title).toBe('关联流程回归：已有测试没有通过');
    expect(existing?.reason).toContain('不是新测试');
    // 接口测试没有阶段记录，不下结论
    expect(summary('pytest', { targets: [ERRORED], regression: null, counterexample: null })).toEqual({
      title: '第 1 次验证：执行出错',
      reason: '可能是测试代码报错，也可能是执行环境异常。',
    });
    // 只有中断、没有出错的检查时，沿用中断说明
    expect(summary('pytest', { targets: [], interruption: 'timeout' })).toBeUndefined();
  });
});

test.describe('UX-6 生成任务详情', () => {
  test('通过时用文字说明结论；展开后每项检查只有一个状态', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('pytest', [attempt('verified', evidence('pytest'))]),
    });
    await page.goto('/generations/90');
    await expect(page.getByTestId('verify-state')).toHaveText('通过');
    await expect(card(page).getByText('验证通过', { exact: true })).toBeVisible();
    await expect(view(page).locator('.ant-alert')).toHaveCount(0);
    await expect(page.locator('main h1')).toHaveCount(1);

    await expect(fold(page, '执行详情')).toHaveAttribute('aria-expanded', 'false');
    await fold(page, '执行详情').click();
    await expect(badges(region(page, '检查结果'))).toHaveText([
      '收集正常',
      '通过',
      '通过',
      '通过',
      '通过',
      '通过',
      '已检出断言失败',
    ]);
    await expect(region(page, '阶段进度').locator('[data-stage-state="done"]')).toHaveCount(8);
    await expect(badges(region(page, '数据清理与残留检查'))).toHaveText([
      '清理通过 · 无残留',
      '无残留 (absent)',
      '无残留 (absent)',
    ]);
    await expect(region(page, '首次失败')).toHaveCount(0);
    await expectNoPills(page);
  });

  test('折叠区内只用分割线，不再套带边框的盒子；完整校验值在技术信息中', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('playwright', [attempt('verified', evidence('playwright'))]),
    });
    await page.goto('/generations/90');
    await fold(page, '执行详情').click();
    await expect(page.getByTestId('playwright-ui-evidence').getByText('6/6 阶段记录')).toBeVisible();
    await expect(view(page).getByText('c'.repeat(64))).toHaveCount(0);
    await fold(page, '生成任务技术信息').click();
    for (const letter of ['a', 'c', 'e']) {
      await expect(view(page).getByText(letter.repeat(64))).toBeVisible();
    }
    const boxes = await view(page)
      .locator('.ui-tech-details-panel')
      .evaluateAll((panels) =>
        panels.flatMap((panel) =>
          [...panel.querySelectorAll('*:not(button)')]
            .filter((node) => {
              const style = getComputedStyle(node);
              return ['top', 'right', 'bottom', 'left'].every(
                (side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0,
              );
            })
            .map((node) => node.className),
        ),
      );
    expect(boxes).toEqual([]);
    await expectNoPills(page);
  });

  test('打开「显示技术细节」后，通过的任务也默认展开证据', async ({ page }) => {
    await setupGeneration(page, {
      showTechDetails: true,
      generation: generation('pytest', [attempt('verified', evidence('pytest'))]),
    });
    await page.goto('/generations/90');
    await expect(fold(page, '执行详情')).toHaveAttribute('aria-expanded', 'true');
    await expect(fold(page, '生成任务技术信息')).toHaveAttribute('aria-expanded', 'true');
  });

  test('执行中只用文字说明当前步骤，不使用提示框', async ({ page }) => {
    await setupGeneration(page, { generation: generation('pytest', [attempt('validating')]) });
    await page.goto('/generations/90');
    await expect(page.getByTestId('verify-state')).toHaveText('验证中');
    await expect(card(page).getByText('CI 正在验证新测试。')).toBeVisible();
    await expect(card(page).locator('.ant-alert')).toHaveCount(0);
    await fold(page, '执行详情').click();
    await expect(region(page, '阶段进度').locator('[data-stage-state="active"]')).toContainText('进行中');
    await expect(region(page, '检查结果')).toHaveCount(0);
  });

  test('没有收集到测试：标出异常数量，没有执行的检查不算失败', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('pytest', [
        attempt(
          'blocked',
          evidence('pytest', {
            collection: check({ collected: 0, passed: 0 }),
            targets: [],
            regression: null,
            counterexample: null,
          }),
        ),
      ]),
    });
    await page.goto('/generations/90');
    await expect(card(page).locator('.ant-alert')).toContainText('没有准确识别到新增的测试');
    const checks = region(page, '检查结果');
    await expect(badges(checks)).toHaveText([
      '收集为零 · 阻断',
      '通过',
      '未上报',
      '未上报',
      '未上报',
      '未上报',
      '未上报',
    ]);
    await expect(checks.locator('.ui-status-badge--neutral')).toHaveCount(5);
    await expect(checks.getByText('收集 0/1', { exact: true })).toHaveClass('gv-bad');
    await expect(checks.getByText('跳过 0', { exact: true })).not.toHaveClass(/gv-bad/);
  });

  test('UI 测试失败时说明停在哪一步，并可以打开相关封装', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('playwright', [
        attempt(
          'blocked',
          evidence('playwright', {
            targets: [check({ exit_code: 1, passed: 0, failure: 'runner' })],
            regression: null,
            counterexample: null,
            ui: [
              uiResult('collecting'),
              uiResult('validating', {
                failure_step: 'action',
                screenshot_sha256: 'f'.repeat(64),
                residue: 'present',
              }),
            ],
          }),
        ),
      ]),
    });
    await page.goto('/generations/90');
    const steps = page.getByTestId('playwright-ui-evidence');
    await expect(steps.getByText('2/6 阶段记录，不完整或有异常')).toBeVisible();
    const row = steps.getByRole('listitem').nth(1);
    // 一个主状态，加一个必要的辅助状态
    await expect(badges(row)).toHaveText(['页面操作失败', '服务端存在残留 (present)']);
    await expect(row).toContainText('第 1 次验证');
    await expect(row.getByText('场景操作：提交草稿')).toBeVisible();
    await expect(row).toContainText('validating / action');
    await expect(row.getByRole('link', { name: '前往 CI 私有制品查看截图' })).toHaveAttribute('href', REPORT_URL);
    await expectNoPills(page);

    await row.getByRole('button', { name: 'FeedPage.submit', exact: true }).click();
    await expect(page.locator('.ant-drawer').getByText('FeedPage.submit · 方法')).toBeVisible();
  });

  test('页面操作失败：顶部、首次失败和检查结果说法一致，不写成环境异常', async ({ page }) => {
    const state = await setupGeneration(page, {
      generation: generation('playwright', [attempt('failed', evidence('playwright', ACTION_FAILED))], {
        retryable: true,
      }),
    });
    await page.goto('/generations/90');
    const alert = card(page).locator('.ant-alert');
    await expect(alert).toContainText('第 1 次验证：页面操作失败');
    await expect(alert).toContainText('可能是元素定位变化、等待超时或前置状态不对');
    await expect(alert).toContainText('如果修改了仓库代码，需要重新设计场景');
    await expect(region(page, '首次失败')).toContainText('页面操作失败');
    // 依次为测试收集、类型检查、三次验证、关联流程和反例
    await expect(badges(region(page, '检查结果')).nth(2)).toHaveText('页面操作失败');
    await expect(view(page)).not.toContainText(/执行环境异常|执行中断/);

    state.generation = generation(
      'pytest',
      [attempt('failed', evidence('pytest', { targets: [ERRORED], regression: null, counterexample: null }))],
      { retryable: true },
    );
    await page.reload();
    await expect(alert).toContainText('第 1 次验证：执行出错');
    await expect(alert).toContainText('可能是测试代码报错，也可能是执行环境异常');
    // 原始代码只在执行详情中
    await expect(alert).not.toContainText('runner');
    await expect(badges(region(page, '检查结果')).nth(2)).toHaveText('执行出错 (runner)');
  });

  test('关联的已有测试：有名称时显示名称，没有时显示链接文字，不显示编号', async ({ page }) => {
    const item = generation('pytest', [attempt('verified', evidence('pytest'))]);
    const state = await setupGeneration(page, {
      generation: item,
      publications: [
        publication({ status: 'admitted', regressions: [regression('failed'), regression('skipped')] }),
      ],
    });
    await page.goto('/generations/90');
    await fold(page, '执行详情').click();
    const checks = region(page, '检查结果');
    await expect(checks).toContainText('关联测试：查看详情');
    await expect(checks).not.toContainText('7-0000');
    await checks.getByRole('button', { name: '查看详情' }).click();
    const drawer = page.locator('.ant-drawer');
    await expect(drawer.getByText('test_get_order').first()).toBeVisible();
    // 入库之后再被跳过，不能写成未入库
    await expect(badges(drawer.getByTestId('symbol-publications-card'))).toHaveText([
      '已入库',
      '仅跳过',
      '仅跳过',
      '已执行且失败',
    ]);

    state.generation = {
      ...item,
      approval: {
        ...item.approval,
        evidence: {
          ...item.approval.evidence,
          matches: [
            {
              sid: sid(7, 4),
              name: 'test_get_order',
              source_url: 'https://github.com/devflow/app/blob/main/tests/api/test_order.py',
              matched: [],
              note_id: null,
            },
          ],
        },
      },
    };
    await page.reload();
    await fold(page, '执行详情').click();
    await expect(checks.getByRole('button', { name: 'test_get_order', exact: true })).toBeVisible();
    await fold(page, '生成任务技术信息').click();
    await expect(
      page.getByTestId('frozen-pytest-intent').getByRole('button', { name: 'test_get_order', exact: true }),
    ).toBeVisible();
  });

  test('类型检查没有通过、测试没有运行时，不写成服务端有残留', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('playwright', [
        attempt(
          'blocked',
          evidence('playwright', {
            project_exit_code: 2,
            targets: [],
            regression: null,
            counterexample: null,
            ui: [uiResult('collecting')],
          }),
        ),
      ]),
    });
    await page.goto('/generations/90');
    await expect(card(page)).toContainText('有检查项没有通过，不能提交');
    await expect(card(page).getByText('没有确认测试数据已清理')).toHaveCount(0);
    await expect(view(page).getByText('测试没有运行', { exact: true })).toBeVisible();
    await expect(view(page).getByText(/服务端残留$|残留未确认|存在残留/)).toHaveCount(0);
  });

  test('自动刷新遇到一次请求失败：保留内容，继续刷新，不反复弹出提示', async ({ page }) => {
    await page.clock.install();
    const toasts = await recordToasts(page);
    const state = await setupGeneration(page, { generation: generation('pytest', [attempt('validating')]) });
    await page.goto('/generations/90');
    const autoRefresh = page.getByRole('switch', { name: '自动刷新' });
    await autoRefresh.click();
    await expect(autoRefresh).toBeChecked();

    state.failStatus = 502;
    await page.clock.fastForward(5000);
    const notice = page.locator('.ant-alert').filter({ hasText: '刷新失败，显示的是上次结果' });
    await expect(notice).toBeVisible();
    await expect(card(page).getByText('CI 正在验证新测试。')).toBeVisible();
    await expect(autoRefresh).toBeChecked();

    state.failStatus = null;
    state.generation = generation('pytest', [attempt('verified', evidence('pytest'))]);
    await page.clock.fastForward(5000);
    await expect(page.getByTestId('verify-state')).toHaveText('通过');
    // 提示一直保留到刷新成功
    await expect(notice).toHaveCount(0);
    expect(await toasts()).toEqual([]);
  });

  test('刷新时发现没有权限，或打开的另一个任务加载失败，不保留之前的内容', async ({ page }) => {
    const state = await setupGeneration(page, { generation: generation('pytest', [attempt('validating')]) });
    await page.goto('/generations/90');
    await expect(view(page)).toBeVisible();
    state.failStatus = 500;
    await page.evaluate(() => {
      window.history.pushState({ idx: 1 }, '', '/generations/91');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByText('加载生成任务失败', { exact: true })).toBeVisible();
    await expect(view(page)).toHaveCount(0);

    state.failStatus = null;
    await page.goto('/generations/90');
    await expect(view(page)).toBeVisible();
    state.failStatus = 403;
    await view(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(page.getByText('无权限查看该生成任务', { exact: true })).toBeVisible();
    await expect(view(page)).toHaveCount(0);
  });

  test('在场景页内刷新验证结果失败时，同样保留内容', async ({ page }) => {
    const state = await setupGeneration(page, {
      scenario: scenario('pytest', { status: 'confirmed' }),
      generation: generation('pytest', [attempt('validating')]),
    });
    await page.goto('/design/70');
    await expect(card(page).getByText('CI 正在验证新测试。')).toBeVisible();
    state.failStatus = 502;
    await view(page).getByRole('button', { name: '刷新', exact: true }).click();
    const notice = page.locator('.ant-alert').filter({ hasText: '刷新失败，显示的是上次结果' });
    await expect(notice).toBeVisible();
    await expect(card(page).getByText('CI 正在验证新测试。')).toBeVisible();
    state.failStatus = null;
    await view(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(notice).toHaveCount(0);
  });

  test('数据没有清理干净：逐项标出残留、未删除和顺序错误', async ({ page }) => {
    await setupGeneration(page, {
      generation: generation('pytest', [
        attempt(
          'cleanup_blocked',
          evidence('pytest', {
            registered_count: 3,
            cleanup: [
              { kind: 'environment', resource_hash: '4'.repeat(64), removed: true, residue: 'absent' },
              { kind: 'order', resource_hash: '3'.repeat(64), removed: false, residue: 'present' },
            ],
          }),
        ),
      ]),
    });
    await page.goto('/generations/90');
    const cleanup = region(page, '数据清理与残留检查');
    await expect(badges(cleanup)).toHaveText([
      '清理阻断 · 不可跳过',
      '无残留 (absent)',
      '存在残留 (present)',
      '未删除',
    ]);
    await expect(cleanup.getByText('顺序不对，测试环境应当最后回收')).toBeVisible();
    await expect(cleanup.getByText('3 项', { exact: true })).not.toHaveClass(/gv-bad/);
    await expect(cleanup.getByText('2 项', { exact: true })).toHaveClass('gv-bad');
    await expect(cleanup.getByText('缺失或顺序不对')).toHaveClass('gv-bad');
  });

  test('已授权的内容列出每个封装，不显示参数值', async ({ page }) => {
    const state = await setupGeneration(page, {
      generation: generation('playwright', [attempt('waiting')]),
    });
    await page.goto('/generations/90');
    await fold(page, '生成任务技术信息').click();
    const intent = page.getByTestId('frozen-playwright-intent');
    await expect(intent.getByRole('button')).toHaveCount(7);
    await expect(intent.getByText('位置参数数：1')).toBeVisible();
    await expect(intent).not.toContainText('草稿标题');

    state.generation = generation('pytest', [attempt('waiting')]);
    await page.reload();
    await fold(page, '生成任务技术信息').click();
    const pytest = page.getByTestId('frozen-pytest-intent');
    await expect(pytest.getByText('order_id', { exact: true })).toBeVisible();
    await expect(pytest).not.toContainText('A-1001');
    await expect(pytest.getByText('HTTP 404')).toBeVisible();
  });

  test('重试处理中保持焦点且不会重复提交；冲突时给出刷新入口', async ({ page }) => {
    const expired = attempt('expired', null, { report_url: null });
    let release = () => {};
    const state = await setupGeneration(page, {
      generation: generation('pytest', [expired], { retryable: true }),
      onRetry: async (count) => {
        if (count === 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return null;
        }
        return generation('pytest', [expired, attempt('waiting', null, { number: 2, report_url: null })]);
      },
    });
    await page.goto('/generations/90');
    const retry = page.getByRole('button', { name: '重试生成任务' });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(retry).toHaveAttribute('aria-busy', 'true');
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => state.retries).toBe(1);
    release();
    await expect(card(page)).toContainText('这次验证不能重试，请刷新查看最新状态。');
    await expect(card(page).getByRole('button', { name: '刷新最新状态' })).toBeVisible();
    expect(state.retries).toBe(1);

    await retry.click();
    await expect(page.getByRole('tab', { name: '#2 等待 CI' })).toHaveAttribute('aria-selected', 'true');
    await expect(card(page)).toContainText('请在 GitHub 上运行测试生成工作流');
    await page.getByRole('tab', { name: '#1 失败' }).click();
    await expect(card(page)).toContainText('CI 没有在规定时间内返回结果');
  });

  test('重试冲突后刷新：只保留最新的说明，不再显示重试失败', async ({ page }) => {
    const expired = attempt('expired', null, { report_url: null });
    const state = await setupGeneration(page, {
      generation: generation('pytest', [expired], { retryable: true }),
      onRetry: async () => null,
    });
    await page.goto('/generations/90');
    await page.getByRole('button', { name: '重试生成任务' }).click();
    const failure = card(page).locator('.ant-alert').filter({ hasText: '重试失败' });
    await expect(failure).toBeVisible();
    state.generation = generation('pytest', [expired], { stale: true });
    await failure.getByRole('button', { name: '刷新最新状态' }).click();
    await expect(card(page)).toContainText('这次验证不再有效');
    await expect(failure).toHaveCount(0);
  });

  test('编号不正确时说明原因并返回设计页', async ({ page }) => {
    await setupGeneration(page);
    await page.goto('/generations/abc');
    await expect(page.getByText('生成任务编号不正确', { exact: true })).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: '重试' })).toHaveCount(0);
    await page.getByRole('button', { name: '返回 AI 用例设计' }).click();
    await expect(page).toHaveURL(/\/design$/);
  });

  test('390px 宽、浅色主题下证据不超出屏幕，状态使用主题颜色', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => window.localStorage.setItem('aitp-theme', 'light'));
    await setupGeneration(page, {
      showTechDetails: true,
      generation: generation('playwright', [attempt('verified', evidence('playwright'))]),
    });
    await page.goto('/generations/90');
    await expect(page.getByTestId('frozen-playwright-intent')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(badges(page.getByTestId('verify-state'))).toHaveCSS('color', 'rgb(8, 121, 96)');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    for (const panel of await view(page).locator('.ui-tech-details-panel').all()) {
      expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('UX-6 访客查看生成任务', () => {
  test('只说明进展和原因，不要求访客操作', async ({ page }) => {
    const state = await setupGeneration(page, { session: 'readonly' });
    const interrupted = evidence('pytest', { targets: [], interruption: 'timeout' });
    for (const [current, message] of [
      [generation('pytest', [attempt('waiting')]), '等待仓库 CI 开始执行'],
      [generation('pytest', [attempt('expired')], { retryable: true }), 'CI 没有在规定时间内返回结果'],
      [generation('pytest', [attempt('failed', interrupted)], { retryable: true }), '中断原因：任务超时。'],
      [generation('pytest', [attempt('assertion_failed', evidence('pytest'))]), '实际结果与预期不一致。'],
      [generation('pytest', [attempt('cleanup_blocked', evidence('pytest'))]), '不能提交'],
      [generation('pytest', [attempt('expired')], { stale: true }), '这次验证不再有效'],
    ] as const) {
      state.generation = current;
      await page.goto('/generations/90');
      await expect(card(page), message).toContainText(message);
      await expect(card(page), message).not.toContainText('请');
      await expect(page.locator('main').getByRole('button', { name: /重试|修复已有脚本/ })).toHaveCount(0);
    }
    // 等待 CI 是仓库成员的事，访客不需要处理，不使用提示框
    state.generation = generation('pytest', [attempt('waiting')]);
    await page.reload();
    await expect(card(page).getByText('等待仓库 CI 开始执行。')).toBeVisible();
    await expect(card(page).locator('.ant-alert')).toHaveCount(0);
  });

  test('截图需要仓库权限，访客只看到保存位置', async ({ page }) => {
    await setupGeneration(page, {
      session: 'readonly',
      showTechDetails: true,
      generation: generation('playwright', [attempt('verified', evidence('playwright'))]),
    });
    await page.goto('/generations/90');
    const screenshot = page.getByTestId('ui-screenshot-5');
    await expect(screenshot).toContainText('需要仓库权限才能查看');
    await expect(screenshot.getByRole('link')).toHaveCount(0);
    await expect(page.getByTestId('frozen-playwright-intent')).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: '修复已有脚本' })).toHaveCount(0);
    await expectNoPills(page);
  });
});

test.describe('UX-6 授权弹窗', () => {
  const openModal = async (page: Page) => {
    await page.goto('/design/70');
    await page.getByRole('button', { name: '确认并授权生成' }).first().click();
    const modal = page.locator('.ant-modal').filter({ hasText: '确认并授权生成' });
    await expect(modal).toBeVisible();
    return modal;
  };
  const submit = (modal: Locator) => modal.getByRole('button', { name: '确认并授权' });

  test('多个问题合并成一处说明，解决前不能授权', async ({ page }) => {
    await setupGeneration(page, {
      // 预期不是状态码，且没有选用测试夹具
      scenario: scenario('pytest', { expected: '订单不存在', symbolIds: [sid(7, 2), sid(7, 3)] }),
    });
    const modal = await openModal(page);
    const issues = modal.getByRole('region', { name: '授权前需要处理' });
    await expect(issues.getByRole('heading')).toHaveText('授权前需要处理（2）');
    await expect(issues).toContainText('这项预期暂不支持自动生成');
    await expect(issues).toContainText('还缺少可复用的测试封装');
    await expect(modal.locator('.ant-alert')).toHaveCount(0);
    await expect(submit(modal)).toBeDisabled();
  });

  test('接口测试：错误显示在对应字段下方，修改后消失', async ({ page }) => {
    const state = await setupGeneration(page, { scenario: scenario('pytest') });
    const modal = await openModal(page);
    await expect(modal.getByText('test_get_order')).toBeVisible();
    await expect(modal.getByRole('region', { name: '授权前需要处理' })).toHaveCount(0);

    const status = modal.getByLabel('预期 HTTP 状态码（必填）');
    await status.fill('');
    await submit(modal).click();
    await expect(modal.getByRole('alert')).toHaveText('请填写 100–599 之间的状态码');
    await expect(status).toHaveAttribute('aria-invalid', 'true');
    await status.fill('404');
    await expect(modal.getByRole('alert')).toHaveCount(0);

    await modal.getByRole('button', { name: '添加参数' }).click();
    await submit(modal).click();
    await expect(modal.getByRole('alert')).toHaveText('第 1 个参数：请填写参数名');
    expect(state.reviews).toEqual([]);

    await modal.getByLabel('参数名').fill('order_id');
    await modal.getByLabel('参数值').fill('A-1001');
    await submit(modal).click();
    await expect(modal).toBeHidden();
    expect(state.reviews).toHaveLength(1);
    expect(state.reviews[0].native).toMatchObject({
      fixture: sid(7, 1),
      client: sid(7, 2),
      method: sid(7, 3),
      regression: sid(7, 4),
      arguments: { order_id: 'A-1001' },
      expected_status: 404,
    });
  });

  test('UI 测试：只有选中的页面对象重名时才需要处理，改选后可以授权', async ({ page }) => {
    const item = scenario('playwright');
    const { evidence: proof } = item.current;
    const extra = [
      reuse([19, 'FeedPage', 'page', 'tests/e2e/legacy/FeedPage.ts', '(page)', [15]]),
      reuse([20, 'HomePage', 'page', 'tests/e2e/pages/HomePage.ts', '(page)', [21]]),
      reuse([21, 'HomePage.open', 'method', 'tests/e2e/pages/HomePage.ts', '()', []]),
    ];
    proof.symbols.push(...extra);
    proof.design!.symbol_ids.push(...extra.map((symbol) => symbol.sid));
    proof.symbols
      .find((symbol) => symbol.sid === sid(7, 12))!
      .dependency_ids.push(sid(7, 19), sid(7, 20));
    const state = await setupGeneration(page, { scenario: item });
    const modal = await openModal(page);
    const pick = async (field: string, option: string) => {
      await modal.locator('.ant-select').filter({ has: page.locator(field) }).click();
      await page
        .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
        .filter({ hasText: option })
        .click();
    };
    await pick('#pw-data-fixture', 'data · tests/e2e/fixtures.ts');
    const issues = modal.getByRole('region', { name: '授权前需要处理' });
    await expect(issues.getByRole('heading')).toHaveText('授权前需要处理（1）');
    await expect(issues).toContainText('有多个同名的页面对象（FeedPage）');
    await expect(issues).toContainText('或改选其他页面对象');
    await expect(submit(modal)).toBeDisabled();

    await pick('#pw-page', 'HomePage · tests/e2e/pages/HomePage.ts');
    await expect(submit(modal)).toBeEnabled();
    await expect(issues).toHaveCount(0);
    await submit(modal).click();
    await expect(modal).toBeHidden();
    expect(state.reviews[0].native).toMatchObject({ page: sid(7, 20), method: sid(7, 21) });
  });

  test('UI 测试：写入数据的目录必须选择清理方法，预期内容不合规时就地提示', async ({ page }) => {
    const state = await setupGeneration(page, { scenario: scenario('playwright') });
    const modal = await openModal(page);
    await expect(modal.getByText('existing feed flow')).toBeVisible();
    await expect(submit(modal)).toBeDisabled();
    await modal.locator('.ant-select').filter({ has: page.locator('#pw-data-fixture') }).click();
    await page
      .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
      .filter({ hasText: 'data · tests/e2e/fixtures.ts' })
      .click();
    await expect(modal.getByText('DataHelper.track')).toBeVisible();

    const expected = modal.getByLabel('预期结果（必填）');
    await expected.fill('已发布/成功');
    await submit(modal).click();
    await expect(modal.getByRole('alert')).toHaveText('只能包含文字、数字、下划线、空格和连字符，最多 100 个字符');
    expect(state.reviews).toEqual([]);
    await expected.fill('已发布');
    await expect(modal.getByRole('alert')).toHaveCount(0);
    await submit(modal).click();
    await expect(modal).toBeHidden();
    expect(state.reviews[0].native).toMatchObject({
      framework: 'playwright',
      expected: '已发布',
      data_fixture: sid(7, 14),
      track: sid(7, 17),
      regression: sid(7, 18),
      arguments: [],
    });
  });
});
