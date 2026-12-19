import { FileDoneOutlined } from '@ant-design/icons';
import { Button, Card, Col, Empty, Row, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { PageShell } from '../components/PageShell';

export function RunsPage() {
  const navigate = useNavigate();

  return (
    <PageShell
      title="执行中心"
      milestone="D1 骨架 · D2–D3 填充"
      description="基于 ARQ 任务队列与 Redis Streams SSE（支持 Last-Event-ID 断线续传）的实时测试执行监控中心。"
      extra={
        <Button icon={<FileDoneOutlined />} onClick={() => navigate('/runs/1/report')}>
          预览报告路由骨架（Run #1）
        </Button>
      }
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={13}>
          <Card
            title="实时执行日志（SSE）"
            extra={<Tag color="orange">GET /runs/:id/events</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              D2 将接入原生 <code>EventSource</code> + Cookie 鉴权与 <code>Last-Event-ID</code> 续传日志流。
            </Typography.Paragraph>
            <Empty description="D2 接入实时事件流终端面板" style={{ marginTop: 64 }} />
          </Card>
        </Col>

        <Col xs={24} lg={11}>
          <Card
            title="历史运行列表与结果详情抽屉"
            extra={<Tag color="blue">D3 填充</Tag>}
            style={{ minHeight: 360 }}
          >
            <Typography.Paragraph type="secondary">
              展示运行状态、环境故障快照与耗时；点击单条结果打开步骤、HTTP Trace、堆栈与截图抽屉。
            </Typography.Paragraph>
            <Empty description="D2–D3 接入 GET /projects/:pid/runs 与结果详情抽屉" style={{ marginTop: 64 }} />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
