import { ArrowRightOutlined, RocketOutlined } from '@ant-design/icons';
import { Button, Card, Col, List, Row, Space, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { PageShell } from '../components/PageShell';

const DEMO_SCRIPT_STEPS = [
  { step: 1, title: '一键体验', detail: '克隆模板项目：5 份文档、24 条用例、1 份历史报告', module: '游客', path: '/' },
  { step: 2, title: '知识库搜索「订单数量上限」', detail: '命中业务规则和 BUG-0312，显示相似度分数', module: '①', path: '/knowledge' },
  { step: 3, title: '为 POST /orders 生成用例', detail: '四类草稿带引用，人工修改一处后确认入库', module: '②', path: '/cases' },
  { step: 4, title: '生成测试数据', detail: '覆盖 qty 边界与异常值，每行带期望状态码', module: '③', path: '/cases' },
  { step: 5, title: '运行基线', detail: 'SSE 实时日志推送，基线用例全部通过', module: '④', path: '/runs' },
  { step: 6, title: '靶场打开 4 个故障开关', detail: 'iframe 中结算页按钮 ID 实时变化', module: '靶场', path: '/target' },
  { step: 7, title: '精准回归', detail: '契约 Diff 选集压缩回归集，每条附选集理由', module: '⑥', path: '/regression' },
  { step: 8, title: '运行选集与自愈', detail: 'UI / API 自愈成功（healed），真实缺陷仍失败', module: '④⑤', path: '/runs' },
  { step: 9, title: '打开在线测试报告', detail: '查看指标、根因簇、自愈 Diff、截图与导出 Markdown', module: '报告 ⑦⑤', path: '/runs/1/report' },
];

export function HomePage() {
  const navigate = useNavigate();

  return (
    <PageShell
      title="首页 · 演示剧本与一键体验"
      milestone="D1 骨架 · D2/D11 填充"
      description="面向 2C4G 演示环境的 AI 自动化测试平台入口。D2 接入 POST /api/v1/auth/guest 一键体验，D11 填充交互式 9 步演示剧本步骤条。"
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={9}>
          <Card
            title="一键体验入口（D2 接入）"
            extra={<Tag color="orange">占位骨架</Tag>}
            style={{ height: '100%' }}
          >
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Typography.Paragraph style={{ marginBottom: 0 }}>
                点击后将调用 <code>POST /api/v1/auth/guest</code> 创建独立游客沙箱并克隆模板项目，无需登录或消耗 LLM Token。
              </Typography.Paragraph>
              <Button type="primary" icon={<RocketOutlined />} disabled block>
                一键体验（待 D2 接入后端鉴权与模板克隆）
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                D1 阶段仅提供路由与容器骨架，未发起真实创建沙箱请求。
              </Typography.Text>
            </Space>
          </Card>
        </Col>

        <Col xs={24} lg={15}>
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
