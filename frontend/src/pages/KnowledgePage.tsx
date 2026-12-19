import { Card, Col, Empty, Row, Tag, Typography } from 'antd';
import { PageShell } from '../components/PageShell';

export function KnowledgePage() {
  return (
    <PageShell
      title="RAG 知识库"
      milestone="D1 骨架 · D5 填充"
      description="支持需求文档、OpenAPI 契约、业务规则、历史缺陷与运行洞察（insight）的向量入库与检索调试。"
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={11}>
          <Card
            title="文档上传与管理"
            extra={<Tag color="orange">POST /kb/documents</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              支持格式：<code>md / txt / json / yaml</code>；按 <code>doc_type</code>（requirement / openapi / rule / defect / insight）分类存储。
            </Typography.Paragraph>
            <Empty description="D5 接入文档列表、上传表单与删除操作" style={{ marginTop: 64 }} />
          </Card>
        </Col>

        <Col xs={24} lg={13}>
          <Card
            title="RAG 向量检索调试"
            extra={<Tag color="blue">POST /kb/search</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              按 query、<code>doc_types[]</code> 过滤与 <code>top_k</code> 召回 pgvector 分块并展示余弦相似度分数。
            </Typography.Paragraph>
            <Empty description="D5 接入检索调试输入框与引用片段列表" style={{ marginTop: 64 }} />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
