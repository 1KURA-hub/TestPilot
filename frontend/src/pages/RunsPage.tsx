import {
  ClearOutlined,
  FileDoneOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  VerticalAlignBottomOutlined,
} from '@ant-design/icons';
import {
  App as AntdApp,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Empty,
  List,
  Row,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { PageShell } from '../components/PageShell';
import { ResultDetailDrawer } from '../components/ResultDetailDrawer';
import { useSession } from '../contexts/SessionContext';
import {
  useRunEvents,
  type RunEventItem,
  type RunStreamStatus,
} from '../hooks/useRunEvents';

type Case = ApiSchemas['Case'];
type Run = ApiSchemas['Run'];
type Result = ApiSchemas['Result'];
type ResultStatus = Result['status'];

const STREAM_STATUS_META: Record<
  RunStreamStatus,
  { color: 'default' | 'processing' | 'success' | 'error'; text: string }
> = {
  idle: { color: 'default', text: '未连接' },
  connecting: { color: 'processing', text: '连接中' },
  live: { color: 'processing', text: '实时接收' },
  finished: { color: 'success', text: '已结束' },
  disconnected: { color: 'error', text: '已断开' },
};

const RUN_STATUS_COLOR: Record<Run['status'], string> = {
  queued: 'default',
  running: 'processing',
  passed: 'success',
  failed: 'error',
  error: 'volcano',
};

const RESULT_STATUS_COLOR: Record<ResultStatus, string> = {
  passed: 'success',
  failed: 'error',
  healed: 'cyan',
  error: 'volcano',
  skipped: 'default',
};

const RESULT_STATUS_OPTIONS: Array<{ value: ResultStatus; label: string }> = [
  { value: 'passed', label: 'passed' },
  { value: 'failed', label: 'failed' },
  { value: 'healed', label: 'healed' },
  { value: 'error', label: 'error' },
  { value: 'skipped', label: 'skipped' },
];

function formatTimeMs(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return '--:--:--.---';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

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

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) {
    return '--';
  }
  if (ms < 1000) {
    return `${ms} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

function eventLineColor(item: RunEventItem): string {
  if (
    item.data.level === 'error' ||
    item.data.status === 'failed' ||
    item.data.status === 'error'
  ) {
    return '#ff7875';
  }
  if (item.data.level === 'warn' || item.event === 'heal_attempt') {
    return '#ffc53d';
  }
  if (
    item.event === 'heal_result' ||
    (item.event === 'case_finished' && item.data.status === 'passed') ||
    (item.event === 'run_finished' && item.data.status === 'passed')
  ) {
    return '#73d13d';
  }
  if (
    item.event === 'run_started' ||
    item.event === 'case_started' ||
    item.event === 'analysis_ready'
  ) {
    return '#69c0ff';
  }
  return '#d9e2ec';
}

function activeFaultNames(faults: ApiSchemas['Faults']): string[] {
  const names: string[] = [];
  if (faults.order_500) names.push('order_500');
  if (faults.boundary_bug) names.push('boundary_bug');
  if (faults.contract_v2) names.push('contract_v2');
  if (faults.ui_v2) names.push('ui_v2');
  if (faults.latency_ms && faults.latency_ms > 0) {
    names.push(`latency_ms: ${faults.latency_ms}ms`);
  }
  return names;
}

export function RunsPage() {
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const {
    session,
    loading: sessionLoading,
    creating,
    createGuestSession,
    refreshSession,
  } = useSession();

  const [cases, setCases] = useState<Case[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [selectedCaseIds, setSelectedCaseIds] = useState<number[]>([]);
  const [activeRunId, setActiveRunId] = useState<number | null>(null);
  const [resultStatusFilter, setResultStatusFilter] = useState<ResultStatus | undefined>(
    undefined,
  );
  const [selectedResultId, setSelectedResultId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [loadingCases, setLoadingCases] = useState(false);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [loadingResults, setLoadingResults] = useState(false);
  const [starting, setStarting] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  const initialCaseSelectDoneRef = useRef(false);
  const initialRunSelectDoneRef = useRef(false);
  const resultsSeqRef = useRef(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  const pid = session?.project_id ?? null;

  const runnableCaseIds = useMemo(
    () =>
      cases
        .filter((item) => item.status === 'active' && item.case_type === 'api')
        .map((item) => item.id),
    [cases],
  );

  const loadCases = useCallback(async (projectId: number) => {
    setLoadingCases(true);
    try {
      const { data, response } = await apiClient.GET(
        '/api/v1/projects/{pid}/cases',
        { params: { path: { pid: projectId } } },
      );
      if (response.ok && data) {
        setCases(data);
        if (!initialCaseSelectDoneRef.current) {
          initialCaseSelectDoneRef.current = true;
          const activeApiIds = data
            .filter((item) => item.status === 'active' && item.case_type === 'api')
            .map((item) => item.id);
          setSelectedCaseIds(activeApiIds);
        }
      }
    } finally {
      setLoadingCases(false);
    }
  }, []);

  const loadRuns = useCallback(async (projectId: number) => {
    setLoadingRuns(true);
    try {
      const { data, response } = await apiClient.GET(
        '/api/v1/projects/{pid}/runs',
        { params: { path: { pid: projectId } } },
      );
      if (response.ok && data) {
        setRuns(data);
        if (!initialRunSelectDoneRef.current && data.length > 0) {
          initialRunSelectDoneRef.current = true;
          setActiveRunId((prev) => (prev === null ? data[0].id : prev));
        }
      }
    } finally {
      setLoadingRuns(false);
    }
  }, []);

  const loadResults = useCallback(
    async (runId: number, statusFilter?: ResultStatus) => {
      const seq = ++resultsSeqRef.current;
      setLoadingResults(true);
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/runs/{id}/results',
          {
            params: {
              path: { id: runId },
              query: statusFilter ? { status: statusFilter } : undefined,
            },
          },
        );
        if (seq === resultsSeqRef.current && response.ok && data) {
          setResults(data);
        }
      } finally {
        if (seq === resultsSeqRef.current) {
          setLoadingResults(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (pid === null) {
      return;
    }
    initialCaseSelectDoneRef.current = false;
    initialRunSelectDoneRef.current = false;
    setActiveRunId(null);
    setResults([]);
    setSelectedResultId(null);
    setDrawerOpen(false);
    void loadCases(pid);
    void loadRuns(pid);
  }, [pid, loadCases, loadRuns]);

  useEffect(() => {
    if (activeRunId === null) {
      setResults([]);
      return;
    }
    void loadResults(activeRunId, resultStatusFilter);
  }, [activeRunId, resultStatusFilter, loadResults]);

  const handleStreamEvent = useCallback(
    (item: RunEventItem) => {
      if (item.event === 'case_finished' && activeRunId !== null) {
        void loadResults(activeRunId, resultStatusFilter);
      }
    },
    [activeRunId, resultStatusFilter, loadResults],
  );

  const handleStreamFinished = useCallback(() => {
    if (pid !== null) {
      void loadRuns(pid);
    }
    if (activeRunId !== null) {
      void loadResults(activeRunId, resultStatusFilter);
    }
    void refreshSession();
  }, [pid, activeRunId, resultStatusFilter, loadRuns, loadResults, refreshSession]);

  const { events, status, lastEventId, reconnectAttempt, clearEvents, reconnect } =
    useRunEvents(activeRunId, {
      onEvent: handleStreamEvent,
      onFinished: handleStreamFinished,
    });

  useEffect(() => {
    if (!autoScroll || !logContainerRef.current) {
      return;
    }
    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [events, autoScroll]);

  const handleSelectRun = (runId: number) => {
    setActiveRunId(runId);
    setDrawerOpen(false);
    setSelectedResultId(null);
  };

  const handleOpenResult = (record: Result) => {
    setSelectedResultId(record.id);
    setDrawerOpen(true);
  };

  const handleStartRun = async () => {
    if (pid === null || selectedCaseIds.length === 0) {
      return;
    }
    setStarting(true);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/projects/{pid}/runs',
        {
          params: { path: { pid } },
          body: {
            case_ids: selectedCaseIds,
            options: {
              heal_enabled: false,
              use_datasets: false,
            },
          },
        },
      );
      if (response.ok && data) {
        initialRunSelectDoneRef.current = true;
        handleSelectRun(data.run_id);
        void loadRuns(pid);
        void refreshSession();
        void message.success(`已提交运行 #${data.run_id}`);
      }
    } finally {
      setStarting(false);
    }
  };

  const resultColumns: ColumnsType<Result> = useMemo(
    () => [
      {
        title: '用例标题',
        dataIndex: 'title',
        key: 'title',
        render: (text: string, record) => (
          <Space size={6} wrap>
            <Typography.Text strong>{text}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              #{record.case_id}
            </Typography.Text>
          </Space>
        ),
      },
      {
        title: '类型',
        dataIndex: 'case_type',
        key: 'case_type',
        width: 80,
        render: (value: Result['case_type']) => (
          <Tag color="blue" style={{ margin: 0 }}>
            {value.toUpperCase()}
          </Tag>
        ),
      },
      {
        title: '分类',
        dataIndex: 'category',
        key: 'category',
        width: 96,
        render: (value: Result['category']) => <Tag style={{ margin: 0 }}>{value}</Tag>,
      },
      {
        title: '数据行',
        dataIndex: 'data_row',
        key: 'data_row',
        width: 120,
        render: (value: string | null) =>
          value ? <Typography.Text code>{value}</Typography.Text> : '--',
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 96,
        render: (value: ResultStatus) => (
          <Tag color={RESULT_STATUS_COLOR[value]} style={{ margin: 0 }}>
            {value}
          </Tag>
        ),
      },
      {
        title: '耗时',
        dataIndex: 'duration_ms',
        key: 'duration_ms',
        width: 96,
        render: (value: number) => `${value} ms`,
      },
      {
        title: '错误类型',
        dataIndex: 'error_type',
        key: 'error_type',
        width: 140,
        render: (value: string | null) =>
          value ? (
            <Tag color="volcano" style={{ margin: 0 }}>
              {value}
            </Tag>
          ) : (
            '--'
          ),
      },
      {
        title: '错误摘要',
        dataIndex: 'error_message',
        key: 'error_message',
        ellipsis: { showTitle: false },
        render: (value: string | null) =>
          value ? (
            <Tooltip title={value} placement="topLeft">
              <Typography.Text type="danger">{value}</Typography.Text>
            </Tooltip>
          ) : (
            '--'
          ),
      },
      {
        title: '操作',
        key: 'action',
        width: 96,
        render: (_, record) => (
          <Button
            type="link"
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              handleOpenResult(record);
            }}
          >
            查看详情
          </Button>
        ),
      },
    ],
    [],
  );

  if (sessionLoading) {
    return (
      <PageShell
        title="执行中心"
        milestone="D3 结果明细 · HTTP Trace 抽屉"
        description="基于 ARQ 任务队列与 Redis Streams SSE（支持 Last-Event-ID 断线续传）的实时测试执行监控中心。"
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
        title="执行中心"
        milestone="D3 结果明细 · HTTP Trace 抽屉"
        description="基于 ARQ 任务队列与 Redis Streams SSE（支持 Last-Event-ID 断线续传）的实时测试执行监控中心。"
      >
        <Card>
          <Empty
            description="请先创建体验沙箱以加载模板用例并发起实时执行。"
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

  const streamMeta = STREAM_STATUS_META[status];

  return (
    <PageShell
      title="执行中心"
      milestone="D3 结果明细 · HTTP Trace 抽屉"
      description="勾选项目用例发起真实异步执行，通过原生 EventSource 接收实时日志，并联动查看结果明细与 HTTP Trace 详情抽屉。"
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Card
          title={`用例选择与发起执行（已选 ${selectedCaseIds.length} / ${runnableCaseIds.length}）`}
          extra={
            <Space wrap>
              <Button
                size="small"
                disabled={runnableCaseIds.length === 0}
                onClick={() => setSelectedCaseIds(runnableCaseIds)}
              >
                全选可用用例
              </Button>
              <Button
                size="small"
                disabled={selectedCaseIds.length === 0}
                onClick={() => setSelectedCaseIds([])}
              >
                清空勾选
              </Button>
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                loading={starting}
                disabled={selectedCaseIds.length === 0}
                onClick={() => void handleStartRun()}
              >
                立即运行
              </Button>
            </Space>
          }
        >
          {loadingCases ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : cases.length === 0 ? (
            <Empty description="当前项目暂无可用用例" />
          ) : (
            <Checkbox.Group
              value={selectedCaseIds}
              onChange={(values) => setSelectedCaseIds(values as number[])}
              style={{ width: '100%' }}
            >
              <Row gutter={[12, 12]}>
                {cases.map((item) => {
                  const runnable = item.status === 'active' && item.case_type === 'api';
                  const cardContent = (
                    <div
                      style={{
                        border: '1px solid #f0f0f0',
                        borderRadius: 8,
                        padding: '10px 12px',
                        background: runnable ? '#fff' : '#fafafa',
                        height: '100%',
                      }}
                    >
                      <Checkbox value={item.id} disabled={!runnable}>
                        <Space size={6} wrap>
                          <Typography.Text strong={runnable}>{item.title}</Typography.Text>
                          <Tag color="blue" style={{ margin: 0 }}>
                            {item.case_type.toUpperCase()}
                          </Tag>
                          <Tag style={{ margin: 0 }}>{item.category}</Tag>
                          <Tag color="gold" style={{ margin: 0 }}>
                            P{item.priority}
                          </Tag>
                        </Space>
                      </Checkbox>
                      <div style={{ marginTop: 6, paddingLeft: 24 }}>
                        <Space size={4} wrap>
                          {item.endpoint_refs.map((ref) => (
                            <Typography.Text
                              key={ref}
                              code
                              style={{ fontSize: 11 }}
                            >
                              {ref}
                            </Typography.Text>
                          ))}
                        </Space>
                      </div>
                    </div>
                  );

                  return (
                    <Col key={item.id} xs={24} md={12}>
                      {runnable ? (
                        cardContent
                      ) : (
                        <Tooltip title="D2–D3 仅支持运行 active API 用例">
                          {cardContent}
                        </Tooltip>
                      )}
                    </Col>
                  );
                })}
              </Row>
            </Checkbox.Group>
          )}
        </Card>

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Card
              title={
                <Space size={10} wrap>
                  <span>
                    实时执行日志{activeRunId !== null ? ` · Run #${activeRunId}` : ''}
                  </span>
                  <Badge
                    status={streamMeta.color}
                    text={
                      status === 'disconnected' && reconnectAttempt > 0
                        ? `${streamMeta.text}（重连 ${reconnectAttempt}/5）`
                        : streamMeta.text
                    }
                  />
                  {lastEventId ? (
                    <Tag style={{ margin: 0, fontFamily: 'monospace', fontSize: 11 }}>
                      Last-Event-ID: {lastEventId}
                    </Tag>
                  ) : null}
                </Space>
              }
              extra={
                <Space size={6} wrap>
                  <Button
                    size="small"
                    icon={
                      autoScroll ? <PauseCircleOutlined /> : <VerticalAlignBottomOutlined />
                    }
                    onClick={() => setAutoScroll((prev) => !prev)}
                  >
                    {autoScroll ? '暂停滚动' : '自动滚底'}
                  </Button>
                  <Button
                    size="small"
                    icon={<ClearOutlined />}
                    disabled={events.length === 0}
                    onClick={clearEvents}
                  >
                    清空
                  </Button>
                  {status === 'disconnected' && activeRunId !== null ? (
                    <Button
                      size="small"
                      type="primary"
                      icon={<ReloadOutlined />}
                      onClick={reconnect}
                    >
                      重连
                    </Button>
                  ) : null}
                </Space>
              }
            >
              <div
                ref={logContainerRef}
                style={{
                  height: 440,
                  overflowY: 'auto',
                  background: '#111827',
                  color: '#d9e2ec',
                  borderRadius: 8,
                  padding: '12px 14px',
                  fontFamily:
                    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: 12,
                  lineHeight: 1.65,
                }}
              >
                {activeRunId === null ? (
                  <div style={{ color: '#9aa5b1', paddingTop: 170, textAlign: 'center' }}>
                    勾选上方用例点击「立即运行」，或点击右侧历史运行记录查看事件流
                  </div>
                ) : events.length === 0 ? (
                  <div style={{ color: '#9aa5b1', paddingTop: 170, textAlign: 'center' }}>
                    {status === 'connecting' ? '正在建立 SSE 事件流...' : '暂无日志事件'}
                  </div>
                ) : (
                  events.map((item) => (
                    <div
                      key={item.key}
                      style={{
                        color: eventLineColor(item),
                        wordBreak: 'break-word',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      <span style={{ color: '#64748b', marginRight: 8 }}>
                        {formatTimeMs(item.data.ts)}
                      </span>
                      <span
                        style={{
                          color: '#93c5fd',
                          marginRight: 8,
                          display: 'inline-block',
                          minWidth: 108,
                        }}
                      >
                        [{item.event}]
                      </span>
                      {item.data.case_id != null ? (
                        <span style={{ color: '#94a3b8', marginRight: 6 }}>
                          #case-{item.data.case_id}
                        </span>
                      ) : null}
                      {item.data.step != null ? (
                        <span style={{ color: '#94a3b8', marginRight: 6 }}>
                          step:{item.data.step}
                        </span>
                      ) : null}
                      <span>{item.data.msg}</span>
                      {item.data.duration_ms !== undefined ? (
                        <span style={{ color: '#64748b', marginLeft: 6 }}>
                          ({item.data.duration_ms}ms)
                        </span>
                      ) : null}
                      {item.event === 'run_finished' && item.data.stats ? (
                        <span style={{ color: '#a5b4fc', marginLeft: 8 }}>
                          passed={item.data.stats.passed}/{item.data.stats.total} failed=
                          {item.data.stats.failed} duration={item.data.stats.duration_ms}ms
                        </span>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </Card>
          </Col>

          <Col xs={24} lg={10}>
            <Card
              title={`运行历史（${runs.length}）`}
              extra={
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={loadingRuns}
                  onClick={() => void loadRuns(session.project_id)}
                >
                  刷新
                </Button>
              }
            >
              <List
                loading={loadingRuns}
                dataSource={runs}
                locale={{ emptyText: '暂无运行记录' }}
                style={{ maxHeight: 440, overflowY: 'auto' }}
                renderItem={(run) => {
                  const selected = activeRunId === run.id;
                  const faults = activeFaultNames(run.env_snapshot.faults);
                  return (
                    <List.Item
                      onClick={() => handleSelectRun(run.id)}
                      style={{
                        cursor: 'pointer',
                        padding: '10px 12px',
                        marginBottom: 8,
                        borderRadius: 8,
                        border: selected ? '1px solid #1677ff' : '1px solid #f0f0f0',
                        background: selected ? '#f0f7ff' : '#fff',
                      }}
                      actions={[
                        <Button
                          key="report"
                          type="link"
                          size="small"
                          icon={<FileDoneOutlined />}
                          onClick={(event) => {
                            event.stopPropagation();
                            navigate(`/runs/${run.id}/report`);
                          }}
                        >
                          报告
                        </Button>,
                      ]}
                    >
                      <List.Item.Meta
                        title={
                          <Space size={6} wrap>
                            <Typography.Text strong>Run #{run.id}</Typography.Text>
                            <Tag
                              color={RUN_STATUS_COLOR[run.status]}
                              style={{ margin: 0 }}
                            >
                              {run.status}
                            </Tag>
                            <Tag style={{ margin: 0 }}>{run.trigger}</Tag>
                            <Tag color="geekblue" style={{ margin: 0 }}>
                              v{run.env_snapshot.spec_version}
                            </Tag>
                          </Space>
                        }
                        description={
                          <Space direction="vertical" size={4} style={{ width: '100%' }}>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {run.stats
                                ? `通过 ${run.stats.passed} / 失败 ${run.stats.failed} / 自愈 ${run.stats.healed} / 总计 ${run.stats.total} · ${formatDuration(run.stats.duration_ms)}`
                                : `用例数 ${run.case_ids.length} · 等待或执行中 · 耗时 ${formatDuration(run.duration_ms)}`}
                            </Typography.Text>
                            <Space size={4} wrap>
                              {faults.length > 0 ? (
                                faults.map((fault) => (
                                  <Tag key={fault} color="orange" style={{ margin: 0 }}>
                                    {fault}
                                  </Tag>
                                ))
                              ) : (
                                <Tag color="green" style={{ margin: 0 }}>
                                  基线无故障
                                </Tag>
                              )}
                            </Space>
                            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                              {formatDateTime(run.created_at)}
                            </Typography.Text>
                          </Space>
                        }
                      />
                    </List.Item>
                  );
                }}
              />
            </Card>
          </Col>
        </Row>

        <Card
          title={`结果明细${activeRunId !== null ? ` · Run #${activeRunId}` : ''}`}
          extra={
            <Space size={8} wrap>
              <Select<ResultStatus>
                allowClear
                placeholder="按状态筛选"
                style={{ width: 140 }}
                value={resultStatusFilter}
                options={RESULT_STATUS_OPTIONS}
                onChange={(value) => setResultStatusFilter(value)}
              />
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={loadingResults}
                disabled={activeRunId === null}
                onClick={() => {
                  if (activeRunId !== null) {
                    void loadResults(activeRunId, resultStatusFilter);
                  }
                }}
              >
                刷新明细
              </Button>
            </Space>
          }
        >
          {activeRunId === null ? (
            <Empty description="请先发起运行或从上方历史列表中选择一次运行" />
          ) : (
            <Table<Result>
              rowKey="id"
              size="small"
              loading={loadingResults}
              columns={resultColumns}
              dataSource={results}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              scroll={{ x: 960 }}
              locale={{ emptyText: '当前筛选条件下暂无结果明细' }}
              onRow={(record) => ({
                onClick: () => handleOpenResult(record),
                style: { cursor: 'pointer' },
              })}
            />
          )}
        </Card>
      </Space>

      <ResultDetailDrawer
        runId={activeRunId}
        resultId={selectedResultId}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </PageShell>
  );
}
