import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  PublicationStatus,
  RegressionOutcome,
} from '../src/components/generations/publicationUtils';
import {
  describeRepairOp,
  describeRepairRefusal,
  explainAttempt,
  REPAIR_REFUSAL_META,
} from '../src/components/repairUtils';
import { apiError, key } from './support/knowledgeMocks';
import {
  attempt,
  CLEANUP_HASH,
  FLAKY_ITEMS,
  flakyItem,
  INSTANCES,
  LOCATOR_SID,
  publication,
  result,
  SCOPE,
  SCOPED_OP,
  scopedAttempt,
  setupFlaky,
  setupReport,
  SHA_MERGE,
} from './support/repairMocks';

/** UX-6：CI 自动修复记录（测试报告页）与不稳定用例（项目设置）。全部使用 page.route() 模拟接口。 */

const PILL = '.pill, [class*="pill-"]';
/** 默认界面不得出现的原始编码；展开技术信息后才允许 */
const RAW_CODES =
  /script_outdated|[a-z]+_locator|_callers|pr_opened|verify_failed|sha256|\bL[12]\b|[0-9a-f]{40}/;

const openReport = async (page: Page) => {
  await page.goto('/runs/901/report');
  await expect(panelOf(page)).toBeVisible();
};
const panelOf = (page: Page) => page.getByRole('region', { name: 'CI 自动修复记录' });
const cardOf = (page: Page, id: number) => page.getByTestId(`repair-attempt-${id}`);
const refusalOf = (page: Page, id: number) => page.getByTestId(`repair-refusal-${id}`);
const openFold = (scope: Locator, name: string) =>
  scope.getByRole('button', { name, exact: true }).click();

/** 提示几秒后自动消失，要在它显示时核对全文；只检查英文原文不存在，等它消失后也会通过 */
async function expectToast(page: Page, text: string) {
  await expect(page.locator('.ant-message-notice-content').filter({ hasText: text })).toHaveText(text);
}

const FIRST_ROUND = attempt(301, {
  status: 'verify_failed',
  ops: [{ ...SCOPED_OP, value: '提交' }],
  evidence: { reason: '按钮名称可能改成了「提交」', trace: [], scope: SCOPE },
  diff: '-old\n+new',
});
const BLOCKED = attempt(303, {
  result_id: 1002,
  status: 'abandoned',
  evidence: {
    reason: 'ambiguous_locator',
    trace: [],
    scope: { blocked: 'no_unique_action_or_missing_callers' },
  },
});
const RESULTS = [
  result(1001, { title: '下单成功流程' }),
  result(1002, { title: '优惠券下单', quarantined: true }),
];

test.describe('UX-6 自动修复：文案规则', () => {
  test('拒绝原因不含内部编码；没有收录的原因不作为标题', () => {
    for (const [code, meta] of Object.entries(REPAIR_REFUSAL_META)) {
      expect(`${meta.label}${meta.detail}`, code).not.toMatch(
        /[a-z]+_[a-z0-9]+|ci:|\bL[12]\b|\bV\d\b|unknown|sha256/,
      );
      expect(describeRepairRefusal(code)).toEqual({ code, ...meta });
    }
    expect(describeRepairRefusal('policy_x9')).toMatchObject({
      code: 'policy_x9',
      label: '自动修复已停止',
    });
    expect(describeRepairRefusal('').detail).toContain('没有说明原因');
    // 原因码后面可以带补充说明
    expect(describeRepairRefusal('model_unavailable: 修复模型不可用').label).toBe(
      '模型不可用（未执行修复）',
    );
    // CI 修复程序上报的英文短语
    expect(describeRepairRefusal('Repair stopped: TimeoutError').label).toBe(
      '超出单次修复的时间或用量上限',
    );
    expect(describeRepairRefusal('Repair stopped: ValueError').label).toBe('修复程序运行出错');
  });

  test('按记录状态区分修改说明与放弃原因，不按关键词猜测', () => {
    const explain = (reason: string, over: Parameters<typeof attempt>[1] = {}) =>
      explainAttempt(attempt(1, { evidence: { reason, trace: [], scope: null }, ...over }));

    // 说明中出现 assertion、cleanup 等词，不能归到对应的拒绝原因
    const text = 'The assertion and cleanup steps are unchanged';
    expect(explain(text)).toEqual({ reason: text, refusal: null });
    expect(explain(text, { status: 'verify_failed' })).toEqual({ reason: text, refusal: null });
    expect(explain(text, { status: 'abandoned' })).toEqual({
      reason: null,
      refusal: { code: text, label: '没有找到可靠的修改方式', detail: text },
    });
    // 提出过修改又放弃，说明验证中断
    expect(explain(text, { status: 'abandoned', ops: [SCOPED_OP] })).toMatchObject({
      reason: text,
      refusal: { label: '验证没有完成' },
    });
    expect(explain('incomplete_callers', { status: 'verify_failed' }).refusal?.label).toBe(
      REPAIR_REFUSAL_META.incomplete_callers.label,
    );
    // 原因码不能当作说明显示
    expect(explain('policy_x9')).toEqual({ reason: null, refusal: null });
  });

  test('修改内容用一句话说明', () => {
    expect(describeRepairOp(SCOPED_OP)).toBe('改用按钮名称「确认下单」查找元素');
    expect(describeRepairOp({ ...SCOPED_OP, strategy: 'testid', value: 'pay', within: '订单' })).toBe(
      '改用测试标识「pay」查找元素，只在「订单」区域内查找',
    );
    expect(
      describeRepairOp({ ...SCOPED_OP, op: 'wait_for_visible', strategy: 'original', value: '' }),
    ).toBe('操作前先等待元素出现，定位方式不变');
  });
});

test.describe('UX-6 自动修复记录', () => {
  test('按失败用例分组，每次修复一张卡片、一个主状态，没有胶囊与原始编码', async ({ page }) => {
    // 接口顺序与时间顺序不同
    await setupReport(page, { repairs: [scopedAttempt(), BLOCKED, FIRST_ROUND], results: RESULTS });
    await openReport(page);
    const panel = panelOf(page);

    await expect(panel.getByRole('article')).toHaveCount(3);
    expect(
      await panel
        .getByRole('article')
        .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-testid'))),
    ).toEqual(['repair-attempt-301', 'repair-attempt-302', 'repair-attempt-303']);
    await expect(panel.locator('.ds-card .ds-card')).toHaveCount(0);
    await expect(panel.locator(PILL)).toHaveCount(0);
    await expect(panel.locator('.ant-alert')).toHaveCount(0);
    await expect(panel.getByText('原构建失败仍保留')).toBeVisible();

    await expect(panel.getByRole('heading', { level: 3 })).toHaveText([
      '下单成功流程',
      '优惠券下单',
    ]);
    await expect(panel.getByText('初步判断：测试脚本需更新')).toHaveCount(2);
    await expect(panel.getByText('已隔离', { exact: true })).toHaveCount(1);

    await expect(cardOf(page, 301).locator('.ui-status-badge')).toHaveText(['验证失败']);
    await expect(cardOf(page, 301).getByRole('heading', { name: '第一轮修复' })).toBeVisible();
    await expect(
      cardOf(page, 301).getByText('验证没有通过，CI 没有上传明细。请在仓库 CI 的日志中查看原因。'),
    ).toBeVisible();
    // 修复状态、PR 状态，以及一个辅助状态
    await expect(cardOf(page, 302).locator('.ui-status-badge')).toHaveText([
      '已开 PR',
      '已入库',
      '常规回归通过',
    ]);
    await expect(cardOf(page, 302).locator('.ui-status-badge--compact')).toHaveCount(1);
    await expect(cardOf(page, 303).locator('.ui-status-badge')).toHaveText(['已放弃（拒修）']);
    await expect(
      refusalOf(page, 303).getByText('无唯一动作定位器或缺失调用方', { exact: true }),
    ).toBeVisible();
    await expect(panel).not.toContainText(RAW_CODES);
  });

  test('改了什么、影响哪些用例、验证结果直接可见；文件清单按需展开', async ({ page }) => {
    const state = await setupReport(page, { repairs: [FIRST_ROUND, scopedAttempt()] });
    await openReport(page);
    const card = cardOf(page, 302);

    for (const text of [
      '提交按钮的文案已经变更',
      '改用按钮名称「确认下单」查找元素',
      'PO 方法修复：OrderPage.buy',
      'tests/e2e/pages/OrderPage.ts:18',
      '受影响调用方 2 个',
      '涉及文件 2 个',
      '应测实例 2 个',
      '跟踪并清理',
      '3 / 3 次',
      '未改动',
      '2 / 2 完整',
      '清理已验证',
    ]) {
      await expect(card.getByText(text, { exact: true }), text).toBeVisible();
    }
    const diff = card.getByRole('group', { name: '代码改动' });
    await expect(diff).toContainText("- return page.getByRole('button', { name: '提交订单' });");
    await expect(diff).toContainText("+ return page.getByRole('button', { name: '确认下单' });");

    const files = card.getByRole('list', { name: '涉及的测试文件' });
    await expect(files).toHaveCount(0);
    await card.getByRole('button', { name: '查看文件' }).click();
    await expect(files.getByRole('listitem')).toHaveText(SCOPE.files);
    await card.getByRole('button', { name: '收起文件' }).click();
    await expect(files).toHaveCount(0);

    await card.getByRole('button', { name: '查看 PO 符号定义' }).click();
    await expect(page.locator('.ant-drawer-open')).toBeVisible();
    await expect
      .poll(() => state.requests.filter((item) => item.includes(`/symbols/${LOCATOR_SID}`)).length)
      .toBeGreaterThan(0);
  });

  test('编号、原始值、用量和执行过程保留在「修复技术信息」', async ({ page }) => {
    await setupReport(page, { repairs: [scopedAttempt(), BLOCKED], results: RESULTS });
    await openReport(page);
    const card = cardOf(page, 302);
    const details = [
      '#302',
      '#301',
      'L2',
      'pr_opened',
      'replace_locator · button=确认下单',
      '跟踪并清理（tracked）',
      LOCATOR_SID,
      CLEANUP_HASH,
      '4.20 秒',
      '1200',
      '执行过程（2 步）',
      'browser_snapshot ok',
    ];
    for (const text of details) await expect(card.getByText(text, { exact: true }), text).toHaveCount(0);
    await openFold(card, '修复技术信息');
    for (const text of details) await expect(card.getByText(text, { exact: true }), text).toBeVisible();

    // 有多个原因时全部保留，并附上原始值
    await openFold(cardOf(page, 303), '修复技术信息');
    await expect(
      cardOf(page, 303).getByText(
        '无唯一动作定位器或缺失调用方（no_unique_action_or_missing_callers）',
      ),
    ).toBeVisible();
    await expect(
      cardOf(page, 303).getByText('有多个相似的定位，无法确定改哪一个（ambiguous_locator）'),
    ).toBeVisible();
  });

  test('修复 PR：当前状态与最近一次回归可见，历史记录收起', async ({ page }) => {
    await setupReport(page, { repairs: [scopedAttempt()] });
    await openReport(page);
    const section = page.getByTestId('repair-publication-302');
    await expect(section.getByText('已入库')).toBeVisible();
    await expect(section.getByText('修改已合并，并在默认分支的回归中执行过。')).toBeVisible();
    await expect(section.getByText('常规回归通过')).toBeVisible();
    await expect(section.getByRole('link', { name: 'PR #108' })).toHaveAttribute(
      'href',
      'https://github.com/devflow/app/pull/108',
    );
    await expect(section.getByRole('link', { name: '合并提交 5555555' })).toBeVisible();
    await expect(section.getByRole('link', { name: '测试任务 #77' })).toHaveAttribute(
      'href',
      '/tasks/77',
    );
    await expect(section.getByRole('link', { name: '回归报告 #905' })).toHaveAttribute(
      'href',
      '/runs/905/report',
    );
    // 已有 PR 区块时，卡片标题旁不再重复链接
    await expect(cardOf(page, 302).getByRole('link', { name: '查看修复 PR' })).toHaveCount(0);

    await expect(section.getByText('aitp/repair/7701')).toHaveCount(0);
    await expect(section.getByRole('list')).toHaveCount(0);
    await openFold(section, 'PR 与回归记录');
    await expect(section.getByText('aitp/repair/7701')).toBeVisible();
    const events = section.getByRole('list', { name: 'PR 状态记录' }).getByRole('listitem');
    await expect(events).toHaveCount(2);
    await expect(events.nth(0)).toContainText('Draft PR');
    for (const text of ['已合并', '全量回归', 'merge 5555555', 'Actions #11']) {
      await expect(events.nth(1)).toContainText(text);
    }
    const regressions = section.getByRole('list', { name: '默认分支回归记录' }).getByRole('listitem');
    await expect(regressions).toHaveCount(2);
    await expect(regressions.nth(0)).toContainText('未收集（未入库）');
    await expect(section.locator(PILL)).toHaveCount(0);
  });

  /** 发布状态和最近一次回归结果不同的修复记录 */
  const published = (status: PublicationStatus, outcome: RegressionOutcome | null) => {
    const base = scopedAttempt();
    const regressions = outcome ? [{ group_id: 78, commit_sha: SHA_MERGE, outcome }] : [];
    return {
      ...base,
      evidence: { ...base.evidence, publication: publication({ status, regressions }) },
    };
  };

  test('合并后还没有回归时等待结果；回归没有执行这条用例时，不再写等待回归', async ({ page }) => {
    const state = await setupReport(page, { repairs: [published('merged', null)] });
    await openReport(page);
    const section = page.getByTestId('repair-publication-302');
    const notes = section.locator('p.ds-hint');
    await expect(section.locator('.ui-status-badge')).toHaveText(['已合并待回归']);
    await expect(notes).toHaveText(['PR 已合并，等待默认分支执行回归。']);

    for (const [outcome, detail] of [
      ['skipped', /^回归跳过了这条测试，没有实际执行.*请检查跳过条件。$/],
      ['uncollected', /不能证明已入库。请打开测试任务排查原因。$/],
      ['missing', /^默认分支中没有找到.*请确认合并的内容是否完整。$/],
    ] as const) {
      state.repairs = [published('merged', outcome)];
      await panelOf(page).getByRole('button', { name: '刷新修复记录' }).click();
      await expect(notes, outcome).toHaveText(['PR 已合并，但还没有确认这条用例已入库。', detail]);
      await expect(section.locator('.ui-status-badge')).toHaveCount(2);
    }
    await expect(section.getByRole('link', { name: '测试任务 #78' })).toBeVisible();
    await expect(section.getByRole('link', { name: /回归报告/ })).toHaveCount(0);
  });

  test('已入库的用例后来没有得到回归结果时，不写成没有入库', async ({ page }) => {
    await setupReport(page, { repairs: [published('admitted', 'skipped')] });
    await openReport(page);
    await expect(page.getByTestId('repair-publication-302').locator('p.ds-hint')).toHaveText([
      '修改已合并，并在默认分支的回归中执行过。',
      '这次回归没有得到这条用例的有效结果，之前的入库记录仍然有效。',
    ]);
  });

  test('访客看到回归结果的说明，但没有需要登录才能做的下一步', async ({ page }) => {
    await setupReport(page, { repairs: [published('merged', 'skipped')], session: 'readonly' });
    await openReport(page);
    const section = page.getByTestId('repair-publication-302');
    await expect(section.getByText(/回归跳过了这条测试，没有实际执行/)).toBeVisible();
    await expect(section.getByText(/请检查跳过条件/)).toHaveCount(0);
  });

  test('没有修复成功：说明原因和下一步，未收录的原因只在技术信息中', async ({ page }) => {
    const stopped = (id: number, reason: string, over: Parameters<typeof attempt>[1] = {}) =>
      attempt(id, { status: 'abandoned', evidence: { reason, trace: [], scope: null }, ...over });
    await setupReport(page, {
      repairs: [
        stopped(401, 'no_repair_permission: ci:repair 未授权'),
        stopped(402, 'Repair stopped: No target evidence'),
        stopped(403, 'policy_x9'),
        stopped(404, '页面上有两个名称相同的提交按钮'),
        stopped(405, '改用新的按钮名称', { ops: [SCOPED_OP] }),
      ],
    });
    await openReport(page);
    for (const [id, label] of [
      [401, '无修复权限'],
      [402, '页面上没有找到可以替换的元素'],
      [403, '自动修复已停止'],
      [404, '没有找到可靠的修改方式'],
      [405, '验证没有完成'],
    ] as const) {
      await expect(refusalOf(page, id).getByText(label, { exact: true })).toBeVisible();
    }
    await expect(refusalOf(page, 404).getByText('页面上有两个名称相同的提交按钮')).toBeVisible();
    await expect(cardOf(page, 405).getByText('改用新的按钮名称')).toBeVisible();
    await expect(panelOf(page)).not.toContainText(/policy_x9|ci:repair|Repair stopped/);

    await openFold(cardOf(page, 403), '修复技术信息');
    await expect(cardOf(page, 403).getByText('policy_x9', { exact: true })).toBeVisible();
  });

  test('验证未通过、等待验证与缺少上一轮记录时如实说明', async ({ page }) => {
    await setupReport(page, {
      repairs: [
        scopedAttempt({
          id: 501,
          layer: 'L1',
          parent_id: null,
          status: 'verify_failed',
          evidence: { reason: '改用新的按钮名称', trace: [], scope: SCOPE },
          verify: { passed: 0, file_passed: false, invariant: false, covered: [INSTANCES[0]] },
          pr_url: null,
        }),
        attempt(502, { layer: 'L2', parent_id: 999, created_at: '2026-12-20T09:00:00Z' }),
        // 同一批的其他修复没有通过时，这条修复的目标用例通过 3 次，整个文件仍然没有执行
        attempt(503, {
          status: 'verify_failed',
          verify: { passed: 3, file_passed: false, invariant: true },
        }),
      ],
    });
    await openReport(page);
    for (const id of [501, 503]) {
      await expect(
        cardOf(page, id).locator('.ui-meta-item').filter({ hasText: '同文件的其他用例' }),
      ).toHaveText('同文件的其他用例没有执行或未通过');
    }
    await expect(cardOf(page, 503).getByText('3 / 3 次', { exact: true })).toBeVisible();
    for (const text of [
      '0 / 3 次',
      '被改动',
      '1 / 2，有用例没有执行',
      '没有确认数据已清理',
    ]) {
      await expect(cardOf(page, 501).getByText(text, { exact: true }), text).toBeVisible();
    }
    await expect(cardOf(page, 501).getByText('没有找到对应的第一轮修复记录。')).toHaveCount(0);
    await expect(cardOf(page, 502).getByText('CI 还没有返回验证结果。')).toBeVisible();
    await expect(cardOf(page, 502).getByText('没有找到对应的第一轮修复记录。')).toBeVisible();
  });

  test('截图：过期、缺失与加载失败分别说明，失败后可以重试', async ({ page }) => {
    const withShots = (id: number, before: string, after: string | null) =>
      attempt(id, { evidence: { reason: '', trace: [], scope: null, before, after } });
    const state = await setupReport(page, {
      repairs: [withShots(601, 'shot-a', 'shot-b'), withShots(602, 'shot-c', null), attempt(603)],
      artifacts: { 'shot-b': 410, 'shot-c': 500 },
    });
    await openReport(page);
    const before = 'img[alt="修复前截图（before）"]';
    await expect(cardOf(page, 601).locator(before)).toBeVisible();
    await expect(cardOf(page, 601).getByText('截图已过期，不能再查看')).toBeVisible();
    await expect(cardOf(page, 602).getByText('暂无截图附件')).toBeVisible();
    await expect(cardOf(page, 602).getByText('截图加载失败')).toBeVisible();
    await expect(cardOf(page, 603).getByText('暂无截图附件')).toHaveCount(0);
    await expect(panelOf(page)).not.toContainText(/shot-[abc]/);

    state.artifacts['shot-c'] = 200;
    await cardOf(page, 602).getByRole('button', { name: '重试' }).click();
    await expect(cardOf(page, 602).locator(before)).toBeVisible();
    await expect(cardOf(page, 602).getByText('截图加载失败')).toHaveCount(0);
  });

  test('没有修复记录：说明失败用例的情况；刷新后显示新记录', async ({ page }) => {
    const state = await setupReport(page, {
      results: [
        result(1001),
        result(1002, { quarantined: true }),
        result(1003, { triage: { category: 'unknown', repairable: false } }),
        result(1004, { status: 'passed', error_message: null, triage: null }),
      ],
    });
    await openReport(page);
    const panel = panelOf(page);
    const empty = panel.getByRole('heading', { name: '本次构建没有自动修复记录' });
    await expect(empty).toBeVisible();
    await expect(
      panel.getByText(/共 3 条失败：1 条可尝试自动修复，1 条已隔离，1 条需要人工处理。/),
    ).toBeVisible();

    state.repairs = [attempt(701, { status: 'verified' })];
    await panel.getByRole('button', { name: '刷新修复记录' }).click();
    await expect(cardOf(page, 701).getByText('已验证（未开 PR）')).toBeVisible();
    await expect(empty).toHaveCount(0);
  });

  test('访客可以查看修复记录，区域内没有登录提示或胶囊', async ({ page }) => {
    await setupReport(page, { repairs: [scopedAttempt()], session: 'readonly' });
    await openReport(page);
    const panel = panelOf(page);
    await expect(cardOf(page, 302).getByText('2 / 2 完整')).toBeVisible();
    await expect(panel.getByRole('button', { name: /登录/ })).toHaveCount(0);
    await expect(panel.getByText(/只读/)).toHaveCount(0);
    await expect(panel.locator(PILL)).toHaveCount(0);
  });

  test('打开「显示技术细节」后默认展开；390px 宽度下长编号不撑宽页面', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('aitp-pref-tech-details', 'true'));
    await setupReport(page, { repairs: [FIRST_ROUND, scopedAttempt()] });
    await openReport(page);
    const card = cardOf(page, 302);
    for (const name of ['修复技术信息', 'PR 与回归记录']) {
      await expect(card.getByRole('button', { name, exact: true })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    }
    await expect(card.getByText(CLEANUP_HASH, { exact: true })).toBeVisible();
    expect(await panelOf(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe('UX-6 不稳定用例', () => {
  const openFlaky = async (page: Page) => {
    await page.goto('/settings?tab=flaky');
    await expect(page.getByRole('heading', { name: '不稳定用例', exact: true })).toBeVisible();
  };
  const rowOf = (page: Page, title: string) => page.locator('.listrow').filter({ hasText: title });
  const titles = (page: Page) => page.locator('.listrow .ds-list-title');
  const confirm = (page: Page, name: string) =>
    page.locator('.ant-popconfirm').getByRole('button', { name }).click();

  test('每行一个状态；机制说明在帮助气泡中；没有样本时不显示 0%', async ({ page }) => {
    await setupFlaky(page);
    await openFlaky(page);
    await expect(titles(page)).toHaveText(FLAKY_ITEMS.map((item) => item.title));
    for (const [title, status] of [
      ['优惠券弹窗', '已隔离 · 自动隔离'],
      ['订单导出', '已隔离 · 手动隔离'],
      ['支付状态刷新', '高风险'],
      ['收货地址校验', '观察中'],
    ]) {
      await expect(rowOf(page, title).locator('.ui-status-badge')).toHaveText([status]);
    }
    await expect(page.locator('.listrow').locator(PILL)).toHaveCount(0);

    const auto = rowOf(page, '优惠券弹窗');
    await expect(auto.getByText('重试后通过 75.0%')).toBeVisible();
    await expect(auto.getByText('连续首次通过 4 / 10 次')).toBeVisible();
    await expect(rowOf(page, '订单导出').getByText('连续首次通过 2 次')).toBeVisible();
    // 近期执行从旧到新，颜色之外还有文字说明
    const runs = auto.getByRole('img');
    await expect(runs).toHaveCount(3);
    await expect(runs.nth(0)).toHaveAttribute('aria-label', /^失败，重试 2 次/);
    await expect(runs.nth(1)).toHaveAttribute('aria-label', /^重试 1 次后通过/);
    await expect(runs.nth(2)).toHaveAttribute('aria-label', /^首次通过/);
    const unsampled = rowOf(page, '收货地址校验');
    await expect(unsampled.getByText('还没有可统计的执行结果')).toBeVisible();
    await expect(unsampled.getByText(/%/)).toHaveCount(0);

    await expect(page.getByText(/手动隔离的需要人工释放/)).toHaveCount(0);
    await page.getByRole('button', { name: '隔离规则说明' }).hover();
    await expect(
      page.getByText(/失败不再计入门禁.*出现执行异常、数据清理失败，或测试命令非零退出时，CI 仍会阻断/),
    ).toBeVisible();
    await expect(page.getByText(/连续 10 次首次通过后自动恢复，手动隔离的需要人工释放/)).toBeVisible();
  });

  test('筛选与搜索；没有结果时可以清除筛选', async ({ page }) => {
    await setupFlaky(page);
    await openFlaky(page);
    const search = page.getByLabel('搜索用例名称或标识');
    await page.getByRole('button', { name: '高风险 1', exact: true }).click();
    await expect(titles(page)).toHaveText(['支付状态刷新']);
    await search.fill('订单');
    await expect(page.getByRole('heading', { name: '没有符合条件的用例' })).toBeVisible();
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(titles(page)).toHaveCount(4);
    await expect(search).toBeFocused();
    await search.fill(key(2));
    await expect(titles(page)).toHaveText(['订单导出']);
  });

  test('隔离后再释放：状态与统计同步更新', async ({ page }) => {
    const { actions } = await setupFlaky(page);
    await openFlaky(page);
    const row = rowOf(page, '支付状态刷新');
    await row.getByRole('button', { name: '隔离观察' }).click();
    // 隔离只豁免「失败」，确认前就要说明哪些情况仍会阻断
    await expect(page.locator('.ant-popconfirm')).toContainText(
      '执行异常、数据清理失败或测试命令非零退出时，CI 仍会阻断。',
    );
    await confirm(page, '确认隔离');
    await expectToast(page, '已隔离，之后的失败不再计入门禁。执行异常或测试命令非零退出时，CI 仍会阻断。');
    await expect(row.getByText(/手动隔离/)).toBeVisible();

    await row.getByRole('button', { name: '释放隔离' }).click();
    await confirm(page, '确认释放');
    await expect(row.getByText('观察中', { exact: true })).toBeVisible();
    await expect(row.getByText('还没有可统计的执行结果')).toBeVisible();
    expect(actions).toEqual([`quarantine ext:${key(3)}`, `release ext:${key(3)}`]);
  });

  test('操作失败时显示中文原因，用例状态不变', async ({ page }) => {
    await setupFlaky(page, {
      override: async (route, path) => {
        if (!path.endsWith('/flaky/quarantine')) return false;
        await apiError(route, 404, 'Unknown test identity');
        return true;
      },
    });
    await openFlaky(page);
    const row = rowOf(page, '支付状态刷新');
    await row.getByRole('button', { name: '隔离观察' }).click();
    await confirm(page, '确认隔离');
    await expectToast(page, '没有找到这条用例，请刷新后重试。');
    await expect(row.getByText('高风险', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: '隔离观察' })).toBeEnabled();
  });

  test('加载失败时可以重试，不显示为没有记录', async ({ page }) => {
    let failing = true;
    await setupFlaky(page, {
      items: { 1: [] },
      override: async (route, path) => {
        if (!failing || !path.endsWith('/flaky')) return false;
        await apiError(route, 500, 'Internal error');
        return true;
      },
    });
    await openFlaky(page);
    const alert = page.getByRole('alert').filter({ hasText: '不稳定用例加载失败，请稍后重试。' });
    const empty = page.getByRole('heading', { name: '还没有稳定性统计' });
    await expect(alert).toBeVisible();
    await expect(empty).toHaveCount(0);
    await expect(page.getByText(/Internal error/)).toHaveCount(0);
    failing = false;
    await alert.getByRole('button', { name: '重试' }).click();
    await expect(empty).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('切换项目后，上一个项目未完成的操作不影响当前列表', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { requests } = await setupFlaky(page, {
      items: { 1: FLAKY_ITEMS, 2: [flakyItem('ext:invoice', { title: '发票下载' })] },
      override: async (_route, path) => {
        if (path.endsWith('/flaky/quarantine')) await gate;
        return false;
      },
    });
    await openFlaky(page);
    await rowOf(page, '支付状态刷新').getByRole('button', { name: '隔离观察' }).click();
    await confirm(page, '确认隔离');
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'Minimal', exact: true }).click();
    await expect(titles(page)).toHaveText(['发票下载']);

    const loads = () => requests.filter((item) => item === 'GET /api/v1/projects/1/flaky').length;
    const before = loads();
    const finished = page.waitForResponse((res) => res.url().endsWith('/flaky/quarantine'));
    release();
    await finished;
    const reloaded = page.waitForResponse((res) => res.url().endsWith('/projects/2/flaky'));
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await reloaded;
    await expect(titles(page)).toHaveText(['发票下载']);
    expect(loads()).toBe(before);
    await expect(rowOf(page, '发票下载').getByRole('button', { name: '隔离观察' })).toBeEnabled();
  });

  test('访客只能查看：没有隔离按钮，也没有只读后缀', async ({ page }) => {
    const { requests } = await setupFlaky(page, { session: 'readonly' });
    await openFlaky(page);
    await expect(titles(page)).toHaveCount(4);
    await expect(page.getByRole('button', { name: /隔离观察|释放隔离/ })).toHaveCount(0);
    await expect(page.getByText(/仅支持查看/)).toHaveCount(0);
    expect(requests.filter((item) => item.startsWith('POST') && item.includes('/flaky'))).toEqual([]);
  });
});
