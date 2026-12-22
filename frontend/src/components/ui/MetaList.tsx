import type { ReactNode } from 'react';

export interface MetaItem {
  key?: string;
  label: string;
  value: ReactNode;
  /** 等宽 + tabular-nums 显示（适用于 SHA、耗时、路径、ID） */
  mono?: boolean;
  /** 隐藏该项 */
  hidden?: boolean;
}

export interface MetaListProps {
  items: MetaItem[];
  columns?: 1 | 2 | 3;
  dense?: boolean;
  className?: string;
}

function isEmptyValue(value: ReactNode): boolean {
  return value === null || value === undefined || value === '' || value === false;
}

export function MetaList({
  items,
  columns = 2,
  dense = false,
  className,
}: MetaListProps) {
  const visibleItems = items.filter((item) => !item.hidden && !isEmptyValue(item.value));
  if (visibleItems.length === 0) return null;

  const classes = [
    'ui-meta-list',
    `ui-meta-list--cols-${columns}`,
    dense ? 'ui-meta-list--dense' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <dl className={classes}>
      {visibleItems.map((item) => (
        <div key={item.key ?? item.label} className="ui-meta-item">
          <dt className="ui-meta-label">{item.label}</dt>
          <dd
            className={
              item.mono ? 'ui-meta-value ui-meta-value--mono' : 'ui-meta-value'
            }
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
