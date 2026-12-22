/**
 * 按钮在操作完成后消失时，浏览器会把焦点移到 body，读屏会丢失位置，抽屉也不能再用 Esc 关闭。
 * 只在焦点已经丢失时交给 target，不打断用户正在进行的输入，也不滚动页面。
 */
export function restoreFocus(target: HTMLElement | null | undefined): void {
  const active = document.activeElement;
  if (active === null || active === document.body) target?.focus({ preventScroll: true });
}
