import { formatCountOrUnknown, formatPassRateOrUnknown, type GroupView } from './buildGroupUtils';
import './buildGroups.css';

/** 一行用例数量。数量为 0 时不着色；重试、隔离和清理失败只在发生时显示。 */
export function ResultCounts({ summary }: { summary: GroupView['summary'] }) {
  const count = (label: string, key: string, tone?: string) => (
    <span className={tone && summary[key] > 0 ? tone : undefined}>
      {label} {formatCountOrUnknown(summary, key, true)}
    </span>
  );
  return (
    <div className="ds-list-sub tk-line">
      原始结果：
      <span>共 {formatCountOrUnknown(summary, 'total', true)} 条</span>
      {count('失败', 'failed', 'tk-bad')}
      {count('异常', 'error', 'tk-bad')}
      {summary.teardown_failed > 0 ? count('清理失败', 'teardown_failed', 'tk-bad') : null}
      {count('通过', 'passed')}
      {count('跳过', 'skipped')}
      {summary.flaky > 0 ? count('重试后通过', 'flaky', 'tk-warn') : null}
      {summary.retries > 0 ? <span>共重试 {summary.retries} 次</span> : null}
      {summary.quarantined > 0 ? (
        <span>
          已隔离 {summary.quarantined}（失败 {summary.quarantined_failed ?? 0}）
        </span>
      ) : null}
      <span>通过率 {formatPassRateOrUnknown(summary, true)}</span>
    </div>
  );
}
