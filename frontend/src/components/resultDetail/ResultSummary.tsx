import type { ReactNode } from 'react';
import { MetaList, StatusBadge, type StatusKind } from '../ui';
import {
  describeSkip,
  formatDuration,
  formatRunCount,
  getExternalMeta,
  getTestTypeLabel,
  type ResultDetail,
} from './resultDetailUtils';

/** 标题 + 唯一主状态 + 最多一个辅助状态 + 基本信息，三种视图共用。 */
export function ResultSummary({
  detail,
  status,
  statusLabel,
  note,
  auxiliary,
  actions,
}: {
  detail: ResultDetail;
  status: StatusKind;
  statusLabel?: string;
  note?: ReactNode;
  auxiliary?: ReactNode;
  actions?: ReactNode;
}) {
  const meta = getExternalMeta(detail);
  return (
    <section className="rd-summary">
      <h3 className="rd-title">{detail.title}</h3>
      <div className="rd-row">
        <StatusBadge status={status} label={statusLabel} />
        {auxiliary ??
          (detail.quarantined ? (
            <StatusBadge compact status="pending_review" label="已隔离" />
          ) : null)}
      </div>
      {note ? <p className="rd-note">{note}</p> : null}
      <MetaList
        columns={2}
        items={[
          { label: '耗时', value: formatDuration(detail.duration_ms) },
          { label: '测试类型', value: getTestTypeLabel(detail) },
          { label: '执行环境', value: meta?.project },
          {
            label: '执行次数',
            value:
              detail.status === 'skipped' && !describeSkip(detail).executed
                ? null
                : formatRunCount(detail.retry_count),
          },
          { label: '数据行', value: detail.data_row },
        ]}
      />
      {actions}
    </section>
  );
}
