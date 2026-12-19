import {
  ArrowRightOutlined,
  BugOutlined,
  CheckCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RocketOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  List,
  Popconfirm,
  Row,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import { PageShell } from '../components/PageShell';
import { useSession } from '../contexts/SessionContext';

const DEMO_SCRIPT_STEPS = [
  { step: 1, title: '一键体验', detail: '克隆模板项目：文档、种子用例与独立隔离沙箱', module: '游客', path: '/' },
  { step: 2, title: '知识库搜索「订单数量上限」', detail: '命中业务规则和 BUG-0312，显示相似度分数', module: '①', path: '/knowledge' },
  { step: 3, title: '为 POST /orders 生成用例', detail: '四类草稿带引用，人工修改一处后确认入库', module: '②', path: '/cases' },
  { step: 4, title: '生成测试数据', detail: '覆盖 qty 边界与异常值，每行带期望状态码', module: '③', path: '/cases' },
  { step: 5, title: '运行基线', detail: 'SSE 实时日志推送，基线用例全部通过', module: '④', path: '/runs' },
  { step: 6, title: '靶场打开 4 个故障开关', detail: 'iframe 中结算页按钮 ID 实时变化', module: '靶场', path: '/target' },
  { step: 7, title: '精准回归', detail: '契约 Diff 选集压缩回归集，每条附选集理由', module: '⑥', path: '/regression' },
  { step: 8, title: '运行选集与自愈', detail: 'UI / API 自愈成功（healed），真实缺陷仍失败', module: '④⑤', path: '/runs' },
  { step: 9, title: '打开在线测试报告', detail: '查看指标、根因簇、自愈 Diff、截图与导出 Markdown', module: '报告 ⑦⑤', path: '/runs/1/report' },
];

const VALUE_HIGHLIGHTS = [
  { label: '执行真实', detail: 'ARQ 异步队列 + Redis Streams SSE 断点续传 + 受限 DSL 沙箱隔离' },
  { label: '故障可控', detail: '5 个故障注入开关按 sandbox_id 隔离，自带订单 API 与结算页靶场' },
  { label: 'AI 闭环', detail: 'RAG 知识库 → 用例/造数 → 精准回归 → 自愈 → 根因聚类 → 在线报告' },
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

export function HomePage() {
  const navigate = useNavigate();
  const { session, loading, creating, createGuestSession } = useSession();

  return (
    <PageShell
      title="首页 · 演示剧本与一键体验"
      milestone="D2 体验入口 · D11 交互步骤条"
      description="用故障注入给 AI 测试能力做自动标注：点击「一键体验」创建专属隔离沙箱，快速体验靶场控制台与 SSE 实时执行链路。"
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card title="平台核心价值" extra={<Tag color="blue">全链路演示</Tag>}>
              <List
                size="small"
                dataSource={VALUE_HIGHLIGHTS}
                renderItem={(item) => (
                  <List.Item style={{ paddingInline: 0 }}>
                    <Space align="start" size={8}>
                      <CheckCircleOutlined style={{ color: '#52c41a', marginTop: 4 }} />
                      <div>
                        <Typography.Text strong>{item.label}：</Typography.Text>
                        <Typography.Text type="secondary">{item.detail}</Typography.Text>
                      </div>
                    </Space>
                  </List.Item>
                )}
              />
            </Card>

            <Card
              title="一键体验 · 游客隔离沙箱"
              extra={
                session ? (
                  <Tag color="green">会话已激活</Tag>
                ) : (
                  <Tag color="orange">待初始化</Tag>
                )
              }
            >
              {loading ? (
                <Skeleton active paragraph={{ rows: 4 }} />
              ) : session ? (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Alert
                    type="success"
                    showIcon
                    message={`当前体验沙箱已就绪：${session.sandbox_id}`}
                    description="刷新页面会自动通过 HttpOnly Cookie 恢复会话。"
                  />

                  <Descriptions size="small" column={1} bordered>
                    <Descriptions.Item label="项目 ID">
                      #{session.project_id}
                    </Descriptions.Item>
                    <Descriptions.Item label="游客账号">
                      <Typography.Text code>{session.user.username}</Typography.Text>
                    </Descriptions.Item>
                    <Descriptions.Item label="过期时间">
                      {formatDateTime(session.expires_at)}
                    </Descriptions.Item>
                    <Descriptions.Item label="剩余配额">
                      AI: {session.quota.ai_remaining} · 运行: {session.quota.runs_remaining}
                    </Descriptions.Item>
                    <Descriptions.Item label="LLM 模式">
                      <Tag
                        color={session.llm_mode === 'live' ? 'green' : 'gold'}
                        style={{ margin: 0 }}
                      >
                        {session.llm_mode}
                      </Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="靶场入口">
                      <Typography.Text code>
                        {session.settings.public_target_base}
                      </Typography.Text>
                    </Descriptions.Item>
                  </Descriptions>

                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <Button
                      type="primary"
                      size="large"
                      icon={<PlayCircleOutlined />}
                      block
                      onClick={() => navigate('/runs')}
                    >
                      前往执行中心运行基线
                    </Button>
                    <Button
                      size="large"
                      icon={<BugOutlined />}
                      block
                      onClick={() => navigate('/target')}
                    >
                      前往靶场控制台
                    </Button>
                    <Popconfirm
                      title="新建体验沙箱？"
                      description="将创建全新的隔离沙箱，原有故障开关与运行记录不会保留。"
                      okText="确认新建"
                      cancelText="取消"
                      onConfirm={() => void createGuestSession()}
                    >
                      <Button icon={<PlusOutlined />} loading={creating} block>
                        新建体验沙箱
                      </Button>
                    </Popconfirm>
                  </Space>
                </Space>
              ) : (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Typography.Paragraph style={{ marginBottom: 0 }}>
                    点击下方按钮将调用 <code>POST /api/v1/auth/guest</code>，通过数据库克隆模板项目生成专属隔离沙箱与靶场环境（无需注册，克隆过程零 LLM 调用）。
                  </Typography.Paragraph>
                  <Button
                    type="primary"
                    size="large"
                    icon={<RocketOutlined />}
                    loading={creating}
                    block
                    onClick={() => void createGuestSession()}
                  >
                    一键体验
                  </Button>
                </Space>
              )}
            </Card>
          </Space>
        </Col>

        <Col xs={24} lg={14}>
          <Card
            title="面试官 3 分钟演示剧本（9 步链路）"
            extra={<Tag color="blue">D11 升级为可交互步骤条</Tag>}
          >
            <List
              size="small"
              dataSource={DEMO_SCRIPT_STEPS}
              renderItem={(item) => (
                <List.Item
                  actions={[
                    <Button
                      key="go"
                      type="link"
                      size="small"
                      icon={<ArrowRightOutlined />}
                      onClick={() => navigate(item.path)}
                    >
                      前往页面
                    </Button>,
                  ]}
                >
                  <List.Item.Meta
                    title={
                      <Space size={8}>
                        <Tag style={{ margin: 0 }}>#{item.step}</Tag>
                        <span>{item.title}</span>
                        <Tag color="cyan" style={{ margin: 0 }}>
                          {item.module}
                        </Tag>
                      </Space>
                    }
                    description={item.detail}
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
