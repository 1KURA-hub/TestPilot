import { useMemo } from 'react';
import type { ApiSchemas } from '../api/client';

type Run = ApiSchemas['Run'];

export interface RunQualityTrendChartProps {
  runs: Run[];
  loading: boolean;
  hasSession: boolean;
  onStartRun: () => void;
  onSelectRun?: (runId: number) => void;
}

function formatRunShortTime(value: string | null | undefined, fallbackId: number): string {
  if (!value) return `#${fallbackId}`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return `#${fallbackId}`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function RunQualityTrendChart({
  runs,
  loading,
  hasSession,
  onStartRun,
  onSelectRun,
}: RunQualityTrendChartProps) {
  const chartRuns = useMemo(() => {
    const withStats = runs.filter(
      (item) => item.stats !== null && item.stats.total > 0,
    );
    return withStats.slice(0, 7).reverse();
  }, [runs]);

  const points = useMemo(() => {
    return chartRuns.map((run) => {
      const s = run.stats!;
      const total = Math.max(1, s.total);
      const effPct = ((s.passed + s.healed) / total) * 100;
      const rawPct = (s.passed / total) * 100;
      return {
        runId: run.id,
        label: formatRunShortTime(run.finished_at ?? run.created_at, run.id),
        trigger:
          run.trigger === 'regression'
            ? '精准回归'
            : run.trigger === 'eval'
              ? '自动评测'
              : '手动运行',
        effPct,
        rawPct,
        failed: s.failed,
        healed: s.healed,
      };
    });
  }, [chartRuns]);

  if (loading && chartRuns.length === 0) {
    return <div className="empty">正在加载运行走势...</div>;
  }

  if (points.length === 0) {
    return (
      <div className="empty" style={{ borderTop: '1px dashed var(--line)', borderBottom: '1px dashed var(--line)', marginTop: 18 }}>
        <div>{hasSession ? '暂无历史运行数据' : '正在加载通过率折线图...'}</div>
        {hasSession ? (
          <button type="button" className="btn mini" style={{ marginTop: 12 }} onClick={onStartRun}>
            前往执行中心
          </button>
        ) : null}
      </div>
    );
  }

  const minRaw = Math.min(...points.map((p) => p.effPct));
  const yMin = minRaw < 60 ? Math.max(0, Math.floor(minRaw / 10) * 10) : 60;
  const yMax = 100;
  const ySpan = Math.max(10, yMax - yMin);
  const ticks = [0, 1, 2, 3, 4].map((i) => Math.round(yMax - (ySpan * i) / 4));

  const xAt = (i: number) => (points.length === 1 ? 324 : 24 + (i * 600) / (points.length - 1));
  const yAt = (pct: number) => 24 + ((yMax - Math.max(yMin, Math.min(yMax, pct))) / ySpan) * 160;
  const xy = points.map((p, i) => [xAt(i), yAt(p.effPct)] as const);
  const pts = xy.map(([x, y]) => `${x},${y}`).join(' ');

  return (
    <svg
      className="trend"
      viewBox="0 0 694 219"
      role="img"
      aria-label="通过率折线图"
    >
      <defs>
        <linearGradient id="wash" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--iris)" stopOpacity="0.17" />
          <stop offset="1" stopColor="var(--iris)" stopOpacity="0" />
        </linearGradient>
      </defs>

      {ticks.map((n, i) => (
        <g key={n}>
          <path
            d={`M24 ${24 + 40 * i}H638`}
            stroke="var(--line)"
            strokeDasharray="3 5"
          />
          <text fill="var(--mut)" x="690" y={28 + 40 * i} textAnchor="end">
            {n}%
          </text>
        </g>
      ))}

      {xy.length > 1 ? (
        <>
          <polygon points={`${xy[0][0]},185 ${pts} ${xy[xy.length - 1][0]},185`} fill="url(#wash)" />
          <polyline
            points={pts}
            stroke="var(--iris)"
            fill="none"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
        </>
      ) : null}

      {xy.map(([x, y], i) => {
        const pt = points[i];
        const isLastFail = i === xy.length - 1 && pt.failed > 0;
        return (
          <g
            key={pt.runId}
            tabIndex={0}
            role="button"
            aria-label={`运行 #${pt.runId}`}
            onClick={() => onSelectRun?.(pt.runId)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectRun?.(pt.runId);
              }
            }}
          >
            <title>
              {`${pt.trigger} #${pt.runId} · ${pt.effPct.toFixed(1)}%`}
            </title>
            <circle cx={x} cy={y} r="11" fill={isLastFail ? 'var(--red)' : 'transparent'} />
            <circle
              className="t-dot"
              cx={x}
              cy={y}
              r="4.5"
              fill="var(--bg)"
              stroke={isLastFail ? 'var(--fail)' : 'var(--iris)'}
              strokeWidth="2.7"
            />
            <text x={x} textAnchor="middle" fill="var(--mut)" y="209">
              {pt.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
