import type { ReactNode } from 'react';
import type { Request } from '../../api/useRequest';
import '../knowledge/knowledge.css';
import { EmptyState, LoadError } from '../ui';

/** 标签页顶部：一句说明和操作按钮 */
export function TabIntro({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ds-between">
      <p className="ds-hint set-intro">{children}</p>
      {actions ? <div className="ds-row">{actions}</div> : null}
    </div>
  );
}

export function NoProject() {
  return <EmptyState title="还没有选择项目" reason="请先在「项目列表」中新建或切换到一个项目。" />;
}

export interface ListTabProps<T> {
  intro: ReactNode;
  /** 主要操作。没有内容时显示在空状态中，页面上始终只有一个 */
  action?: ReactNode;
  secondaryActions?: ReactNode;
  request: Request<T[]>;
  empty: { title: string; reason: string; readOnlyHint?: string };
  children: (items: T[]) => ReactNode;
}

/** 列表类标签页：说明、操作，以及加载、失败和空状态 */
export function ListTab<T>({
  intro,
  action,
  secondaryActions,
  request,
  empty,
  children,
}: ListTabProps<T>) {
  const { data: items, error, reload } = request;
  const { readOnlyHint, ...emptyText } = empty;
  const showAction = items ? items.length > 0 : Boolean(error);
  return (
    <div className="ds-page">
      <TabIntro
        actions={
          <>
            {secondaryActions}
            {showAction ? action : null}
          </>
        }
      >
        {intro}
      </TabIntro>
      <LoadError message={error} onRetry={reload} />
      {items ? (
        items.length > 0 ? (
          children(items)
        ) : (
          <EmptyState
            {...emptyText}
            action={action}
            readOnly={readOnlyHint !== undefined}
            readOnlyHint={readOnlyHint}
          />
        )
      ) : error ? null : (
        <p className="ds-hint" role="status">
          正在加载…
        </p>
      )}
    </div>
  );
}
