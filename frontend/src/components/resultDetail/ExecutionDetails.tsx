import { Alert, Collapse, Space, Timeline, Typography } from 'antd';
import { ATTEMPT_STATUS_TERMS, ERROR_TYPE_TERMS, translateTerm } from '../../i18n/terms';
import { PrivateAttachmentItem } from '../buildGroups/PrivateAttachmentItem';
import { StatusBadge, TechDetails, type StatusKind } from '../ui';
import {
  formatDuration,
  getExternalMeta,
  getStepLabel,
  matchArtifact,
  type ExternalStep,
  type ResultDetail,
  type Trace,
} from './resultDetailUtils';

function toStatusKind(status: string | undefined): StatusKind {
  if (status === 'passed') return 'passed';
  if (status === 'skipped') return 'skipped';
  if (!status || status === 'unknown') return 'neutral';
  return 'failed';
}

function Attachments({
  names,
  attemptIndex,
  runId,
  ciFiles,
}: {
  names: string[] | undefined;
  attemptIndex: number;
  runId: number;
  ciFiles?: Record<string, string>;
}) {
  if (!names || names.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {names.map((name, index) => {
        const match = matchArtifact(name, attemptIndex, ciFiles);
        return match.kind === 'found' ? (
          <PrivateAttachmentItem
            key={`${name}-${index}`}
            runId={runId}
            artifactId={match.artifactId}
            fileName={name}
            compact
          />
        ) : (
          <div key={`${name}-${index}`} className="rd-muted">
            附件：<span className="font-mono">{name}</span>
            {match.kind === 'ambiguous'
              ? '（无法确定归属，请在测试报告的「私有附件」中按路径核对）'
              : ''}
          </div>
        );
      })}
    </div>
  );
}

function HookSteps({
  label,
  steps,
  attemptIndex,
  runId,
  ciFiles,
  highlightFailure,
}: {
  label: string;
  steps: ExternalStep[] | undefined;
  attemptIndex: number;
  runId: number;
  ciFiles?: Record<string, string>;
  highlightFailure: boolean;
}) {
  if (!steps || steps.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="rd-muted">
        {label}（{steps.length}）
      </div>
      {steps.map((step, index) => {
        const isBad = step.status !== 'passed' && step.status !== 'skipped';
        return (
          <div
            key={index}
            className={highlightFailure && isBad ? 'rd-step rd-step--bad' : 'rd-step'}
            style={{ marginLeft: Math.min(Math.max(step.depth ?? 0, 0), 8) * 14 }}
          >
            <div className="rd-row">
              <StatusBadge
                compact
                status={toStatusKind(step.status)}
                label={translateTerm(ATTEMPT_STATUS_TERMS, step.status, '未知')}
              />
              <span className="rd-code">{step.name || '未命名步骤'}</span>
              {step.duration !== undefined ? (
                <span className="rd-muted tabular-nums">{formatDuration(step.duration)}</span>
              ) : null}
            </div>
            {step.error ? <pre className="rd-code">{step.error}</pre> : null}
            <Attachments
              names={step.attachments}
              attemptIndex={attemptIndex}
              runId={runId}
              ciFiles={ciFiles}
            />
          </div>
        );
      })}
    </div>
  );
}

function AttemptList({
  detail,
  runId,
  ciFiles,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
}) {
  const attempts = getExternalMeta(detail)?.attempts ?? [];
  if (attempts.length === 0) return null;
  return (
    <Timeline
      items={attempts.map((attempt, index) => {
        const network = attempt.network;
        const networkText = network
          ? [
              network.statuses && network.statuses.length > 0
                ? `HTTP ${network.statuses.join('、')}`
                : null,
              network.slow ? '存在慢请求' : null,
              network.failed ? '存在网络失败' : null,
              network.target_present === undefined
                ? null
                : network.target_present
                  ? '目标元素存在'
                  : '目标元素缺失',
            ]
              .filter(Boolean)
              .join(' · ')
          : '';
        return {
          color:
            attempt.status === 'passed'
              ? 'var(--status-pass)'
              : attempt.status === 'skipped' || !attempt.status || attempt.status === 'unknown'
                ? 'var(--status-skipped)'
                : 'var(--status-fail)',
          children: (
            <div className="rd-attempt">
              <div className="rd-row">
                <b style={{ color: 'var(--text-primary)' }}>第 {index + 1} 次执行</b>
                <StatusBadge
                  compact
                  status={toStatusKind(attempt.status)}
                  label={translateTerm(ATTEMPT_STATUS_TERMS, attempt.status, '未知')}
                />
                {attempt.duration !== undefined ? (
                  <span className="rd-muted tabular-nums">{formatDuration(attempt.duration)}</span>
                ) : null}
                {networkText ? <span className="rd-muted">{networkText}</span> : null}
              </div>
              {attempt.parameters && attempt.parameters.length > 0 ? (
                <div className="rd-row">
                  <span className="rd-muted">参数：</span>
                  {attempt.parameters.map((param, paramIndex) => (
                    <span key={paramIndex} className="rd-code">
                      {param}
                    </span>
                  ))}
                </div>
              ) : null}
              {attempt.error ? (
                <pre className="aitp-code-block" style={{ margin: 0 }}>
                  {attempt.error}
                </pre>
              ) : null}
              <HookSteps
                label="前置准备（Befores）"
                steps={attempt.befores}
                attemptIndex={index}
                runId={runId}
                ciFiles={ciFiles}
                highlightFailure
              />
              <HookSteps
                label="测试步骤（Steps）"
                steps={attempt.steps}
                attemptIndex={index}
                runId={runId}
                ciFiles={ciFiles}
                highlightFailure={false}
              />
              <HookSteps
                label="后置清理（Afters）"
                steps={attempt.afters}
                attemptIndex={index}
                runId={runId}
                ciFiles={ciFiles}
                highlightFailure
              />
              <Attachments
                names={attempt.attachments}
                attemptIndex={index}
                runId={runId}
                ciFiles={ciFiles}
              />
            </div>
          ),
        };
      })}
    />
  );
}

function getResponseStatus(trace: Trace | undefined): number | null {
  const status = (trace?.resp as Record<string, unknown> | null | undefined)?.status;
  return typeof status === 'number' ? status : null;
}

function StepTimeline({ detail }: { detail: ResultDetail }) {
  const steps = detail.steps;
  if (!steps || steps.length === 0) return null;
  const uiFinished = detail.status === 'passed' || detail.status === 'healed';
  return (
    <Timeline
      items={steps.map((step, index) => {
        const stepNum = index + 1;
        const trace = detail.http_trace.find((item) => item.step === stepNum);
        const httpStatus = getResponseStatus(trace);
        let status: StatusKind = 'neutral';
        let label = '未执行';
        if (detail.failed_step === stepNum) {
          status = 'failed';
          label = '失败';
        } else if (trace?.error_type === 'upstream_failed') {
          status = 'skipped';
          label = '前置步骤失败，未执行';
        } else if (
          trace ||
          (detail.case_type === 'ui' &&
            (uiFinished || (detail.failed_step !== null && stepNum < detail.failed_step)))
        ) {
          status = 'passed';
          label = '通过';
        }
        return {
          color:
            status === 'failed'
              ? 'var(--status-fail)'
              : status === 'passed'
                ? 'var(--status-pass)'
                : 'var(--status-skipped)',
          children: (
            <div className="rd-row">
              <b style={{ color: 'var(--text-primary)' }}>第 {stepNum} 步</b>
              <span style={{ color: 'var(--text-primary)', wordBreak: 'break-word' }}>
                {getStepLabel(step)}
              </span>
              <StatusBadge compact status={status} label={label} />
              {trace?.error_type && trace.error_type !== 'upstream_failed' ? (
                <span className="rd-muted">
                  {translateTerm(ERROR_TYPE_TERMS, trace.error_type, '执行失败')}
                </span>
              ) : null}
              {httpStatus !== null ? <span className="rd-muted">HTTP {httpStatus}</span> : null}
              {trace ? (
                <span className="rd-muted tabular-nums">{formatDuration(trace.elapsed_ms)}</span>
              ) : null}
            </div>
          ),
        };
      })}
    />
  );
}

function formatJsonBlock(value: unknown): string {
  if (value === undefined) return '—';
  if (value === null) return 'null';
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

function TraceBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <div className="rd-muted">{label}</div>
      <pre className="aitp-code-block">{formatJsonBlock(value)}</pre>
    </div>
  );
}

function HttpTraceList({ detail }: { detail: ResultDetail }) {
  if (detail.http_trace.length === 0) return null;
  const defaultKeys =
    detail.failed_step !== null
      ? [String(detail.failed_step)]
      : detail.http_trace.length <= 3
        ? [String(detail.http_trace[0].step)]
        : [];
  return (
    <div className="rd-section">
      <h4 className="rd-section-title" style={{ fontSize: 13 }}>
        请求与响应（{detail.http_trace.length}）
      </h4>
      <Collapse
        key={detail.id}
        size="small"
        defaultActiveKey={defaultKeys}
        items={detail.http_trace.map((trace) => {
          const req = trace.req as Record<string, unknown>;
          const resp = trace.resp as Record<string, unknown> | null;
          const method = typeof req.method === 'string' ? req.method : 'HTTP';
          const target =
            typeof req.url === 'string' ? req.url : typeof req.path === 'string' ? req.path : '—';
          const status = getResponseStatus(trace);
          return {
            key: String(trace.step),
            label: (
              <Space size={8} wrap>
                <b>第 {trace.step} 步</b>
                <span className="rd-code">
                  {method} {target}
                </span>
                <span className="rd-muted">{status !== null ? `HTTP ${status}` : '无响应'}</span>
                <span className="rd-muted tabular-nums">{formatDuration(trace.elapsed_ms)}</span>
              </Space>
            ),
            children: (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <div>
                  <Typography.Text strong>请求</Typography.Text>
                  <TraceBlock label="Headers" value={req.headers ?? {}} />
                  <TraceBlock label="Body" value={'body' in req ? req.body : req.json} />
                </div>
                <div>
                  <Typography.Text strong>响应</Typography.Text>
                  {resp ? (
                    <>
                      {resp.truncated === true ? (
                        <Alert
                          type="warning"
                          showIcon
                          style={{ marginTop: 6 }}
                          message="响应体超过 8KB，服务端已截断保存"
                        />
                      ) : null}
                      <TraceBlock label="Headers" value={resp.headers ?? {}} />
                      <TraceBlock label="Body" value={resp.body} />
                    </>
                  ) : (
                    <p className="rd-note" style={{ fontSize: 13 }}>
                      没有收到响应，可能由连接失败、超时、目标地址不在白名单或前置变量缺失导致。
                    </p>
                  )}
                </div>
              </Space>
            ),
          };
        })}
      />
    </div>
  );
}

/** L2「执行详情」：重试记录、步骤与请求响应；没有任何记录时不渲染。 */
export function ExecutionDetails({
  detail,
  runId,
  ciFiles,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
}) {
  const attemptCount = getExternalMeta(detail)?.attempts?.length ?? 0;
  const stepCount = detail.steps?.length ?? 0;
  if (attemptCount === 0 && stepCount === 0 && detail.http_trace.length === 0) return null;
  const summary = [
    attemptCount > 0 ? `${attemptCount} 次执行` : null,
    stepCount > 0 ? `${stepCount} 个步骤` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <TechDetails key={detail.id} title="执行详情" summary={summary} defaultOpen={false}>
      <AttemptList detail={detail} runId={runId} ciFiles={ciFiles} />
      <StepTimeline detail={detail} />
      <HttpTraceList detail={detail} />
    </TechDetails>
  );
}
