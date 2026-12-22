import type { Page } from '@playwright/test';

/**
 * 记录页面上弹出过的提示，在打开页面前调用。提示几秒后自动消失，事后用会重试的断言检查数量为 0，
 * 不能说明没有弹出过。返回的函数读取当前页面打开以来的全部提示，重新加载页面后重新记录。
 */
export async function recordToasts(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen = new Map<Element, string>();
    Object.assign(window, { __toasts: seen });
    new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const item of [node, ...node.querySelectorAll('*')]) {
            if (item.matches('.ant-message-notice, .ant-notification-notice')) {
              seen.set(item, item.textContent ?? '');
            }
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  return () =>
    page.evaluate(() => [...(window as unknown as { __toasts: Map<Element, string> }).__toasts.values()]);
}
