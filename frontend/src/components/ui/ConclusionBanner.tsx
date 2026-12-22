import { useId, useState, type ReactNode } from 'react';

export type ConclusionTone = 'neutral' | 'positive' | 'warning' | 'danger';

export interface ConclusionMetric {
  key?: string;
  label: string;
  value: ReactNode;
  hint?: string;
}

export interface ConclusionBannerProps {
  tone?: ConclusionTone;
  headline: ReactNode;
  reason?: ReactNode;
  metrics?: ConclusionMetric[];
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
  detailTriggerLabel?: string;
  detailContent?: ReactNode;
  defaultDetailOpen?: boolean;
  className?: string;
}

export function ConclusionBanner({
  tone = 'neutral',
  headline,
  reason,
  metrics,
  primaryAction,
  secondaryAction,
  detailTriggerLabel = '查看详细原因',
  detailContent,
  defaultDetailOpen = false,
  className,
}: ConclusionBannerProps) {
  const [detailOpen, setDetailOpen] = useState(defaultDetailOpen);
  const detailId = useId();

  const classes = [
    'ui-conclusion-banner',
    `ui-conclusion-banner--${tone}`,
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section className={classes}>
      <div className="ui-conclusion-top">
        <div className="ui-conclusion-copy">
          <h2 className="ui-conclusion-headline">{headline}</h2>
          {reason ? <p className="ui-conclusion-reason">{reason}</p> : null}
        </div>
        {secondaryAction || primaryAction ? (
          <div className="ui-conclusion-actions">
            {secondaryAction}
            {primaryAction}
          </div>
        ) : null}
      </div>

      {metrics && metrics.length > 0 ? (
        <div className="ui-conclusion-metrics">
          {metrics.map((metric) => (
            <div key={metric.key ?? metric.label} className="ui-conclusion-metric">
              <span className="ui-conclusion-metric-label">{metric.label}</span>
              <span className="ui-conclusion-metric-value">{metric.value}</span>
              {metric.hint ? (
                <span className="ui-conclusion-metric-hint">{metric.hint}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {detailContent ? (
        <div className="ui-conclusion-detail-wrap">
          <button
            type="button"
            className="ui-conclusion-detail-trigger"
            aria-expanded={detailOpen}
            aria-controls={detailId}
            onClick={() => setDetailOpen((prev) => !prev)}
          >
            <span
              className={
                detailOpen
                  ? 'ui-tech-details-chevron ui-tech-details-chevron--open'
                  : 'ui-tech-details-chevron'
              }
              aria-hidden="true"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path
                  d="M4.5 2.5L8 6L4.5 9.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span>{detailTriggerLabel}</span>
          </button>
          {detailOpen ? (
            <div id={detailId} className="ui-conclusion-detail-body">
              {detailContent}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
