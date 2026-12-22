import { useEffect, useRef, type ReactNode } from 'react';
import type { PagedRequest } from '../../api/useRequest';
import { restoreFocus } from '../focus';
import { ActionButton } from '../ui';

export interface ResourceRow {
  key: string;
  name: ReactNode;
  /** 名称下方的补充说明，如搜索结果的摘录 */
  detail?: ReactNode;
  type: string;
  /** 第三列：更新时间、所属目录或匹配程度 */
  meta: ReactNode;
  metaTitle?: string;
  actions: ReactNode;
}

/** 知识库统一列表：名称 · 类型 · 第三列 · 操作。窄屏改为上下排列，role 用于保留表格语义。 */
export function ResourceTable({
  label,
  metaHeader,
  rows,
}: {
  label: string;
  metaHeader: string;
  rows: ResourceRow[];
}) {
  return (
    <table className="kb-table" role="table" aria-label={label}>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">
            名称
          </th>
          <th role="columnheader" scope="col" className="kb-col-type">
            类型
          </th>
          <th role="columnheader" scope="col" className="kb-col-meta">
            {metaHeader}
          </th>
          <th role="columnheader" scope="col" className="kb-col-actions">
            操作
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((row) => (
          <tr role="row" key={row.key}>
            <td role="cell" className="kb-cell-name">
              <div className="ds-list-title">{row.name}</div>
              {row.detail ? <div className="ds-list-sub ds-snippet">{row.detail}</div> : null}
            </td>
            <td role="cell">{row.type}</td>
            <td role="cell" className="kb-cell-meta" title={row.metaTitle}>
              {row.meta}
            </td>
            <td role="cell" className="kb-cell-actions">
              <div className="ds-row">{row.actions}</div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 放置操作后会消失的按钮。按钮消失后焦点留在原处，读屏和 Tab 从这里继续，抽屉也能用 Esc 关闭。
 */
function FocusSlot({ children }: { children: ReactNode }) {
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
      className="kb-slot"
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

/** 加载失败：原因和重试。没有失败时也要渲染，用来接收焦点。 */
export function LoadError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <FocusSlot>
      {message ? (
        <div className="ds-row" role="alert">
          <span className="ds-error">{message}</span>
          <ActionButton size="small" onClick={onRetry}>
            重试
          </ActionButton>
        </div>
      ) : null}
    </FocusSlot>
  );
}

/** 需要逐个读取的名称较多，一次没有读完。没有剩余时也要渲染，用来接收焦点。 */
export function UnreadNames({
  count,
  loading,
  onLoad,
}: {
  count: number;
  loading: boolean;
  onLoad: () => void;
}) {
  return (
    <FocusSlot>
      {count > 0 ? (
        <div className="ds-row">
          <span className="ds-hint">还有 {count} 个资源的名称没有读取。</span>
          <ActionButton size="small" loading={loading} onClick={onLoad}>
            继续读取
          </ActionButton>
        </div>
      ) : null}
    </FocusSlot>
  );
}

/** 列表底部的「显示更多」。加载完最后一页后按钮会消失，焦点移到第一条新增内容的按钮。 */
export function LoadMore({
  request: { hasMore, loadingMore, moreError, loadMore },
  items,
}: {
  request: Pick<PagedRequest<unknown>, 'hasMore' | 'loadingMore' | 'moreError' | 'loadMore'>;
  /** 列表中现有的条目 */
  items: () => ArrayLike<Element>;
}) {
  const before = useRef<number | null>(null);
  useEffect(() => {
    if (loadingMore || before.current === null) return;
    if (!hasMore) restoreFocus(items()[before.current]?.querySelector('button'));
    before.current = null;
  }, [hasMore, loadingMore, items]);
  if (!hasMore) return null;
  return (
    <div className="ds-row">
      <ActionButton
        size="small"
        loading={loadingMore}
        onClick={() => {
          before.current = items().length;
          loadMore();
        }}
      >
        显示更多
      </ActionButton>
      {moreError ? (
        <span className="ds-error" role="alert">
          {moreError}
        </span>
      ) : null}
    </div>
  );
}
