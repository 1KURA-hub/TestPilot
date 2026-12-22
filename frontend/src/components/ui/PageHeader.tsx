import type { ReactNode } from 'react';
import { HelpTip } from './HelpTip';

export interface PageHeaderProps {
  title: ReactNode;
  /** 标题上方的返回按钮 */
  back?: ReactNode;
  description?: ReactNode;
  /** 标题旁 ? 帮助气泡，用于替代大面积机制说明 Alert */
  helpTip?: ReactNode;
  /** 操作区唯一主按钮 */
  primaryAction?: ReactNode;
  /** 次级操作（按钮 / 链接） */
  secondaryActions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  back,
  description,
  helpTip,
  primaryAction,
  secondaryActions,
  className,
}: PageHeaderProps) {
  return (
    <header className={className ? `ui-page-header ${className}` : 'ui-page-header'}>
      <div className="ui-page-header-main">
        {back ? <div className="ui-page-header-back">{back}</div> : null}
        <div className="ui-page-header-title-row">
          <h1 className="ui-page-header-title">{title}</h1>
          {helpTip ? <HelpTip>{helpTip}</HelpTip> : null}
        </div>
        {description ? <p className="ui-page-header-desc">{description}</p> : null}
      </div>
      {secondaryActions || primaryAction ? (
        <div className="ui-page-header-actions">
          {secondaryActions}
          {primaryAction}
        </div>
      ) : null}
    </header>
  );
}
