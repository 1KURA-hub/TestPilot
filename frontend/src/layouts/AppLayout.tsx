import {
  BookOutlined,
  BugOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HomeOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RadarChartOutlined,
} from '@ant-design/icons';
import {
  Button,
  Divider,
  Layout,
  Menu,
  Popconfirm,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import { useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../contexts/SessionContext';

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

function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '--';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { session, loading, creating, createGuestSession } = useSession();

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

  const newSandboxButton = (
    <Button
      size="small"
      type={session ? 'default' : 'primary'}
      icon={<PlusOutlined />}
      loading={creating}
      onClick={session ? undefined : () => void createGuestSession()}
    >
      新建体验沙箱
    </Button>
  );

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
          <Space size={10} align="center">
            <Button
              type="text"
              aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((prev) => !prev)}
            />
            {loading ? (
              <Tag color="processing" style={{ margin: 0 }}>
                正在恢复沙箱会话...
              </Tag>
            ) : session ? (
              <Tooltip
                title={`项目 #${session.project_id} · 过期时间：${formatDateTime(
                  session.expires_at,
                )}`}
              >
                <Tag color="green" style={{ margin: 0 }}>
                  沙箱：{session.sandbox_id}
                </Tag>
              </Tooltip>
            ) : (
              <Tag color="default" style={{ margin: 0 }}>
                未初始化体验沙箱
              </Tag>
            )}
            {isMswEnabled ? (
              <Tag color="purple" style={{ margin: 0 }}>
                MSW Mock 已启用
              </Tag>
            ) : null}
          </Space>

          <Space size={10} align="center" split={<Divider type="vertical" />}>
            <Space size={6}>
              <Tag color="default" style={{ margin: 0 }}>
                AI 配额: {session ? session.quota.ai_remaining : '--'}
              </Tag>
              <Tag color="default" style={{ margin: 0 }}>
                运行配额: {session ? session.quota.runs_remaining : '--'}
              </Tag>
            </Space>

            {session ? (
              <Tag
                color={session.llm_mode === 'live' ? 'green' : 'gold'}
                style={{ margin: 0 }}
              >
                LLM: {session.llm_mode}
              </Tag>
            ) : (
              <Tag color="default" style={{ margin: 0 }}>
                LLM: --
              </Tag>
            )}

            {session ? (
              <Popconfirm
                title="新建体验沙箱？"
                description="将创建全新的隔离沙箱，原有故障开关与运行记录不会保留。"
                okText="确认新建"
                cancelText="取消"
                onConfirm={() => void createGuestSession()}
              >
                {newSandboxButton}
              </Popconfirm>
            ) : (
              newSandboxButton
            )}
          </Space>
        </Header>

        <Content className="aitp-content">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
