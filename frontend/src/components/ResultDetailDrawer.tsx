import {
  ExclamationCircleOutlined,
  ExportOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Image,
  Skeleton,
  Space,
  Timeline,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import {
  FORMAT_META,
  getFailurePhaseMeta,
} from './buildGroups/buildGroupUtils';
import { PrivateAttachmentItem } from './buildGroups/PrivateAttachmentItem';
import { StudioIcon } from './StudioIcon';
import { safeGithubUrl, SymbolDetailDrawer } from './SymbolDetailDrawer';

type ResultDetail = ApiSchemas['ResultDetail'];
type Trace = ApiSchemas['Trace'];
type ResultStep = NonNullable<ResultDetail['steps']>[number];

export interface ResultDetailDrawerProps {
  runId: number | null;
  resultId: number | null;
  ciFiles?: Record<string, string>;
  open: boolean;
  onClose: () => void;
}

const STATUS_PILL: Record<ResultDetail['status'], string> = {
  passed: 'pill-pass',
  failed: 'pill-fail',
  healed: 'pill-heal',
  error: 'pill-fail',
  skipped: 'pill-info',
};

const STATUS_LABEL: Record<ResultDetail['status'], string> = {
  passed: '通过',
  failed: '失败',
  healed: '已自愈',
  error: '出错',
  skipped: '跳过',
};

const CATEGORY_LABEL: Record<NonNullable<ResultDetail['category']>, string> = {
  positive: '正常流程',
  boundary: '边界测试',
  negative: '异常场景',
  auth: '权限校验',
};

const TRIAGE_LABEL: Record<NonNullable<ResultDetail['triage']>['category'], string> = {
  passed: '首次通过',
  skipped: '跳过',
  unknown: '待排查',
  flaky: '重试通过',
  code_bug: '代码缺陷',
  env_timeout: '环境超时',
  script_outdated: '脚本过时',
  unexpected: '非预期失败',
};

interface ExternalStep {
  name?: string;
  status?: string;
  error?: string;
  depth?: number;
  duration?: number;
  attachments?: string[];
}

interface ExternalAttempt {
  name?: string;
  full_name?: string;
  status?: string;
  duration?: number;
  error?: string;
  parameters?: string[];
  network?: {
    statuses?: number[];
    slow?: boolean;
    failed?: boolean;
    target_present?: boolean;
  } | null;
  attachments?: string[];
  steps?: ExternalStep[];
  befores?: ExternalStep[];
  afters?: ExternalStep[];
}

interface ExternalGitTest {
  test_id?: string | null;
  sid?: string;
  repository_id?: number;
  source_url?: string;
}

interface ExternalMetaShape {
  title?: string;
  file?: string;
  line?: number;
  project?: string;
  expected?: string;
  format?: string;
  root?: string;
  full_name?: string;
  failure_phase?: string | null;
  git_test?: ExternalGitTest | null;
  attempts?: ExternalAttempt[];
}

function matchArtifactId(
  fileName: string,
  ciFiles?: Record<string, string>,
): string | null {
  if (!ciFiles) return null;
  const normalized = fileName.trim();
  const base = normalized.split('/').pop() ?? normalized;
  for (const [artifactId, storedPath] of Object.entries(ciFiles)) {
    if (storedPath === normalized || storedPath.split('/').pop() === base) {
      return artifactId;
    }
  }
  return null;
}

function attemptPillClass(status?: string): string {
  if (status === 'passed') return 'pill-pass';
  if (status === 'skipped') return 'pill-info';
  if (status === 'broken' || status === 'unknown' || status === 'interrupted') {
    return 'pill-heal';
  }
  return 'pill-fail';
}

function renderExternalAttachments(
  attachments: string[] | undefined,
  runId: number | null,
  ciFiles?: Record<string, string>,
) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
      {attachments.map((att, idx) => {
        const artifactId = matchArtifactId(att, ciFiles);
        if (artifactId && runId !== null) {
          return (
            <PrivateAttachmentItem
              key={`${att}-${idx}`}
              runId={runId}
              artifactId={artifactId}
              fileName={att}
              compact
            />
          );
        }
        return (
          <div key={`${att}-${idx}`} style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            附件：<span className="font-mono">{att}</span>
          </div>
        );
      })}
    </div>
  );
}

function renderHookSteps(
  label: string,
  steps: ExternalStep[] | undefined,
  runId: number | null,
  ciFiles: Record<string, string> | undefined,
  highlightFailure: boolean,
) {
  if (!steps || steps.length === 0) return null;
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
        {label}（{steps.length}）
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {steps.map((step, sIdx) => {
          const isBad = step.status !== 'passed' && step.status !== 'skipped';
          const indent = Math.min(Math.max(step.depth ?? 0, 0), 8) * 14;
          return (
            <div
              key={sIdx}
              style={{
                marginLeft: indent,
                padding: '6px 8px',
                borderRadius: 6,
                border: `1px solid ${highlightFailure && isBad ? 'var(--fail-border)' : 'var(--border-subtle)'}`,
                background: highlightFailure && isBad ? 'var(--fail-bg)' : 'var(--bg-inset)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <Space size={6} wrap>
                <span className={attemptPillClass(step.status)} style={{ fontSize: 10.5 }}>
                  {step.status ?? 'unknown'}
                </span>
                <span
                  className="font-mono"
                  style={{ fontSize: 12, color: 'var(--text-primary)', wordBreak: 'break-word' }}
                >
                  {step.name || '未命名步骤'}
                </span>
                {step.duration !== undefined ? (
                  <span
                    className="font-mono tabular-nums"
                    style={{ fontSize: 11, color: 'var(--text-muted)' }}
                  >
                    {step.duration} ms
                  </span>
                ) : null}
              </Space>
              {step.error ? (
                <pre className="aitp-code-block" style={{ margin: 0, fontSize: 11.5 }}>
                  {step.error}
                </pre>
              ) : null}
              {renderExternalAttachments(step.attachments, runId, ciFiles)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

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

export function ResultDetailDrawer({
  runId,
  resultId,
  ciFiles,
  open,
  onClose,
}: ResultDetailDrawerProps) {
  const { projectEpoch } = useSession();
  const [detail, setDetail] = useState<ResultDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [symbolDrawerOpen, setSymbolDrawerOpen] = useState(false);

  useEffect(() => {
    setSymbolDrawerOpen(false);
    setDetail(null);
  }, [projectEpoch]);

  useEffect(() => {
    if (!open || runId === null || resultId === null) {
      setSymbolDrawerOpen(false);
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setSymbolDrawerOpen(false);

    void (async () => {
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/runs/{id}/results/{rid}',
          {
            params: { path: { id: runId, rid: resultId } },
            signal: controller.signal,
          },
        );
        if (!cancelled && !controller.signal.aborted && response.ok && data) {
          setDetail(data);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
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

  const externalMeta = (detail?.external_meta ?? null) as ExternalMetaShape | null;
  const isExternalCase = Boolean(detail && detail.case_id === null);
  const failurePhaseMeta = getFailurePhaseMeta(
    externalMeta?.failure_phase ?? detail?.error_type,
  );
  const gitTest = externalMeta?.git_test ?? null;
  const gitSourceUrl = safeGithubUrl(gitTest?.source_url);
  const canOpenSymbolDrawer = Boolean(
    gitTest && typeof gitTest.repository_id === 'number' && typeof gitTest.sid === 'string',
  );
  const formatLabel =
    externalMeta?.format && (externalMeta.format === 'allure' || externalMeta.format === 'playwright-json')
      ? FORMAT_META[externalMeta.format].label
      : externalMeta?.format || null;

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
              {isExternalCase ? (
                <span>
                  {detail.title}（<span className="pill-info">外部 CI 用例</span>
                  {detail.test_key ? (
                    <Tooltip title={detail.test_key}>
                      <span className="font-mono" style={{ marginLeft: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {detail.test_key.slice(0, 14)}…
                      </span>
                    </Tooltip>
                  ) : null}
                  ）
                </span>
              ) : (
                <>
                  {detail.title}（
                  <span className="font-mono tabular-nums">
                    #{detail.case_id}
                    {detail.case_version !== null ? ` · v${detail.case_version}` : ''}
                  </span>
                  ）
                </>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="状态">
              <Space size={6} wrap>
                <span className={STATUS_PILL[detail.status]}>
                  {detail.status === 'passed' && detail.retry_count > 0
                    ? '重试通过'
                    : (STATUS_LABEL[detail.status] ?? detail.status)}
                </span>
                {detail.quarantined ? <span className="pill-heal">已隔离</span> : null}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="类型 / 分类">
              <Space size={6}>
                <span className="pill-indigo">
                  {detail.case_type === 'api'
                    ? '接口'
                    : detail.case_type === 'ui'
                      ? '页面'
                      : '外部 CI'}
                </span>
                <span className="pill-info">
                  {detail.category
                    ? (CATEGORY_LABEL[detail.category] ?? detail.category)
                    : '未分类'}
                </span>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="数据行">
              {detail.data_row ? (
                <Typography.Text code>{detail.data_row}</Typography.Text>
              ) : (
                '--'
              )}
            </Descriptions.Item>
            <Descriptions.Item label="分诊 / 自动修复">
              {detail.triage ? (
                <Space size={6} wrap>
                  <span
                    className={
                      detail.triage.category === 'passed'
                        ? 'pill-pass'
                        : detail.triage.category === 'flaky' ||
                            detail.triage.category === 'script_outdated'
                          ? 'pill-heal'
                          : detail.triage.category === 'skipped'
                            ? 'pill-info'
                            : 'pill-fail'
                    }
                  >
                    {TRIAGE_LABEL[detail.triage.category] ?? detail.triage.category}
                  </span>
                  <span className="pill-info">
                    {detail.triage.repairable ? '可自动修复' : '不可自动修复'}
                  </span>
                </Space>
              ) : (
                '--'
              )}
            </Descriptions.Item>
            <Descriptions.Item label="重试次数 / 隔离">
              <Space size={6} wrap>
                <span className="font-mono tabular-nums">
                  {detail.retry_count > 0
                    ? `重试 ${detail.retry_count} 次${detail.status === 'passed' ? '（非首次通过）' : ''}`
                    : '0（首次执行）'}
                </span>
                {detail.quarantined ? <span className="pill-heal">隔离观察中</span> : null}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="耗时">
              <span className="font-mono tabular-nums">{detail.duration_ms} ms</span>
            </Descriptions.Item>
            <Descriptions.Item label="错误类型">
              {detail.error_type ? (
                <span className="pill-fail font-mono">{detail.error_type}</span>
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

          {isExternalCase ? (
            <Alert
              type="info"
              showIcon
              message="外部 CI 测试结果"
              description="该结果由 CI 流水线上报，不关联平台 DSL 用例；平台用例编辑、版本回写等操作已禁用。"
            />
          ) : null}

          {externalMeta?.failure_phase === 'teardown' ? (
            <Alert
              type="error"
              showIcon
              message="Fixture 后置清理（Teardown）失败"
              description="即使测试用例主体重试通过，清理阶段异常仍会阻断构建门禁，防止脏数据污染后续执行。"
            />
          ) : null}

          {isExternalCase ? (
            <div
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 8,
                padding: 12,
                background: 'var(--bg-inset)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <Space size={8} wrap>
                  <span className={canOpenSymbolDrawer ? 'pill-pass' : 'pill-heal'}>
                    {canOpenSymbolDrawer ? '已定位到 Git 测试用例' : '未映射到 Git 用例'}
                  </span>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    {canOpenSymbolDrawer
                      ? '由同仓、同根、同提交的唯一快照匹配关联。'
                      : '保留外部原始名称与错误信息，不影响证据查看。'}
                  </span>
                </Space>
                {canOpenSymbolDrawer && gitTest ? (
                  <Space size={8} wrap>
                    {gitSourceUrl ? (
                      <a
                        href={gitSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          fontSize: 12,
                          color: 'var(--accent-indigo-text)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        查看固定版本源码
                        <StudioIcon name="share" size={12} />
                      </a>
                    ) : null}
                    <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
                      <button
                        type="button"
                        className="btn mini"
                        onClick={() => setSymbolDrawerOpen(true)}
                      >
                        查看符号详情
                      </button>
                    </div>
                  </Space>
                ) : null}
              </div>
              {canOpenSymbolDrawer && gitTest ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {gitTest.test_id ? (
                    <Tooltip title={gitTest.test_id}>
                      <span className="font-mono">test_id: {gitTest.test_id.slice(0, 12)}</span>
                    </Tooltip>
                  ) : null}
                  {gitTest.sid ? (
                    <Tooltip title={gitTest.sid}>
                      <span className="font-mono">sid: {gitTest.sid.slice(0, 16)}</span>
                    </Tooltip>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {externalMeta ? (
            <div>
              <Divider orientation="left" plain style={{ marginTop: 4 }}>
                外部测试元信息与重试记录
              </Divider>
              <Descriptions size="small" column={2} bordered style={{ marginBottom: 10 }}>
                {formatLabel || externalMeta.root ? (
                  <Descriptions.Item label="来源格式 / 测试根" span={2}>
                    <Space size={6} wrap>
                      {formatLabel ? <span className="pill-indigo">{formatLabel}</span> : null}
                      {externalMeta.root ? (
                        <Typography.Text code>{externalMeta.root}</Typography.Text>
                      ) : null}
                      {failurePhaseMeta ? (
                        <Tooltip title={failurePhaseMeta.desc}>
                          <span className={failurePhaseMeta.cls}>{failurePhaseMeta.label}</span>
                        </Tooltip>
                      ) : null}
                    </Space>
                  </Descriptions.Item>
                ) : null}
                {externalMeta.full_name ? (
                  <Descriptions.Item label="完整限定名（full_name）" span={2}>
                    <span className="font-mono" style={{ wordBreak: 'break-all' }}>
                      {externalMeta.full_name}
                    </span>
                  </Descriptions.Item>
                ) : null}
                <Descriptions.Item label="源码位置">
                  <span className="font-mono">
                    {externalMeta.file ?? externalMeta.full_name ?? '--'}
                    {externalMeta.line !== undefined ? `:${externalMeta.line}` : ''}
                  </span>
                </Descriptions.Item>
                <Descriptions.Item label="Project / 期望">
                  <span className="font-mono">
                    {externalMeta.project || 'default'} / {externalMeta.expected || 'passed'}
                  </span>
                </Descriptions.Item>
              </Descriptions>
              {externalMeta.attempts && externalMeta.attempts.length > 0 ? (
                <Timeline
                  items={externalMeta.attempts.map((att, idx) => {
                    const isPass = att.status === 'passed';
                    const dotColor = isPass
                      ? 'var(--pass-fg)'
                      : att.status === 'skipped'
                        ? 'var(--text-muted)'
                        : att.status === 'broken' || att.status === 'unknown' || att.status === 'interrupted'
                          ? 'var(--heal-fg)'
                          : 'var(--fail-fg)';
                    return {
                      color: dotColor,
                      children: (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <Space size={8} wrap>
                            <Typography.Text strong className="font-mono">
                              Attempt #{idx + 1}
                            </Typography.Text>
                            <span className={attemptPillClass(att.status)}>
                              {att.status ?? 'unknown'}
                            </span>
                            {att.duration !== undefined ? (
                              <span
                                className="font-mono tabular-nums"
                                style={{ fontSize: 12, color: 'var(--text-muted)' }}
                              >
                                {att.duration} ms
                              </span>
                            ) : null}
                            {att.network ? (
                              <span className="pill-info font-mono">
                                HTTP [{(att.network.statuses ?? []).join(', ') || '—'}]
                                {att.network.slow ? ' · 慢请求' : ''}
                                {att.network.failed ? ' · 网络失败' : ''}
                                {att.network.target_present !== undefined
                                  ? att.network.target_present
                                    ? ' · 目标存在'
                                    : ' · 目标缺失'
                                  : ''}
                              </span>
                            ) : null}
                          </Space>
                          {att.parameters && att.parameters.length > 0 ? (
                            <Space size={4} wrap>
                              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>参数：</span>
                              {att.parameters.map((param, pIdx) => (
                                <span key={pIdx} className="pill-info font-mono" style={{ fontSize: 11 }}>
                                  {param}
                                </span>
                              ))}
                            </Space>
                          ) : null}
                          {att.error ? (
                            <pre className="aitp-code-block" style={{ margin: 0 }}>{att.error}</pre>
                          ) : null}
                          {renderHookSteps('Fixture 前置（Befores）', att.befores, runId, ciFiles, true)}
                          {renderHookSteps('测试步骤（Steps）', att.steps, runId, ciFiles, false)}
                          {renderHookSteps('Fixture 后置清理（Afters）', att.afters, runId, ciFiles, true)}
                          {renderExternalAttachments(att.attachments, runId, ciFiles)}
                        </div>
                      ),
                    };
                  })}
                />
              ) : null}
            </div>
          ) : null}

          {detail.error_message || detail.stack ? (
            <div>
              <div className="aitp-alert-error">
                <div className="aitp-alert-error-title">
                  <ExclamationCircleOutlined />
                  <span>{detail.error_type ?? '执行失败'}</span>
                </div>
                <div className="aitp-alert-error-desc">
                  {detail.error_message ?? '请查看下方堆栈与 HTTP Trace'}
                </div>
              </div>
              {detail.stack ? (
                <div style={{ marginTop: 12 }}>
                  <Typography.Text strong style={{ color: 'var(--text-primary)' }}>
                    异常堆栈
                  </Typography.Text>
                  <pre className="aitp-code-block">{detail.stack}</pre>
                </div>
              ) : null}
            </div>
          ) : null}

          <div>
            <Divider orientation="left" plain style={{ marginTop: 4 }}>
              {detail.steps === null
                ? '步骤时间线'
                : `步骤时间线（共 ${detail.steps.length} 步）`}
            </Divider>
            {detail.steps === null ? (
              <Typography.Text style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                外部 CI 测试无平台 DSL 步骤，请查看上方重试记录与失败信息。
              </Typography.Text>
            ) : (
            <Timeline
              items={detail.steps.map((step, index) => {
                const stepNum = index + 1;
                const trace = traceByStep.get(stepNum);
                const isFailed = detail.failed_step === stepNum;
                const isUpstreamFailed = trace?.error_type === 'upstream_failed';
                const respMeta = trace ? getTraceResponseMeta(trace) : null;

                let dotColor = 'var(--text-muted)';
                let badgeClass = 'pill-info';
                let badgeText = '未执行';
                if (isFailed) {
                  dotColor = 'var(--fail-fg)';
                  badgeClass = 'pill-fail';
                  badgeText = '失败步骤';
                } else if (isUpstreamFailed) {
                  dotColor = 'var(--heal-fg)';
                  badgeClass = 'pill-heal';
                  badgeText = '上游失败跳过';
                } else if (
                  trace ||
                  (detail.case_type === 'ui' &&
                    ((detail.failed_step !== null && stepNum < detail.failed_step) ||
                      detail.status === 'passed' ||
                      detail.status === 'healed'))
                ) {
                  dotColor = 'var(--pass-fg)';
                  badgeClass = 'pill-pass';
                  badgeText = '通过';
                }

                return {
                  color: dotColor,
                  children: (
                    <Space size={6} wrap>
                      <Typography.Text strong className="font-mono tabular-nums">
                        Step #{stepNum}
                      </Typography.Text>
                      <Typography.Text style={{ color: 'var(--text-primary)' }}>
                        {getStepLabel(step)}
                      </Typography.Text>
                      <span className={badgeClass}>{badgeText}</span>
                      {trace?.error_type ? (
                        <span className="pill-fail font-mono">{trace.error_type}</span>
                      ) : null}
                      {respMeta?.status !== null && respMeta?.status !== undefined ? (
                        <span
                          className={`${
                            respMeta.status >= 500
                              ? 'pill-fail'
                              : respMeta.status >= 400
                                ? 'pill-heal'
                                : 'pill-indigo'
                          } font-mono tabular-nums`}
                        >
                          HTTP {respMeta.status}
                        </span>
                      ) : null}
                      {trace ? (
                        <span
                          className="font-mono tabular-nums"
                          style={{ fontSize: 12, color: 'var(--text-muted)' }}
                        >
                          {trace.elapsed_ms} ms
                        </span>
                      ) : null}
                    </Space>
                  ),
                };
              })}
            />
            )}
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
                        <Typography.Text strong className="font-mono tabular-nums">
                          Step #{trace.step}
                        </Typography.Text>
                        <span className="pill-indigo font-mono">{reqMeta.method}</span>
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
                        <span
                          className={`${
                            respMeta?.status === undefined || respMeta?.status === null
                              ? 'pill-info'
                              : respMeta.status >= 500
                                ? 'pill-fail'
                                : respMeta.status >= 400
                                  ? 'pill-heal'
                                  : 'pill-pass'
                          } font-mono tabular-nums`}
                        >
                          {respMeta?.status ?? '无响应'}
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ fontSize: 12, color: 'var(--text-muted)' }}
                        >
                          {trace.elapsed_ms} ms
                        </span>
                        {isFailedStep || trace.error_type ? (
                          <span className="pill-fail font-mono">
                            {trace.error_type ?? 'failed'}
                          </span>
                        ) : null}
                        {respMeta?.truncated ? (
                          <span className="pill-heal">响应体已截断 (&gt;8KB)</span>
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
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-secondary)',
                              marginTop: 8,
                            }}
                          >
                            Headers
                          </div>
                          <pre className="aitp-code-block">
                            {formatJsonBlock(reqMeta.headers)}
                          </pre>
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-secondary)',
                              marginTop: 8,
                            }}
                          >
                            Body
                          </div>
                          <pre className="aitp-code-block">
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
                              <div
                                style={{
                                  fontSize: 12,
                                  color: 'var(--text-secondary)',
                                  marginTop: 8,
                                }}
                              >
                                Headers
                              </div>
                              <pre className="aitp-code-block">
                                {formatJsonBlock(respMeta.headers)}
                              </pre>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: 'var(--text-secondary)',
                                  marginTop: 8,
                                }}
                              >
                                Body
                              </div>
                              <pre className="aitp-code-block">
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
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {detail.artifacts.screenshot ? (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginBottom: 8,
                      }}
                    >
                      <Typography.Text strong style={{ fontSize: 12.5 }}>
                        UI 失败截图（点击可放大）
                      </Typography.Text>
                      <Button
                        size="small"
                        type="link"
                        icon={<ExportOutlined />}
                        href={detail.artifacts.screenshot}
                        target="_blank"
                        rel="noreferrer"
                      >
                        新窗口打开
                      </Button>
                    </div>
                    <div className="aitp-artifact-preview">
                      <Image
                        src={detail.artifacts.screenshot}
                        alt={`用例 #${detail.case_id} 失败截图`}
                        style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 6 }}
                        preview={{ mask: '点击放大查看截图' }}
                      />
                    </div>
                  </div>
                ) : null}
                {detail.artifacts.dom_snapshot ? (
                  <Button
                    size="small"
                    icon={<ExportOutlined />}
                    href={detail.artifacts.dom_snapshot}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看 DOM 快照
                  </Button>
                ) : null}
              </Space>
            ) : (
              <Typography.Text style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                当前结果无页面截图或 DOM 快照。
              </Typography.Text>
            )}
          </div>
        </Space>
      )}
      <SymbolDetailDrawer
        repoId={canOpenSymbolDrawer && gitTest?.repository_id !== undefined ? gitTest.repository_id : null}
        sid={canOpenSymbolDrawer && gitTest?.sid ? gitTest.sid : null}
        open={symbolDrawerOpen}
        onClose={() => setSymbolDrawerOpen(false)}
      />
    </Drawer>
  );
}
