import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: ReactNode;
  reason?: ReactNode;
  /** 可操作态下的唯一下一步按钮或链接 */
  action?: ReactNode;
  /** 只读模式下隐藏 action，改为温和说明 */
  readOnly?: boolean;
  readOnlyHint?: string;
  icon?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  title,
  reason,
  action,
  readOnly = false,
  readOnlyHint = '当前为只读模式，登录账号后可继续操作。',
  icon,
  compact = false,
  className,
}: EmptyStateProps) {
  const classes = [
    'ui-empty-state',
    compact ? 'ui-empty-state--compact' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes}>
      {icon ? <div className="ui-empty-state-icon">{icon}</div> : null}
      <h3 className="ui-empty-state-title">{title}</h3>
      {reason ? <p className="ui-empty-state-reason">{reason}</p> : null}
      {readOnly ? (
        <p className="ui-empty-state-readonly">{readOnlyHint}</p>
      ) : action ? (
        <div className="ui-empty-state-action">{action}</div>
      ) : null}
    </div>
  );
}
