import { expect, test, type Page } from '@playwright/test';
import { mapWithLimit } from '../src/api/mapWithLimit';
import {
  collectScopes,
  countBlocking,
  describeGroupFailure,
  findLatestResult,
  findOpenFailure,
  findRegressionNotice,
  sumDuration,
} from '../src/components/workbench/workbenchUtils';
import { apiError, json, repository } from './support/knowledgeMocks';
import {
  failedGroup,
  group,
  job,
  regressionTask,
  run,
  setupWorkbench,
  uncovered,
  type Scenario,
} from './support/workbenchMocks';
import { recordToasts } from './support/toasts';

/** UX-6 工作台：指标、需要关注、最近任务与快捷操作全部来自接口的真实数据。 */

const metric = (page: Page, label: string) =>
  page.getByRole('region', { name: '项目指标' }).locator('dl > div').filter({ hasText: label });
const attention = (page: Page) => page.getByRole('region', { name: '需要关注' });
const items = (page: Page) => attention(page).getByRole('listitem');
const rows = (page: Page) => page.getByRole('table', { name: '最近测试任务' }).locator('tbody tr');
const NOTHING = '目前没有需要处理的事项。';

const scenario = (id: number, status: Scenario['current']['status'], goal: string) =>
  ({
    id,
    project_id: 1,
    repository_id: 101,
    stale: false,
    request: { requirement: goal, framework: 'pytest', root: 'tests/api' },
    current: { version: 2, status, created_at: '2026-12-20T08:00:00Z', evidence: { design: { goal } } },
  }) as unknown as Scenario;

/** 在这个浏览器中保存打开过的场景，都记为待审核 */
const rememberScenarios = (page: Page, ids: number[]) =>
  page.addInitScript((value) => {
    localStorage.setItem(
      'aitp_v4_recent_scenarios_p_1',
      JSON.stringify(value.map((id) => ({ id, repository_id: 101, goal: '旧标题', status: 'pending' }))),
    );
  }, ids);

test.describe('UX-6 工作台：数据计算', () => {
  test('最近结果只取已经结束且有用例的任务', () => {
    const collecting = group(9, { status: 'collecting', summary: { total: 2, passed: 2 } });
    const noJobs = failedGroup(8, { jobs: [], summary: {} });
    const empty = failedGroup(7, { reasons: ['empty_report'], summary: { total: 0, passed: 0 } });
    expect(findLatestResult([collecting, noJobs, empty, group(6)])?.id).toBe(6);
    expect(findLatestResult([collecting, noJobs, empty])).toBeNull();
  });

  test('失败任务：之后有任务通过，并且包含失败任务的全部测试目录，才算恢复', () => {
    const none = collectScopes([]);
    const inE2e = (runId: number, name: string) => ({ ...job(runId, name), root: 'tests/e2e' });
    const missing = { job: 'e2e', root: 'tests/e2e', matrix: {}, shard: 1 } as never;
    const failure = failedGroup(5, { jobs: [job(1)], missing: [missing], summary: { total: 10, passed: 10 } });
    // 修复时可能改 Job 名称、分片或矩阵，也可能删除用例，都不影响
    const full = group(6, { jobs: [job(2), inE2e(3, 'e2e-tests')], summary: { total: 9, passed: 9 } });
    expect(findOpenFailure([full, failure], none)).toBeNull();
    for (const later of [
      group(6, { jobs: [job(2)], summary: { total: 99, passed: 99 } }),
      group(6, { jobs: full.jobs, branch: 'dev' }),
      group(6, { jobs: full.jobs, repository_id: 102 }),
      group(6, { jobs: full.jobs, pr_number: 12 }),
      group(6, { jobs: full.jobs, status: 'collecting' }),
    ]) {
      expect(findOpenFailure([later, failure], none)?.id).toBe(5);
    }
    // 通过发生在失败之前，不影响
    expect(findOpenFailure([failure, group(4, { jobs: full.jobs })], none)?.id).toBe(5);
  });

  test('失败任务：只执行部分用例的回归通过，不说明完整任务已经恢复', () => {
    const partial = (id: number, groupId: number, tests: number[], root = 'tests/api') =>
      regressionTask(id, { status: 'passed', group_id: groupId }, { root }, tests);
    const open = (tasks: ReturnType<typeof partial>[], groups = [group(6), failedGroup(5)]) =>
      findOpenFailure(groups, collectScopes([{ repositoryId: 101, tasks }]))?.id;
    expect(open([partial(42, 6, [1, 2])])).toBe(5);
    // 失败的也是部分回归时，看之后是否执行了同样的用例
    expect(open([partial(42, 6, [1, 2, 3]), partial(41, 5, [1, 2])])).toBeUndefined();
    expect(open([partial(42, 6, [1, 3]), partial(41, 5, [1, 2])])).toBe(5);
    // 一次 CI 执行包含两个目录的回归，每个目录都要比较
    const both = [job(1), { ...job(2), root: 'tests/e2e' }];
    const groups = [group(6, { jobs: both }), failedGroup(5, { jobs: both })];
    const history = (e2e: number[]) => [
      partial(44, 6, e2e, 'tests/e2e'),
      partial(43, 6, [1]),
      partial(42, 5, [11], 'tests/e2e'),
      partial(41, 5, [1]),
    ];
    expect(open(history([12]), groups)).toBe(5);
    expect(open(history([11, 12]), groups)).toBeUndefined();
  });

  test('失败原因：没有通过的用例数不含已隔离的，并列出其他门禁原因', () => {
    expect(describeGroupFailure(failedGroup(1))).toBe('4 条用例没有通过');
    const quarantined = failedGroup(1, {
      reasons: ['missing_job'],
      summary: { total: 20, passed: 18, failed: 2, quarantined_failed: 2 },
    });
    expect(countBlocking(quarantined)).toBe(0);
    expect(describeGroupFailure(quarantined)).toBe('缺少预期 Job');
    expect(describeGroupFailure(failedGroup(1, { reasons: ['test_failed', 'nonzero_exit', 'missing_job'] }))).toBe(
      '4 条用例没有通过、缺少预期 Job',
    );
    expect(describeGroupFailure(group(1, { status: 'failed', reasons: ['nonzero_exit'] }))).toBe('进程非零退出');
  });

  test('用例耗时：缺少任何一个 Job 的耗时就不计算', () => {
    const runs = new Map([run(1, 1500), run(2, 2500), run(3, null)].map((item) => [item.id, item]));
    expect(sumDuration(group(1, { jobs: [job(1), job(2)] }), runs)).toBe(4000);
    expect(sumDuration(group(1, { jobs: [job(1), job(3)] }), runs)).toBeNull();
    expect(sumDuration(group(1, { jobs: [job(1), job(9)] }), runs)).toBeNull();
    expect(sumDuration(group(1, { jobs: [job(1)], status: 'collecting' }), runs)).toBeNull();
    expect(sumDuration(group(1, { jobs: [] }), runs)).toBeNull();
  });

  const notice = (
    tasks: ReturnType<typeof regressionTask>[],
    groups = [group(1)],
    open: number | null = null,
    repo = repository(),
  ) => findRegressionNotice([{ repositoryId: 101, tasks }], [repo], groups, open);

  test('回归提醒：每个仓库的每个测试目录只看最近一次，未通过的排在前面', () => {
    const e2e = { root: 'tests/e2e' };
    // 另一个目录之后通过，不能掩盖这个目录超时
    expect(
      notice([regressionTask(43, { status: 'passed' }, e2e), regressionTask(41, { status: 'expired' })]),
    ).toMatchObject({ title: '仓库 CI 没有在规定时间内完成智能回归', task: { id: 41 } });
    // 同一目录之后通过，不再提醒；手动勾选的任务和执行中的任务不提醒
    expect(notice([regressionTask(43, { status: 'passed' }), regressionTask(41, { status: 'failed' })])).toBeNull();
    expect(notice([regressionTask(44, {}, { reasons: ['exact'] }), regressionTask(43, { status: 'running' })])).toBeNull();
    expect(
      notice([regressionTask(43, {}, e2e), regressionTask(41, { status: 'incomplete' })])?.title,
    ).toBe('最近一次智能回归的结果不完整，不能当作通过');
  });

  test('回归提醒：通过后只提醒补测；失败任务已提醒或之后已通过时不提醒', () => {
    const done = regressionTask(41, { status: 'passed', group_id: 5 }, uncovered(['README.md']));
    expect(notice([done], [group(5)])).toMatchObject({
      status: { label: '建议补测' },
      title: '1 个变更文件还没有关联测试',
    });
    const failed = [regressionTask(41, { status: 'failed', group_id: 5 })];
    expect(notice(failed, [failedGroup(5)], 5)).toBeNull();
    expect(notice(failed, [group(6), failedGroup(5)])).toBeNull();
    // 对应的任务已经不在最近的列表中，同样看之后的任务
    expect(notice(failed, [group(30)])).toBeNull();
    expect(notice(failed, [group(30, { branch: 'dev' })])?.title).toBe('最近一次智能回归没有通过');
    expect(notice(failed, [group(4)])?.title).toBe('最近一次智能回归没有通过');
  });

  test('回归提醒：没有执行的旧任务，在新的提交通过后不再提醒', () => {
    const moved = repository({ commit_sha: 'c3'.repeat(20) });
    const passed = group(9, { commit_sha: 'c3'.repeat(20) });
    expect(notice([regressionTask(41)], [passed], null, moved)).toBeNull();
    // 任务对应的就是最新提交，仍在等待执行
    expect(notice([regressionTask(41)], [group(9)])?.title).toBe('本次建议执行 3 条测试用例');
    const expired = [regressionTask(41, { status: 'expired', expires_at: '2026-12-20T09:00:00Z' })];
    expect(notice(expired, [group(9, { created_at: '2026-12-20T10:00:00Z' })])).toBeNull();
    expect(notice(expired, [group(9, { created_at: '2026-12-20T08:00:00Z' })])).not.toBeNull();
  });

  test('按仓库逐个请求时限制并发，结果保持顺序，任意一个失败则整体失败', async () => {
    let active = 0;
    let peak = 0;
    const slow = async (value: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10 - value));
      active -= 1;
      return value * 2;
    };
    expect(await mapWithLimit([0, 1, 2, 3, 4, 5, 6, 7], 3, slow)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
    await expect(
      mapWithLimit([1, 2], 3, (value) => (value === 2 ? Promise.reject(new Error('x')) : slow(value))),
    ).rejects.toThrow('x');
  });
});

test.describe('UX-6 工作台：页面', () => {
  test('指标、需要关注和最近任务与接口数据一致', async ({ page }) => {
    await rememberScenarios(page, [41]);
    await setupWorkbench(page, {
      repos: [
        repository(),
        repository({ id: 102, full_name: 'devflow/web' }),
        repository({ id: 103, full_name: 'devflow/new' }),
      ],
      // 超过一页时要逐页累加；没有同步过的仓库返回空列表
      tests: { 101: 430, 102: 5 },
      groups: [
        group(110, { status: 'collecting', finalized_at: null, summary: { total: 4, passed: 4 } }),
        failedGroup(109, { jobs: [job(1), job(2)] }),
        group(108, { pr_number: 32, branch: 'feat/refund', repo: 'devflow/web', repository_id: 102 }),
      ],
      runs: [run(1, 61_000), run(2, 9_000)],
      regressions: { 102: [regressionTask(41)] },
      scenarios: [scenario(41, 'pending', '校验退款金额上限')],
    });
    await page.goto('/');
    await expect(page.locator('main h1')).toHaveText('项目工作台');
    await expect(metric(page, '测试用例')).toContainText('435');
    await expect(metric(page, '测试用例')).toContainText('来自 2 个仓库的默认分支，另有 1 个仓库还没有同步到用例');
    await expect(metric(page, '最近一次通过率')).toContainText('80.0%');
    await expect(metric(page, '最近一次失败用例')).toContainText('4');
    await expect(metric(page, '最近未通过任务')).toContainText('最近完成的 2 个任务中');

    await expect(items(page)).toHaveCount(3);
    await expect(items(page).nth(0)).toContainText('devflow/app · main：4 条用例没有通过');
    await expect(items(page).nth(0).getByRole('link', { name: '查看失败用例' })).toHaveAttribute('href', '/tasks/109');
    // 标题来自重新读取的场景，不使用浏览器中保存的旧内容
    await expect(items(page).nth(1)).toContainText('校验退款金额上限');
    await expect(items(page).nth(1).getByRole('link', { name: '去审核' })).toHaveAttribute('href', '/design/41');
    await expect(items(page).nth(2)).toContainText('等待执行');
    await expect(items(page).nth(2)).toContainText('本次建议执行 3 条测试用例');
    await expect(items(page).nth(2)).toContainText('devflow/web · tests/api · 回归任务 #41');
    await expect(items(page).nth(2).getByRole('link')).toHaveAttribute('href', '/regression?repoId=102');

    await expect(page.getByRole('columnheader')).toHaveText([/^名称$/, /^结果$/, /^通过率$/, /^用例耗时/, /^时间$/]);
    await expect(rows(page)).toHaveCount(3);
    // 执行中的任务只有部分结果，不显示通过率
    await expect(rows(page).nth(0)).toContainText(/进行中.*已收到 4 条结果.*--/s);
    await expect(rows(page).nth(0)).not.toContainText('%');
    await expect(rows(page).nth(1)).toContainText(/devflow\/app #109.*未通过.*80\.0%.*16 \/ 20.*1 分 10 秒/s);
    await expect(rows(page).nth(2)).toContainText(/devflow\/web #108.*feat\/refund · PR #32.*通过.*100\.0%/s);
    // 每行只有一个状态，没有胶囊和提示框
    await expect(rows(page).nth(1).locator('.ui-status-badge')).toHaveCount(1);
    await expect(page.locator('main').locator('.pill, [class*="pill-"], .ant-alert')).toHaveCount(0);
    await rows(page).nth(1).getByRole('link').click();
    await expect(page).toHaveURL(/\/tasks\/109$/);
  });

  test('回归已经通过但有文件没有关联测试时，提醒补测，不再写建议执行', async ({ page }) => {
    await setupWorkbench(page, {
      groups: [group(5)],
      regressions: { 101: [regressionTask(41, { status: 'passed', group_id: 5 }, uncovered(['README.md']))] },
    });
    await page.goto('/');
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText('建议补测');
    await expect(items(page)).toContainText('1 个变更文件还没有关联测试');
    await expect(items(page)).not.toContainText('建议执行');
    await expect(items(page).getByRole('link', { name: '查看智能回归' })).toHaveAttribute('href', '/regression?repoId=101');
  });

  test('没有失败用例的失败任务，按钮写查看任务；没有事项时说明检查范围', async ({ page }) => {
    const missing = failedGroup(30, { reasons: ['missing_job'], jobs: [], summary: {} });
    let groups = [missing];
    await setupWorkbench(page, {
      override: async (route, path) => {
        if (!/\/projects\/1\/build-groups$/.test(path)) return false;
        await json(route, groups);
        return true;
      },
    });
    await page.goto('/');
    await expect(items(page)).toContainText('缺少预期 Job');
    await expect(items(page).getByRole('link', { name: '查看任务' })).toHaveAttribute('href', '/tasks/30');
    groups = Array.from({ length: 20 }, (_, i) => group(60 - i));
    await page.reload();
    await expect(attention(page)).toContainText('最近 20 个任务和各测试目录最近一次智能回归中，没有需要处理的事项。');
  });

  test('登录用户可以发起测试；快捷操作通向对应页面', async ({ page }) => {
    await setupWorkbench(page, { groups: [group(1)] });
    await page.goto('/');
    await expect(page.locator('main .btn.primary')).toHaveText(['发起测试']);
    const quick = page.getByRole('navigation', { name: '快捷操作' });
    await expect(quick.getByRole('listitem').getByRole('link')).toHaveText([
      /^AI 设计用例/,
      /^查看测试用例/,
      /^智能回归/,
      /^查看报告/,
    ]);
    const targets = await quick.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(targets).toEqual(['/design', '/cases', '/regression', '/runs/latest/report', '/aitp?view=demo']);
    await page.getByRole('button', { name: '发起测试' }).click();
    await expect(page).toHaveURL(/\/cases$/);
  });

  test('评测报告由网关返回，点击后整页打开，不走前端路由', async ({ page }) => {
    await setupWorkbench(page, { groups: [group(1)] });
    await page.route(
      (url) => url.pathname === '/aitp' && url.searchParams.get('view') === 'demo',
      (route) => route.fulfill({ contentType: 'text/html', body: '<h1>gateway report</h1>' }),
    );
    await page.goto('/');
    await page.getByRole('link', { name: /评测报告/ }).click();
    await expect(page.getByRole('heading', { name: 'gateway report' })).toBeVisible();
  });

  test('只读访客看到真实数据和功能入口，没有发起测试和待审核场景', async ({ page }) => {
    await rememberScenarios(page, [41]);
    const requests = await setupWorkbench(page, {
      session: 'readonly',
      groups: [failedGroup(109)],
      tests: { 101: 12 },
      scenarios: [scenario(41, 'pending', '校验退款金额上限')],
    });
    await page.goto('/');
    await expect(metric(page, '测试用例')).toContainText('12');
    await expect(items(page)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(1);
    const quick = page.getByRole('navigation', { name: '快捷操作' });
    await expect(quick.getByRole('link', { name: /查看设计案例/ })).toHaveAttribute('href', '/design');
    await expect(quick.getByText('描述需求')).toHaveCount(0);
    await expect(page.locator('main').getByRole('button', { name: /发起测试|登录/ })).toHaveCount(0);
    expect(requests.filter((item) => !item.startsWith('GET') || item.includes('/scenarios/'))).toEqual([]);
  });

  test('依次检查打开过的场景，直到找到仍待审核的', async ({ page }) => {
    await rememberScenarios(page, [41, 39, 40]);
    const list = [scenario(41, 'confirmed', '已审核'), scenario(40, 'pending', '还在等待审核')];
    await setupWorkbench(page, { groups: [group(1)], scenarios: list });
    await page.goto('/');
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText('还在等待审核');
    list[1] = scenario(40, 'rejected', '已退回');
    await page.reload();
    await expect(attention(page).getByText(NOTHING)).toBeVisible();
    await expect(attention(page).getByRole('alert')).toHaveCount(0);
  });

  test('一部分数据加载失败时在页面内说明，不影响其他内容，也不写成 0 或没有事项', async ({ page }) => {
    const toasts = await recordToasts(page);
    let failing = true;
    await setupWorkbench(page, {
      groups: [group(1)],
      tests: { 101: 30 },
      override: async (route, path) => {
        if (!failing || !/\/(tests|regressions|runs)$/.test(path)) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/');
    const main = page.locator('main');
    await expect(main.getByText('用例总数加载失败，请稍后重试。')).toBeVisible();
    await expect(main.getByText('智能回归记录加载失败，请稍后重试。')).toBeVisible();
    await expect(metric(page, '测试用例')).toHaveCount(0);
    await expect(metric(page, '最近一次通过率')).toContainText('100.0%');
    await expect(attention(page).getByText(NOTHING)).toHaveCount(0);
    await expect(rows(page).first()).toContainText('--');
    failing = false;
    await main.getByRole('button', { name: '刷新' }).click();
    await expect(metric(page, '测试用例')).toContainText('30');
    await expect(attention(page).getByText(NOTHING)).toBeVisible();
    await expect(main.getByRole('alert')).toHaveCount(0);
    expect(await toasts()).toEqual([]);
  });

  test('仓库较多时分批读取，不会短时间内发出大量请求', async ({ page }) => {
    const sent: number[] = [];
    await setupWorkbench(page, {
      repos: Array.from({ length: 12 }, (_, i) => repository({ id: 101 + i, full_name: `devflow/r${i}` })),
      tests: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [101 + i, 1])),
      override: (_route, path) => {
        if (/\/repositories\/\d+\/(tests|regressions)$/.test(path)) sent.push(Date.now());
        return false;
      },
    });
    await page.goto('/');
    await expect(metric(page, '测试用例')).toContainText('12');
    // 任意一秒内不超过网关允许的突发数量
    const peak = Math.max(...sent.map((start) => sent.filter((at) => at >= start && at < start + 1000).length));
    expect(peak).toBeLessThanOrEqual(20);
  });

  test('切换项目后只显示新项目的数据', async ({ page }) => {
    await setupWorkbench(page, {
      groups: [failedGroup(109)],
      tests: { 101: 77, 201: 3 },
      otherGroups: [group(555, { repo: 'other/repo', repository_id: 201, project_id: 2 })],
    });
    await page.goto('/');
    await expect(rows(page)).toContainText(['devflow/app #109']);
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'Minimal', exact: true }).click();
    await expect(rows(page)).toContainText(['other/repo #555']);
    await expect(metric(page, '测试用例')).toContainText('3');
    await expect(attention(page).getByText(NOTHING)).toBeVisible();
    await expect(page.getByText('#109')).toHaveCount(0);
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`还没有接入仓库时说明下一步（${session}）`, async ({ page }) => {
      await setupWorkbench(page, { session, repos: [] });
      await page.goto('/');
      await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
      await expect(page.locator('main .btn.primary')).toHaveText(session === 'user' ? ['去接入仓库'] : []);
      await expect(page.getByRole('region', { name: '项目指标' })).toHaveCount(0);
      if (session === 'user') {
        await page.getByRole('button', { name: '去接入仓库' }).click();
        await expect(page).toHaveURL(/\/settings\?tab=repositories$/);
      }
    });
  }

  test('仓库还没有同步过时，不把用例总数写成 0', async ({ page }) => {
    await setupWorkbench(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '还没有测试任务' })).toBeVisible();
    await expect(page.getByText('还没有同步到测试用例，仓库 CI 完成同步后会显示用例总数。')).toBeVisible();
    await expect(page.getByRole('region', { name: '项目指标' }).locator('dl')).toHaveCount(0);
  });
});
