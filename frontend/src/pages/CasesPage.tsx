import { Card, Col, Empty, Row, Tag, Typography } from 'antd';
import { PageShell } from '../components/PageShell';

export function CasesPage() {
  return (
    <PageShell
      title="用例工作台"
      milestone="D1 骨架 · D4–D6 填充"
      description="管理受限 DSL 测试用例，集成 AI 用例生成（strict Tool Calling + 引用校验）、人工确认（HITL）与测试数据工厂。"
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            title="用例库列表与双模式编辑器"
            extra={<Tag color="orange">D4 填充</Tag>}
            style={{ minHeight: 320 }}
          >
            <Typography.Paragraph type="secondary">
              支持按 status / case_type / category 筛选，并提供表单与 JSON 双模式编辑及版本历史审计。
            </Typography.Paragraph>
            <Empty description="D4 接入 GET/PUT /cases 与版本修订历史" style={{ marginTop: 48 }} />
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            title="AI 用例生成与 HITL 引用确认"
            extra={<Tag color="blue">D5 填充</Tag>}
            style={{ minHeight: 320 }}
          >
            <Typography.Paragraph type="secondary">
              基于契约快照与 RAG 知识库生成草稿用例，附带 citations 引用侧栏，人工确认后转为 active。
            </Typography.Paragraph>
            <Empty description="D5 接入 POST /cases/generate 与 /cases/confirm" style={{ marginTop: 48 }} />
          </Card>
        </Col>

        <Col xs={24}>
          <Card
            title="测试数据工厂（抽屉 Tab 占位）"
            extra={<Tag color="cyan">D6 填充</Tag>}
            style={{ minHeight: 200 }}
          >
            <Empty description="D6 接入规则引擎 + LLM 约束抽取与可编辑数据表（/cases/:id/datasets）" />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
