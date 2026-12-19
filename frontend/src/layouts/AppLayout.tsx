import {
  BookOutlined,
  BugOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HomeOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlayCircleOutlined,
  RadarChartOutlined,
} from '@ant-design/icons';
import { Button, Divider, Layout, Menu, Space, Tag, Tooltip, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';

const { Sider, Header, Content } = Layout;

const REPORT_PATH_REGEX = /^\/runs\/[^/]+\/report$/;

const NAV_ITEMS: MenuProps['items'] = [
  { key: '/', icon: <HomeOutlined />, label: '首页 · 演示剧本' },
  { key: '/target', icon: <BugOutlined />, label: '靶场控制台' },
  { key: '/knowledge', icon: <BookOutlined />, label: 'RAG 知识库' },
  { key: '/cases', icon: <FileTextOutlined />, label: '用例工作台' },
  { key: '/regression', icon: <RadarChartOutlined />, label: '精准回归' },
  { key: '/runs', icon: <PlayCircleOutlined />, label: '执行中心' },
  { key: '/runs/1/report', icon: <FileDoneOutlined />, label: '在线测试报告' },
];

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const isMswEnabled = import.meta.env.VITE_USE_MSW === 'true';

  const selectedKeys = useMemo(() => {
    if (REPORT_PATH_REGEX.test(location.pathname)) {
      return ['/runs/1/report'];
    }
    return [location.pathname];
  }, [location.pathname]);

  const handleMenuClick: MenuProps['onClick'] = ({ key }) => {
    navigate(key);
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        theme="light"
        width={220}
        collapsible
        collapsed={collapsed}
        trigger={null}
        className="aitp-sider"
      >
        <div className="aitp-brand">
          <span className="aitp-brand-mark">AI</span>
          {!collapsed ? (
            <div style={{ lineHeight: 1.2 }}>
              <Typography.Text strong style={{ display: 'block', fontSize: 15 }}>
                AITP 平台
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                AI 自动化测试工作台
              </Typography.Text>
            </div>
          ) : null}
        </div>
        <Menu
          mode="inline"
          selectedKeys={selectedKeys}
          items={NAV_ITEMS}
          onClick={handleMenuClick}
          style={{ borderRight: 'none', marginTop: 8 }}
        />
      </Sider>

      <Layout>
        <Header className="aitp-header">
          <Space size={12} align="center">
            <Button
              type="text"
              aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((prev) => !prev)}
            />
            <Typography.Text strong>
              当前项目：待初始化（演示沙箱）
            </Typography.Text>
            {isMswEnabled ? <Tag color="purple">MSW Mock 已启用</Tag> : null}
          </Space>

          <Space size={10} align="center" split={<Divider type="vertical" />}>
            <Tooltip title="D2 接入 GET /api/v1/me 后显示实时剩余配额">
              <Space size={6}>
                <Tag color="default" style={{ margin: 0 }}>
                  AI 配额: --
                </Tag>
                <Tag color="default" style={{ margin: 0 }}>
                  运行配额: --
                </Tag>
              </Space>
            </Tooltip>
            <Tooltip title="D2 接入 GET /api/v1/me 后显示 live / cache_only 模式">
              <Tag color="geekblue" style={{ margin: 0 }}>
                LLM 模式: --
              </Tag>
            </Tooltip>
          </Space>
        </Header>

        <Content className="aitp-content">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
