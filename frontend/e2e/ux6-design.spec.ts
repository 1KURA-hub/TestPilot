import { expect, test, type Page } from '@playwright/test';
import {
  describePublication,
  describeRegression,
  getPublicationLifecycleStages,
  type Publication,
} from '../src/components/generations/publicationUtils';
import {
  generation,
  publication,
  pullEvent,
  regression,
  scenario,
  setupDesign,
  SHA_MERGE,
} from './support/designMocks';
import { sync } from './support/knowledgeMocks';

/**
 * UX-6：AI 用例设计与 Draft PR 提交的视觉统一，以及访客体验。
 * 状态用「状态点 + 文字」，进展说明用普通文字，只有需要处理的情况才用提示框。
 */

const main = (page: Page) => page.locator('main');
const section = (page: Page) => page.getByTestId('publication-section');
const fold = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const PR_URL = 'https://github.com/devflow/app/pull/71';

/** 每种发布状态，以及是否需要用户注意或处理 */
const STATES: Array<{ name: string; pub: Partial<Publication>; text: string; alert: boolean }> = [
  { name: 'requested', pub: { status: 'requested' }, text: '已申请，等待仓库 CI 创建 Draft PR', alert: true },
  { name: 'draft', pub: { status: 'draft', pr_url: PR_URL }, text: 'Draft PR #71 已创建，等待人工审核', alert: false },
  { name: 'review', pub: { status: 'review', pr_url: PR_URL }, text: 'PR #71 审核中（仍需人工合并）', alert: false },
  { name: 'rejected', pub: { status: 'rejected' }, text: 'PR 审核已驳回（未入库）', alert: true },
  { name: 'closed', pub: { status: 'closed' }, text: 'PR 未合并已关闭（未入库）', alert: true },
  { name: 'changed', pub: { status: 'changed' }, text: '旧验证结果失效', alert: true },
  { name: 'merged', pub: { status: 'merged' }, text: '已合并待回归 · 尚未确认入库', alert: false },
  { name: 'merged/missing', pub: { status: 'merged', regressions: [regression('missing')] }, text: '合并后未发现新增用例', alert: true },
  { name: 'merged/uncollected', pub: { status: 'merged', regressions: [regression('uncollected')] }, text: '默认分支未收集到该用例', alert: true },
  { name: 'merged/skipped', pub: { status: 'merged', regressions: [regression('skipped')] }, text: '常规回归仅跳过', alert: true },
  { name: 'admitted', pub: { status: 'admitted', regressions: [regression('passed')] }, text: '默认分支常规回归已确认执行', alert: false },
  { name: 'admitted/failed', pub: { status: 'admitted', regressions: [regression('failed')] }, text: '最近常规回归执行失败', alert: true },
  { name: 'admitted/failed+skipped', pub: { status: 'admitted', regressions: [regression('failed'), regression('skipped')] }, text: '最近常规回归仅跳过', alert: true },
  { name: 'admitted/passed+uncollected', pub: { status: 'admitted', regressions: [regression('passed'), regression('uncollected')] }, text: '最近常规回归没有有效结果', alert: true },
  { name: 'removed', pub: { status: 'removed' }, text: '历史记录已保留', alert: false },
];

/** 代码合并并重新同步后，后端会把任务标记为过期 */
const synced = (pub: Partial<Publication>) =>
  generation({
    stale: true,
    publish_blockers: ['stale', 'already_requested', 'source_changed'],
    publication: publication({ pr_url: PR_URL, merge_sha: SHA_MERGE, ...pub }),
  });

test.describe('UX-6 发布状态推导', () => {
  test('只有需要注意或处理的状态使用提示框，访客看不到操作要求', () => {
    for (const { name, pub, text, alert } of STATES) {
      const note = describePublication(publication(pub));
      expect(note.title, name).toContain(text);
      expect(note.tone !== 'hint', name).toBe(alert);
      // 操作要求只放在 action 中，reason 对所有人显示
      expect(note.reason, name).not.toContain('请');
      // 只有最近一次回归通过，才能写「并通过」
      expect(note.reason.includes('并通过'), name).toBe(name === 'admitted');
    }
  });

  test('回归记录：入库之后再被跳过或没有有效结果，不写成未入库', () => {
    const items = (['skipped', 'uncollected', 'failed', 'skipped', 'uncollected'] as const).map((outcome) =>
      regression(outcome),
    );
    expect(items.map((_, index) => describeRegression(items, index).label)).toEqual([
      '仅跳过（未入库）',
      '未收集（未入库）',
      '已执行且失败',
      '仅跳过',
      '没有有效结果',
    ]);
    // 测试可能执行过，只是结果没有被采用
    for (const index of [1, 4]) {
      expect(describeRegression(items, index).detail).not.toContain('没有执行');
    }
  });

  test('五个环节的状态与发布进展一致', () => {
    const stages = (pub: Partial<Publication> | null) =>
      getPublicationLifecycleStages(generation({ publication: pub && publication(pub) })).map((item) => [
        item.status,
        item.summary,
      ]);
    expect(stages(null)).toEqual([]);
    expect(stages({ status: 'draft', pr_url: PR_URL })).toEqual([
      ['passed', '已通过'],
      ['passed', '已申请'],
      ['pending_review', 'Draft #71'],
      ['neutral', '待合并'],
      ['neutral', '未入库'],
    ]);
    expect(stages({ status: 'merged', regressions: [regression('skipped')] }).slice(2)).toEqual([
      ['passed', '已完成'],
      ['passed', '已合并'],
      ['flaky_passed', '仅跳过'],
    ]);
    const admission = (...outcomes: Parameters<typeof regression>[0][]) =>
      stages({ status: 'admitted', regressions: outcomes.map((outcome) => regression(outcome)) })[4];
    expect(admission('passed')).toEqual(['passed', '已入库']);
    expect(admission('failed')).toEqual(['failed', '已执行且失败']);
    expect(admission('failed', 'skipped')).toEqual(['flaky_passed', '最近仅跳过']);
    expect(admission('passed', 'uncollected')).toEqual(['flaky_passed', '最近没有有效结果']);
    expect(stages({ status: 'closed' }).slice(2)).toEqual([
      ['failed', '已关闭'],
      ['neutral', '未合并'],
      ['neutral', '未入库'],
    ]);
  });
});

test.describe('UX-6 提交 Draft PR', () => {
  test('每种状态只有一处说明，进展用文字，需要处理时用提示框', async ({ page }) => {
    const state = await setupDesign(page);
    for (const { name, pub, text, alert } of STATES) {
      state.generation = generation({ publish_blockers: ['already_requested'], publication: publication(pub) });
      await page.goto('/generations/701');
      await expect(page.getByTestId('publication-banner'), name).toContainText(text);
      await expect(section(page).locator('.ant-alert'), name).toHaveCount(alert ? 1 : 0);
      await expect(section(page).locator('.pill'), name).toHaveCount(0);
      await expect(section(page).locator('[data-pub-stage] .ui-status-badge'), name).toHaveCount(5);
    }
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`合并并重新同步后任务一定会过期，不再要求重新设计（${session}）`, async ({ page }) => {
      const state = await setupDesign(page, { session });
      const summary = page.getByTestId('generation-view').locator('.ds-card').first();
      for (const [pub, text, polling] of [
        [{ status: 'merged' }, '已合并待回归', true],
        [{ status: 'merged', regressions: [regression('skipped')] }, '常规回归仅跳过', true],
        [{ status: 'admitted', regressions: [regression('passed')] }, '现在是正式的回归用例', false],
        [{ status: 'removed' }, '已移除', false],
      ] as const) {
        state.generation = synced({ ...pub, regressions: 'regressions' in pub ? [...pub.regressions] : [] });
        await page.goto('/generations/701');
        await expect(page.getByTestId('publication-banner'), text).toContainText(text);
        await expect(summary, text).toContainText('验证通过');
        await expect(summary, text).not.toContainText(/重新设计|不再有效|已过期/);
        await expect(page.getByRole('button', { name: '重试生成任务' }), text).toHaveCount(0);
        // 还在等待回归结果时可以继续自动刷新
        await expect(page.getByRole('switch', { name: '自动刷新' }), text).toHaveCount(polling ? 1 : 0);
      }

      // 还没有提交的任务过期后，仍然需要重新设计
      state.generation = generation({ stale: true, publish_blockers: ['stale'] });
      await page.reload();
      await expect(summary).toContainText('这次验证不再有效');
    });
  }

  test('等待回归期间任务过期，已打开的自动刷新不会关闭', async ({ page }) => {
    const state = await setupDesign(page, {
      generation: generation({
        publish_blockers: ['already_requested'],
        publication: publication({ status: 'merged', pr_url: PR_URL, merge_sha: SHA_MERGE }),
      }),
    });
    await page.goto('/generations/701');
    const autoRefresh = page.getByRole('switch', { name: '自动刷新' });
    await autoRefresh.click();
    await expect(autoRefresh).toBeChecked();
    state.generation = synced({ status: 'merged', regressions: [regression('skipped')] });
    await main(page).getByRole('button', { name: '刷新', exact: true }).click();
    await expect(page.getByTestId('publication-banner')).toContainText('常规回归仅跳过');
    await expect(autoRefresh).toBeChecked();
  });

  test('提交冲突后刷新：错误提示消失，原因只在下方列出一次', async ({ page }) => {
    const state = await setupDesign(page, {
      generation: generation(),
      // 场景有新版本、快照也过期时，后端会返回两个 stale
      publishError: { status: 409, message: 'stale, stale, source_changed' },
    });
    await page.goto('/generations/701');
    await page.getByTestId('request-draft-pr-btn').click();
    await page.getByTestId('confirm-draft-pr-btn').click();
    const alert = page.getByTestId('publish-error-alert');
    await expect(alert.locator('.ant-alert-message')).toHaveText('发布申请冲突');
    await expect(alert.locator('.ant-alert-description')).toHaveText(
      '场景或知识版本已更新；仓库代码已更新，需要重新验证',
    );

    state.generation = generation({ stale: true, publish_blockers: ['stale', 'stale', 'source_changed'] });
    await alert.getByRole('button', { name: '刷新最新状态' }).click();
    await expect(page.getByTestId('publish-blocked-pill')).toHaveText('暂时不能提交（2 项）');
    await expect(page.getByTestId('publish-blockers-list').locator('.ds-issue-title')).toHaveText([
      '场景或知识版本已更新',
      '仓库代码已更新，需要重新验证',
    ]);
    await expect(alert).toHaveCount(0);
  });

  test('PR 事件与回归记录每行一个状态，编号和提交为普通文字', async ({ page }) => {
    await setupDesign(page, {
      generation: generation({
        publish_blockers: ['already_requested'],
        publication: publication({
          status: 'admitted',
          pr_url: PR_URL,
          merge_sha: SHA_MERGE,
          events: [
            pullEvent(),
            pullEvent({
              state: 'merged',
              action: 'observe',
              event: 'push',
              run_id: 603,
              run_number: 3,
              merge_sha: SHA_MERGE,
              group_id: 94,
              ancestry: 'ahead',
              full_regression: true,
            }),
          ],
          regressions: [
            regression('skipped', { group_id: 90 }),
            regression('passed', { group_id: 94, run_id: 402, result_id: 802 }),
          ],
        }),
      }),
    });
    await page.goto('/generations/701');

    // 最近的回归在前
    const regressions = section(page).getByRole('list', { name: '默认分支回归记录' }).getByRole('listitem');
    await expect(regressions).toHaveText([/^常规回归通过.*测试任务 #94.*报告 #402/, /^仅跳过（未入库）.*测试任务 #90/]);
    await expect(regressions.locator('.ui-status-badge')).toHaveCount(2);

    // 提交号与 PR 事件只在技术信息中
    await expect(page.getByTestId('publication-events')).toHaveCount(0);
    await expect(section(page).getByText(SHA_MERGE)).toHaveCount(0);
    await section(page).getByRole('button', { name: /^发布技术信息/ }).click();
    const events = section(page).getByRole('list', { name: 'PR 事件' }).getByRole('listitem');
    await expect(events).toHaveText([
      /^Draft PR.*#1 · publish · workflow_dispatch · PR #71 · head b2b2b2b/,
      /^已合并.*#2 · observe · push · PR #71 · head b2b2b2b · merge d4d4d4d · 合并提交后代 \(ahead\).*常规全量回归/,
    ]);
    await expect(events.locator('.ui-status-badge')).toHaveText(['Draft PR', '已合并']);
    await expect(events.nth(1).getByRole('link', { name: 'run #3 · attempt 1' })).toHaveAttribute(
      'href',
      'https://github.com/devflow/app/actions/runs/603',
    );
    await expect(section(page).getByRole('link', { name: SHA_MERGE }).first()).toHaveAttribute(
      'href',
      `https://github.com/devflow/app/commit/${SHA_MERGE}`,
    );
    await expect(section(page).getByText('candidate_sha256')).toBeVisible();
    await expect(section(page).locator('.pill')).toHaveCount(0);

    await regressions.first().getByRole('button', { name: '报告 #402' }).click();
    await expect(page).toHaveURL(/\/runs\/402\/report$/);
  });

  test('确认弹窗用文字说明；打开「显示技术细节」后技术信息默认展开', async ({ page }) => {
    await setupDesign(page, { generation: generation(), showTechDetails: true });
    await page.goto('/generations/701');
    await expect(page.getByTestId('publish-ready-pill')).toHaveText('可以提交');
    await page.getByTestId('request-draft-pr-btn').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('仅创建 Draft PR，不会自动合并')).toBeVisible();
    await expect(dialog.locator('.ant-alert')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '技术信息', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByText('candidate_sha256')).toBeVisible();
  });

  test('390px 宽时回归记录和技术信息不超出卡片', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupDesign(page, {
      generation: generation({
        publish_blockers: ['already_requested'],
        publication: publication({
          status: 'admitted',
          pr_url: PR_URL,
          merge_sha: SHA_MERGE,
          events: [pullEvent({ state: 'merged', merge_sha: SHA_MERGE, group_id: 94, ancestry: 'identical' })],
          regressions: [regression('failed', { run_id: 402 })],
        }),
      }),
    });
    await page.goto('/generations/701');
    await section(page).getByRole('button', { name: /^发布技术信息/ }).click();
    await expect(page.getByTestId('publication-events')).toBeVisible();
    expect(await section(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    // 说明文字独占一行，不被按钮挤窄
    const text = section(page).getByText('默认分支的回归已执行，但结果是失败。');
    expect((await text.boundingBox())!.width).toBeGreaterThan(200);
  });
});

test.describe('UX-6 设计与审核', () => {
  test('审核页没有胶囊，模型用量在技术信息中', async ({ page }) => {
    await setupDesign(page, { scenarios: [scenario(60)] });
    await page.goto('/design/60');
    await expect(page.getByTestId('scenario-card')).toBeVisible();
    await expect(page.getByText('512 Token')).toHaveCount(0);
    await fold(page, '技术信息').click();
    for (const text of ['实时生成', '512 Token', '900 ms']) {
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(main(page).locator('.pill, .pill-pass, .pill-info, .pill-indigo')).toHaveCount(0);
  });

  test('案例列表先显示审核状态，再显示版本变化', async ({ page }) => {
    await setupDesign(page, { scenarios: [scenario(61, { stale: true })] });
    await page.goto('/design/61');
    await expect(page.getByRole('heading', { name: /场景 #61/ })).toBeVisible();
    await page.goto('/design');
    const row = page.getByRole('list', { name: '最近的设计' }).getByRole('listitem');
    await expect(row.locator('.ui-status-badge')).toHaveText(['待审核', '版本已更新']);
  });

  test('生成的测试已经合并时，场景过期不要求重新设计；没有合并时仍然提示', async ({ page }) => {
    const state = await setupDesign(page, {
      scenarios: [scenario(70, { status: 'confirmed', stale: true })],
      generation: synced({ status: 'admitted', regressions: [regression('passed')] }),
    });
    const redesign = page.getByRole('button', { name: '用最新版本重新设计' });
    await page.goto('/design/70');
    await expect(page.getByText('这个场景生成的测试已经合并，不需要重新设计。')).toBeVisible();
    await expect(redesign).toHaveCount(0);
    await expect(page.getByRole('group', { name: '审核操作' })).toHaveCount(0);
    await page.getByRole('button', { name: '前往验证与提交' }).click();
    await expect(page.getByTestId('publication-banner')).toContainText('现在是正式的回归用例');
    await expect(redesign).toHaveCount(0);

    state.generation = generation({ stale: true, publish_blockers: ['stale'] });
    await page.goto('/design/70');
    await expect(page.getByText('知识版本已更新，这个场景需要重新设计')).toBeVisible();
    await expect(redesign).toBeEnabled();

    // 在「验证与提交」中刷新出已合并后，顶部的提示一起消失
    await page.goto('/design/70?step=verify');
    await expect(redesign).toBeVisible();
    state.generation = synced({ status: 'admitted', regressions: [regression('passed')] });
    await page.getByTestId('generation-view').getByRole('button', { name: '刷新', exact: true }).click();
    await expect(page.getByTestId('publication-banner')).toContainText('现在是正式的回归用例');
    await expect(page.getByText('这个场景生成的测试已经合并，不需要重新设计。')).toBeVisible();
    await expect(redesign).toHaveCount(0);
  });

  test('没有读取到发布状态时，不断言需要重新设计', async ({ page }) => {
    await setupDesign(page, {
      scenarios: [scenario(70, { status: 'confirmed', stale: true })],
      generation: synced({ status: 'admitted', regressions: [regression('passed')] }),
    });
    await page.route('**/api/v1/generations/*', (route) => route.fulfill({ status: 502, body: '' }));
    await page.goto('/design/70');
    await expect(page.getByText('没有读取到这个场景的发布状态')).toBeVisible();
    await expect(page.getByRole('button', { name: '用最新版本重新设计' })).toHaveCount(0);
  });

  test('发起生成后用文字说明结果，不再弹出成功提示框', async ({ page }) => {
    const state = await setupDesign(page, { scenarios: [scenario(70, { status: 'confirmed' })] });
    await page.goto('/design/70');
    await page.getByRole('button', { name: '生成并验证' }).click();
    const message = '已创建生成任务 #701，等待仓库 CI 开始。';
    await expect(main(page).getByRole('status').filter({ hasText: message })).toBeVisible();
    await expect(page.locator('.ant-alert').filter({ hasText: message })).toHaveCount(0);
    expect(state.writes).toEqual(['POST /api/v1/scenarios/70/generations']);
  });

  test('知识版本有解析问题时给出文字提示，仍可以提交', async ({ page }) => {
    await setupDesign(page, { syncs: [sync(7, { issues: ['bad_module', 'bad_fixture'] })] });
    await page.goto('/design');
    await expect(page.getByText('所选知识版本有 2 项解析问题，生成的场景只能保存为草稿')).toBeVisible();
    await expect(main(page).locator('.ant-alert')).toHaveCount(0);
    await page.getByRole('textbox', { name: '你想测试什么？' }).fill('未登录用户发帖应返回 401');
    await page.getByRole('checkbox', { name: '同意将以下内容发送给 AI 模型' }).check();
    await expect(page.getByRole('button', { name: '生成测试场景' })).toBeEnabled();
  });

  test('生成过程中按钮保留焦点，重复按键不会再次提交；失败后内容还在', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = await setupDesign(page, {
      onCreate: async () => {
        await gate;
        return { status: 500, message: 'Internal error' };
      },
    });
    await page.goto('/design');
    const requirement = page.getByRole('textbox', { name: '你想测试什么？' });
    await requirement.fill('未登录用户发帖应返回 401');
    await page.getByRole('checkbox', { name: '同意将以下内容发送给 AI 模型' }).check();
    await page.getByRole('button', { name: '生成测试场景' }).click();

    const busy = page.getByRole('button', { name: '正在生成…' });
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(busy).toBeFocused();
    await page.keyboard.press('Enter');
    release();
    await expect(page.getByText('生成失败，请稍后重试。')).toBeVisible();
    await expect(page.getByRole('button', { name: '生成测试场景' })).toBeFocused();
    await expect(requirement).toHaveValue('未登录用户发帖应返回 401');
    expect(state.writes).toHaveLength(1);
  });

  test('没有接入仓库时，按钮直接打开项目设置中的仓库接入', async ({ page }) => {
    await setupDesign(page, { repos: [] });
    await page.goto('/design');
    await page.getByRole('button', { name: '前往项目设置 → 仓库接入' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories$/);
  });
});

test.describe('UX-6 访客', () => {
  test('案例详情可以返回列表，页面内不重复只读说明', async ({ page }) => {
    await setupDesign(page, { session: 'readonly', scenarios: [scenario(62)] });
    await page.goto('/design/62');
    await expect(page.getByTestId('scenario-card')).toBeVisible();
    await expect(main(page).getByText('当前为只读模式')).toHaveCount(0);
    await page.getByRole('button', { name: '返回案例列表' }).click();
    await expect(page).toHaveURL(/\/design$/);
    await expect(page.getByRole('list', { name: '已有设计案例' })).toContainText('场景目标 62');
    await expect(main(page).getByText('当前为只读模式')).toHaveCount(1);

    // 打不开的编号也只有一个返回入口
    await page.goto('/design/404');
    await expect(page.getByText('场景不存在或不属于当前项目')).toBeVisible();
    await expect(page.getByRole('button', { name: '返回案例列表' })).toHaveCount(1);
  });

  test('还没有生成测试时只说明进展，不出现无法使用的操作', async ({ page }) => {
    const { writes } = await setupDesign(page, {
      session: 'readonly',
      scenarios: [
        scenario(70, {
          status: 'confirmed',
          request: { root: 'tests/e2e', framework: 'playwright', target_path: 'tests/e2e/new_scenario.spec.ts' },
        }),
      ],
    });
    await page.goto('/design/70');
    await expect(page.getByRole('heading', { name: '场景已确认，还没有生成测试' })).toBeVisible();
    await expect(page.getByText('可以生成测试了')).toHaveCount(0);
    await fold(page, '生成条件').click();
    await expect(page.getByRole('button', { name: '重新检查条件' })).toBeVisible();
    await expect(page.getByRole('button', { name: '修复已有脚本' })).toHaveCount(0);
    await expect(main(page).locator('.pill')).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('Draft PR 区域说明进展，不要求访客操作', async ({ page }) => {
    const state = await setupDesign(page, { session: 'readonly', generation: generation() });
    await page.goto('/generations/701');
    await expect(section(page).getByText('验证已通过，还没有提交 Draft PR。')).toBeVisible();
    await expect(section(page).getByText('可以提交')).toHaveCount(0);
    await expect(page.getByTestId('request-draft-pr-btn')).toHaveCount(0);

    state.generation = generation({ publish_blockers: ['source_changed'] });
    await page.reload();
    await expect(section(page).getByText('仓库代码已更新，需要重新验证')).toBeVisible();
    await expect(section(page)).not.toContainText('请');

    // 等待工作流是仓库成员的事，访客只看到进展
    state.generation = generation({ publication: publication() });
    await page.reload();
    await expect(page.getByTestId('publication-banner')).toContainText('已申请，等待仓库 CI 创建 Draft PR');
    await expect(section(page).locator('.ant-alert')).toHaveCount(0);
    await expect(page.getByTestId('publication-banner')).not.toContainText('请在 GitHub');
  });
});
