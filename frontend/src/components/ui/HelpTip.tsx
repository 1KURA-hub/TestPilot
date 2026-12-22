import { Tooltip } from 'antd';
import type { ReactNode } from 'react';

/** 标题旁的 ? 帮助气泡，用于放置机制与原理说明，代替大面积的提示框 */
export function HelpTip({ children, label = '查看说明' }: { children: ReactNode; label?: string }) {
  return (
    <Tooltip title={children}>
      <button type="button" className="ui-help-tip" aria-label={label}>
        ?
      </button>
    </Tooltip>
  );
}
