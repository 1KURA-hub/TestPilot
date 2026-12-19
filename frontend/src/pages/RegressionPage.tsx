import { Card, Col, Empty, Row, Tag, Typography } from 'antd';
import { PageShell } from '../components/PageShell';

export function RegressionPage() {
  return (
    <PageShell
      title="精准回归"
      milestone="D1 骨架 · D8 填充"
      description="对比 OpenAPI 契约 v1 / v2 字段级变更（含重命名推断），综合影响面、缺陷亲和度、历史失败率与优先级智能选集。"
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={11}>
          <Card
            title="OpenAPI 契约 Diff 树"
            extra={<Tag color="orange">POST /selections</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              展示新增必填、删除字段、类型变更与 snake_case / camelCase 重命名推断置信度。
            </Typography.Paragraph>
            <Empty description="D8 接入契约版本选择与 Diff 树组件" style={{ marginTop: 64 }} />
          </Card>
        </Col>

        <Col xs={24} lg={13}>
          <Card
            title="选中用例与压缩率分析"
            extra={<Tag color="blue">GET /selections/:id</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              展示选集压缩比、P0 必选规则、每条用例加权得分与模板化选集理由，并可一键发起回归运行。
            </Typography.Paragraph>
            <Empty description="D8 接入选集评分明细与发起回归按钮" style={{ marginTop: 64 }} />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
