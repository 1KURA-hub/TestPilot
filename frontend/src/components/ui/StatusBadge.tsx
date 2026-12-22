import { forwardRef, type HTMLAttributes } from 'react';

export type StatusKind =
  | 'passed'
  | 'failed'
  | 'running'
  | 'pending_review'
  | 'healed'
  | 'skipped'
  | 'flaky_passed'
  | 'neutral';

/** 状态的显示方式：状态点颜色 + 文字 */
export interface StatusView {
  kind: StatusKind;
  label: string;
}

const DEFAULT_STATUS_LABEL: Record<StatusKind, string> = {
  passed: '通过',
  failed: '失败',
  running: '运行中',
  pending_review: '待审核',
  healed: '修复后通过',
  skipped: '已跳过',
  flaky_passed: '重试后通过',
  neutral: '未知',
};

export interface StatusBadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  status: StatusKind;
  /** 覆盖默认文案 */
  label?: string;
  compact?: boolean;
}

/** 只用于状态。框架、分支、SHA 等普通属性用文字显示。 */
export const StatusBadge = forwardRef<HTMLSpanElement, StatusBadgeProps>(function StatusBadge(
  { status, label, compact = false, className, ...rest },
  ref,
) {
  const classes = [
    'ui-status-badge',
    `ui-status-badge--${status}`,
    compact ? 'ui-status-badge--compact' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span {...rest} ref={ref} className={classes}>
      <span className="ui-status-dot" aria-hidden="true" />
      <span>{label ?? DEFAULT_STATUS_LABEL[status]}</span>
    </span>
  );
});
