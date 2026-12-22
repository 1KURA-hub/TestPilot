import { Drawer } from 'antd';
import { SystemStats } from './SystemStats';

export interface SystemStatsDrawerProps {
  open: boolean;
  onClose: () => void;
}

/** 账号菜单中的「服务状态与配额」。关闭后销毁内容，停止自动刷新。 */
export function SystemStatsDrawer({ open, onClose }: SystemStatsDrawerProps) {
  return (
    <Drawer title="系统运行状态监控" open={open} onClose={onClose} width={460} destroyOnHidden>
      <div className="cx-app ds-portal">
        <SystemStats onNavigate={onClose} />
      </div>
    </Drawer>
  );
}
