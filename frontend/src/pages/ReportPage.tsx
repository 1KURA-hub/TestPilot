import { ArrowLeftOutlined, ShareAltOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Empty, Row, Space, Tag, Typography } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';
import { PageShell } from '../components/PageShell';

interface ReportPageProps {
  readonly?: boolean;
}

export function ReportPage({ readonly = false }: ReportPageProps) {
  const { id, token } = useParams<{ id?: string; token?: string }>();
  const navigate = useNavigate();

  const title = readonly
    ? '公开只读测试报告'
    : `在线测试报告 · Run #${id ?? '--'}`;

  const content = (
    <PageShell
      title={title}
      milestone="D1 骨架 · D9–D11 填充"
      description={
        readonly
          ? `公开只读分享视图（GET /api/v1/public/reports/${token ?? '{token}'}），不包含任何写操作入口。`
          : '聚合单次运行的概览指标、精准选集、根因聚类、自愈 Diff 与用例明细（GET /api/v1/runs/:id/report）。'
      }
      extra={
        readonly ? (
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/')}>
            返回平台首页
          </Button>
        ) : (
          <Space>
            <Button
              icon={<ShareAltOutlined />}
              onClick={() => navigate('/r/demo-token')}
            >
              预览只读分享视图
            </Button>
            <Button disabled>导出 Markdown（D11 接入）</Button>
          </Space>
        )
      }
    >
      {readonly ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`公开只读测试报告 · 分享令牌: ${token ?? '--'}`}
          description="该视图独立于工作台导航，仅用于只读展示报告内容，不提供自愈回写或知识库写入按钮。"
        />
      ) : null}

      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <Card title="概览指标" extra={<Tag color="blue">D11</Tag>}>
            <Empty description="总数 / 通过 / 自愈 / 失败 / 通过率 / P95 耗时占位" />
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card title="精准选集摘要" extra={<Tag color="cyan">D8 / D11</Tag>}>
            <Empty description="选集压缩率、Breaking 变更数与 Top 理由占位" />
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card title="失败根因聚类" extra={<Tag color="volcano">D10</Tag>}>
            <Empty description="分类饼图、根因簇卡片与下游连锁失败展开占位" />
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card
            title={readonly ? '自愈记录 Diff（只读）' : '自愈记录 Diff 与一键回写'}
            extra={<Tag color="purple">D9</Tag>}
          >
            <Empty
              description={
                readonly
                  ? '定位器 / 字段漂移 Diff 只读展示占位'
                  : 'before / after Diff、置信度与一键回写操作占位'
              }
            />
          </Card>
        </Col>
        <Col xs={24}>
          <Card title="用例执行明细与截图" extra={<Tag color="orange">D11</Tag>}>
            <Empty description="用例明细表格与失败截图灯箱占位" />
          </Card>
        </Col>
      </Row>

      {!readonly ? (
        <Typography.Paragraph type="secondary" style={{ marginTop: 12, fontSize: 12 }}>
          D1 骨架说明：报告数据将在 D11 对接单一聚合接口 <code>GET /api/v1/runs/:id/report</code>，与服务端 Jinja2 Markdown 导出保持同一口径。
        </Typography.Paragraph>
      ) : null}
    </PageShell>
  );

  if (readonly) {
    return (
      <div style={{ minHeight: '100vh', background: '#f5f7fa', padding: 24 }}>
        {content}
      </div>
    );
  }

  return content;
}
