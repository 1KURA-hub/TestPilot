import { Alert, Switch, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { StudioIcon } from '../StudioIcon';
import {
  analyzeEvidence,
  ATTEMPT_STATUS_META,
  extractScenarioApiError,
  FAILURE_KIND_LABEL,
  formatDateTime,
  formatShortHash,
  formatShortSha,
  getPipelineStageStates,
  getPrivateScreenshotLinkState,
  INTERRUPTION_LABEL,
  isAbortError,
  isCheckPassed,
  isCounterexamplePassed,
  isPlaywrightDiff,
  isPlaywrightNativeIntent,
  isPytestDiffSummary,
  isPytestNativeIntent,
  mapUiResultToScenarioStep,
  RESIDUE_META,
  safeGithubUrl,
  SELECTION_LABEL,
  UI_BLOCKER_META,
  UI_FAILURE_STEP_META,
  type GenerationCheck,
  type GenerationDetail,
} from './generationUtils';
import { PublicationSection } from './PublicationSection';
import { PUBLICATION_STATUS_META } from './publicationUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface GenerationViewProps {
  detail: GenerationDetail;
  repoName?: string;
  refreshing: boolean;
  embedded?: boolean;
  onRefresh: () => void;
  onUpdated: (detail: GenerationDetail) => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
  onNavigateScenario?: (scenarioId: number) => void;
}

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 12,
  padding: 16,
  display: 'grid',
  gap: 12,
};

const insetStyle: React.CSSProperties = {
  background: 'var(--bg-inset)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 10,
  padding: '10px 12px',
};

function CheckMetricsRow({
  label,
  check,
  expected,
  mode = 'pass',
}: {
  label: string;
  check: GenerationCheck | null | undefined;
  expected: number;
  mode?: 'pass' | 'counterexample' | 'collection';
}) {
  if (!check) {
    return (
      <div
        style={{
          ...insetStyle,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <span className="sm bold">{label}</span>
        <span className="pill tiny">未上报</span>
      </div>
    );
  }

  const ok =
    mode === 'counterexample'
      ? isCounterexamplePassed(check, expected)
      : mode === 'collection'
        ? check.collected === expected &&
          expected > 0 &&
          check.passed === 0 &&
          check.skipped === 0 &&
          check.retries === 0 &&
          check.exit_code === 0 &&
          check.failure === null
        : isCheckPassed(check, expected);

  const badgeLabel =
    mode === 'counterexample'
      ? ok
        ? '已检出断言失败'
        : '反例异常'
      : mode === 'collection'
        ? ok
          ? '收集正常'
          : check.collected === 0
            ? '收集为零'
            : '收集异常'
        : ok
          ? '通过'
          : check.failure
            ? FAILURE_KIND_LABEL[check.failure]
            : '未通过';

  return (
    <div
      style={{
        ...insetStyle,
        borderColor: ok ? 'var(--pass-border)' : 'var(--fail-border)',
        background: ok ? 'var(--bg-inset)' : 'var(--fail-bg)',
        display: 'grid',
        gap: 6,
      }}
    >
      <div className="between wrap" style={{ gap: 8 }}>
        <span className="sm bold">{label}</span>
        <span className={ok ? 'pill ok tiny' : 'pill bad tiny'}>{badgeLabel}</span>
      </div>
      <div className="row wrap gap12 tiny font-mono" style={{ color: 'var(--text-secondary)' }}>
        <span>
          exit: <b style={{ color: 'var(--text-primary)' }}>{check.exit_code}</b>
        </span>
        <span>
          collected:{' '}
          <b
            style={{
              color: check.collected === expected ? 'var(--text-primary)' : 'var(--fail-fg)',
            }}
          >
            {check.collected}
          </b>
          /{expected}
        </span>
        <span>
          passed: <b style={{ color: 'var(--text-primary)' }}>{check.passed}</b>
        </span>
        <span>
          skipped:{' '}
          <b style={{ color: check.skipped > 0 ? 'var(--fail-fg)' : 'var(--text-primary)' }}>
            {check.skipped}
          </b>
        </span>
        <span>
          retries:{' '}
          <b style={{ color: check.retries > 0 ? 'var(--fail-fg)' : 'var(--text-primary)' }}>
            {check.retries}
          </b>
        </span>
        {check.failure ? (
          <span style={{ color: 'var(--fail-fg)' }}>failure: {check.failure}</span>
        ) : null}
      </div>
    </div>
  );
}

export function GenerationView({
  detail,
  repoName,
  refreshing,
  embedded = false,
  onRefresh,
  onUpdated,
  onInspectSymbol,
  onNavigateScenario,
}: GenerationViewProps) {
  const navigate = useNavigate();
  const attempts = detail.attempts;
  const latestAttempt = attempts[attempts.length - 1] ?? null;

  const [selectedAttemptNum, setSelectedAttemptNum] = useState<number>(
    latestAttempt?.number ?? 1,
  );
  const [autoPoll, setAutoPoll] = useState<boolean>(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<{ conflict: boolean; message: string } | null>(
    null,
  );

  const retryAbortRef = useRef<AbortController | null>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  // Keep selected attempt aligned when switching generation ID or when a new attempt appears
  useEffect(() => {
    setRetryError(null);
    setSelectedAttemptNum(latestAttempt?.number ?? 1);
  }, [detail.id, latestAttempt?.number]);

  const latestMeta = latestAttempt ? ATTEMPT_STATUS_META[latestAttempt.status] : null;
  const pubMeta = detail.publication ? PUBLICATION_STATUS_META[detail.publication.status] : null;
  const canAutoPoll = Boolean((latestMeta?.active || pubMeta?.active) && !detail.stale);

  useEffect(() => {
    if (!autoPoll || !canAutoPoll) return undefined;
    const timer = window.setInterval(() => {
      onRefreshRef.current();
    }, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [autoPoll, canAutoPoll, detail.id]);

  useEffect(() => {
    if (!canAutoPoll && autoPoll) {
      setAutoPoll(false);
    }
  }, [canAutoPoll, autoPoll]);

  useEffect(
    () => () => {
      retryAbortRef.current?.abort();
    },
    [],
  );

  const activeAttempt = useMemo(
    () =>
      attempts.find((a) => a.number === selectedAttemptNum) ??
      latestAttempt,
    [attempts, selectedAttemptNum, latestAttempt],
  );

  const activeMeta = activeAttempt ? ATTEMPT_STATUS_META[activeAttempt.status] : null;
  const evidence = activeAttempt?.evidence ?? null;

  const analysis = useMemo(
    () => (activeAttempt ? analyzeEvidence(detail, activeAttempt) : null),
    [detail, activeAttempt],
  );

  const stages = useMemo(
    () => (activeAttempt ? getPipelineStageStates(detail, activeAttempt) : []),
    [detail, activeAttempt],
  );

  const symbolNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of detail.approval.evidence.symbols) {
      map.set(s.sid, s.name);
    }
    return map;
  }, [detail.approval.evidence.symbols]);

  const approvedNative = detail.approval.evidence.native;
  const approvedPytestIntent = isPytestNativeIntent(approvedNative?.intent)
    ? approvedNative.intent
    : null;
  const approvedPlaywrightIntent = isPlaywrightNativeIntent(approvedNative?.intent)
    ? approvedNative.intent
    : null;
  const pytestDiff = isPytestDiffSummary(evidence?.diff) ? evidence.diff : null;
  const playwrightDiff = isPlaywrightDiff(evidence?.diff) ? evidence.diff : null;
  const isPlaywright =
    detail.request.framework === 'playwright' ||
    Boolean(approvedPlaywrightIntent) ||
    Boolean(playwrightDiff) ||
    Boolean(evidence?.ui && evidence.ui.length > 0) ||
    Boolean(evidence?.ui_blocker);
  const safeReportUrl = safeGithubUrl(activeAttempt?.report_url);

  const canRetry = Boolean(detail.retryable && !detail.stale && latestAttempt);

  const retryDisabledReason = detail.stale
    ? '任务已过期（场景修订或知识快照更新），禁止重试'
    : latestAttempt?.status === 'assertion_failed'
      ? '断言失败属于产品缺陷，需保留失败证据排查，不可重试绕过'
      : latestAttempt?.status === 'cleanup_blocked'
        ? '清理失败或存在残留，需先排查残留资源，不可从前端重试或跳过清理'
        : latestAttempt?.status === 'verified'
          ? '当前任务已验证通过'
          : !detail.retryable
            ? '当前状态不可重试（仅租约过期或可恢复执行失败支持重试）'
            : '';

  const handleRetry = async () => {
    if (!latestAttempt || retrying || !canRetry) return;
    setRetryError(null);
    retryAbortRef.current?.abort();
    const controller = new AbortController();
    retryAbortRef.current = controller;
    setRetrying(true);
    try {
      const { data, response } = await scopedClient.POST('/api/v1/generations/{id}/retry', {
        params: { path: { id: detail.id } },
        body: { attempt: latestAttempt.number },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onUpdated(data);
      } else {
        const isConflict = response.status === 409;
        setRetryError({
          conflict: isConflict,
          message: await extractScenarioApiError(
            response,
            isConflict
              ? '当前尝试状态不可重试或任务已过期，请刷新最新状态'
              : '重试任务失败，请稍后重试',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setRetryError({ conflict: false, message: '网络异常，无法发起重试' });
    } finally {
      if (!controller.signal.aborted) setRetrying(false);
    }
  };

  const renderStatusBanner = () => {
    if (detail.stale) {
      return (
        <Alert
          type="warning"
          showIcon
          message="生成任务已过期（stale）"
          description="关联的场景已发生编辑修订，或工程知识快照/仓库配置已变更。旧审批下的生成任务不可继续执行或重试，请返回场景基于最新快照重新设计并确认。"
        />
      );
    }
    if (!activeAttempt || !analysis) return null;
    switch (activeAttempt.status) {
      case 'waiting':
        return (
          <Alert
            type="info"
            showIcon
            message="等候受信 CI Runner 领取任务（Runner 未启动或排队中）"
            description="平台 API 与浏览器不代跑仓库脚本，也无推送权限。请在对应 GitHub 仓库触发携带 ci:generate 专用凭证的受控工作流领取此任务。可开启右上角自动轮询等待状态更新。"
          />
        );
      case 'generating':
      case 'collecting':
      case 'checking':
      case 'validating':
      case 'regression':
      case 'counterexample':
      case 'cleanup':
        return (
          <Alert
            type="info"
            showIcon
            message={`受信 CI Runner 执行中：${ATTEMPT_STATUS_META[activeAttempt.status].label}`}
            description={
              <span>
                {ATTEMPT_STATUS_META[activeAttempt.status].desc}
                {activeAttempt.expires_at
                  ? ` 当前租约有效期至 ${formatDateTime(activeAttempt.expires_at)}。`
                  : ''}
              </span>
            }
          />
        );
      case 'expired':
        return (
          <Alert
            type="warning"
            showIcon
            message="Runner 租约已超时过期"
            description="该尝试在租约窗口内未续租或未提交结果，旧租约后续提交将被服务端拒绝。属可恢复问题，若任务未过期可点击「重试生成任务」发起新一轮尝试。"
          />
        );
      case 'failed':
        return (
          <Alert
            type="error"
            showIcon
            message={
              analysis.hasPreviewFailure
                ? '独立预览服务启动失败（未进入业务断言 · 可重试）'
                : '执行中断或前置环境异常（可恢复）'
            }
            description={
              <span>
                {analysis.hasPreviewFailure
                  ? `${UI_FAILURE_STEP_META.preview.desc} `
                  : evidence?.interruption
                    ? `中断原因：${INTERRUPTION_LABEL[evidence.interruption]}。`
                    : 'Runner 或前置 setup 阶段出现异常。'}
                请检查 CI 工作流运行日志后，点击「重试生成任务」发起新一轮尝试。
              </span>
            }
          />
        );
      case 'assertion_failed':
        return (
          <Alert
            type="error"
            showIcon
            message="断言失败（产品缺陷）· 已保留失败证据"
            description="目标测试或相关回归触发了真实断言失败，严禁通过弱化期望、跳过标记或重试掩盖缺陷。请基于下方首次失败诊断与关联报告核查被测产品或需求依据。"
          />
        );
      case 'cleanup_blocked':
        return (
          <Alert
            type="error"
            showIcon
            message={
              analysis.targetsPassedButCleanupBlocked
                ? '目标用例 3 次验证已通过，但数据清理失败或存在残留 —— 发布已阻断'
                : '数据清理未通过或残留未知 —— 发布已阻断'
            }
            description={
              isPlaywright && playwrightDiff?.tracked
                ? '清理检查独立于用例通过率。UI 写入操作的服务端残留核验（ui[].residue）与容器隔离资源回收均须全部 absent，任何 present/unknown 残留均严格阻断发布，不能从前端跳过清理。'
                : '清理检查独立于用例通过率，任何未删除记录、present/unknown 残留、记录数不符或缺少末尾 environment 回收证明均严格阻断进入发布阶段。用户不能从前端跳过清理。'
            }
          />
        );
      case 'blocked':
        return (
          <Alert
            type="warning"
            showIcon
            message={
              evidence?.ui_blocker
                ? UI_BLOCKER_META[evidence.ui_blocker].label
                : '隔离验证门禁阻断'
            }
            description={
              analysis.gateIssues.length > 0 ? (
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {analysis.gateIssues.map((issue, idx) => (
                    <li key={idx} className="sm">
                      {issue}
                    </li>
                  ))}
                </ul>
              ) : (
                '未满足验证门禁要求，禁止进入发布阶段。'
              )
            }
          />
        );
      case 'verified':
        return (
          <Alert
            type="success"
            showIcon
            message="隔离验证与数据清理全部通过（verified）"
            description={
              isPlaywright
                ? 'TypeScript 类型检查 (tsc)、Playwright 收集、独立浏览器上下文禁重试 3 次验证、关联流程回归、可控反例检出与数据清理/服务端残留核验均已通过。候选测试文件保存在受控 CI 私有制品中，平台不保存第二份源码；合并并经默认分支常规回归执行前不计入正式回归总数。'
                : '测试收集、项目检查、关闭重试 3 次验证、相关回归、可控反例检出与逆序数据清理均已通过。候选测试文件保存在受控 CI 私有制品中，平台不保存第二份源码；可在下方申请创建 Draft PR（不自动合并），合并并经默认分支常规回归执行后确认入库。'
            }
          />
        );
    }
  };

  return (
    <div className="stack gap16" data-testid="generation-view">
      {/* Header card */}
      <section style={cardStyle}>
        <div className="between wrap" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div className="stack gap6 min grow">
            <div className="row wrap gap6">
              <h2 className="font-mono">Generation #{detail.id}</h2>
              {onNavigateScenario ? (
                <button
                  type="button"
                  className="quiet tiny font-mono"
                  style={{ padding: '1px 6px' }}
                  onClick={() => onNavigateScenario(detail.scenario_id)}
                >
                  Scenario #{detail.scenario_id}
                </button>
              ) : (
                <span className="pill font-mono tiny">Scenario #{detail.scenario_id}</span>
              )}
              <span className="pill font-mono tiny">v{detail.approval.version}</span>
              {isPlaywright ? (
                <span className="pill font-mono tiny">新增 UI 测试（独立文件）</span>
              ) : null}
              {latestMeta ? (
                <span className={latestMeta.cls}>
                  {latestMeta.dot ? <i className={`dot ${latestMeta.dot}`} /> : null}
                  {latestMeta.label}
                </span>
              ) : null}
              {pubMeta ? (
                <span className={pubMeta.cls} data-testid="generation-header-pub-pill">
                  {pubMeta.dot ? <i className={`dot ${pubMeta.dot}`} /> : null}
                  {pubMeta.label}
                </span>
              ) : null}
              {detail.stale ? <span className="pill bad">任务已过期</span> : null}
            </div>
            <div className="row wrap gap6 tiny muted font-mono">
              <span>{repoName ?? `Repo #${detail.repository_id}`}</span>
              <span>·</span>
              <span>快照 #{detail.snapshot_id}</span>
              <span>·</span>
              <span>{detail.request.root}</span>
              <span>·</span>
              <span>{detail.request.framework}</span>
              <span>·</span>
              <span>{formatShortSha(detail.request.commit_sha)}</span>
              <span>·</span>
              <span style={{ wordBreak: 'break-all' }}>{detail.request.target_path}</span>
            </div>
          </div>

          <div className="row wrap gap8">
            {canAutoPoll ? (
              <label
                className="row gap6 tiny muted"
                style={{ cursor: 'pointer', userSelect: 'none' }}
              >
                <Switch
                  size="small"
                  checked={autoPoll}
                  onChange={(checked) => setAutoPoll(checked)}
                  aria-label="自动轮询状态"
                />
                <span>自动轮询 (5s)</span>
              </label>
            ) : null}
            {isPlaywright ? (
              <button
                type="button"
                className="btn sm"
                onClick={() => navigate(TASKS_PATH)}
              >
                <StudioIcon name="heal" size={13} />
                已有脚本修复
              </button>
            ) : null}
            <button
              type="button"
              className="btn sm"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <StudioIcon name="refresh" size={14} />
              {refreshing ? '刷新中...' : '刷新'}
            </button>
            {embedded ? (
              <button
                type="button"
                className="btn sm"
                onClick={() => navigate(`/generations/${detail.id}`)}
              >
                <StudioIcon name="out" size={13} />
                打开独立页
              </button>
            ) : null}
            <Tooltip title={retryDisabledReason}>
              <span>
                <button
                  type="button"
                  className="btn primary sm"
                  disabled={!canRetry || retrying}
                  onClick={() => void handleRetry()}
                >
                  <StudioIcon name="refresh" size={14} />
                  {retrying ? '重试中...' : '重试生成任务'}
                </button>
              </span>
            </Tooltip>
          </div>
        </div>

        {renderStatusBanner()}

        {retryError ? (
          <Alert
            type="error"
            showIcon
            message={retryError.conflict ? '重试冲突' : '重试失败'}
            description={retryError.message}
            action={
              retryError.conflict ? (
                <button type="button" className="btn sm" onClick={onRefresh}>
                  刷新最新状态
                </button>
              ) : undefined
            }
          />
        ) : null}

        {/* Frozen approved native intent & dependencies */}
        {approvedNative && approvedPlaywrightIntent ? (
          <div style={insetStyle} className="stack gap6" data-testid="frozen-playwright-intent">
            <div className="between wrap" style={{ gap: 6 }}>
              <span className="tiny bold muted">
                已冻结的 Playwright 授权意图与依赖哈希（{Object.keys(approvedNative.hashes).length} 项锁定）
              </span>
              <div className="row wrap gap6">
                <span className="pill ok tiny font-mono">
                  预期：{String(approvedPlaywrightIntent.expected)}
                </span>
                <span className={approvedPlaywrightIntent.track ? 'pill ok tiny' : 'pill tiny'}>
                  {approvedPlaywrightIntent.track ? '写入跟踪清理' : '只读场景'}
                </span>
              </div>
            </div>
            <div className="row wrap gap8 tiny font-mono">
              {(
                [
                  ['测试入口', approvedPlaywrightIntent.entry],
                  ['Fixture', approvedPlaywrightIntent.fixture],
                  ['PO', approvedPlaywrightIntent.page],
                  ...(approvedPlaywrightIntent.field
                    ? [['组件字段', approvedPlaywrightIntent.field] as const]
                    : []),
                  ...(approvedPlaywrightIntent.component
                    ? [['组件', approvedPlaywrightIntent.component] as const]
                    : []),
                  ['动作', approvedPlaywrightIntent.method],
                  ...(approvedPlaywrightIntent.data_fixture
                    ? [['数据助手', approvedPlaywrightIntent.data_fixture] as const]
                    : []),
                  ...(approvedPlaywrightIntent.track
                    ? [['跟踪清理', approvedPlaywrightIntent.track] as const]
                    : []),
                  ['关联流程', approvedPlaywrightIntent.regression],
                ] as ReadonlyArray<readonly [string, string]>
              ).map(([label, sid]) => (
                <span key={`${label}-${sid}`}>
                  {label}：
                  {onInspectSymbol ? (
                    <button
                      type="button"
                      className="quiet tiny font-mono"
                      style={{ padding: 0 }}
                      onClick={() => onInspectSymbol(detail.repository_id, sid)}
                    >
                      {symbolNameMap.get(sid) ?? formatShortHash(sid)}
                    </button>
                  ) : (
                    <b>{symbolNameMap.get(sid) ?? formatShortHash(sid)}</b>
                  )}
                </span>
              ))}
              <span>位置参数数：{approvedPlaywrightIntent.arguments.length}</span>
            </div>
          </div>
        ) : approvedNative && approvedPytestIntent ? (
          <div style={insetStyle} className="stack gap6">
            <div className="between wrap" style={{ gap: 6 }}>
              <span className="tiny bold muted">
                已冻结的 pytest 授权意图与依赖哈希（{Object.keys(approvedNative.hashes).length} 项锁定）
              </span>
              <span className="pill ok tiny font-mono">
                预期 HTTP {approvedPytestIntent.expected_status}
              </span>
            </div>
            <div className="row wrap gap8 tiny font-mono">
              <span>
                Fixture：
                {onInspectSymbol ? (
                  <button
                    type="button"
                    className="quiet tiny font-mono"
                    style={{ padding: 0 }}
                    onClick={() =>
                      onInspectSymbol(detail.repository_id, approvedPytestIntent.fixture)
                    }
                  >
                    {symbolNameMap.get(approvedPytestIntent.fixture) ??
                      formatShortHash(approvedPytestIntent.fixture)}
                  </button>
                ) : (
                  <b>{symbolNameMap.get(approvedPytestIntent.fixture) ?? approvedPytestIntent.fixture}</b>
                )}
              </span>
              <span>
                Client：
                {onInspectSymbol ? (
                  <button
                    type="button"
                    className="quiet tiny font-mono"
                    style={{ padding: 0 }}
                    onClick={() =>
                      onInspectSymbol(detail.repository_id, approvedPytestIntent.client)
                    }
                  >
                    {symbolNameMap.get(approvedPytestIntent.client) ??
                      formatShortHash(approvedPytestIntent.client)}
                  </button>
                ) : (
                  <b>{symbolNameMap.get(approvedPytestIntent.client) ?? approvedPytestIntent.client}</b>
                )}
              </span>
              <span>
                Method：
                {onInspectSymbol ? (
                  <button
                    type="button"
                    className="quiet tiny font-mono"
                    style={{ padding: 0 }}
                    onClick={() =>
                      onInspectSymbol(detail.repository_id, approvedPytestIntent.method)
                    }
                  >
                    {symbolNameMap.get(approvedPytestIntent.method) ??
                      formatShortHash(approvedPytestIntent.method)}
                  </button>
                ) : (
                  <b>{symbolNameMap.get(approvedPytestIntent.method) ?? approvedPytestIntent.method}</b>
                )}
              </span>
              <span>调用方式：{approvedPytestIntent.receiver}</span>
              <span>
                关联回归：
                {onInspectSymbol ? (
                  <button
                    type="button"
                    className="quiet tiny font-mono"
                    style={{ padding: 0 }}
                    onClick={() =>
                      onInspectSymbol(detail.repository_id, approvedPytestIntent.regression)
                    }
                  >
                    {symbolNameMap.get(approvedPytestIntent.regression) ??
                      formatShortHash(approvedPytestIntent.regression)}
                  </button>
                ) : (
                  <b>{formatShortHash(approvedPytestIntent.regression)}</b>
                )}
              </span>
              {approvedPytestIntent.assertion ? (
                <span>
                  断言助手：
                  {symbolNameMap.get(approvedPytestIntent.assertion) ??
                    formatShortHash(approvedPytestIntent.assertion)}
                </span>
              ) : null}
              <span>
                参数名：
                {Object.keys(approvedPytestIntent.arguments).length > 0
                  ? Object.keys(approvedPytestIntent.arguments).join(', ')
                  : '无'}
              </span>
            </div>
          </div>
        ) : null}

        {/* Attempt selector */}
        {attempts.length > 0 ? (
          <div className="stack gap6">
            <div className="between">
              <span className="tiny bold muted">
                执行尝试历史（共 {attempts.length} 次）
              </span>
              {activeAttempt ? (
                <time className="tiny muted">
                  创建于 {formatDateTime(activeAttempt.created_at)}
                  {activeAttempt.expires_at
                    ? ` · 租约至 ${formatDateTime(activeAttempt.expires_at)}`
                    : ''}
                </time>
              ) : null}
            </div>
            <div className="row wrap gap6" role="tablist" aria-label="生成尝试历史">
              {attempts.map((a) => {
                const m = ATTEMPT_STATUS_META[a.status];
                const selected = a.number === activeAttempt?.number;
                const isLatest = a.number === latestAttempt?.number;
                return (
                  <button
                    key={a.number}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={selected ? 'btn primary sm' : 'btn sm'}
                    onClick={() => setSelectedAttemptNum(a.number)}
                  >
                    <span className="font-mono">#{a.number}</span>
                    <span>{m.label}</span>
                    {isLatest ? <span className="tiny" style={{ opacity: 0.85 }}>(最新)</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* Draft PR Publication & Default-Branch Regression Admission */}
      <PublicationSection
        detail={detail}
        repoName={repoName}
        onUpdated={onUpdated}
        onRefresh={onRefresh}
        onInspectSymbol={onInspectSymbol}
      />

      {/* 8-stage pipeline stepper */}
      {activeAttempt ? (
        <section style={cardStyle} aria-label="隔离验证阶段流程">
          <div className="between wrap" style={{ gap: 8 }}>
            <h3 className="row gap6">
              <StudioIcon name="layers" size={16} />
              阶段进度 · 尝试 #{activeAttempt.number}
            </h3>
            {activeMeta ? <span className={activeMeta.cls}>{activeMeta.label}</span> : null}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
              gap: 8,
            }}
          >
            {stages.map((st, idx) => {
              const borderColor =
                st.state === 'done'
                  ? 'var(--pass-border)'
                  : st.state === 'active'
                    ? 'var(--accent-indigo-border)'
                    : st.state === 'failed' || st.state === 'blocked'
                      ? 'var(--fail-border)'
                      : 'var(--border-subtle)';
              const bg =
                st.state === 'active'
                  ? 'var(--accent-indigo-soft)'
                  : st.state === 'failed' || st.state === 'blocked'
                    ? 'var(--fail-bg)'
                    : 'var(--bg-inset)';
              const color =
                st.state === 'done'
                  ? 'var(--pass-fg)'
                  : st.state === 'active'
                    ? 'var(--accent-indigo-text)'
                    : st.state === 'failed' || st.state === 'blocked'
                      ? 'var(--fail-fg)'
                      : 'var(--text-muted)';
              const marker =
                st.state === 'done'
                  ? '✓'
                  : st.state === 'active'
                    ? '●'
                    : st.state === 'failed'
                      ? '✕'
                      : st.state === 'blocked'
                        ? '!'
                        : String(idx + 1);
              return (
                <div
                  key={st.key}
                  data-stage={st.key}
                  data-stage-state={st.state}
                  style={{
                    border: `1px solid ${borderColor}`,
                    background: bg,
                    borderRadius: 10,
                    padding: '9px 10px',
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div className="between" style={{ gap: 6 }}>
                    <span className="tiny bold" style={{ color: 'var(--text-primary)' }}>
                      {st.label}
                    </span>
                    <span className="tiny font-mono bold" style={{ color }}>
                      {marker}
                    </span>
                  </div>
                  <div className="tiny font-mono" style={{ color }}>
                    {st.summary}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Evidence Details */}
      {activeAttempt && analysis ? (
        !evidence ? (
          <section style={cardStyle}>
            <div className="between">
              <h3 className="row gap6">
                <StudioIcon name="doc" size={16} />
                验证与清理证据
              </h3>
              <span className="pill tiny">暂无回报证据</span>
            </div>
            <div style={{ ...insetStyle, color: 'var(--text-muted)' }} className="sm">
              {activeAttempt.status === 'waiting'
                ? '当前尝试正在等候受信 CI Runner 领取，尚未产生收集、验证、反例或清理证据。'
                : activeAttempt.status === 'expired'
                  ? '该尝试的 Runner 租约已过期，未收到最终证据报告。'
                  : 'Runner 仍在执行阶段中，尚未提交完整最终证据报告。'}
            </div>
          </section>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: 16,
              alignItems: 'start',
            }}
          >
            {/* A. Collection & Project Check */}
            <section style={cardStyle}>
              <div className="between wrap" style={{ gap: 8 }}>
                <h3 className="row gap6">
                  <StudioIcon name="search" size={16} />
                  {isPlaywright ? '测试收集与类型检查 (tsc)' : '测试收集与项目检查'}
                </h3>
                {evidence.collection?.collected === 0 ? (
                  <span className="pill bad tiny">收集为零 · 阻断</span>
                ) : evidence.collection &&
                  evidence.collection.collected !== detail.expected_collection ? (
                  <span className="pill bad tiny">数量不符 · 阻断</span>
                ) : analysis.collectionPassed && analysis.projectCheckPassed ? (
                  <span className="pill ok tiny">通过</span>
                ) : (
                  <span className="pill warn tiny">待核查</span>
                )}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 8,
                }}
              >
                <div style={insetStyle}>
                  <div className="tiny muted">预计收集数</div>
                  <div
                    className="font-mono bold tabular-nums"
                    style={{ fontSize: 24, marginTop: 2, color: 'var(--text-primary)' }}
                  >
                    {detail.expected_collection}
                  </div>
                </div>
                <div
                  style={{
                    ...insetStyle,
                    borderColor:
                      evidence.collection?.collected === detail.expected_collection
                        ? 'var(--pass-border)'
                        : 'var(--fail-border)',
                  }}
                >
                  <div className="tiny muted">实际收集数</div>
                  <div
                    className="font-mono bold tabular-nums"
                    style={{
                      fontSize: 24,
                      marginTop: 2,
                      color:
                        evidence.collection?.collected === detail.expected_collection
                          ? 'var(--pass-fg)'
                          : 'var(--fail-fg)',
                    }}
                  >
                    {evidence.collection ? evidence.collection.collected : '--'}
                  </div>
                </div>
                <div
                  style={{
                    ...insetStyle,
                    borderColor:
                      evidence.project_exit_code === 0
                        ? 'var(--pass-border)'
                        : evidence.project_exit_code !== null
                          ? 'var(--fail-border)'
                          : 'var(--border-subtle)',
                  }}
                >
                  <div className="tiny muted">
                    {isPlaywright ? 'TypeScript 类型检查 (tsc)' : '项目检查退出码'}
                  </div>
                  <div
                    className="font-mono bold tabular-nums"
                    style={{
                      fontSize: 24,
                      marginTop: 2,
                      color:
                        evidence.project_exit_code === 0
                          ? 'var(--pass-fg)'
                          : evidence.project_exit_code !== null
                            ? 'var(--fail-fg)'
                            : 'var(--text-muted)',
                    }}
                  >
                    {evidence.project_exit_code !== null ? evidence.project_exit_code : '--'}
                  </div>
                </div>
              </div>

              <CheckMetricsRow
                label={
                  isPlaywright
                    ? 'Playwright 收集检查 (--list)'
                    : 'pytest 收集检查 (collection)'
                }
                check={evidence.collection}
                expected={detail.expected_collection}
                mode="collection"
              />
            </section>

            {/* B. First Failure & Counterexample */}
            <section style={cardStyle}>
              <div className="between wrap" style={{ gap: 8 }}>
                <h3 className="row gap6">
                  <StudioIcon name="alert" size={16} />
                  首次失败诊断与反例验证
                </h3>
                {analysis.firstFailure ? (
                  <span className="pill bad tiny">{analysis.firstFailure.stage}</span>
                ) : (
                  <span className="pill ok tiny">无异常失败</span>
                )}
              </div>

              {analysis.firstFailure ? (
                <div
                  style={{
                    background: 'var(--fail-bg)',
                    border: '1px solid var(--fail-border)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div className="row wrap gap6">
                    <span className="sm bold" style={{ color: 'var(--fail-fg)' }}>
                      首次失败：{analysis.firstFailure.stage}
                    </span>
                    <span className="pill bad tiny">{analysis.firstFailure.failureLabel}</span>
                    {analysis.firstFailure.exitCode !== null ? (
                      <code className="tiny font-mono">exit={analysis.firstFailure.exitCode}</code>
                    ) : null}
                  </div>
                  <div className="tiny" style={{ color: 'var(--text-secondary)' }}>
                    {analysis.firstFailure.detail}
                  </div>
                </div>
              ) : (
                <div style={insetStyle} className="sm muted">
                  测试收集、三次验证、相关回归、项目检查与数据清理均未出现失败。
                </div>
              )}

              <CheckMetricsRow
                label="可控反例验证（注入故障须检出断言失败）"
                check={evidence.counterexample}
                expected={detail.expected_collection}
                mode="counterexample"
              />
            </section>

            {/* C. Three-time validation without retry */}
            <section style={cardStyle}>
              <div className="between wrap" style={{ gap: 8 }}>
                <h3 className="row gap6">
                  <StudioIcon name="check" size={16} />
                  {isPlaywright
                    ? '三次验证证据（独立浏览器上下文 · 禁重试）'
                    : '三次验证证据（关闭重试）'}
                </h3>
                <span className={analysis.targetsAllPassed ? 'pill ok tiny font-mono' : 'pill bad tiny font-mono'}>
                  {analysis.targetsPassedCount}/3 通过
                </span>
              </div>
              <div className="stack gap8">
                {[0, 1, 2].map((idx) => (
                  <CheckMetricsRow
                    key={idx}
                    label={`第 ${idx + 1} 次独立验证 (targets[${idx}])`}
                    check={evidence.targets[idx] ?? null}
                    expected={detail.expected_collection}
                  />
                ))}
              </div>
            </section>

            {/* D. Related Regression */}
            <section style={cardStyle}>
              <div className="between wrap" style={{ gap: 8 }}>
                <h3 className="row gap6">
                  <StudioIcon name="branch" size={16} />
                  {isPlaywright ? '关联流程回归验证' : '相关回归验证'}
                </h3>
                {approvedPlaywrightIntent ? (
                  <span className="tiny muted font-mono">
                    {symbolNameMap.get(approvedPlaywrightIntent.regression) ??
                      formatShortHash(approvedPlaywrightIntent.regression)}
                  </span>
                ) : approvedPytestIntent ? (
                  <span className="tiny muted font-mono">
                    {symbolNameMap.get(approvedPytestIntent.regression) ??
                      formatShortHash(approvedPytestIntent.regression)}
                  </span>
                ) : null}
              </div>
              <CheckMetricsRow
                label={
                  isPlaywright
                    ? '关联存量 UI 流程回归 (regression)'
                    : '关联存量测试回归 (regression)'
                }
                check={evidence.regression}
                expected={detail.expected_collection}
              />
              {evidence.interruption ? (
                <Alert
                  type="error"
                  showIcon
                  message={`中断信号：${INTERRUPTION_LABEL[evidence.interruption]}`}
                />
              ) : null}
            </section>

            {/* D2. Playwright Phase Results, Step Mapping & Private Screenshot Evidence */}
            {isPlaywright && (evidence.ui?.length ?? 0) > 0 ? (
              <section
                style={{ ...cardStyle, gridColumn: '1 / -1' }}
                data-testid="playwright-ui-evidence"
              >
                <div className="between wrap" style={{ gap: 8 }}>
                  <div className="stack gap4">
                    <h3 className="row gap6">
                      <StudioIcon name="eye" size={16} />
                      Playwright 阶段执行、步骤定位与私有截图证据
                    </h3>
                    <div className="hint">
                      每阶段均绑定 Playwright JSON 报告摘要哈希；操作/断言/清理失败可直接定位至场景步骤与复用符号。私有截图保存在受控 CI 制品中。
                    </div>
                  </div>
                  <span className={analysis.uiSequencePassed ? 'pill ok tiny' : 'pill warn tiny'}>
                    {(evidence.ui ?? []).length}/6 阶段记录
                  </span>
                </div>

                <div className="stack gap8">
                  {(evidence.ui ?? []).map((uiItem, idx, arr) => {
                    const mapping = mapUiResultToScenarioStep(
                      uiItem,
                      idx,
                      arr,
                      detail,
                      symbolNameMap,
                    );
                    const isCounterexampleExpectedFail =
                      uiItem.phase === 'counterexample' && uiItem.failure_step === 'assertion';
                    const isStepBad =
                      Boolean(uiItem.failure_step && !isCounterexampleExpectedFail) ||
                      (playwrightDiff?.tracked &&
                        uiItem.phase !== 'collecting' &&
                        uiItem.residue !== 'absent');
                    const screenshotState = getPrivateScreenshotLinkState(
                      activeAttempt,
                      uiItem.screenshot_sha256,
                      safeReportUrl,
                    );
                    return (
                      <div
                        key={`${uiItem.phase}-${idx}`}
                        style={{
                          ...insetStyle,
                          borderColor: isStepBad
                            ? 'var(--fail-border)'
                            : uiItem.phase === 'counterexample' && isCounterexampleExpectedFail
                              ? 'var(--pass-border)'
                              : 'var(--border-subtle)',
                          background: isStepBad ? 'var(--fail-bg)' : 'var(--bg-inset)',
                          display: 'grid',
                          gap: 8,
                        }}
                      >
                        <div className="between wrap" style={{ gap: 8 }}>
                          <div className="row wrap gap6">
                            <span className="pill font-mono tiny">#{idx + 1}</span>
                            <span className="sm bold">{mapping.title}</span>
                            {uiItem.failure_step ? (
                              <span
                                className={
                                  isCounterexampleExpectedFail ? 'pill ok tiny' : 'pill bad tiny'
                                }
                              >
                                step: {uiItem.failure_step}
                              </span>
                            ) : (
                              <span className="pill ok tiny">无步骤异常</span>
                            )}
                          </div>
                          <div className="row wrap gap6">
                            {uiItem.residue ? (
                              <span className={`${RESIDUE_META[uiItem.residue].cls} tiny`}>
                                服务端残留：{RESIDUE_META[uiItem.residue].label}
                              </span>
                            ) : null}
                            <code
                              className="tiny muted font-mono"
                              title={uiItem.report_sha256 ?? undefined}
                            >
                              report: {formatShortHash(uiItem.report_sha256)}
                            </code>
                          </div>
                        </div>

                        <div className="row wrap gap8 tiny" style={{ color: 'var(--text-secondary)' }}>
                          <span>
                            定位步骤：<b style={{ color: 'var(--text-primary)' }}>{mapping.scenarioStep}</b>
                          </span>
                          <span>·</span>
                          <span>{mapping.stepDetail}</span>
                          {mapping.symbols.map((sym) => (
                            <button
                              key={`${sym.role}-${sym.sid}`}
                              type="button"
                              className="pill tiny font-mono"
                              style={{ cursor: onInspectSymbol ? 'pointer' : 'default', background: 'var(--bg-card)' }}
                              onClick={() => onInspectSymbol?.(detail.repository_id, sym.sid)}
                            >
                              {sym.role}: {sym.label}
                            </button>
                          ))}
                        </div>

                        {uiItem.screenshot_sha256 ? (
                          <div
                            style={{
                              borderRadius: 8,
                              padding: '8px 10px',
                              border: `1px solid ${
                                screenshotState.state === 'valid'
                                  ? 'var(--border-strong)'
                                  : 'var(--fail-border)'
                              }`,
                              background:
                                screenshotState.state === 'valid'
                                  ? 'var(--bg-card)'
                                  : 'var(--fail-bg)',
                              display: 'grid',
                              gap: 4,
                            }}
                            data-testid={`ui-screenshot-${idx}`}
                          >
                            <div className="between wrap" style={{ gap: 8 }}>
                              <div className="row wrap gap6">
                                <span
                                  className={
                                    screenshotState.state === 'valid'
                                      ? 'pill tiny'
                                      : 'pill bad tiny'
                                  }
                                >
                                  {screenshotState.label}
                                </span>
                                <code
                                  className="tiny font-mono"
                                  title={uiItem.screenshot_sha256}
                                >
                                  screenshot: {formatShortHash(uiItem.screenshot_sha256)}
                                </code>
                              </div>
                              {screenshotState.state === 'valid' && safeReportUrl ? (
                                <a
                                  href={safeReportUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn sm"
                                >
                                  <StudioIcon name="out" size={12} />
                                  前往 CI 私有制品查看截图
                                </a>
                              ) : (
                                <span className="tiny bold" style={{ color: 'var(--fail-fg)' }}>
                                  链接不可用（请重新验证获取）
                                </span>
                              )}
                            </div>
                            <div className="tiny muted">{screenshotState.detail}</div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* E. Cleanup & Residue (Full width) */}
            <section
              style={{
                ...cardStyle,
                gridColumn: '1 / -1',
                borderColor: analysis.cleanupPassed
                  ? 'var(--pass-border)'
                  : 'var(--fail-border)',
              }}
            >
              <div className="between wrap" style={{ gap: 8 }}>
                <div className="stack gap4">
                  <h3 className="row gap6">
                    <StudioIcon name="trash" size={16} />
                    数据清理与残留检查（独立于用例通过率 · 不可跳过）
                  </h3>
                  <div className="hint">
                    创建即登记，逆序回收，异常兜底。必须全部已删除 (removed=true)、无残留 (residue=absent)、数量匹配已登记总数且末尾包含 environment 环境回收。
                  </div>
                </div>
                {analysis.cleanupPassed ? (
                  <span className="pill ok">清理通过 · 无残留</span>
                ) : (
                  <span className="pill bad">清理阻断 · 不可跳过</span>
                )}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: 8,
                }}
              >
                <div style={insetStyle}>
                  <div className="tiny muted">已登记资源数</div>
                  <div className="font-mono bold tabular-nums" style={{ fontSize: 22 }}>
                    {evidence.registered_count}
                  </div>
                </div>
                <div style={insetStyle}>
                  <div className="tiny muted">已上报回收记录</div>
                  <div
                    className="font-mono bold tabular-nums"
                    style={{
                      fontSize: 22,
                      color:
                        evidence.cleanup.length === evidence.registered_count
                          ? 'var(--pass-fg)'
                          : 'var(--fail-fg)',
                    }}
                  >
                    {evidence.cleanup.length}
                  </div>
                </div>
                <div style={insetStyle}>
                  <div className="tiny muted">确认无残留项</div>
                  <div
                    className="font-mono bold tabular-nums"
                    style={{
                      fontSize: 22,
                      color:
                        analysis.cleanupAbsentCount === evidence.registered_count &&
                        evidence.registered_count > 0
                          ? 'var(--pass-fg)'
                          : 'var(--fail-fg)',
                    }}
                  >
                    {analysis.cleanupAbsentCount}
                  </div>
                </div>
                <div style={insetStyle}>
                  <div className="tiny muted">末尾环境回收证明</div>
                  <div
                    className="sm bold"
                    style={{
                      marginTop: 6,
                      color:
                        analysis.cleanupLastIsEnv && !analysis.cleanupEarlierHasEnv
                          ? 'var(--pass-fg)'
                          : 'var(--fail-fg)',
                    }}
                  >
                    {analysis.cleanupLastIsEnv && !analysis.cleanupEarlierHasEnv
                      ? '已证明 (environment)'
                      : '缺失或顺序异常'}
                  </div>
                </div>
              </div>

              {evidence.cleanup.length === 0 ? (
                <div
                  style={{
                    background: 'var(--fail-bg)',
                    border: '1px solid var(--fail-border)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    color: 'var(--fail-fg)',
                  }}
                  className="sm bold"
                >
                  未上报任何数据清理记录（已登记 {evidence.registered_count} 项），发布已阻断。
                </div>
              ) : (
                <div className="stack gap6">
                  {playwrightDiff?.tracked ? (
                    <div
                      style={{
                        ...insetStyle,
                        borderColor: analysis.uiResiduePassed
                          ? 'var(--pass-border)'
                          : 'var(--fail-border)',
                        background: analysis.uiResiduePassed ? 'var(--bg-inset)' : 'var(--fail-bg)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div className="stack gap2">
                        <span className="sm bold">UI 写入操作服务端残留核验（track）</span>
                        <span className="tiny muted">
                          验证阶段每次运行结束后均须向服务端核实已创建资源已消失（residue = absent）。
                        </span>
                      </div>
                      <span className={analysis.uiResiduePassed ? 'pill ok tiny' : 'pill bad tiny'}>
                        {analysis.uiResiduePassed ? '服务端无残留' : '存在残留或未核验 · 阻断'}
                      </span>
                    </div>
                  ) : null}

                  {evidence.cleanup.map((item, idx) => {
                    const isEnv = item.kind === 'environment';
                    const isLast = idx === evidence.cleanup.length - 1;
                    const itemOk = item.removed && item.residue === 'absent';
                    const residueMeta = RESIDUE_META[item.residue];
                    return (
                      <div
                        key={`${item.resource_hash}-${idx}`}
                        style={{
                          ...insetStyle,
                          borderColor: itemOk ? 'var(--border-subtle)' : 'var(--fail-border)',
                          background: itemOk ? 'var(--bg-inset)' : 'var(--fail-bg)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <div className="row wrap gap8">
                          <span className="pill font-mono tiny">#{idx + 1}</span>
                          <span className="sm bold font-mono">{item.kind}</span>
                          {isEnv && isLast ? (
                            <span className="pill ok tiny">环境级收尾</span>
                          ) : isEnv ? (
                            <span className="pill bad tiny">顺序错误（应位于末尾）</span>
                          ) : null}
                          <code className="tiny muted font-mono" title={item.resource_hash}>
                            {formatShortHash(item.resource_hash)}
                          </code>
                        </div>
                        <div className="row wrap gap6">
                          <span className={item.removed ? 'pill ok tiny' : 'pill bad tiny'}>
                            {item.removed ? '已删除 (removed)' : '未删除'}
                          </span>
                          <span className={`${residueMeta.cls} tiny`}>{residueMeta.label}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* F. Sanitized Diff & Report Link (Full width) */}
            <section style={{ ...cardStyle, gridColumn: '1 / -1' }}>
              <div className="between wrap" style={{ gap: 8 }}>
                <div className="stack gap4">
                  <h3 className="row gap6">
                    <StudioIcon name="code" size={16} />
                    脱敏差异摘要与关联报告
                  </h3>
                  <div className="hint">
                    平台不保存测试源码与原始实参值，仅保存结构化脱敏差异摘要、哈希校验值与 CI 私有制品指针。
                  </div>
                </div>
                {safeReportUrl ? (
                  <a
                    href={safeReportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn sm"
                  >
                    <StudioIcon name="out" size={13} />
                    查看 GitHub Actions 运行报告
                  </a>
                ) : (
                  <span className="pill tiny">暂无关联报告链接</span>
                )}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 10,
                }}
              >
                <div style={insetStyle}>
                  <div className="tiny muted">目标新增测试路径</div>
                  <div className="sm font-mono bold" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                    {detail.request.target_path}
                  </div>
                  <div className="tiny muted font-mono" style={{ marginTop: 4 }}>
                    新增行数：+{evidence.added_lines}
                  </div>
                </div>

                {playwrightDiff ? (
                  <>
                    <div style={insetStyle}>
                      <div className="tiny muted">Playwright 授权调用</div>
                      <div className="sm font-mono" style={{ marginTop: 4 }}>
                        方法：
                        {onInspectSymbol ? (
                          <button
                            type="button"
                            className="quiet sm font-mono"
                            style={{ padding: 0 }}
                            onClick={() =>
                              onInspectSymbol(detail.repository_id, playwrightDiff.method)
                            }
                          >
                            {symbolNameMap.get(playwrightDiff.method) ??
                              formatShortHash(playwrightDiff.method)}
                          </button>
                        ) : (
                          <b>
                            {symbolNameMap.get(playwrightDiff.method) ??
                              formatShortHash(playwrightDiff.method)}
                          </b>
                        )}
                      </div>
                      <div className="sm font-mono">
                        清理跟踪：<b>{playwrightDiff.tracked ? '已启用 (tracked)' : '只读 (read_only)'}</b>
                      </div>
                    </div>
                    <div style={insetStyle}>
                      <div className="tiny muted">脱敏意图哈希</div>
                      <div
                        className="tiny font-mono"
                        style={{ marginTop: 4, wordBreak: 'break-all' }}
                        title={playwrightDiff.intent_sha256}
                      >
                        intent: {formatShortHash(playwrightDiff.intent_sha256)}
                      </div>
                    </div>
                  </>
                ) : pytestDiff ? (
                  <>
                    <div style={insetStyle}>
                      <div className="tiny muted">复用符号与调用</div>
                      <div className="sm font-mono" style={{ marginTop: 4 }}>
                        fixture: <b>{pytestDiff.fixture}</b>
                      </div>
                      <div className="sm font-mono">
                        method: <b>{pytestDiff.method}</b>
                      </div>
                    </div>
                    <div style={insetStyle}>
                      <div className="tiny muted">脱敏参数与期望</div>
                      <div className="sm font-mono" style={{ marginTop: 4 }}>
                        参数名：
                        {pytestDiff.parameters.length > 0
                          ? pytestDiff.parameters.join(', ')
                          : '无'}
                      </div>
                      <div className="sm font-mono">
                        expected_status: <b>{pytestDiff.expected_status}</b> ·{' '}
                        {SELECTION_LABEL[pytestDiff.selection]}
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={insetStyle} className="sm muted">
                    尚未上报脱敏差异摘要（diff）。
                  </div>
                )}

                <div style={insetStyle}>
                  <div className="tiny muted">完整性哈希校验</div>
                  <div className="tiny font-mono" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                    candidate: {formatShortHash(evidence.candidate_sha256)}
                  </div>
                  <div className="tiny font-mono" style={{ wordBreak: 'break-all' }}>
                    artifact: {formatShortHash(evidence.artifact_sha256)}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )
      ) : null}
    </div>
  );
}
