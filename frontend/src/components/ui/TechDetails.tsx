import { useEffect, useId, useState, type ReactNode } from 'react';
import { usePreferences } from '../../contexts/PreferencesContext';

export interface TechDetailsProps {
  /** 折叠标题，默认「技术信息」 */
  title?: string;
  /** 收起时在右侧弱化展示的简短摘要 */
  summary?: ReactNode;
  /** 显式覆盖默认展开状态；未传时跟随 PreferencesContext.showTechDetails */
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}

export function TechDetails({
  title = '技术信息',
  summary,
  defaultOpen,
  children,
  className,
}: TechDetailsProps) {
  const { showTechDetails } = usePreferences();
  const [open, setOpen] = useState<boolean>(defaultOpen ?? showTechDetails);
  const panelId = useId();

  useEffect(() => {
    if (defaultOpen === undefined) {
      setOpen(showTechDetails);
    }
  }, [showTechDetails, defaultOpen]);

  return (
    <div className={className ? `ui-tech-details ${className}` : 'ui-tech-details'}>
      <button
        type="button"
        className="ui-tech-details-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span
          className={
            open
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
        <span className="ui-tech-details-title">{title}</span>
        {!open && summary ? <span className="ui-tech-details-summary">{summary}</span> : null}
      </button>
      {open ? (
        <div id={panelId} className="ui-tech-details-panel">
          {children}
        </div>
      ) : null}
    </div>
  );
}
