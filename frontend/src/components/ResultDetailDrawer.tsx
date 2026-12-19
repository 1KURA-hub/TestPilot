import {
  Alert,
  Collapse,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Skeleton,
  Space,
  Tag,
  Timeline,
  Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';

type ResultDetail = ApiSchemas['ResultDetail'];
type Trace = ApiSchemas['Trace'];
type ResultStep = ResultDetail['steps'][number];

export interface ResultDetailDrawerProps {
  runId: number | null;
  resultId: number | null;
  open: boolean;
  onClose: () => void;
}

const STATUS_COLOR: Record<ResultDetail['status'], string> = {
  passed: 'success',
  failed: 'error',
  healed: 'cyan',
  error: 'volcano',
  skipped: 'default',
};

function formatJsonBlock(value: unknown): string {
  if (value === undefined) {
    return '—';
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getStepLabel(step: ResultStep): string {
  if (step.kind === 'http') {
    return `${step.name} · ${step.request.method} ${step.request.path}`;
  }
  if ('intent' in step && step.intent) {
    return `${step.kind} · ${step.intent}`;
  }
  if ('url' in step && step.url) {
    return `${step.kind} · ${step.url}`;
  }
  return step.kind;
}

function getTraceRequestMeta(trace: Trace): {
  method: string;
  target: string;
  headers: unknown;
  body: unknown;
} {
  const req = trace.req as Record<string, unknown>;
  const method = typeof req.method === 'string' ? req.method : 'HTTP';
  const target =
    typeof req.url === 'string'
      ? req.url
      : typeof req.path === 'string'
        ? req.path
        : '—';
  const headers = req.headers ?? {};
  const body = 'body' in req ? req.body : req.json;
  return { method, target, headers, body };
}

function getTraceResponseMeta(trace: Trace): {
  status: number | null;
  headers: unknown;
  body: unknown;
  truncated: boolean;
} | null {
  if (!trace.resp) {
    return null;
  }
  const resp = trace.resp as Record<string, unknown>;
  return {
    status: typeof resp.status === 'number' ? resp.status : null,
    headers: resp.headers ?? {},
    body: resp.body,
    truncated: resp.truncated === true,
  };
}

const codeBlockStyle = {
  background: '#0f172a',
  color: '#e2e8f0',
  borderRadius: 6,
  padding: '10px 12px',
  fontSize: 12,
  lineHeight: 1.55,
  overflowX: 'auto' as const,
  maxHeight: 280,
  margin: '6px 0 0',
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

export function ResultDetailDrawer({
  runId,
  resultId,
  open,
  onClose,
}: ResultDetailDrawerProps) {
  const [detail, setDetail] = useState<ResultDetail | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || runId === null || resultId === null) {
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setDetail(null);

    void (async () => {
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/runs/{id}/results/{rid}',
          {
            params: { path: { id: runId, rid: resultId } },
          },
        );
        if (!cancelled && response.ok && data) {
          setDetail(data);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, runId, resultId]);

  const defaultActiveTraceKeys = useMemo(() => {
    if (!detail || detail.http_trace.length === 0) {
      return [];
    }
    if (detail.failed_step !== null) {
      return [String(detail.failed_step)];
    }
    if (detail.http_trace.length <= 3) {
      return [String(detail.http_trace[0].step)];
    }
    return [];
  }, [detail]);

  const traceByStep = useMemo(() => {
    const map = new Map<number, Trace>();
    if (!detail) {
      return map;
    }
    for (const item of detail.http_trace) {
      map.set(item.step, item);
    }
    return map;
  }, [detail]);

  const title = detail
    ? `结果详情 · ${detail.title}`
    : resultId !== null
      ? `结果详情 · #${resultId}`
      : '结果详情';

  return (
    <Drawer
      title={title}
      width={780}
      open={open}
      onClose={onClose}
      destroyOnClose={false}
    >
      {loading ? (
        <Skeleton active paragraph={{ rows: 10 }} />
      ) : !detail ? (
        <Empty description="暂无可展示的结果详情" />
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="用例">
              {detail.title}（#{detail.case_id} · v{detail.case_version}）
            </Descriptions.Item>
            <Descriptions.Item label="状态">
              <Tag color={STATUS_COLOR[detail.status]} style={{ margin: 0 }}>
                {detail.status}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="类型 / 分类">
              <Space size={6}>
                <Tag color="blue" style={{ margin: 0 }}>
                  {detail.case_type.toUpperCase()}
                </Tag>
                <Tag style={{ margin: 0 }}>{detail.category}</Tag>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="数据行">
              {detail.data_row ? (
                <Typography.Text code>{detail.data_row}</Typography.Text>
              ) : (
                '--'
              )}
            </Descriptions.Item>
            <Descriptions.Item label="耗时">{detail.duration_ms} ms</Descriptions.Item>
            <Descriptions.Item label="错误类型">
              {detail.error_type ? (
                <Tag color="error" style={{ margin: 0 }}>
                  {detail.error_type}
                </Tag>
              ) : (
                '--'
              )}
            </Descriptions.Item>
            <Descriptions.Item label="失败指纹" span={2}>
              {detail.fingerprint ? (
                <Typography.Text code>{detail.fingerprint}</Typography.Text>
              ) : (
                '--'
              )}
            </Descriptions.Item>
          </Descriptions>

          {detail.error_message || detail.stack ? (
            <div>
              <Alert
                type="error"
                showIcon
                message={detail.error_type ?? '执行失败'}
                description={detail.error_message ?? '请查看下方堆栈与 HTTP Trace'}
              />
              {detail.stack ? (
                <div style={{ marginTop: 10 }}>
                  <Typography.Text strong>异常堆栈</Typography.Text>
                  <pre style={codeBlockStyle}>{detail.stack}</pre>
                </div>
              ) : null}
            </div>
          ) : null}

          <div>
            <Divider orientation="left" plain style={{ marginTop: 4 }}>
              步骤时间线（共 {detail.steps.length} 步）
            </Divider>
            <Timeline
              items={detail.steps.map((step, index) => {
                const stepNum = index + 1;
                const trace = traceByStep.get(stepNum);
                const isFailed = detail.failed_step === stepNum;
                const isUpstreamFailed = trace?.error_type === 'upstream_failed';
                const respMeta = trace ? getTraceResponseMeta(trace) : null;

                let color: 'red' | 'orange' | 'green' | 'gray' = 'gray';
                let badgeText = '未执行';
                if (isFailed) {
                  color = 'red';
                  badgeText = '失败步骤';
                } else if (isUpstreamFailed) {
                  color = 'orange';
                  badgeText = '上游失败跳过';
                } else if (trace) {
                  color = 'green';
                  badgeText = '通过';
                }

                return {
                  color,
                  children: (
                    <Space size={6} wrap>
                      <Typography.Text strong>Step #{stepNum}</Typography.Text>
                      <Typography.Text>{getStepLabel(step)}</Typography.Text>
                      <Tag
                        color={
                          isFailed
                            ? 'error'
                            : isUpstreamFailed
                              ? 'warning'
                              : trace
                                ? 'success'
                                : 'default'
                        }
                        style={{ margin: 0 }}
                      >
                        {badgeText}
                      </Tag>
                      {trace?.error_type ? (
                        <Tag color="volcano" style={{ margin: 0 }}>
                          {trace.error_type}
                        </Tag>
                      ) : null}
                      {respMeta?.status !== null && respMeta?.status !== undefined ? (
                        <Tag color="geekblue" style={{ margin: 0 }}>
                          HTTP {respMeta.status}
                        </Tag>
                      ) : null}
                      {trace ? (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {trace.elapsed_ms} ms
                        </Typography.Text>
                      ) : null}
                    </Space>
                  ),
                };
              })}
            />
          </div>

          <div>
            <Divider orientation="left" plain style={{ marginTop: 4 }}>
              HTTP Trace（{detail.http_trace.length}）
            </Divider>
            {detail.http_trace.length === 0 ? (
              <Empty description="暂无 HTTP Trace 记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Collapse
                key={`${detail.id}-${defaultActiveTraceKeys.join(',')}`}
                defaultActiveKey={defaultActiveTraceKeys}
                items={detail.http_trace.map((trace) => {
                  const reqMeta = getTraceRequestMeta(trace);
                  const respMeta = getTraceResponseMeta(trace);
                  const isFailedStep = detail.failed_step === trace.step;

                  return {
                    key: String(trace.step),
                    label: (
                      <Space size={8} wrap>
                        <Typography.Text strong>Step #{trace.step}</Typography.Text>
                        <Tag color="blue" style={{ margin: 0 }}>
                          {reqMeta.method}
                        </Tag>
                        <Typography.Text
                          code
                          style={{
                            maxWidth: 320,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            display: 'inline-block',
                            verticalAlign: 'bottom',
                          }}
                        >
                          {reqMeta.target}
                        </Typography.Text>
                        <Tag
                          color={
                            respMeta?.status === undefined || respMeta?.status === null
                              ? 'default'
                              : respMeta.status >= 500
                                ? 'error'
                                : respMeta.status >= 400
                                  ? 'warning'
                                  : 'success'
                          }
                          style={{ margin: 0 }}
                        >
                          {respMeta?.status ?? '无响应'}
                        </Tag>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {trace.elapsed_ms} ms
                        </Typography.Text>
                        {isFailedStep || trace.error_type ? (
                          <Tag color="error" style={{ margin: 0 }}>
                            {trace.error_type ?? 'failed'}
                          </Tag>
                        ) : null}
                        {respMeta?.truncated ? (
                          <Tag color="warning" style={{ margin: 0 }}>
                            响应体已截断 (&gt;8KB)
                          </Tag>
                        ) : null}
                      </Space>
                    ),
                    children: (
                      <Space direction="vertical" size={12} style={{ width: '100%' }}>
                        <div>
                          <Typography.Text strong>请求（Request）</Typography.Text>
                          <div style={{ marginTop: 4, fontSize: 12 }}>
                            <Typography.Text code>{reqMeta.method}</Typography.Text>{' '}
                            <Typography.Text code>{reqMeta.target}</Typography.Text>
                          </div>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12, display: 'block', marginTop: 8 }}
                          >
                            Headers
                          </Typography.Text>
                          <pre style={codeBlockStyle}>
                            {formatJsonBlock(reqMeta.headers)}
                          </pre>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12, display: 'block', marginTop: 8 }}
                          >
                            Body
                          </Typography.Text>
                          <pre style={codeBlockStyle}>
                            {formatJsonBlock(reqMeta.body)}
                          </pre>
                        </div>

                        <div>
                          <Typography.Text strong>响应（Response）</Typography.Text>
                          {respMeta ? (
                            <>
                              {respMeta.truncated ? (
                                <Alert
                                  type="warning"
                                  showIcon
                                  style={{ marginTop: 6 }}
                                  message="响应体超过 8KB，服务端已截断保存"
                                />
                              ) : null}
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12, display: 'block', marginTop: 8 }}
                              >
                                Headers
                              </Typography.Text>
                              <pre style={codeBlockStyle}>
                                {formatJsonBlock(respMeta.headers)}
                              </pre>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12, display: 'block', marginTop: 8 }}
                              >
                                Body
                              </Typography.Text>
                              <pre style={codeBlockStyle}>
                                {formatJsonBlock(respMeta.body)}
                              </pre>
                            </>
                          ) : (
                            <Alert
                              type="info"
                              showIcon
                              style={{ marginTop: 6 }}
                              message="无 HTTP 响应"
                              description="可能由连接失败、超时、SSRF 白名单拦截或上游变量缺失导致。"
                            />
                          )}
                        </div>
                      </Space>
                    ),
                  };
                })}
              />
            )}
          </div>

          <div>
            <Divider orientation="left" plain style={{ marginTop: 4 }}>
              制品与快照
            </Divider>
            {detail.artifacts.screenshot || detail.artifacts.dom_snapshot ? (
              <Space wrap>
                {detail.artifacts.screenshot ? (
                  <a
                    href={detail.artifacts.screenshot}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看失败截图
                  </a>
                ) : null}
                {detail.artifacts.dom_snapshot ? (
                  <a
                    href={detail.artifacts.dom_snapshot}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看 DOM 快照
                  </a>
                ) : null}
              </Space>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                当前结果无截图或 DOM 快照（UI 截图灯箱将于 D4/D6 接入）。
              </Typography.Text>
            )}
          </div>
        </Space>
      )}
    </Drawer>
  );
}
