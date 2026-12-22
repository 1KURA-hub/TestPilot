import { expect, test, type Locator, type Page } from '@playwright/test';
import { ENTRIES, json, setupMocks } from './support/knowledgeMocks';
import { group, setupWorkbench } from './support/workbenchMocks';
import { setupSettings } from './support/settingsMocks';

/** UX-6 全站视觉：标题字号、文字对比度、键盘焦点与窄屏布局 */

/** 文字与实际背景的对比度（WCAG），半透明背景逐层叠加 */
const contrast = (target: Locator, pseudo?: string) =>
  target.evaluate((node, selector) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const layers: string[] = [];
    for (let el: Element | null = node; el; el = el.parentElement) layers.unshift(getComputedStyle(el).backgroundColor);
    const paint = (colors: string[]) => {
      canvas.fillStyle = '#fff';
      canvas.fillRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = paint(layers);
    const text = paint([...layers, getComputedStyle(node, selector).color]);
    return (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05);
  }, pseudo);

const useTheme = (page: Page, theme: string, tone = 'indigo') =>
  page.addInitScript(
    ([mode, accent]) => {
      localStorage.setItem('aitp-theme', mode);
      localStorage.setItem('aitp-tone', accent);
    },
    [theme, tone],
  );

for (const theme of ['dark', 'light'] as const) {
  test(`标题 24px，状态、弱化文字和输入框示例文字的对比度达标（${theme}）`, async ({ page }) => {
    await useTheme(page, theme);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await setupWorkbench(page, { groups: [group(9, { status: 'collecting', finalized_at: null })] });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('main h1')).toHaveCSS('font-size', '24px');
    expect(await contrast(page.getByText('进行中', { exact: true }))).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(page.locator('.navtitle').first())).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press('ControlOrMeta+k');
    const input = page.getByPlaceholder('输入页面名称');
    await expect(input).toBeVisible();
    expect(await contrast(input, '::placeholder')).toBeGreaterThanOrEqual(4.5);
  });

  for (const tone of ['indigo', 'sea', 'petrol', 'graphite']) {
    test(`当前标签页的文字清晰可辨（${theme}，${tone}）`, async ({ page }) => {
      await useTheme(page, theme, tone);
      await setupMocks(page);
      await page.goto('/knowledge');
      await expect(page.locator('html')).toHaveAttribute('data-tone', tone);
      const tab = page.getByRole('tab', { name: '业务资料' });
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      expect(await contrast(tab)).toBeGreaterThanOrEqual(4.5);
    });
  }
}

test('错误文字使用失败色，不会被页面的默认段落样式盖住', async ({ page }) => {
  await setupMocks(page, {
    override: async (route, path, method) => {
      if (!/\/knowledge\/notes$/.test(path) || method !== 'POST') return false;
      await json(route, { error: { code: 'x', message: 'Remove sensitive material', request_id: 'r' } }, 422);
      return true;
    },
  });
  await page.goto('/knowledge?tab=automation');
  await page.getByRole('button', { name: `查看「${ENTRIES[0].name}」的详情` }).click();
  await page.getByLabel('补充团队约定').fill('password');
  await page.getByRole('button', { name: '补充约定' }).click();
  const expected = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--status-fail)';
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  await expect(page.getByRole('alert').filter({ hasText: '请删除后再提交' })).toHaveCSS('color', expected);
});

test('用 Tab 移动时，获得焦点的控件不会被顶部栏挡住，并有 2px 焦点环', async ({ page }) => {
  await setupSettings(page);
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/settings?tab=stats');
  await expect(page.getByRole('heading', { name: '服务状态' })).toBeVisible();
  await page.getByRole('tab', { name: '系统统计' }).focus();
  const bar = await page.locator('header.top').boundingBox();
  let visited = 0;
  for (let step = 0; step < 14; step += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const node = document.activeElement as HTMLElement;
      const style = getComputedStyle(node);
      return {
        inMain: Boolean(node.closest('main')),
        panel: node.getAttribute('role') === 'tabpanel',
        name: node.textContent?.trim() || node.getAttribute('aria-label') || node.tagName,
        top: node.getBoundingClientRect().top,
        ring: `${style.outlineStyle} ${style.outlineWidth}`,
      };
    });
    if (!state.inMain) break;
    visited += 1;
    expect(state.ring, state.name).toBe('solid 2px');
    // 内容面板比窗口高，只检查其中的控件
    if (!state.panel) expect(state.top, state.name).toBeGreaterThanOrEqual(bar!.y + bar!.height);
  }
  expect(visited).toBeGreaterThan(4);
});

test('页面滚动后使用顶部栏，正文位置不变', async ({ page }) => {
  await setupMocks(page, {
    entries: Array.from({ length: 50 }, (_, i) => ({ ...ENTRIES[0], sid: `7-${i}`, name: `resource_${i}` })),
  });
  await page.goto('/knowledge?tab=automation');
  await expect(page.getByText('resource_49')).toBeVisible();
  // 列表上方的内容加载完成后再滚动，否则浏览器会调整滚动位置
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(900);
  // 弹层动画期间点击时，Playwright 会自己滚动页面，这里只用键盘操作
  await page.getByRole('button', { name: '账号菜单' }).press('Enter');
  await page.getByRole('button', { name: '偏好设置' }).press('Enter');
  // 弹窗打开后才会接收焦点，之前按 Esc 不会关闭
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.ant-modal')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: '账号菜单' })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(900);
  for (let step = 0; step < 2; step += 1) await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => window.scrollY)).toBe(900);
});

test('紧贴边缘的标签页，焦点环向内收，不会被裁掉', async ({ page }) => {
  await setupMocks(page);
  await page.goto('/knowledge');
  const tab = page.getByRole('tab', { name: '业务资料' });
  await page.getByRole('search').getByRole('button', { name: '搜索', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(tab).toBeFocused();
  await expect(tab).toHaveCSS('outline-width', '2px');
  await expect(tab).toHaveCSS('outline-offset', '-2px');
});

test('AntD 复选框获得键盘焦点时，焦点环显示在可见的方框上', async ({ page }) => {
  await setupMocks(page);
  await page.goto('/knowledge?tab=automation');
  await page.getByRole('button', { name: `查看「${ENTRIES[0].name}」的详情` }).click();
  await page.getByLabel('补充团队约定').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('允许用相近的字词搜索到这条约定')).toBeFocused();
  await expect(page.locator('.ant-checkbox-inner')).toHaveCSS('outline-width', '2px');
  await expect(page.locator('.ant-checkbox-inner')).toHaveCSS('outline-style', 'solid');
});

for (const theme of ['dark', 'light'] as const) {
  test(`工作台在 390px 宽时不横向滚动（${theme}）`, async ({ page }) => {
    await useTheme(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await setupWorkbench(page, { groups: [group(9, { repo: `devflow/${'long-name-'.repeat(8)}` })] });
    await page.goto('/');
    await expect(page.getByRole('link', { name: /long-name/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
