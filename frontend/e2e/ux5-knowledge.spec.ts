import { expect, test, type Page } from '@playwright/test';
import {
  buildLibrary,
  describeSyncState,
  excerptOf,
  isSuperseded,
  splitByQuery,
} from '../src/components/knowledge/knowledgeUtils';
import { formatSignature, parseParameters } from '../src/components/symbolUtils';
import {
  apiError,
  document as doc,
  DOCUMENTS,
  entry,
  ENTRIES,
  json,
  key,
  NOTES,
  repository,
  setupMocks,
  SHA_FAILED,
  SHA_NEW,
  SHA_OLD,
  sid,
  SPECS,
  sync,
  SYNCS,
  type Publication,
} from './support/knowledgeMocks';

/**
 * UX-5：知识库按业务资料、接口文档、历史缺陷、自动化资源分类；技术属性移入详情抽屉；
 * 同步快照移到项目设置。全部使用 page.route() 模拟接口，运行时使用 pnpm dev。
 */

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const table = (page: Page, name: string) => page.getByRole('table', { name, exact: true });
const names = (page: Page, name: string) =>
  table(page, name).locator('tbody .ds-list-title').allTextContents();
const drawerOf = (page: Page) => page.locator('.ant-drawer-open');
const openResource = (page: Page, name: string) =>
  page.getByRole('button', { name: `查看「${name}」的详情` }).click();
const closeDrawer = async (page: Page) => {
  await drawerOf(page).locator('.ant-drawer-close').click();
  await expect(drawerOf(page)).toHaveCount(0);
};
/** 让接口等待放行后再返回 */
function createGate() {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release: () => release() };
}
/** 删除资料并在弹窗中确认 */
async function remove(page: Page, name: string) {
  await page.getByRole('button', { name: `删除「${name}」` }).click();
  await page.locator('.ant-popconfirm').getByRole('button', { name: /删\s*除/ }).click();
}
async function search(page: Page, text: string) {
  await page.getByLabel('搜索知识库').fill(text);
  await page.getByRole('search').getByRole('button', { name: '搜索', exact: true }).click();
}

test.describe('UX-5 纯函数', () => {
  test('从签名读取参数，不完整的签名不猜测', () => {
    expect(parseParameters('fixture', 'def auth(token: str, retries: int) Client')).toEqual([
      ['token', 'str'],
      ['retries', 'int'],
    ]);
    expect(parseParameters('method', '(self, sku, qty)')).toEqual([
      ['sku', null],
      ['qty', null],
    ]);
    expect(parseParameters('function', '(items: dict[str, int], *args)')).toEqual([
      ['items', 'dict[str, int]'],
      ['*args', null],
    ]);
    expect(parseParameters('method', '(run: (a, b) => void, selfish)')).toEqual([
      ['run', '(a, b) => void'],
      ['selfish', null],
    ]);
    expect(parseParameters('test', '()')).toEqual([]);
    expect(parseParameters('test', '')).toBeNull();
    expect(parseParameters('test', '(page')).toBeNull();
    // 类的扫描结果固定为 ()，不代表构造时没有参数
    expect(parseParameters('client', '()')).toBeNull();
  });

  test('签名补上名称；没有签名的类型不显示', () => {
    expect(formatSignature({ kind: 'method', name: 'OrderPage.buy', signature: '(sku)' })).toBe('OrderPage.buy(sku)');
    expect(formatSignature({ kind: 'fixture', name: 'a', signature: 'def a() B' })).toBe('def a() B');
    expect(formatSignature({ kind: 'page', name: 'OrderPage', signature: '()' })).toBeNull();
    expect(formatSignature({ kind: 'test', name: 't', signature: '' })).toBeNull();
  });

  test('资料与接口定义合并后按时间倒序，并归入正确的分类', () => {
    expect(buildLibrary(DOCUMENTS, SPECS).map((item) => [item.name, item.tab])).toEqual([
      ['接口定义 1.2.0', 'api'],
      ['历史缺陷', 'defects'],
      ['OpenAPI-v1', 'api'],
      ['回归失败经验', 'business'],
      ['业务规则', 'business'],
      ['下单流程需求', 'business'],
    ]);
  });

  test('摘录从关键词附近开始；关键词中的特殊字符按原文匹配', () => {
    expect(excerptOf('## 标题\n正文', '正文')).toBe('标题 正文');
    const long = `${'前文'.repeat(100)}关键词${'后文'.repeat(100)}`;
    expect(excerptOf(long, '关键词')).toMatch(/^….*关键词.*…$/);
    expect(excerptOf(long, '关键词').length).toBeLessThan(170);
    expect(splitByQuery('Price (USD) price', 'price')).toEqual(['', 'Price', ' (USD) ', 'price', '']);
    expect(splitByQuery('a(b)c', '(b)')).toEqual(['a', '(b)', 'c']);
  });

  test('同步状态：未完成、失败、代码已更新，以及多目录时注明是哪个目录', () => {
    const repo = repository();
    expect(describeSyncState(repo, SYNCS, '')).toEqual([]);
    const pending = sync(9, { status: 'pending', commit_sha: SHA_FAILED });
    expect(describeSyncState(repo, [pending, ...SYNCS], '')).toEqual([
      expect.stringMatching(/^tests\/api：最近一次同步还没有完成，当前显示的是 .+ 同步的内容。$/),
    ]);
    // 只看不受影响的目录时不提醒
    expect(describeSyncState(repo, [pending, ...SYNCS], 'tests/e2e')).toEqual([]);
    expect(describeSyncState(repo, [sync(9, { status: 'failed' })], 'tests/api')).toEqual([
      '最近一次同步失败，目前还没有可用的内容。',
    ]);
    expect(describeSyncState({ ...repo, commit_sha: SHA_FAILED }, SYNCS, '')).toEqual([
      expect.stringMatching(/^仓库代码已有更新，当前显示的是 .+ 同步的内容。$/),
    ]);
    // 只取到一部分同步记录，且都没有成功时，不能说没有可用的内容
    const failures = [sync(9, { status: 'failed' }), sync(8, { status: 'stale' })];
    expect(describeSyncState(repo, failures, 'tests/api', false)).toEqual([
      '最近一次同步失败，当前显示的是更早版本的内容。',
    ]);
  });

  test('同一提交重新同步后，旧记录不算历史版本', () => {
    const rerun = sync(6, { status: 'archived' });
    const older = sync(5, { status: 'archived', commit_sha: SHA_OLD });
    const list = [sync(7), rerun, older];
    expect(list.map((item) => isSuperseded(item, list))).toEqual([false, false, true]);
    // 另一个目录正在使用这个提交，不影响本目录
    expect(isSuperseded(rerun, [sync(8, { root: 'tests/e2e' }), rerun])).toBe(true);
    expect(isSuperseded(sync(4, { status: 'failed' }), list)).toBe(false);
  });
});

test.describe('UX-5 资料分类', () => {
  test('四个分类各自显示对应的资料，刷新后保持在当前分类', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge');
    await expect(page.getByRole('tab')).toHaveText(['业务资料', '接口文档', '历史缺陷', '自动化资源']);
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');
    await expect(table(page, '业务资料').getByRole('columnheader')).toHaveText(['名称', '类型', '更新时间', '操作']);
    expect(await names(page, '业务资料')).toEqual(['回归失败经验', '业务规则', '下单流程需求']);

    await tab(page, '接口文档').click();
    await expect(table(page, '接口文档')).toBeVisible();
    expect(await names(page, '接口文档')).toEqual(['接口定义 1.2.0', 'OpenAPI-v1']);
    await expect(page).toHaveURL(/\/knowledge\?tab=api$/);
    await page.reload();
    await expect(page.getByRole('row', { name: /接口定义 1\.2\.0/ })).toBeVisible();

    await tab(page, '历史缺陷').click();
    await expect(table(page, '历史缺陷')).toBeVisible();
    expect(await names(page, '历史缺陷')).toEqual(['历史缺陷']);

    await page.goto('/knowledge?tab=unknown');
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`每个分类最多一个主按钮，只读模式没有写操作（${session}）`, async ({ page }) => {
      await setupMocks(page, { session });
      await page.goto('/knowledge');
      for (const name of ['业务资料', '接口文档', '历史缺陷', '自动化资源']) {
        await tab(page, name).click();
        await expect(table(page, name)).toBeVisible();
        await expect(page.locator('main .btn.primary')).toHaveText(session === 'user' ? ['上传资料'] : []);
        if (session === 'readonly') {
          await expect(page.locator('main').getByRole('button', { name: /删除|上传/ })).toHaveCount(0);
        }
      }
    });
  }

  test('资料详情：可读信息在前，编号与检索参数收进技术信息', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge');
    await openResource(page, '业务规则');
    const drawer = drawerOf(page);
    await expect(drawer).toContainText('文件名业务规则.md');
    await expect(drawer).toContainText('可以使用');
    await expect(drawer.getByText('bge-m3')).toHaveCount(0);
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText('bge-m3')).toBeVisible();
    await expect(drawer.getByText('规则（rule）')).toBeVisible();
    await closeDrawer(page);

    await tab(page, '接口文档').click();
    await openResource(page, '接口定义 1.2.0');
    await expect(drawer).toContainText('来源从被测服务读取');
    await expect(drawer.getByText('e'.repeat(64))).toHaveCount(0);
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText('e'.repeat(64))).toBeVisible();
  });

  test('处理失败的资料在列表和详情中都有提示', async ({ page }) => {
    await setupMocks(page, { documents: [doc(11, { title: '坏文件', status: 'failed' })] });
    await page.goto('/knowledge');
    await expect(page.getByRole('row', { name: /坏文件/ })).toContainText('处理失败');
    await openResource(page, '坏文件');
    await expect(drawerOf(page)).toContainText('这份资料没有处理成功，不能选为参考资料');
  });

  test('没有资料时说明用途；只读模式提示登录', async ({ page }) => {
    const state = await setupMocks(page, { documents: [], specs: [] });
    await page.goto('/knowledge?tab=defects');
    await expect(page.getByRole('heading', { name: '还没有历史缺陷' })).toBeVisible();
    await expect(page.getByText('上传历史缺陷后，可以在这里搜索，也可以在设计用例时选为参考资料。')).toBeVisible();
    state.session = 'readonly';
    await page.reload();
    await expect(page.getByText('当前为只读模式，登录后可以上传资料。')).toBeVisible();
  });

  test('加载失败时说明原因并可以重试，接口定义失败不影响其他资料', async ({ page }) => {
    let failDocuments = true;
    let failSpecs = true;
    await setupMocks(page, {
      override: async (route, path) => {
        const failing =
          (/kb\/documents$/.test(path) && failDocuments) || (/\/specs$/.test(path) && failSpecs);
        if (failing) await apiError(route, 500, 'boom');
        return failing;
      },
    });
    await page.goto('/knowledge');
    await expect(page.getByRole('alert').filter({ hasText: '资料加载失败' })).toBeVisible();
    await expect(page.getByText('还没有业务资料')).toHaveCount(0);
    failDocuments = false;
    await page.locator('main').getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('row', { name: /业务规则/ })).toBeVisible();
    await expect(page.getByText('接口定义加载失败')).toHaveCount(0);

    await tab(page, '接口文档').click();
    await expect(page.getByRole('row', { name: /OpenAPI-v1/ })).toBeVisible();
    await expect(page.locator('main').getByText('接口定义加载失败')).toBeVisible();
    failSpecs = false;
    await page.locator('main').getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('row', { name: /接口定义 1\.2\.0/ })).toBeVisible();
  });
});

test.describe('UX-5 搜索', () => {
  test('搜索资料内容：当前分类在前，其他分类的结果另列；切换分类不重复请求', async ({ page }) => {
    const state = await setupMocks(page);
    await page.goto('/knowledge');
    await search(page, '订单数量上限');
    await expect(page.getByRole('row', { name: /业务规则 .*单个订单最多购买 99 件/ })).toContainText('相关度 87.3%');
    await expect(table(page, '其他分类的搜索结果').getByRole('row', { name: /BUG-0312/ })).toContainText('相关度 81.2%');
    await expect(page.locator('main mark').first()).toHaveText('订单数量上限');
    expect(state.searches).toEqual([{ query: '订单数量上限', doc_types: null, top_k: 10 }]);

    await tab(page, '历史缺陷').click();
    await expect(table(page, '历史缺陷的搜索结果').getByRole('row', { name: /BUG-0312/ })).toBeVisible();
    await expect(table(page, '其他分类的搜索结果').getByRole('row', { name: /业务规则/ })).toBeVisible();
    await tab(page, '自动化资源').click();
    await expect(page.getByText('没有符合条件的资源')).toBeVisible();
    await tab(page, '历史缺陷').click();
    await expect(table(page, '历史缺陷的搜索结果')).toBeVisible();
    expect(state.searches).toHaveLength(1);

    await page.getByRole('button', { name: '返回全部资料' }).click();
    await expect(table(page, '历史缺陷')).toBeVisible();
    await expect(page.getByLabel('搜索知识库')).toHaveValue('');
    await expect(page).toHaveURL(/\/knowledge\?tab=defects$/);
  });

  test('在自动化资源中搜索不消耗 AI 额度', async ({ page }) => {
    const state = await setupMocks(page);
    await page.goto('/knowledge?tab=automation');
    await search(page, 'OrderClient');
    await expect(page.getByRole('row', { name: /^OrderClient/ })).toBeVisible();
    expect(state.searches).toEqual([]);
    await tab(page, '业务资料').click();
    await expect.poll(() => state.searches.length).toBe(1);
  });

  test('名称匹配的资料也会列出，匹配片段可以查看完整内容', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?q=业务规则');
    const results = table(page, '业务资料的搜索结果');
    await expect(results.getByRole('row', { name: /名称匹配/ })).toContainText('业务规则');
    await results.getByRole('button', { name: '查看「业务规则」中匹配的内容' }).click();
    const drawer = drawerOf(page);
    await expect(drawer.getByText('单个订单最多购买 99 件，超过时返回 422。')).toBeVisible();
    await expect(drawer).toContainText('只显示资料中匹配的片段');
  });

  for (const [status, reason, shown] of [
    [503, 'cache_only', '服务器还没有配置处理资料内容的 AI 服务，请联系管理员。'],
    [429, 'cache_only', '今天的 AI 额度已用完，请明天再试。'],
    [500, 'boom', '搜索失败，请稍后重试。'],
  ] as const) {
    test(`语义搜索不可用时说明原因，改为按名称和原文查找（${status} ${reason}）`, async ({ page }) => {
      let failing = true;
      await setupMocks(page, {
        materials: [{ chunk_id: 501, doc_type: 'rule', title: '下单约束', snippet: '业务规则：最多 99 件。' }],
        override: async (route, path) => {
          if (!/kb\/search$/.test(path) || !failing) return false;
          await apiError(route, status, reason);
          return true;
        },
      });
      await page.goto('/knowledge?q=业务规则');
      const main = page.locator('main');
      await expect(main.getByRole('alert')).toContainText(shown);
      await expect(main.getByText('结果可能不完整')).toBeVisible();
      await expect(main.getByText('下面只列出名称匹配或包含搜索词原文的资料。')).toBeVisible();
      await expect(page.getByRole('row', { name: /名称匹配/ })).toBeVisible();
      await expect(page.getByRole('row', { name: /下单约束/ })).toContainText('包含原文');
      // 页面中已经说明原因，不再弹出带内部代码的提示。提示会自动消失，这里不能重试断言
      expect(await page.getByText('cache_only').count()).toBe(0);
      failing = false;
      await main.getByRole('button', { name: '重试' }).click();
      await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
      await expect(main.getByRole('alert')).toHaveCount(0);
      await expect(page.getByRole('row', { name: /下单约束/ })).toHaveCount(0);
    });
  }

  test('结果达到上限时不断言某个分类没有内容，可以单独搜索这个分类', async ({ page }) => {
    const state = await setupMocks(page, {
      override: async (route, path) => {
        if (!/kb\/search$/.test(path)) return false;
        const body = route.request().postDataJSON();
        state.searches.push(body);
        await json(
          route,
          body.doc_types
            ? [{ chunk_id: 900, doc_type: 'rule', title: '业务规则', content: '数量上限 99', score: 0.6 }]
            : Array.from({ length: 10 }, (_, i) => ({
                chunk_id: i + 1,
                doc_type: 'defect',
                title: `缺陷 ${i + 1}`,
                content: '上限',
                score: 0.9,
              })),
        );
        return true;
      },
    });
    await page.goto('/knowledge');
    await search(page, '上限');
    await expect(page.getByRole('heading', { name: '最先找到的 10 处内容都不在业务资料中' })).toBeVisible();
    await expect(page.getByText('业务资料中没有找到相关内容')).toHaveCount(0);
    await page.getByRole('button', { name: '只搜索业务资料' }).click();
    await expect(table(page, '业务资料的搜索结果').getByRole('row', { name: /数量上限 99/ })).toBeVisible();
    await expect(table(page, '其他分类的搜索结果').locator('tbody tr')).toHaveCount(10);
    await expect(page.getByRole('button', { name: '只搜索业务资料' })).toHaveCount(0);
    await expect(page.getByText('每次最多列出 10 处内容。')).toHaveCount(0);
    expect(state.searches.map((item) => item.doc_types)).toEqual([null, ['requirement', 'rule', 'insight']]);
  });

  test('单独搜索某个分类也达到上限时，说明没有全部列出', async ({ page }) => {
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/kb\/search$/.test(path)) return false;
        const type = route.request().postDataJSON().doc_types ? 'rule' : 'defect';
        const hits = Array.from({ length: 10 }, (_, i) => ({
          chunk_id: (type === 'rule' ? 100 : 0) + i,
          doc_type: type,
          title: `${type} ${i}`,
          content: '上限',
          score: 0.9,
        }));
        await json(route, hits);
        return true;
      },
    });
    await page.goto('/knowledge?q=上限');
    await page.getByRole('button', { name: '只搜索业务资料' }).click();
    await expect(table(page, '业务资料的搜索结果').locator('tbody tr')).toHaveCount(10);
    await expect(page.getByText('每次最多列出 10 处内容。')).toBeVisible();
    await expect(page.getByRole('button', { name: '只搜索业务资料' })).toHaveCount(0);
  });

  test('单独搜索某个分类失败时只在该分类说明原因；重试、删除资料、换搜索词后结果正确', async ({ page }) => {
    let failing = true;
    const searches: Array<[string, boolean]> = [];
    const state = await setupMocks(page, {
      override: async (route, path) => {
        if (!/kb\/search$/.test(path)) return false;
        const { query, doc_types: types } = route.request().postDataJSON();
        searches.push([query, types !== null]);
        if (types && failing) {
          await apiError(route, 429, 'cache_only');
          return true;
        }
        const kept = state.documents.some((item) => item.title === '历史缺陷');
        await json(
          route,
          types
            ? [{ chunk_id: 900, doc_type: 'rule', title: '业务规则', content: '缺陷判定规则', score: 0.6 }]
            : Array.from({ length: kept ? 10 : 2 }, (_, i) => ({
                chunk_id: i + 1,
                doc_type: 'defect',
                title: kept ? '历史缺陷' : '其他缺陷',
                content: `缺陷片段 ${i + 1}`,
                score: 0.9,
              })),
        );
        return true;
      },
    });
    await page.goto('/knowledge');
    await search(page, '缺陷');
    const main = page.locator('main');
    await page.getByRole('button', { name: '只搜索业务资料' }).click();
    await expect(main.getByRole('alert')).toContainText('单独搜索业务资料没有完成。今天的 AI 额度已用完，请明天再试。');
    await expect(main.getByText('没有找到相关内容')).toHaveCount(0);
    await expect(main.getByText('下面只列出')).toHaveCount(0);
    // 全部资料的搜索是成功的，其他分类不受影响
    await tab(page, '历史缺陷').click();
    await expect(table(page, '历史缺陷的搜索结果').locator('tbody tr')).toHaveCount(11);
    await expect(main.getByRole('alert')).toHaveCount(0);

    await remove(page, '历史缺陷');
    await expect(table(page, '历史缺陷的搜索结果').locator('tbody tr')).toHaveText([/其他缺陷/, /其他缺陷/]);
    await expect(main.getByText('历史缺陷中有 2 条结果', { exact: false })).toBeVisible();
    expect(searches.at(-1)).toEqual(['缺陷', false]);

    state.documents.push(doc(15, { doc_type: 'defect', title: '历史缺陷' }));
    await tab(page, '业务资料').click();
    await search(page, '规则');
    await page.getByRole('button', { name: '只搜索业务资料' }).click();
    await expect(main.getByRole('alert')).toContainText('单独搜索业务资料没有完成');
    failing = false;
    await main.getByRole('button', { name: '重试' }).click();
    await expect(table(page, '业务资料的搜索结果').getByRole('row', { name: /缺陷判定规则/ })).toBeVisible();
    // 删除资料后重新搜索全部资料，单独搜索的结果也不再保留
    await remove(page, '业务规则');
    await expect(page.getByRole('button', { name: '只搜索业务资料' })).toBeVisible();
    await expect(page.getByRole('row', { name: /缺陷判定规则/ })).toHaveCount(0);
    // 换搜索词后从全部资料开始，不沿用上次的分类
    await page.getByRole('button', { name: '只搜索业务资料' }).click();
    await expect(page.getByRole('row', { name: /缺陷判定规则/ })).toBeVisible();
    const before = searches.length;
    await search(page, '缺陷三');
    await expect(page.getByRole('button', { name: '只搜索业务资料' })).toBeVisible();
    expect(searches.slice(before)).toEqual([['缺陷三', false]]);
  });

  test('搜索完成后用文字说明结果数量，清空后焦点回到搜索框', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge');
    await search(page, '订单数量上限');
    const status = page.locator('main').getByRole('status');
    await expect(status).toHaveText('「订单数量上限」：业务资料中有 1 条结果，其他分类中有 1 条');
    await page.getByRole('button', { name: '返回全部资料' }).click();
    await expect(page.getByLabel('搜索知识库')).toBeFocused();
  });

  test('删除搜索结果中的资料后重新搜索，不留下它的内容片段', async ({ page }) => {
    const state = await setupMocks(page, {
      override: async (route, path) => {
        if (!/kb\/search$/.test(path)) return false;
        const kept = state.documents.some((item) => item.title === '业务规则');
        await json(
          route,
          kept ? [{ chunk_id: 1, doc_type: 'rule', title: '业务规则', content: '业务规则片段', score: 0.9 }] : [],
        );
        return true;
      },
    });
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /业务规则片段/ })).toBeVisible();
    await page.getByRole('button', { name: '删除「业务规则」' }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: /删\s*除/ }).click();
    await expect(page.getByRole('row', { name: /业务规则片段/ })).toHaveCount(0);
    await expect(page.getByText('业务资料中没有找到相关内容')).toBeVisible();
  });

  test('删除完成前换了搜索词：保留新的搜索结果，也不留下已删除的内容', async ({ page }) => {
    const gates = [createGate(), createGate()];
    let deletions = 0;
    const state = await setupMocks(page, {
      override: async (route, path, method) => {
        if (method === 'DELETE') {
          await gates[deletions++].wait;
          return false;
        }
        if (!/kb\/search$/.test(path)) return false;
        const { query } = route.request().postDataJSON();
        const titles = state.documents.filter((item) => item.doc_type === 'rule').map((item) => item.title);
        await json(
          route,
          titles.map((title, i) => ({
            chunk_id: i + 1,
            doc_type: 'rule',
            title: `${title}的片段`,
            content: query,
            score: 0.9,
          })),
        );
        return true;
      },
    });
    state.documents.push(doc(16, { doc_type: 'rule', title: '退款规则' }));
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /业务规则的片段/ })).toBeVisible();
    await remove(page, '业务规则');
    await search(page, '数量上限');
    await expect(page.getByRole('row', { name: /业务规则的片段/ })).toBeVisible();
    gates[0].release();
    await expect(page.getByRole('row', { name: /业务规则的片段/ })).toHaveCount(0);
    await expect(page.getByRole('row', { name: /退款规则的片段.*数量上限/ })).toBeVisible();
    await expect(page.getByText('正在搜索')).toHaveCount(0);

    // 在普通列表中删除，返回前开始搜索
    await page.getByRole('button', { name: '返回全部资料' }).click();
    await remove(page, '退款规则');
    await search(page, '退款');
    await expect(page.getByRole('row', { name: /退款规则的片段/ })).toBeVisible();
    gates[1].release();
    await expect(page.getByRole('row', { name: /退款规则/ })).toHaveCount(0);
    await expect(page.getByText('业务资料中没有找到相关内容')).toBeVisible();
  });

  test('删除后重新搜索失败时，不沿用包含已删除内容的旧结果', async ({ page }) => {
    let failing = false;
    await setupMocks(page, {
      materials: [{ chunk_id: 601, doc_type: 'insight', title: '回归失败经验', snippet: '业务规则变更后要更新断言' }],
      override: async (route, path) => {
        if (!/kb\/search$/.test(path) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
    failing = true;
    await remove(page, '业务规则');
    await expect(page.locator('main').getByRole('alert')).toContainText('搜索失败，请稍后重试。');
    await expect(page.getByRole('row', { name: /更新断言/ })).toContainText('包含原文');
    await expect(page.getByRole('row', { name: /相关度/ })).toHaveCount(0);
    // 搜索词没有变时，再点「搜索」相当于重试
    failing = false;
    await page.getByRole('search').getByRole('button', { name: '搜索', exact: true }).click();
    await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
  });

  test('按原文查找也失败时，不列出上一次的结果', async ({ page }) => {
    let exactFailing = false;
    await setupMocks(page, {
      materials: [{ chunk_id: 501, doc_type: 'rule', title: '业务规则', snippet: '业务规则：最多 99 件' }],
      override: async (route, path) => {
        const failing = /kb\/search$/.test(path) || (/\/knowledge$/.test(path) && exactFailing);
        if (failing) await apiError(route, 503, 'cache_only');
        return failing;
      },
    });
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /包含原文/ })).toBeVisible();
    exactFailing = true;
    await remove(page, '业务规则');
    await expect(page.getByText('下面只列出名称匹配的资料，没有查找资料内容。')).toBeVisible();
    await expect(page.getByRole('row', { name: /业务规则/ })).toHaveCount(0);
  });

  test('没有查找资料内容时如实说明，重试时重新加载仓库', async ({ page }) => {
    let reposFailing = false;
    const repos = [repository()];
    await setupMocks(page, {
      repos: [],
      materials: [{ chunk_id: 501, doc_type: 'rule', title: '下单约束', snippet: '最多 99 件' }],
      override: async (route, path) => {
        if (/kb\/search$/.test(path)) {
          await apiError(route, 503, 'cache_only');
          return true;
        }
        if (!/\/projects\/1\/repositories$/.test(path) || !repos.length) return false;
        if (reposFailing) await apiError(route, 500, 'boom');
        else await json(route, repos);
        return true;
      },
    });
    const main = page.locator('main');
    reposFailing = true;
    await page.goto('/knowledge?q=99');
    await expect(main.getByText('下面只列出名称匹配的资料，没有查找资料内容。')).toBeVisible();
    await expect(main.getByText('没有找到相关内容')).toHaveCount(0);
    reposFailing = false;
    await main.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('row', { name: /下单约束/ })).toContainText('包含原文');
    await expect(main.getByText('下面只列出名称匹配或包含搜索词原文的资料。')).toBeVisible();

    repos.length = 0;
    await page.reload();
    await expect(main.getByText('下面只列出名称匹配的资料，没有查找资料内容。')).toBeVisible();
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`资料加载失败时，不断言没有找到（${session}）`, async ({ page }) => {
      await setupMocks(page, {
        session,
        hits: [],
        override: async (route, path) => {
          if (!/kb\/documents$/.test(path)) return false;
          await apiError(route, 500, 'boom');
          return true;
        },
      });
      await page.goto('/knowledge?q=业务规则');
      const main = page.locator('main');
      await expect(main.getByRole('status')).toHaveText('「业务规则」：业务资料中目前找到 0 条结果，结果可能不完整');
      await expect(main.getByRole('alert')).toContainText('资料加载失败，请稍后重试。');
      await expect(main.getByText('没有找到相关内容')).toHaveCount(0);
    });
  }

  test('接口定义加载失败时，搜索结果说明可能不完整', async ({ page }) => {
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/\/specs$/.test(path)) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
    await expect(page.locator('main').getByRole('alert')).toContainText('接口定义加载失败');
    await expect(page.locator('main').getByRole('status')).toContainText('结果可能不完整');
  });

  test('只读模式按原文查找，不调用需要登录的接口；登录后继续搜索同一内容', async ({ page }) => {
    const state = await setupMocks(page, {
      session: 'readonly',
      materials: [
        { chunk_id: 501, doc_type: 'rule', title: '业务规则', snippet: '# 订单数量上限\n单个订单最多购买 99 件。' },
      ],
    });
    await page.goto('/knowledge');
    await search(page, '订单数量');
    await expect(page.getByRole('row', { name: /业务规则/ })).toContainText('包含原文');
    await expect(page.getByText('当前为只读模式，只能查找包含搜索词原文的内容。')).toBeVisible();
    expect(state.requests.filter((item) => !item.startsWith('GET'))).toEqual([]);

    await page.locator('main').getByRole('button', { name: '登录', exact: true }).click();
    const modal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await modal.getByPlaceholder('输入正式账号用户名').fill('tester');
    await modal.getByPlaceholder('输入密码').fill('test-only');
    await modal.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
    await expect(page.getByLabel('搜索知识库')).toHaveValue('订单数量');
    // 开发模式会重复执行首次加载，这里只关心搜索词没有变
    expect([...new Set(state.searches.map((item) => item.query))]).toEqual(['订单数量']);
  });

  test('只读模式没有接入仓库时，只按名称查找', async ({ page }) => {
    await setupMocks(page, { session: 'readonly', repos: [] });
    await page.goto('/knowledge?q=规则');
    await expect(page.getByRole('row', { name: /业务规则/ })).toContainText('名称匹配');
    await expect(page.getByText('正在搜索')).toHaveCount(0);
    await expect(page.getByText('项目还没有接入仓库，只能按名称查找')).toBeVisible();
  });

  for (const slow of ['repositories', 'knowledge']) {
    test(`只读模式等待接口返回时显示正在搜索，不提前下结论（${slow}）`, async ({ page }) => {
      const gate = createGate();
      await setupMocks(page, {
        session: 'readonly',
        materials: [{ chunk_id: 501, doc_type: 'rule', title: '业务规则', snippet: '最多 99 件' }],
        override: async (_route, path) => {
          if (path.endsWith(`/${slow}`)) await gate.wait;
          return false;
        },
      });
      await page.goto('/knowledge?q=99');
      const main = page.locator('main');
      await expect(main.getByText('当前为只读模式')).toBeVisible();
      await expect(main.getByRole('status')).toHaveText('正在搜索「99」…');
      await expect(main.getByText(/没有找到相关内容|还没有接入仓库/)).toHaveCount(0);
      gate.release();
      await expect(page.getByRole('row', { name: /最多 99 件/ })).toBeVisible();
    });
  }

  test('只读模式仓库加载失败时，不把没有执行的搜索说成没有结果', async ({ page }) => {
    let failing = true;
    await setupMocks(page, {
      session: 'readonly',
      materials: [{ chunk_id: 501, doc_type: 'rule', title: '业务规则', snippet: '最多 99 件' }],
      override: async (route, path) => {
        if (!/\/repositories$/.test(path) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?q=99');
    const main = page.locator('main');
    await expect(main.getByRole('alert')).toContainText('搜索失败');
    await expect(main.getByText('没有找到相关内容')).toHaveCount(0);
    failing = false;
    await main.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('row', { name: /最多 99 件/ })).toBeVisible();
  });
});

test.describe('UX-5 上传与删除', () => {
  const pick = (page: Page, name: string, content = '# 内容') =>
    drawerOf(page)
      .locator('input[type="file"]')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });

  test('按当前分类预选类型，上传后切换到资料所在的分类', async ({ page }) => {
    const state = await setupMocks(page);
    await page.goto('/knowledge?tab=defects&q=旧搜索');
    await page.getByRole('button', { name: '上传资料' }).click();
    const drawer = drawerOf(page);
    await expect(drawer.locator('.ant-select-selection-item')).toHaveText('缺陷');
    await expect(drawer.getByRole('button', { name: '开始上传' })).toBeDisabled();
    await drawer.locator('.ant-select').click();
    await page.locator('.ant-select-dropdown').getByText('规则', { exact: true }).click();
    await pick(page, '退款规则.md');
    await drawer.getByRole('button', { name: '开始上传' }).click();
    await expect(page.getByText('已上传「退款规则.md」')).toBeVisible();
    await expect(tab(page, '业务资料')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('row', { name: /退款规则/ })).toBeVisible();
    await expect(page.getByLabel('搜索知识库')).toHaveValue('');
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0]).toContain('rule');
  });

  test('上传过程中不能关闭抽屉，完成后刷新剩余额度', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = await setupMocks(page, {
      override: async (_route, path, method) => {
        if (/kb\/documents$/.test(path) && method === 'POST') await gate;
        return false;
      },
    });
    await page.goto('/knowledge');
    await page.getByRole('button', { name: '上传资料' }).click();
    const drawer = drawerOf(page);
    await pick(page, '新需求.md');
    const before = state.requests.filter((item) => item.endsWith('/me')).length;
    await drawer.getByRole('button', { name: '开始上传' }).click();
    await expect(drawer.locator('.ant-drawer-close')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.locator('.ant-drawer-mask').click({ position: { x: 5, y: 5 } });
    await expect(drawer.getByText('新需求.md')).toBeVisible();
    release();
    await expect(page.getByRole('row', { name: /新需求/ })).toBeVisible();
    await expect(drawer).toHaveCount(0);
    expect(state.requests.filter((item) => item.endsWith('/me')).length).toBeGreaterThan(before);
  });

  test('不支持的文件和服务端原因都用中文说明，不丢失已选内容', async ({ page }) => {
    await setupMocks(page, {
      override: async (route, path, method) => {
        if (!/kb\/documents$/.test(path) || method !== 'POST') return false;
        await apiError(route, 422, 'Invalid document or OpenAPI schema');
        return true;
      },
    });
    await page.goto('/knowledge?tab=api');
    await page.getByRole('button', { name: '上传资料' }).click();
    const drawer = drawerOf(page);
    await expect(drawer.locator('.ant-select-selection-item')).toHaveText('接口');
    await pick(page, 'report.pdf');
    await expect(drawer.getByRole('alert')).toContainText('只支持 .md、.txt、.json、.yaml、.yml 文件');
    await expect(drawer.getByRole('button', { name: '开始上传' })).toBeDisabled();
    await pick(page, 'openapi.yaml');
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    await drawer.getByRole('button', { name: '开始上传' }).click();
    await expect(drawer.getByRole('alert')).toContainText('文件内容无法识别');
    await expect(drawer.getByRole('alert')).toContainText('只支持 OpenAPI 3.x');
    await expect(drawer.getByText('openapi.yaml')).toBeVisible();
    await expect(page.getByText('Invalid document')).toHaveCount(0);
  });

  test('达到数量上限时不显示填不完的表单', async ({ page }) => {
    await setupMocks(page, { documents: Array.from({ length: 10 }, (_, i) => doc(i + 1)) });
    await page.goto('/knowledge');
    await page.getByRole('button', { name: '上传资料' }).click();
    await expect(drawerOf(page).getByText('资料已达到 10 份上限')).toBeVisible();
    await expect(drawerOf(page).getByRole('button', { name: '开始上传' })).toHaveCount(0);
  });

  test('删除需要确认；失败时资料保留', async ({ page }) => {
    let failing = true;
    await setupMocks(page, {
      override: async (route, _path, method) => {
        if (method !== 'DELETE' || !failing) return false;
        await apiError(route, 403, 'Document access denied');
        return true;
      },
    });
    await page.goto('/knowledge');
    const row = page.getByRole('row', { name: /业务规则/ });
    const confirm = page.locator('.ant-popconfirm').getByRole('button', { name: /删\s*除/ });
    await row.getByRole('button', { name: '删除「业务规则」' }).click();
    await expect(page.getByText('删除后无法恢复')).toBeVisible();
    await confirm.click();
    await expect(page.getByText('没有找到这份资料，可能已被删除。')).toBeVisible();
    await expect(row).toBeVisible();
    failing = false;
    await row.getByRole('button', { name: '删除「业务规则」' }).click();
    await confirm.last().click();
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('row', { name: /下单流程需求/ })).toBeVisible();
    await expect(page.locator('main .kb-list')).toBeFocused();
  });

  test('删除完成时不打断正在进行的输入', async ({ page }) => {
    const gate = createGate();
    await setupMocks(page, {
      override: async (_route, _path, method) => {
        if (method === 'DELETE') await gate.wait;
        return false;
      },
    });
    await page.goto('/knowledge');
    await remove(page, '业务规则');
    const box = page.getByLabel('搜索知识库');
    await box.pressSequentially('abc');
    gate.release();
    await expect(page.getByRole('row', { name: /业务规则/ })).toHaveCount(0);
    await expect(box).toBeFocused();
    await page.keyboard.type('def');
    await expect(box).toHaveValue('abcdef');
  });
});

test.describe('UX-5 自动化资源', () => {
  test('列表只显示名称、类型、所属目录；技术属性与右侧空栏不再出现', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?tab=automation');
    const list = table(page, '自动化资源');
    await expect(list.getByRole('columnheader')).toHaveText(['名称', '类型', '所属目录', '操作']);
    await expect(list.locator('tbody tr')).toHaveText([
      'auth_client测试夹具tests/api详情',
      'OrderClient接口客户端tests/api/clients详情',
      'test_create_order测试用例tests/api/orders详情',
      'OrderPage页面对象tests/e2e/pages详情',
    ]);
    const main = page.locator('main');
    for (const text of [/playwright|pytest/i, /静态推断|收集验证/, /清理/, new RegExp(SHA_NEW.slice(0, 7)), '团队约定与关联资料']) {
      await expect(main.getByText(text).filter({ visible: true })).toHaveCount(0);
    }
    await expect(main.locator('.pill')).toHaveCount(0);
    await expect(list.locator('td[title="tests/api/orders/test_create.py"]')).toHaveCount(1);
  });

  test('详情抽屉：需要处理的问题、参数、源码、依赖名称、清理方式与版本', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
    await expect(drawer.getByLabel('需要处理')).toContainText('需确认数据清理');
    await expect(drawer.getByLabel('基本信息')).toContainText('def auth_client(order_token: str, retries: int) OrderClient');
    await expect(drawer.getByLabel('基本信息').locator('.kb-params li')).toHaveText(['order_tokenstr', 'retriesint']);
    await expect(drawer.getByLabel('基本信息')).toContainText('整次执行共用');
    await expect(drawer.getByRole('link', { name: '查看源码' })).toHaveAttribute('href', /conftest\.py#L1$/);
    await expect(drawer.getByLabel('数据准备与清理')).toContainText('register_user');
    await expect(drawer.getByLabel('团队约定', { exact: true })).toContainText(NOTES[0].content);
    // 版本、框架与识别方式默认收起
    await expect(drawer.getByText(SHA_NEW)).toHaveCount(0);
    await expect(drawer.getByText(/pytest|静态推断/)).toHaveCount(0);
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText(SHA_NEW, { exact: true })).toBeVisible();
    await expect(drawer.getByText('pytest', { exact: true })).toBeVisible();
    await expect(drawer.getByText('静态推断（static）')).toBeVisible();
    await expect(drawer.getByText('需确认数据清理（unknown）')).toBeVisible();
    await expect(drawer.getByText(sid(7, 1))).toBeVisible();
    await expect(drawer).toContainText('团队约定编号#9');
  });

  test('依次查看依赖，可以逐级返回', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const drawer = drawerOf(page);
    await expect(drawer.getByLabel('需要处理')).toContainText('更早的版本中有同名用例，它可能被移动过，或者删除后又重新添加');
    await expect(drawer.getByLabel('需要处理')).toContainText('dynamic_header');
    await expect(drawer.getByLabel('需要处理')).not.toContainText('数据清理');
    await expect(drawer).toContainText('共 2 个执行实例');
    await expect(drawer).toContainText('已验证无残留');
    await drawer.getByRole('button', { name: '查看依赖「auth_client」' }).click();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
    await drawer.getByRole('button', { name: '查看依赖「OrderClient」' }).click();
    await expect(drawer.getByText('OrderClient · 接口客户端')).toBeVisible();
    await expect(drawer.getByText('没有识别到依赖。')).toBeVisible();
    await drawer.getByRole('button', { name: '返回上一项' }).click();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
    await drawer.getByRole('button', { name: '返回上一项' }).click();
    await expect(drawer.getByText('test_create_order · 测试用例')).toBeVisible();
    await expect(drawer.getByRole('button', { name: '返回上一项' })).toHaveCount(0);
  });

  test('停在某个依赖时用 Esc 关闭，再打开其他资源不受影响', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const drawer = drawerOf(page);
    const dependency = drawer.getByRole('button', { name: '查看依赖「auth_client」' });
    await dependency.focus();
    await page.keyboard.press('Enter');
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await openResource(page, 'OrderPage');
    await expect(drawer.getByText('OrderPage · 页面对象')).toBeVisible();
    await expect(drawer.getByRole('button', { name: '返回上一项' })).toHaveCount(0);
  });

  test('参数化但没有收集清单时，执行实例数显示为未知；没有被收集的用例给出提示', async ({ page }) => {
    await setupMocks(page, {
      entries: [
        entry(1, { name: 'static_case', kind: 'test', parameterized: true }),
        entry(2, { name: 'missed_case', kind: 'test', collected: true, evidence: 'collection' }),
      ],
    });
    await page.goto('/knowledge?tab=automation');
    const drawer = drawerOf(page);
    await openResource(page, 'static_case');
    await expect(drawer.getByLabel('基本信息')).toContainText('是，执行实例数未知');
    await expect(drawer.getByText('CI 没有收集到这条用例')).toHaveCount(0);
    await closeDrawer(page);
    await openResource(page, 'missed_case');
    await expect(drawer.getByLabel('需要处理')).toContainText('CI 没有收集到这条用例');
    await drawer.getByRole('button', { name: '技术信息' }).click();
    await expect(drawer.getByText('收集验证')).toHaveCount(0);
  });

  for (const [status, title] of [
    ['residue', '检测到数据残留'],
    ['failed', '清理步骤失败'],
  ] as const) {
    test(`清理没有成功的资源列入需要处理（${status}）`, async ({ page }) => {
      await setupMocks(page, { entries: [entry(1, { name: 'leaky', cleanup_status: status })] });
      await page.goto('/knowledge?tab=automation');
      await openResource(page, 'leaky');
      await expect(drawerOf(page).getByLabel('需要处理')).toContainText(title);
    });
  }

  test('依赖的详情加载失败时，不留下上一个资源的内容和约定表单', async ({ page }) => {
    let failing = false;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!path.endsWith(`/symbols/${sid(7, 1)}`) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const drawer = drawerOf(page);
    const open = drawer.getByRole('button', { name: '查看依赖「auth_client」' });
    await expect(open).toBeVisible();
    failing = true;
    await open.click();
    await expect(drawer.getByRole('alert')).toContainText('资源详情加载失败');
    await expect(drawer.getByText('资源详情', { exact: true })).toBeVisible();
    await expect(drawer.getByText('test_create_order · 测试用例')).toHaveCount(0);
    await expect(drawer.getByLabel('补充团队约定')).toHaveCount(0);
  });

  test('详情加载失败时说明原因：资源已移除，或可以重试', async ({ page }) => {
    let status = 404;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/\/symbols\//.test(path) || status === 200) return false;
        await apiError(route, status, status === 404 ? 'Unknown symbol' : 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await expect(drawer.getByRole('alert')).toContainText('没有找到这个资源，它可能已随版本更新被移除。');
    await expect(drawer.getByText('正在加载资源详情…')).toHaveCount(0);
    status = 500;
    await drawer.getByRole('button', { name: '重试' }).click();
    await expect(drawer.getByRole('alert')).toContainText('资源详情加载失败，请稍后重试。');
    status = 200;
    await drawer.getByRole('button', { name: '重试' }).press('Enter');
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    // 「重试」按钮消失后，焦点仍在抽屉内
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('依赖名称加载失败时可以重试，期间仍能打开依赖', async ({ page }) => {
    let failing = true;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!path.endsWith(`/symbols/${sid(7, 1)}`) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const section = drawerOf(page).getByLabel('依赖', { exact: true });
    await expect(section.getByRole('alert')).toHaveText(/^资源名称加载失败，请稍后重试。/);
    await expect(section.getByRole('button', { name: /^查看依赖「未能读取名称/ })).toBeEnabled();
    failing = false;
    await section.getByRole('button', { name: '重试' }).click();
    await expect(section.getByRole('button', { name: '查看依赖「auth_client」' })).toBeVisible();
    await expect(section.getByRole('alert')).toHaveCount(0);
  });

  test('依赖的名称一次没有读完时，可以继续读取', async ({ page }) => {
    const helpers = Array.from({ length: 300 }, (_, i) => entry(1000 + i, { name: `helper_${i}`, kind: 'function' }));
    // 都不在资源列表的前 200 项中，需要逐个读取
    const target = entry(1, {
      name: 'big',
      dependency_ids: Array.from({ length: 70 }, (_, i) => sid(7, 1220 + i)),
    });
    const state = await setupMocks(page, { entries: [target, ...helpers] });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'big');
    const section = drawerOf(page).getByLabel('依赖', { exact: true });
    await expect(section.getByRole('listitem').nth(19)).toContainText('helper_239');
    await section.getByRole('button', { name: '显示全部 70 项' }).click();
    await expect(section.getByText('还有 10 个资源的名称没有读取。')).toBeVisible();
    await expect(section.getByText(/^还没有读取名称/)).toHaveCount(10);
    await expect(section.getByText('未能读取名称')).toHaveCount(0);
    await section.getByRole('button', { name: '继续读取' }).press('Enter');
    await expect(section.getByRole('listitem').last()).toContainText('helper_289');
    await expect(section.getByText(/没有读取/)).toHaveCount(0);
    // 每个资源只读取一次；列表也只读取一次（开发模式会重复执行首次加载）
    const singles = state.requests.filter((item) => item.includes('/symbols/7-') && !item.endsWith(sid(7, 1)));
    expect(new Set(singles).size).toBe(70);
    expect(state.requests.filter((item) => item.includes('limit=200')).length).toBeLessThanOrEqual(2);
    // 按钮消失后焦点留在原处，按 Tab 从这里继续，不会回到顶部
    await page.keyboard.press('Shift+Tab');
    await expect(section.getByRole('listitem').last().getByRole('button')).toBeFocused();
  });

  test('依赖较多时先显示一部分；不在第一页资源中的依赖也能读到名称，返回后不重复请求', async ({ page }) => {
    const many = Array.from({ length: 1200 }, (_, i) => entry(1000 + i, { name: `helper_${i}`, kind: 'function' }));
    const ids = [1199, 0, 1, 2, ...Array.from({ length: 21 }, (_, i) => 10 + i)].map((n) => sid(7, 1000 + n));
    const target = entry(1, { name: 'big', dependency_ids: ids });
    const state = await setupMocks(page, { entries: [target, ...many] });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'big');
    const drawer = drawerOf(page);
    const items = drawer.getByLabel('依赖', { exact: true }).getByRole('listitem');
    await expect(items).toHaveCount(20);
    await expect(items.first()).toContainText('helper_1199');
    await expect(drawer.getByText(/未能读取名称|正在读取名称/)).toHaveCount(0);
    // 已在列表中读到的名称不再逐个读取，只有第 1200 个资源需要单独读取
    const singles = state.requests.filter((item) => item.includes('/symbols/7-') && !item.endsWith(target.sid));
    expect([...new Set(singles)]).toEqual([`GET /api/v1/repositories/101/symbols/${sid(7, 2199)}`]);
    await drawer.getByRole('button', { name: '显示全部 25 项' }).click();
    await expect(items).toHaveCount(25);
    await expect(items.nth(20).getByRole('button')).toBeFocused();
    await expect(items.last()).toContainText('helper_30');

    await drawer.getByRole('button', { name: '查看依赖「helper_1199」' }).click();
    await expect(drawer.getByText('helper_1199 · 函数')).toBeVisible();
    const before = state.requests.filter((item) => item.includes('limit=200')).length;
    await drawer.getByRole('button', { name: '返回上一项' }).click();
    await expect(items.first()).toContainText('helper_1199');
    expect(state.requests.filter((item) => item.includes('limit=200'))).toHaveLength(before);
  });

  test('读不到名称的依赖仍可打开', async ({ page }) => {
    let hidden = true;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!path.endsWith(`/symbols/${sid(7, 1)}`) || !hidden) return false;
        await apiError(route, 404, 'Unknown symbol');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const drawer = drawerOf(page);
    const open = drawer.getByRole('button', { name: '查看依赖「未能读取名称（00000000）」' });
    await expect(open).toBeVisible();
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    hidden = false;
    await open.click();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
  });

  test('补充团队约定：敏感内容说明原因并保留文字，成功后出现在约定列表', async ({ page }) => {
    const state = await setupMocks(page, { notes: [] });
    await page.goto('/knowledge?tab=automation');
    await expect(table(page, '自动化资源')).toBeVisible();
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    const box = drawer.getByLabel('补充团队约定');
    const submit = drawer.getByRole('button', { name: '补充约定' });
    await expect(submit).toBeDisabled();
    await box.fill('my token abcdef');
    await submit.click();
    await expect(drawer.getByRole('alert')).toHaveText('内容中可能有密码、Token、邮箱或很长的编号，请删除后再提交。');
    await expect(box).toHaveValue('my token abcdef');
    await expect(page.getByText('Remove sensitive material')).toHaveCount(0);
    await box.fill('  跑完确认订单已回收  ');
    await submit.click();
    await expect(drawer.getByText('跑完确认订单已回收', { exact: true })).toBeVisible();
    await expect(box).toHaveValue('');
    expect(state.notes).toEqual([{ sid: sid(7, 1), content: '跑完确认订单已回收', allow_embedding: false }]);
    await box.fill('第二条约定');
    await drawer.getByLabel('允许用相近的字词搜索到这条约定').check();
    await submit.press('Enter');
    await expect(box).toHaveValue('');
    await expect(
      drawer.getByLabel('团队约定', { exact: true }).getByRole('listitem').filter({ hasText: '第二条约定' }),
    ).toBeVisible();
    // 提交按钮停用后，焦点回到输入框
    await expect(box).toBeFocused();
    expect(state.notes[1].allow_embedding).toBe(true);
    await closeDrawer(page);
    await page.getByRole('button', { name: '查看团队约定（2 条）' }).click();
    const row = table(page, '团队约定').getByRole('row', { name: /跑完确认订单已回收/ });
    await expect(row).toContainText('关于「auth_client」');
    await expect(row).toContainText('tests/api');
    await row.getByRole('button', { name: '查看「auth_client」的详情' }).click();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
  });

  test('搜索资源后补充约定：只统计包含搜索词的约定', async ({ page }) => {
    await setupMocks(page, { notes: [] });
    await page.goto('/knowledge?tab=automation&q=auth_client');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    const box = drawer.getByLabel('补充团队约定');
    const submit = drawer.getByRole('button', { name: '补充约定' });
    await box.fill('跑完确认订单已删除');
    await submit.click();
    await expect(box).toHaveValue('');
    await expect(page.getByRole('button', { name: /^查看团队约定/ })).toHaveCount(0);
    await box.fill('Auth_Client 只能在测试环境使用');
    await submit.click();
    await expect(box).toHaveValue('');
    await closeDrawer(page);
    await page.getByRole('button', { name: '查看团队约定（1 条）' }).click();
    await expect(table(page, '团队约定').locator('tbody tr')).toHaveText([/Auth_Client 只能在测试环境使用/]);
    await page.getByRole('button', { name: '返回全部资源' }).click();
    await expect(table(page, '团队约定').locator('tbody tr')).toHaveCount(2);
  });

  test('保存约定时换了仓库，约定不会算到新的仓库', async ({ page }) => {
    const gate = createGate();
    await setupMocks(page, {
      repos: [repository(), repository({ id: 102, full_name: 'devflow/web' })],
      notes: [],
      override: async (route, path, method) => {
        if (path === '/api/v1/repositories/102/knowledge') {
          await json(route, { symbols: [ENTRIES[1]], notes: [], documents: [] });
          return true;
        }
        if (/\/knowledge\/notes$/.test(path) && method === 'POST') await gate.wait;
        return false;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    await drawerOf(page).getByLabel('补充团队约定').fill('属于第一个仓库');
    await drawerOf(page).getByRole('button', { name: '补充约定' }).click();
    await closeDrawer(page);
    await page.getByLabel('仓库', { exact: true }).selectOption({ label: 'devflow/web' });
    await expect(table(page, '自动化资源').locator('tbody tr')).toHaveCount(1);
    gate.release();
    await expect(page.getByText('已补充团队约定')).toBeVisible();
    await expect(page.getByRole('button', { name: /^查看团队约定/ })).toHaveCount(0);
  });

  test('离开资源后约定保存失败，用全局提示说明', async ({ page }) => {
    const gate = createGate();
    await setupMocks(page, {
      override: async (route, path, method) => {
        if (!/\/knowledge\/notes$/.test(path) || method !== 'POST') return false;
        await gate.wait;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await drawer.getByLabel('补充团队约定').fill('会失败');
    await drawer.getByRole('button', { name: '补充约定' }).click();
    await drawer.getByRole('button', { name: '查看依赖「OrderClient」' }).click();
    await expect(drawer.getByText('OrderClient · 接口客户端')).toBeVisible();
    gate.release();
    await expect(page.locator('.ant-message').getByText('约定没有保存，请稍后重试。')).toBeVisible();
  });

  test('保存约定时关闭抽屉，失败后有全局提示，填写的内容还在', async ({ page }) => {
    const gate = createGate();
    await setupMocks(page, {
      override: async (_route, path, method) => {
        if (/\/knowledge\/notes$/.test(path) && method === 'POST') await gate.wait;
        return false;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await drawer.getByLabel('补充团队约定').fill('my token abcdef');
    await drawer.getByRole('button', { name: '补充约定' }).press('Enter');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    gate.release();
    await expect(page.locator('.ant-message').getByText(/内容中可能有密码/)).toBeVisible();
    await openResource(page, 'auth_client');
    await expect(drawer.getByLabel('补充团队约定')).toHaveValue('my token abcdef');
  });

  test('保存约定时切换到依赖再返回，约定不会丢失', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setupMocks(page, {
      notes: [],
      override: async (_route, path, method) => {
        if (/\/knowledge\/notes$/.test(path) && method === 'POST') await gate;
        return false;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await drawer.getByLabel('补充团队约定').fill('慢慢保存');
    await drawer.getByRole('button', { name: '补充约定' }).click();
    await drawer.getByRole('button', { name: '查看依赖「OrderClient」' }).click();
    await expect(drawer.getByText('OrderClient · 接口客户端')).toBeVisible();
    await drawer.getByRole('button', { name: '返回上一项' }).click();
    await expect(drawer.getByText('还没有团队约定。')).toBeVisible();
    release();
    await expect(drawer.getByText('慢慢保存', { exact: true })).toBeVisible();
    await closeDrawer(page);
    await expect(page.getByRole('button', { name: '查看团队约定（1 条）' })).toBeVisible();
  });

  test('约定所属的资源不在列表第一批时，也会显示资源名称和目录', async ({ page }) => {
    const many = Array.from({ length: 260 }, (_, i) =>
      entry(i + 1, { name: `item_${i + 1}`, path: `tests/api/dir_${i + 1}/a.py` }),
    );
    await setupMocks(page, {
      entries: many,
      notes: [{ ...NOTES[0], sid: sid(7, 250) }, { ...NOTES[0], id: 8, sid: sid(7, 999), content: '资源已移除' }],
    });
    await page.goto('/knowledge?tab=automation');
    await page.getByLabel('资源类型').selectOption('notes');
    const rows = table(page, '团队约定').locator('tbody tr');
    await expect(rows.nth(0)).toContainText('关于「item_250」');
    await expect(rows.nth(0)).toContainText('tests/api/dir_250');
    await expect(rows.nth(1)).toContainText('未能读取所属资源');
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  });

  test('约定所属资源的名称加载失败时说明原因，重试或刷新后重新读取', async ({ page }) => {
    let failing = true;
    const many = Array.from({ length: 260 }, (_, i) => entry(i + 1, { name: `item_${i + 1}` }));
    await setupMocks(page, {
      entries: many,
      notes: [{ ...NOTES[0], sid: sid(7, 250) }],
      override: async (route, path) => {
        if (!/\/symbols\//.test(path) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await page.getByLabel('资源类型').selectOption('notes');
    const main = page.locator('main');
    const row = table(page, '团队约定').locator('tbody tr');
    await expect(main.getByRole('alert')).toContainText('资源名称加载失败，请稍后重试。');
    await expect(row).toContainText('未能读取所属资源');
    failing = false;
    await main.getByRole('button', { name: '刷新' }).click();
    await expect(row).toContainText('关于「item_250」');
    await expect(main.getByRole('alert')).toHaveCount(0);
  });

  test('只读模式可以查看详情，但没有约定表单', async ({ page }) => {
    await setupMocks(page, { session: 'readonly' });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'auth_client');
    const drawer = drawerOf(page);
    await expect(drawer.getByText(NOTES[0].content)).toBeVisible();
    await expect(drawer.locator('textarea')).toHaveCount(0);
    await expect(drawer.getByText('当前为只读模式，登录后可以补充团队约定。')).toBeVisible();
    await expect(drawer.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  });

  test('由平台生成的用例显示来源、PR 与回归记录', async ({ page }) => {
    const publication = {
      generation_id: 701,
      scenario_id: 41,
      version: 2,
      repository_id: 101,
      repo: 'devflow/app',
      path: 'tests/api/orders/test_create.py',
      name: 'test_create_order',
      test_id: key(303),
      candidate_sha256: 'c'.repeat(64),
      status: 'admitted',
      head_branch: 'aitp/generation-701',
      merge_sha: SHA_NEW,
      pr_url: 'https://github.com/devflow/app/pull/71',
      source_url: null,
      events: [],
      regressions: [
        { group_id: 90, run_id: null, commit_sha: SHA_OLD, outcome: 'failed' },
        { group_id: 94, run_id: 402, commit_sha: SHA_NEW, outcome: 'passed' },
      ],
    } as unknown as Publication;
    await setupMocks(page, { publications: [publication] });
    await page.goto('/knowledge?tab=automation');
    await openResource(page, 'test_create_order');
    const card = drawerOf(page).getByTestId('symbol-publications-card');
    await expect(card).toContainText('已入库');
    await expect(card.getByRole('link', { name: '查看 PR #71' })).toBeVisible();
    // 最近的回归在前
    await expect(card.getByRole('list', { name: '回归记录' }).getByRole('listitem')).toHaveText([
      /常规回归通过.*#94.*#402/,
      /已执行且失败.*#90/,
    ]);
    await expect(card.locator('.pill')).toHaveCount(0);
    await card.getByRole('button', { name: '追溯场景 #41' }).click();
    await expect(page).toHaveURL(/\/design\/41$/);
    await expect(drawerOf(page)).toHaveCount(0);
  });

  test('筛选条件传给接口，超过一页时可以继续加载', async ({ page }) => {
    const many = Array.from({ length: 70 }, (_, i) => entry(i + 1, { name: `item_${i + 1}` }));
    const state = await setupMocks(page, { entries: [...many, { ...ENTRIES[3], sid: sid(7, 900) }] });
    await page.goto('/knowledge?tab=automation');
    const rows = table(page, '自动化资源').locator('tbody tr');
    await expect(rows).toHaveCount(50);
    await expect(page.getByText('已显示 50 项，还有更多')).toBeVisible();
    await page.getByRole('button', { name: '显示更多' }).click();
    await expect(rows).toHaveCount(71);
    await expect(page.getByText('共 71 项')).toBeVisible();
    await expect(page.getByRole('button', { name: '显示更多' })).toHaveCount(0);

    await page.getByLabel('资源类型').selectOption({ label: '页面对象' });
    await expect(rows).toHaveCount(1);
    await page.getByLabel('测试目录').selectOption('tests/api');
    await expect(page.getByText('没有符合条件的资源')).toBeVisible();
    expect(state.requests.at(-1)).toContain('root=tests%2Fapi&kind=page');
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(rows).toHaveCount(50);

    await page.getByRole('button', { name: '更多筛选' }).click();
    await page.getByLabel('测试框架').selectOption('playwright');
    await expect(rows).toHaveCount(1);
    expect(state.requests.at(-1)).toContain('framework=playwright');
  });

  test('搜索时提示知识库文档中的相关内容，并可以跳转', async ({ page }) => {
    await setupMocks(page, {
      materials: [{ chunk_id: 502, doc_type: 'defect', title: '历史缺陷', snippet: 'OrderClient 重复支付' }],
    });
    await page.goto('/knowledge?tab=automation&q=OrderClient');
    await page.getByRole('button', { name: '历史缺陷（1）' }).click();
    await expect(tab(page, '历史缺陷')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByLabel('搜索知识库')).toHaveValue('OrderClient');
    await expect(table(page, '历史缺陷的搜索结果')).toBeVisible();
  });

  test('加载更多失败时保留已有内容', async ({ page }) => {
    let failing = true;
    const many = Array.from({ length: 60 }, (_, i) => entry(i + 1));
    await setupMocks(page, {
      entries: many,
      override: async (route, path) => {
        if (!/\/knowledge$/.test(path) || !failing || !route.request().url().includes('offset=50')) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    const rows = table(page, '自动化资源').locator('tbody tr');
    await expect(rows).toHaveCount(50);
    const more = page.getByRole('button', { name: '显示更多' });
    await more.press('Enter');
    // 原因显示在按钮旁边，不在列表上方
    const failure = page.locator('main').getByRole('alert');
    await expect(failure).toHaveText('自动化资源加载失败，请稍后重试。');
    const [buttonBox, failureBox] = [await more.boundingBox(), await failure.boundingBox()];
    expect(Math.abs(buttonBox!.y - failureBox!.y)).toBeLessThan(20);
    await expect(rows).toHaveCount(50);
    failing = false;
    await more.press('Enter');
    await expect(rows).toHaveCount(60);
    await expect(failure).toHaveCount(0);
    // 按钮消失后，焦点在第一条新增的资源上
    await expect(rows.nth(50).getByRole('button')).toBeFocused();
  });

  test('刷新会同时更新仓库、同步记录和资源，不误报代码有更新', async ({ page }) => {
    const latest = { sha: SHA_NEW };
    const state = await setupMocks(page, {
      override: async (route, path) => {
        if (latest.sha === SHA_NEW) return false;
        if (/\/repositories$/.test(path)) {
          await json(route, [repository({ commit_sha: latest.sha })]);
        } else if (/\/syncs$/.test(path)) {
          await json(route, [
            sync(11, { commit_sha: latest.sha }),
            sync(12, { commit_sha: latest.sha, root: 'tests/e2e', framework: 'playwright' }),
          ]);
        } else return false;
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await expect(table(page, '自动化资源')).toBeVisible();
    latest.sha = SHA_FAILED;
    const before = state.requests.length;
    await page.locator('main').getByRole('button', { name: '刷新' }).click();
    await expect
      .poll(() => state.requests.slice(before).map((item) => item.replace(/\?.*/, '').split('/').pop()).sort())
      .toEqual(['knowledge', 'repositories', 'syncs']);
    await expect(page.locator('main').getByRole('button', { name: '刷新' })).toBeEnabled();
    await expect(page.getByTestId('knowledge-sync-notice')).toHaveCount(0);
  });

  test('刷新失败时保留已有内容；仓库信息没有刷新成功时不误报代码有更新', async ({ page }) => {
    let failing: RegExp | null = null;
    await setupMocks(page, {
      override: async (route, path) => {
        if (failing?.test(path)) {
          await apiError(route, 500, 'boom');
          return true;
        }
        if (!failing || !/\/syncs$/.test(path)) return false;
        await json(route, [
          sync(11, { commit_sha: SHA_FAILED }),
          sync(12, { commit_sha: SHA_FAILED, root: 'tests/e2e', framework: 'playwright' }),
        ]);
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    const main = page.locator('main');
    const row = page.getByRole('row', { name: /^auth_client/ });
    await expect(row).toBeVisible();
    failing = /\/repositories$/;
    await main.getByRole('button', { name: '刷新' }).click();
    await expect(main.getByRole('alert')).toHaveText(/^仓库加载失败，请稍后重试。/);
    await expect(page.getByTestId('knowledge-sync-notice')).toHaveCount(0);
    failing = /\/(repositories|syncs|knowledge)$/;
    await main.getByRole('button', { name: '刷新' }).click();
    await expect(main.getByRole('alert')).toHaveCount(3);
    await expect(row).toBeVisible();
  });

  test('同步记录较慢或没有刷新成功时，不和新的仓库信息比较', async ({ page }) => {
    const gate = createGate();
    let refreshed = false;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!refreshed) return false;
        if (/\/repositories$/.test(path)) {
          await json(route, [repository({ commit_sha: SHA_FAILED })]);
          return true;
        }
        if (!/\/syncs$/.test(path)) return false;
        await gate.wait;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    const main = page.locator('main');
    await expect(table(page, '自动化资源')).toBeVisible();
    refreshed = true;
    const repos = page.waitForResponse(/\/projects\/1\/repositories$/);
    await main.getByRole('button', { name: '刷新' }).click();
    await repos;
    await expect(main.getByRole('button', { name: '刷新' })).toBeEnabled();
    await expect(page.getByTestId('knowledge-sync-notice')).toHaveCount(0);
    gate.release();
    await expect(main.getByRole('alert')).toContainText('同步状态加载失败。');
    await expect(page.getByTestId('knowledge-sync-notice')).toHaveCount(0);
  });

  test('最近的同步都失败、但仍有可用内容时，不说成没有可用的内容', async ({ page }) => {
    await setupMocks(page, {
      syncs: Array.from({ length: 60 }, (_, i) => sync(60 - i, { status: i < 55 ? 'failed' : 'published' })),
    });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByTestId('knowledge-sync-notice')).toContainText('当前显示的是更早版本的内容。');
    await expect(table(page, '自动化资源')).toBeVisible();
    await search(page, 'nothing_matches');
    await expect(page.getByRole('heading', { name: '没有符合条件的资源' })).toBeVisible();
    await expect(page.getByText('还没有可用的自动化资源')).toHaveCount(0);
  });

  test('没有资源且同步状态未知时，不下结论', async ({ page }) => {
    const gate = createGate();
    let failing = false;
    await setupMocks(page, {
      entries: [],
      notes: [],
      syncs: [],
      override: async (route, path) => {
        if (!/\/syncs$/.test(path)) return false;
        await gate.wait;
        if (failing) await apiError(route, 500, 'boom');
        return failing;
      },
    });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByText('正在读取同步状态…')).toBeVisible();
    failing = true;
    gate.release();
    await expect(page.locator('main').getByRole('alert')).toContainText('同步状态加载失败。');
    await expect(page.getByText('这个版本中没有自动化资源')).toHaveCount(0);
    failing = false;
    await page.locator('main').getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('heading', { name: '还没有同步过自动化资源' })).toBeVisible();
  });

  test('同步失败且没有可用版本时，不说成还没有同步过', async ({ page }) => {
    await setupMocks(page, {
      entries: [],
      notes: [],
      syncs: [sync(1, { status: 'failed', issues: ['invalid_graph'] }), sync(2, { status: 'failed', root: 'tests/e2e' })],
    });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByTestId('knowledge-sync-notice')).toContainText('最近一次同步失败，目前还没有可用的内容。');
    await expect(page.getByRole('heading', { name: '还没有可用的自动化资源' })).toBeVisible();
    await expect(page.getByText('还没有同步过')).toHaveCount(0);
    await page.getByRole('button', { name: '查看同步记录' }).click();
    await expect(drawerOf(page).getByText('依赖关系不完整')).toBeVisible();
  });

  test('同步状态加载失败时说明原因，不影响资源列表', async ({ page }) => {
    let failing = true;
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/\/syncs$/.test(path) || !failing) return false;
        await apiError(route, 500, 'boom');
        return true;
      },
    });
    await page.goto('/knowledge?tab=automation');
    const main = page.locator('main');
    await expect(main.getByRole('alert')).toContainText('同步状态加载失败。');
    await expect(table(page, '自动化资源')).toBeVisible();
    failing = false;
    await main.getByRole('button', { name: '重试' }).click();
    await expect(main.getByRole('alert')).toHaveCount(0);
  });

  test('没有仓库、没有同步过时说明下一步', async ({ page }) => {
    await setupMocks(page, { repos: [] });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
    await page.getByRole('button', { name: '去接入仓库' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories$/);

    await page.unrouteAll();
    await setupMocks(page, { entries: [], notes: [], syncs: [] });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByRole('heading', { name: '还没有同步过自动化资源' })).toBeVisible();
  });
});

test.describe('UX-5 同步记录移到项目设置', () => {
  const PENDING = sync(9, {
    commit_sha: SHA_FAILED,
    status: 'pending',
    received: 0,
    created_at: '2026-12-21T08:00:00Z',
    issues: ['tests/api/test_broken.py'],
  });

  test('知识库提示同步未完成 → 查看同步记录 → 查看历史版本 → 回到最新版本', async ({ page }) => {
    const state = await setupMocks(page, {
      syncs: [PENDING, ...SYNCS],
      entries: [
        ...ENTRIES,
        // 依赖只存在于旧版本，名称必须到同一个版本中查找
        ...[2, 3, 4, 5].map((n) => entry(n, { name: `old_dep_${n}`, commit_sha: SHA_OLD }, 5)),
        entry(1, { name: 'old_client', commit_sha: SHA_OLD, dependency_ids: [2, 3, 4, 5].map((n) => sid(5, n)) }, 5),
      ],
    });
    await page.goto('/knowledge?tab=automation');
    await expect(page.getByTestId('knowledge-sync-notice')).toContainText('tests/api：最近一次同步还没有完成');
    await expect(page.getByRole('row', { name: /^auth_client/ })).toBeVisible();
    await page.getByRole('button', { name: '查看同步记录' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories&syncs=101$/);

    const drawer = drawerOf(page);
    const items = drawer.getByRole('list', { name: '同步记录' }).locator('> li');
    await expect(items.locator('.ui-status-badge')).toHaveText(['同步中', '已发布', '已发布', '已归档']);
    await expect(items.nth(0)).toContainText('1 处内容没有解析成功：tests/api/test_broken.py');
    await expect(items.nth(0).getByRole('button', { name: /查看这个版本/ })).toHaveCount(0);
    await expect(drawer.getByText(SHA_FAILED)).toHaveCount(0);
    await items.nth(0).getByRole('button', { name: '技术信息' }).click();
    await expect(items.nth(0)).toContainText(SHA_FAILED);
    await expect(items.nth(0)).toContainText('0 / 2 批次');
    await expect(items.nth(0)).toContainText('Run #9（第 1 次）');

    await expect(items.nth(3).getByRole('button', { name: /^查看这个版本：2026\/12\/10 .+ tests\/api$/ })).toBeVisible();
    await items.nth(3).getByRole('button', { name: /^查看这个版本/ }).click();
    await expect(page).toHaveURL(new RegExp(`/knowledge\\?tab=automation&repoId=101&sha=${SHA_OLD}$`));
    await expect(page.getByRole('row', { name: /^old_client/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /^auth_client/ })).toHaveCount(0);
    await expect(page.getByText(/正在查看 .+ 的历史版本/)).toBeVisible();
    await expect(page.getByLabel('版本')).toHaveValue(SHA_OLD);
    expect(state.requests.at(-1)).toContain(`commit_sha=${SHA_OLD}`);
    // 正在使用的版本就是「最新版本」，不作为历史版本列出
    await expect(page.getByLabel('版本').locator('option')).toHaveCount(2);
    await openResource(page, 'old_client');
    await expect(drawer.getByLabel('依赖', { exact: true }).locator('.ds-list-title')).toHaveText([
      'old_dep_2',
      'old_dep_3',
      'old_dep_4',
      'old_dep_5',
    ]);
    await closeDrawer(page);

    await page.getByRole('button', { name: '回到最新版本' }).click();
    await expect(page.getByRole('row', { name: /^auth_client/ })).toBeVisible();
    await expect(page.getByTestId('knowledge-sync-notice')).toBeVisible();
  });

  for (const session of ['user', 'readonly'] as const) {
    test(`从仓库卡片打开和关闭同步记录（${session}）`, async ({ page }) => {
      await setupMocks(page, { session, syncs: Array.from({ length: 25 }, (_, i) => sync(25 - i)) });
      await page.goto('/settings?tab=repositories');
      await page.getByRole('button', { name: '同步记录' }).click();
      const drawer = drawerOf(page);
      await expect(drawer.getByText('同步记录 · devflow/app')).toBeVisible();
      const items = drawer.getByRole('list', { name: '同步记录' }).locator('> li');
      await expect(items).toHaveCount(20);
      const refresh = drawer.getByRole('button', { name: '刷新' });
      await refresh.press('Enter');
      await expect(refresh).toBeEnabled();
      await expect(refresh).toBeFocused();
      await drawer.getByRole('button', { name: '显示更多' }).press('Enter');
      await expect(items).toHaveCount(25);
      // 「显示更多」消失后焦点移到第一条新增的记录，可以用 Esc 关闭
      await expect(items.nth(20).getByRole('button').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings\?tab=repositories$/);
    });
  }

  test('还没有同步记录时给出同步命令；只读模式不要求访客配置', async ({ page }) => {
    const state = await setupMocks(page, { syncs: [] });
    await page.goto('/settings?tab=repositories&syncs=101');
    const drawer = drawerOf(page);
    await expect(drawer.getByRole('heading', { name: '还没有同步记录' })).toBeVisible();
    await expect(drawer.getByLabel('同步命令')).toHaveText(
      'aitp-ci sync --checkout "$GITHUB_WORKSPACE" --upload 101',
    );
    state.session = 'readonly';
    await page.reload();
    await expect(drawer.getByText('需要项目成员在工作流中配置')).toBeVisible();
    await expect(drawer.getByLabel('同步命令')).toHaveCount(0);
  });

  test('测试范围经过人工校正的目录，同步命令带上配置文件并给出内容', async ({ page }) => {
    const repo = repository();
    repo.roots = [repo.roots[0], { ...repo.roots[1], source: 'manual', issues: [] }];
    await setupMocks(page, { repos: [repo], syncs: [] });
    await page.goto('/settings?tab=repositories&syncs=101');
    const drawer = drawerOf(page);
    await expect(drawer.getByLabel('同步命令')).toHaveText(
      'aitp-ci sync --checkout "$GITHUB_WORKSPACE" --config roots.json --upload 101',
    );
    await expect(drawer.getByText('请先把下面的内容保存为仓库根目录的 roots.json')).toBeVisible();
    await drawer.getByRole('button', { name: '配置文件 roots.json' }).click();
    const content = JSON.parse((await drawer.locator('pre[aria-label^="配置文件"]').textContent()) ?? '');
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({ root: 'tests/e2e', framework: 'playwright', case_paths: ['tests/e2e'] });
    // CI 不接受只用于展示的字段
    expect(Object.keys(content[0])).not.toContain('source');
    expect(Object.keys(content[0])).not.toContain('issues');
  });

  for (const [name, change, root] of [
    ['有目录没有识别出框架', { framework: 'unknown', issues: ['dynamic_config'] }, 'tests/e2e'],
    ['人工校正时没有选择框架', { framework: 'unknown', source: 'manual', issues: ['unsupported_framework'] }, 'tests/e2e'],
    ['有目录缺少配置文件', { issues: ['missing_config', 'missing_report'] }, 'tests/e2e'],
    ['工作流有动态表达式', null, ''],
  ] as const) {
    test(`识别结果还有问题时不给出必定失败的同步命令（${name}）`, async ({ page }) => {
      const repo = repository(change ? {} : { issues: ['dynamic_workflow'] });
      if (change) repo.roots = [repo.roots[0], { ...repo.roots[1], ...change, issues: [...change.issues] }];
      await setupMocks(page, { repos: [repo], syncs: [] });
      await page.goto('/settings?tab=repositories&syncs=101');
      const drawer = drawerOf(page);
      await expect(drawer.getByText('仓库的识别结果中还有问题没有处理')).toContainText(root);
      await expect(drawer.getByLabel('同步命令')).toHaveCount(0);
    });
  }

  test('只缺少报告配置的目录可以同步；还没有识别过的仓库先完成识别', async ({ page }) => {
    const repo = repository();
    repo.roots = [{ ...repo.roots[0], issues: ['missing_report'] }];
    const repos = [repo];
    await setupMocks(page, { repos, syncs: [] });
    await page.goto('/settings?tab=repositories&syncs=101');
    const drawer = drawerOf(page);
    await expect(drawer.getByLabel('同步命令')).toBeVisible();
    repos[0] = repository({ status: 'waiting', commit_sha: null, roots: [] });
    await page.reload();
    await expect(drawer.getByText('请先按「CI 指引」完成仓库识别')).toBeVisible();
    await expect(drawer.getByLabel('同步命令')).toHaveCount(0);
  });

  test('同一提交重新同步后，仍是最新版本；失败和过期的记录不能查看', async ({ page }) => {
    await setupMocks(page, {
      syncs: [
        sync(10, { status: 'failed', commit_sha: SHA_FAILED }),
        sync(9, { status: 'stale', commit_sha: SHA_FAILED }),
        sync(8, { root: 'tests/e2e', framework: 'playwright' }),
        sync(7, { attempt: 2, run_number: 12 }),
        sync(6, { attempt: 1, run_number: 12, status: 'archived' }),
        sync(5, { commit_sha: SHA_OLD, status: 'archived', created_at: '2026-12-10T08:00:00Z' }),
      ],
    });
    await page.goto('/settings?tab=repositories&syncs=101');
    const items = drawerOf(page).getByRole('list', { name: '同步记录' }).locator('> li');
    await expect(items).toHaveCount(6);
    await expect(items.getByRole('button', { name: /^查看这个版本/ })).toHaveCount(4);
    for (const index of [0, 1]) {
      await expect(items.nth(index).getByRole('button', { name: /^查看这个版本/ })).toHaveCount(0);
    }
    await items.nth(4).getByRole('button', { name: /^查看这个版本/ }).click();
    await expect(page).toHaveURL(/\/knowledge\?tab=automation&repoId=101$/);
    await expect(page.getByTestId('knowledge-sync-notice')).toContainText('最近一次同步失败');
    await page.getByRole('button', { name: '更多筛选' }).click();
    await expect(page.getByLabel('版本').locator('option')).toHaveText([/^最新版本$/, /a1a1a1a/]);

    // 链接中指定了正在使用的版本，也不说成历史版本
    await page.goto(`/knowledge?tab=automation&repoId=101&sha=${SHA_NEW}`);
    await expect(page.getByText(/正在查看 .+ 的版本。/)).toBeVisible();
    await expect(page.getByText('的历史版本')).toHaveCount(0);
  });

  test('换一个仓库时不显示上一个仓库的记录，加载失败可以重试', async ({ page }) => {
    let failing = true;
    await setupMocks(page, {
      repos: [repository(), repository({ id: 102, full_name: 'devflow/web' })],
      override: async (route, path) => {
        if (path !== '/api/v1/repositories/102/syncs') return false;
        if (failing) await apiError(route, 500, 'boom');
        else await json(route, [sync(77, { root: 'web/tests' })]);
        return true;
      },
    });
    await page.goto('/settings?tab=repositories');
    const buttons = page.getByRole('button', { name: '同步记录', exact: true });
    const drawer = drawerOf(page);
    await buttons.nth(0).click();
    await expect(drawer.getByRole('list', { name: '同步记录' })).toBeVisible();
    await closeDrawer(page);
    await buttons.nth(1).click();
    await expect(drawer.getByText('同步记录 · devflow/web')).toBeVisible();
    await expect(drawer.getByRole('alert')).toContainText('同步记录加载失败，请稍后重试。');
    await expect(drawer.getByRole('list', { name: '同步记录' })).toHaveCount(0);
    failing = false;
    await drawer.getByRole('button', { name: '重试' }).click();
    await expect(drawer.getByRole('list', { name: '同步记录' })).toContainText('web/tests');
  });

  test('翻页期间有新的同步时不出现重复记录；查看正在使用的版本不指定版本', async ({ page }) => {
    const list = Array.from({ length: 30 }, (_, i) => sync(30 - i));
    await setupMocks(page, { syncs: list });
    await page.goto('/settings?tab=repositories&syncs=101');
    const drawer = drawerOf(page);
    const items = drawer.getByRole('list', { name: '同步记录' }).locator('> li');
    await expect(items).toHaveCount(20);
    list.unshift(sync(31));
    await drawer.getByRole('button', { name: '显示更多' }).click();
    await expect(items).toHaveCount(30);
    await items.first().getByRole('button', { name: /^查看这个版本/ }).click();
    await expect(page).toHaveURL(/\/knowledge\?tab=automation&repoId=101$/);
  });
});

test.describe('UX-5 切换与主题', () => {
  test('多个仓库时可以切换，并清除只属于原仓库的条件', async ({ page }) => {
    const state = await setupMocks(page, {
      repos: [repository(), repository({ id: 102, full_name: 'devflow/web' })],
    });
    await page.goto(`/knowledge?tab=automation&repoId=101&sha=${SHA_NEW}`);
    await page.getByLabel('测试目录').selectOption('tests/api');
    await page.getByLabel('测试框架').selectOption('pytest');
    await expect(page.getByRole('row', { name: /^OrderPage/ })).toHaveCount(0);
    await page.getByLabel('仓库', { exact: true }).selectOption({ label: 'devflow/web' });
    await expect(page).toHaveURL(/\/knowledge\?tab=automation&repoId=102$/);
    await expect(page.getByRole('row', { name: /^OrderPage/ })).toBeVisible();
    const last = state.requests.filter((item) => /repositories\/102\/knowledge/.test(item));
    expect(last).toHaveLength(1);
    expect(last[0]).not.toMatch(/root=|commit_sha=|framework=/);
  });

  test('切换项目后清空原项目的内容、搜索与版本', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/knowledge?q=业务规则');
    await expect(page.getByRole('row', { name: /相关度 87\.3%/ })).toBeVisible();
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'Minimal', exact: true }).click();
    await expect(page.getByRole('heading', { name: '还没有业务资料' })).toBeVisible();
    await expect(page.getByLabel('搜索知识库')).toHaveValue('');
    await expect(page).toHaveURL(/\/knowledge$/);
    await tab(page, '自动化资源').click();
    await expect(page.getByRole('heading', { name: '还没有接入仓库' })).toBeVisible();
  });

  test('链接中的仓库不在当前项目时说明情况，不套用它的版本', async ({ page }) => {
    const state = await setupMocks(page);
    await page.goto(`/knowledge?tab=automation&repoId=999&sha=${SHA_OLD}`);
    await expect(page.getByText('链接中的仓库不在当前项目中，下面显示的是 devflow/app 的最新版本。')).toBeVisible();
    await expect(page.getByRole('row', { name: /^auth_client/ })).toBeVisible();
    await expect(page.getByText('的历史版本')).toHaveCount(0);
    expect(state.requests.filter((item) => item.includes('commit_sha='))).toEqual([]);
  });

  test('链接中的版本格式不对时，显示最新版本', async ({ page }) => {
    const state = await setupMocks(page);
    await page.goto('/knowledge?tab=automation&repoId=101&sha=main');
    await expect(page.getByRole('row', { name: /^auth_client/ })).toBeVisible();
    await expect(page.getByText('正在查看')).toHaveCount(0);
    expect(state.requests.filter((item) => item.includes('commit_sha='))).toEqual([]);
  });

  test('慢请求返回时不会覆盖新的搜索结果', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/kb\/search$/.test(path)) return false;
        const { query } = route.request().postDataJSON();
        if (query === '慢') await gate;
        await json(route, [{ chunk_id: 1, doc_type: 'rule', title: `${query}的结果`, content: query, score: 0.5 }]).catch(
          () => undefined,
        );
        return true;
      },
    });
    await page.goto('/knowledge');
    await search(page, '慢');
    await expect(page.getByText('正在搜索「慢」…')).toBeVisible();
    await search(page, '快');
    await expect(page.getByRole('row', { name: /快的结果/ })).toBeVisible();
    release();
    await page.waitForTimeout(300);
    await expect(page.getByRole('row', { name: /快的结果/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /慢的结果/ })).toHaveCount(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`文字、边框和背景使用主题变量，长文字在窄屏不撑开页面（${theme}）`, async ({ page }) => {
      const long = `test_${'very_long_name_'.repeat(8)}end`;
      await page.addInitScript((value) => localStorage.setItem('aitp-theme', value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await setupMocks(page, {
        entries: [entry(1, { name: long, path: `tests/api/${long}/conftest.py`, cleanup_status: 'unknown' })],
        syncs: [sync(9, { status: 'pending', commit_sha: SHA_FAILED, issues: [`tests/api/${long}.py`] }), ...SYNCS],
      });
      await page.goto(`/knowledge?tab=automation&q=${long}`);
      const list = table(page, '自动化资源');
      await expect(list).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      /** 变量在当前主题下的实际颜色 */
      const token = (name: string) =>
        page.evaluate((value) => {
          const probe = document.createElement('div');
          probe.style.color = `var(${value})`;
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }, name);
      await expect(list.locator('.ds-list-title')).toHaveCSS('color', await token('--text-primary'));
      await expect(list.locator('td').nth(1)).toHaveCSS('color', await token('--text-secondary'));
      await expect(page.getByTestId('knowledge-sync-notice')).toHaveCSS('border-top-color', await token('--heal-border'));
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      expect(await fits()).toBe(true);

      await openResource(page, long);
      const body = drawerOf(page).locator('.ant-drawer-body');
      await expect(body.getByLabel('需要处理')).toContainText('需确认数据清理');
      await expect(body.getByRole('link', { name: '查看源码' })).toHaveCSS('color', await token('--accent-indigo-text'));
      const inside = (node: Element) => node.scrollWidth <= node.clientWidth;
      expect(await body.evaluate(inside)).toBe(true);
      await closeDrawer(page);

      await page.goto(`/knowledge?q=${long}`);
      await expect(page.locator('main').getByRole('status')).toContainText('业务资料中有');
      expect(await fits()).toBe(true);
      await page.goto('/settings?tab=repositories&syncs=101');
      await expect(body.getByText(/1 处内容没有解析成功/)).toBeVisible();
      expect(await body.evaluate(inside)).toBe(true);
    });
  }
});

test.describe('UX-5 其他页面打开的资源详情', () => {
  test('从测试用例页打开，依赖显示名称并可以继续查看', async ({ page }) => {
    await setupMocks(page, {
      override: async (route, path) => {
        if (!/\/repositories\/101\/tests$/.test(path)) return false;
        await json(route, [ENTRIES[2]]);
        return true;
      },
    });
    await page.goto('/cases');
    await page.getByText('test_create_order').first().click();
    const drawer = drawerOf(page);
    await expect(drawer.getByText('test_create_order · 测试用例')).toBeVisible();
    await drawer.getByRole('button', { name: '查看依赖「auth_client」' }).click();
    await expect(drawer.getByText('auth_client · 测试夹具')).toBeVisible();
  });
});
