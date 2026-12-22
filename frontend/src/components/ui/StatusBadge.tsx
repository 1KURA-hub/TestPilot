export type StatusKind =
  | 'passed'
  | 'failed'
  | 'running'
  | 'pending_review'
  | 'healed'
  | 'skipped'
  | 'flaky_passed'
  | 'neutral';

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

export interface StatusBadgeProps {
  status: StatusKind;
  /** 覆盖默认文案 */
  label?: string;
  compact?: boolean;
  className?: string;
}

export function StatusBadge({
  status,
  label,
  compact = false,
  className,
}: StatusBadgeProps) {
  const classes = [
    'ui-status-badge',
    `ui-status-badge--${status}`,
    compact ? 'ui-status-badge--compact' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      <span className="ui-status-dot" aria-hidden="true" />
      <span>{label ?? DEFAULT_STATUS_LABEL[status]}</span>
    </span>
  );
}
