import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 每个操作区只用一个 primary */
  variant?: 'default' | 'primary' | 'icon';
  size?: 'default' | 'small';
  icon?: ReactNode;
  /** 处理中：禁用并告知读屏，按钮文字保持不变 */
  loading?: boolean;
}

/** 页面内按钮，沿用站内 .btn 样式；弹窗等 .cx-app 之外的区域请用 AntD Button。 */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(function ActionButton(
  { variant = 'default', size = 'default', icon, loading = false, disabled, className, children, ...rest },
  ref,
) {
  const classes = [
    variant === 'icon' ? 'icon' : 'btn',
    variant === 'primary' ? 'primary' : '',
    size === 'small' && variant !== 'icon' ? 'mini' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      {...rest}
      ref={ref}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {icon}
      {children}
    </button>
  );
});
