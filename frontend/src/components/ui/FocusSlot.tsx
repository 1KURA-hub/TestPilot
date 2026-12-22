import { useEffect, useRef, type ReactNode } from 'react';
import { restoreFocus } from '../focus';

/**
 * 放置操作后会消失的按钮。按钮消失后焦点留在原处，读屏和 Tab 从这里继续，抽屉也能用 Esc 关闭。
 */
export function FocusSlot({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    // 每次渲染后检查：按钮被移除时不会触发 onBlur
    if (focused.current) restoreFocus(ref.current);
  });
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="ui-focus-slot"
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
      }}
    >
      {children}
    </div>
  );
}
