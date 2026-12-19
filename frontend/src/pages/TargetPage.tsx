import { ReloadOutlined } from '@ant-design/icons';
import { Button, Card, Col, Empty, List, Row, Switch, Tag, Typography } from 'antd';
import { PageShell } from '../components/PageShell';

const FAULT_ITEMS = [
  { key: 'order_500', label: 'order_500', desc: '创建订单返回 500 与堆栈，触发连锁失败聚类去重' },
  { key: 'boundary_bug', label: 'boundary_bug', desc: 'quantity=99 被错误拒绝，触发边界造数检出缺陷' },
  { key: 'contract_v2', label: 'contract_v2', desc: '切换 OpenAPI 为 v2（total_amount→totalAmount，新增 currency）' },
  { key: 'ui_v2', label: 'ui_v2', desc: '切换结算页 DOM（#submit-order→#btn-confirm-v2）' },
  { key: 'latency_ms', label: 'latency_ms', desc: '注入接口延迟（如 4000ms），验证环境超时识别' },
];

export function TargetPage() {
  return (
    <PageShell
      title="靶场控制台"
      milestone="D1 骨架 · D2 填充"
      description="按游客沙箱隔离的故障注入控制台，用于实时切换订单 API 与结算页故障开关。"
      extra={
        <Button icon={<ReloadOutlined />} disabled>
          重置沙箱数据（D2 接入）
        </Button>
      }
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card
            title="故障注入开关面板"
            extra={<Tag color="orange">GET/PUT /target/faults</Tag>}
          >
            <List
              dataSource={FAULT_ITEMS}
              renderItem={(item) => (
                <List.Item
                  extra={
                    item.key === 'latency_ms' ? (
                      <Tag>-- ms</Tag>
                    ) : (
                      <Switch disabled size="small" />
                    )
                  }
                >
                  <List.Item.Meta
                    title={<Typography.Text code>{item.label}</Typography.Text>}
                    description={item.desc}
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Card
            title="靶场结算页实时预览（iframe）"
            extra={<Tag color="blue">/target/s/:sbx/checkout</Tag>}
            style={{ minHeight: 420 }}
          >
            <Empty
              description="D2 获取游客 sandbox_id 后，此处挂载隔离沙箱的结算页 iframe 预览。"
              style={{ marginTop: 96 }}
            />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
