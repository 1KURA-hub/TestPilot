import {
  ExportOutlined,
  ReloadOutlined,
  RocketOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  App as AntdApp,
  Button,
  Card,
  Col,
  Empty,
  InputNumber,
  List,
  Row,
  Skeleton,
  Slider,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { PageShell } from '../components/PageShell';
import { useSession } from '../contexts/SessionContext';

type Faults = ApiSchemas['Faults'];
type BooleanFaultKey = 'order_500' | 'boundary_bug' | 'contract_v2' | 'ui_v2';

const DEFAULT_FAULTS: Faults = {
  order_500: false,
  boundary_bug: false,
  latency_ms: 0,
  contract_v2: false,
  ui_v2: false,
};

const BOOLEAN_FAULT_ITEMS: Array<{
  key: BooleanFaultKey;
  label: string;
  capability: string;
  desc: string;
}> = [
  {
    key: 'order_500',
    label: 'order_500',
    capability: '⑦ 根因分析',
    desc: '下单接口返回 500 与异常堆栈，触发根因聚类与连锁失败去重',
  },
  {
    key: 'boundary_bug',
    label: 'boundary_bug',
    capability: '③ 边界造数',
    desc: 'quantity=99 边界值被错误拒绝（422），触发边界造数检出缺陷',
  },
  {
    key: 'contract_v2',
    label: 'contract_v2',
    capability: '⑥ 精准回归 · ⑤ API 自愈',
    desc: 'OpenAPI 切为 v2（total_amount→totalAmount，新增必填 currency）',
  },
  {
    key: 'ui_v2',
    label: 'ui_v2',
    capability: '⑤ UI 自愈',
    desc: '结算页 DOM 改版（#submit-order→#btn-confirm-v2，优惠券输入框改名）',
  },
];

interface IframeDomInfo {
  buttonId: string | null;
  couponName: string | null;
}

export function TargetPage() {
  const { message } = AntdApp.useApp();
  const { session, loading: sessionLoading, creating, createGuestSession } = useSession();

  const [faults, setFaults] = useState<Faults>(DEFAULT_FAULTS);
  const [latencyDraft, setLatencyDraft] = useState(0);
  const [loadingFaults, setLoadingFaults] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [iframeNonce, setIframeNonce] = useState(0);
  const [domInfo, setDomInfo] = useState<IframeDomInfo>({
    buttonId: null,
    couponName: null,
  });

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const pid = session?.project_id ?? null;
  const publicTargetBase = session
    ? session.settings.public_target_base.replace(/\/$/, '')
    : '';

  const loadFaults = useCallback(async (projectId: number) => {
    setLoadingFaults(true);
    try {
      const { data, response } = await apiClient.GET(
        '/api/v1/projects/{pid}/target/faults',
        { params: { path: { pid: projectId } } },
      );
      if (response.ok && data) {
        const normalized: Faults = {
          order_500: Boolean(data.order_500),
          boundary_bug: Boolean(data.boundary_bug),
          latency_ms: data.latency_ms ?? 0,
          contract_v2: Boolean(data.contract_v2),
          ui_v2: Boolean(data.ui_v2),
        };
        setFaults(normalized);
        setLatencyDraft(normalized.latency_ms ?? 0);
      }
    } finally {
      setLoadingFaults(false);
    }
  }, []);

  useEffect(() => {
    if (pid === null) {
      return;
    }
    void loadFaults(pid);
    setIframeNonce((prev) => prev + 1);
  }, [pid, loadFaults]);

  const saveFaults = useCallback(
    async (nextFaults: Faults) => {
      if (pid === null) {
        return;
      }
      setSaving(true);
      try {
        const { data, response } = await apiClient.PUT(
          '/api/v1/projects/{pid}/target/faults',
          {
            params: { path: { pid } },
            body: nextFaults,
          },
        );
        if (response.ok && data) {
          const normalized: Faults = {
            order_500: Boolean(data.order_500),
            boundary_bug: Boolean(data.boundary_bug),
            latency_ms: data.latency_ms ?? 0,
            contract_v2: Boolean(data.contract_v2),
            ui_v2: Boolean(data.ui_v2),
          };
          setFaults(normalized);
          setLatencyDraft(normalized.latency_ms ?? 0);
          setIframeNonce((prev) => prev + 1);
          void message.success('故障开关已更新，预览已刷新');
        }
      } finally {
        setSaving(false);
      }
    },
    [pid, message],
  );

  const handleToggleFault = (key: BooleanFaultKey, checked: boolean) => {
    void saveFaults({
      ...faults,
      [key]: checked,
    });
  };

  const handleApplyLatency = (value: number) => {
    const safeValue = Math.max(0, Math.round(value));
    setLatencyDraft(safeValue);
    void saveFaults({
      ...faults,
      latency_ms: safeValue,
    });
  };

  const handleReset = async () => {
    if (pid === null) {
      return;
    }
    setResetting(true);
    try {
      const { response } = await apiClient.POST(
        '/api/v1/projects/{pid}/target/reset',
        { params: { path: { pid } } },
      );
      if (response.ok) {
        await loadFaults(pid);
        setIframeNonce((prev) => prev + 1);
        void message.success('靶场已复位');
      }
    } finally {
      setResetting(false);
    }
  };

  const inspectIframeDom = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        setDomInfo({ buttonId: null, couponName: null });
        return;
      }
      const buttonId =
        doc.querySelector('form button[type="submit"]')?.getAttribute('id') ?? null;
      const couponName =
        doc.querySelector('input[placeholder*="优惠券"]')?.getAttribute('name') ?? null;
      setDomInfo({ buttonId, couponName });
    } catch {
      setDomInfo({ buttonId: null, couponName: null });
    }
  }, []);

  if (sessionLoading) {
    return (
      <PageShell
        title="靶场控制台"
        milestone="D2 实时联调"
        description="按游客沙箱隔离的故障注入控制台，用于实时切换订单 API 与结算页故障开关。"
      >
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </PageShell>
    );
  }

  if (!session) {
    return (
      <PageShell
        title="靶场控制台"
        milestone="D2 实时联调"
        description="按游客沙箱隔离的故障注入控制台，用于实时切换订单 API 与结算页故障开关。"
      >
        <Card>
          <Empty
            description="请先创建体验沙箱以启用专属隔离靶场与故障开关控制台。"
            style={{ padding: '40px 0' }}
          >
            <Button
              type="primary"
              size="large"
              icon={<RocketOutlined />}
              loading={creating}
              onClick={() => void createGuestSession()}
            >
              一键体验
            </Button>
          </Empty>
        </Card>
      </PageShell>
    );
  }

  const checkoutUrl = `${publicTargetBase}/checkout?_t=${iframeNonce}`;
  const openapiUrl = `${publicTargetBase}/openapi.json`;
  const currentLatency = faults.latency_ms ?? 0;

  return (
    <PageShell
      title="靶场控制台"
      milestone="D2 实时联调"
      description={`当前隔离沙箱 ${session.sandbox_id}（项目 #${session.project_id}）：切换开关后自动同步靶场并刷新右侧结算页预览。`}
      extra={
        <Space>
          <Button
            icon={<ReloadOutlined />}
            loading={loadingFaults}
            disabled={saving || resetting}
            onClick={() => void loadFaults(session.project_id)}
          >
            同步状态
          </Button>
          <Button
            danger
            icon={<SyncOutlined />}
            loading={resetting}
            disabled={saving || loadingFaults}
            onClick={() => void handleReset()}
          >
            一键复位
          </Button>
        </Space>
      }
    >
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card
            title="故障注入开关面板"
            extra={<Tag color="blue">GET/PUT /target/faults</Tag>}
            loading={loadingFaults && !saving}
          >
            <List
              dataSource={BOOLEAN_FAULT_ITEMS}
              renderItem={(item) => (
                <List.Item
                  extra={
                    <Switch
                      checked={Boolean(faults[item.key])}
                      loading={saving}
                      disabled={resetting}
                      onChange={(checked) => handleToggleFault(item.key, checked)}
                    />
                  }
                >
                  <List.Item.Meta
                    title={
                      <Space size={8} wrap>
                        <Typography.Text code>{item.label}</Typography.Text>
                        <Tag color="cyan" style={{ margin: 0 }}>
                          {item.capability}
                        </Tag>
                      </Space>
                    }
                    description={item.desc}
                  />
                </List.Item>
              )}
            />

            <div
              style={{
                borderTop: '1px solid #f0f0f0',
                paddingTop: 16,
                marginTop: 8,
              }}
            >
              <Space
                style={{ width: '100%', justifyContent: 'space-between', marginBottom: 4 }}
                wrap
              >
                <Space size={8}>
                  <Typography.Text code>latency_ms</Typography.Text>
                  <Tag color="cyan" style={{ margin: 0 }}>
                    ⑦ 环境超时
                  </Tag>
                </Space>
                <Tag color={currentLatency > 0 ? 'orange' : 'default'}>
                  当前：{currentLatency} ms
                </Tag>
              </Space>

              <Typography.Paragraph type="secondary" style={{ fontSize: 13, marginBottom: 12 }}>
                为靶场 API 注入响应延迟，触发环境超时识别，避免将超时误报为代码 Bug。
              </Typography.Paragraph>

              <Row gutter={12} align="middle">
                <Col flex="auto">
                  <Slider
                    min={0}
                    max={6000}
                    step={500}
                    value={Math.min(latencyDraft, 6000)}
                    disabled={saving || resetting}
                    onChange={(value) => setLatencyDraft(value)}
                  />
                </Col>
                <Col>
                  <InputNumber
                    min={0}
                    max={30000}
                    step={500}
                    addonAfter="ms"
                    value={latencyDraft}
                    disabled={saving || resetting}
                    style={{ width: 130 }}
                    onChange={(value) => setLatencyDraft(typeof value === 'number' ? value : 0)}
                  />
                </Col>
              </Row>

              <Space style={{ marginTop: 12 }} wrap>
                <Button
                  type="primary"
                  size="small"
                  loading={saving}
                  disabled={resetting}
                  onClick={() => handleApplyLatency(latencyDraft)}
                >
                  应用延迟
                </Button>
                <Button
                  size="small"
                  disabled={saving || resetting}
                  onClick={() => handleApplyLatency(0)}
                >
                  设为 0ms
                </Button>
                <Button
                  size="small"
                  disabled={saving || resetting}
                  onClick={() => handleApplyLatency(4000)}
                >
                  设为 4000ms
                </Button>
              </Space>
            </div>
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Card
            title="靶场结算页实时预览（iframe）"
            extra={
              <Space>
                <Button
                  size="small"
                  icon={<ExportOutlined />}
                  href={openapiUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  查看实时 OpenAPI
                </Button>
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  onClick={() => setIframeNonce((prev) => prev + 1)}
                >
                  刷新预览
                </Button>
              </Space>
            }
          >
            <Space size={8} wrap style={{ marginBottom: 12 }}>
              <Tag
                color={
                  domInfo.buttonId === 'submit-order'
                    ? 'green'
                    : domInfo.buttonId
                      ? 'orange'
                      : 'default'
                }
                style={{ margin: 0 }}
              >
                当前按钮 ID：{domInfo.buttonId ? `#${domInfo.buttonId}` : '检测中...'}
              </Tag>
              <Tag color={domInfo.couponName ? 'blue' : 'default'} style={{ margin: 0 }}>
                优惠券字段：{domInfo.couponName ?? '检测中...'}
              </Tag>
              <Tag
                color={faults.contract_v2 ? 'orange' : 'green'}
                style={{ margin: 0 }}
              >
                契约版本：{faults.contract_v2 ? 'v2.0' : 'v1.0'}
              </Tag>
            </Space>

            <iframe
              ref={iframeRef}
              key={iframeNonce}
              src={checkoutUrl}
              title="靶场结算页实时预览"
              onLoad={inspectIframeDom}
              style={{
                width: '100%',
                height: 540,
                border: '1px solid #f0f0f0',
                borderRadius: 8,
                background: '#f5f6f3',
              }}
            />
          </Card>
        </Col>
      </Row>
    </PageShell>
  );
}
