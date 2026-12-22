import { Alert, Switch } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { VERIFY_STATE_TERMS, translateTerm } from '../../i18n/terms';
import { ActionButton, StatusBadge, TechDetails, type StatusKind } from '../ui';
import {
  analyzeEvidence,
  ATTEMPT_STATUS_META,
  extractGenerationApiError,
  formatDateTime,
  getVerifyState,
  isAbortError,
  safeGithubUrl,
  VERIFY_STATE_KIND,
  type EvidenceAnalysis,
  type GenerationDetail,
  type GenerationEvidence,
} from './generationUtils';
import { PublicationSection } from './PublicationSection';
import { isMerged, PUBLICATION_STATUS_META } from './publicationUtils';
import { AttemptBanner } from './view/AttemptBanner';
import { ExecutionDetails } from './view/ExecutionDetails';
import './view/generationView.css';
import { GenerationTechInfo } from './view/GenerationTechInfo';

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

function describeCheck(
  executed: boolean,
  passed: boolean,
  [ok, bad]: [string, string] = ['通过', '未通过'],
): { status: StatusKind; text: string } {
  if (!executed) return { status: 'neutral', text: '未执行' };
  return passed ? { status: 'passed', text: ok } : { status: 'failed', text: bad };
}

function summarize(
  evidence: GenerationEvidence,
  analysis: EvidenceAnalysis,
): Array<{ label: string; status: StatusKind; text: string }> {
  return [
    {
      label: '新测试',
      status: analysis.targetsAllPassed ? 'passed' : 'failed',
      text: `${analysis.targetsPassedCount}/3 次通过`,
    },
    {
      label: analysis.isPlaywright ? '类型检查' : '代码检查',
      ...describeCheck(evidence.project_exit_code !== null, analysis.projectCheckPassed),
    },
    {
      label: '相关测试',
      ...describeCheck(Boolean(evidence.regression), analysis.regressionPassed),
    },
    {
      label: '能否发现故障',
      ...describeCheck(Boolean(evidence.counterexample), analysis.counterexamplePassed, [
        '能发现',
        '未通过',
      ]),
    },
    {
      label: '数据清理',
      status: analysis.cleanupPassed ? 'passed' : 'failed',
      text: analysis.cleanupPassed ? '已清理' : '未通过',
    },
  ];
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
  const { isReadOnly } = useSession();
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

  // 冲突说明页面不是最新状态；拿到新状态后不再适用
  useEffect(() => {
    setRetryError((prev) => (prev?.conflict ? null : prev));
  }, [detail]);

  const latestMeta = latestAttempt ? ATTEMPT_STATUS_META[latestAttempt.status] : null;
  const pubMeta = detail.publication ? PUBLICATION_STATUS_META[detail.publication.status] : null;
  // 代码合并并重新同步后，任务一定会过期。这时不需要重新设计，只需要等待回归结果。
  const stale = detail.stale && !isMerged(detail.publication);
  const canAutoPoll = pubMeta ? pubMeta.active : Boolean(latestMeta?.active && !stale);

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

  const evidence = activeAttempt?.evidence ?? null;
  const analysis = useMemo(
    () => (activeAttempt ? analyzeEvidence(detail, activeAttempt) : null),
    [detail, activeAttempt],
  );
  const isPlaywright = analysis?.isPlaywright ?? detail.request.framework === 'playwright';
  const safeReportUrl = safeGithubUrl(activeAttempt?.report_url);

  // 提交过 Draft PR 的任务已经通过验证，没有可以重试的内容
  const showRetry =
    !isReadOnly &&
    !detail.publication &&
    (stale || (latestAttempt !== null && getVerifyState(latestAttempt.status) === 'failed'));
  const canRetry = Boolean(detail.retryable && !stale && latestAttempt);

  const retryDisabledReason = stale
    ? '已过期的任务不能重试'
    : latestAttempt?.status === 'assertion_failed'
      ? '测试没有通过时不能靠重试绕过，请先排查原因'
      : latestAttempt?.status === 'cleanup_blocked'
        ? '请先处理残留数据，不能重试或跳过清理'
        : !detail.retryable
          ? '当前结果不能重试，请修改场景后重新生成'
          : '';

  const handleRetry = async () => {
    if (!latestAttempt || retrying || !canRetry) return;
    setRetryError(null);
    retryAbortRef.current?.abort();
    const controller = new AbortController();
    retryAbortRef.current = controller;
    setRetrying(true);
    try {
      const { data, error: apiError, response } = await scopedClient.POST('/api/v1/generations/{id}/retry', {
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
          message: extractGenerationApiError(
            apiError,
            isConflict
              ? '任务状态已变化，请刷新后再试'
              : '重试失败，请稍后再试',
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

  const verifyState = activeAttempt ? getVerifyState(activeAttempt.status) : null;
  const summary = evidence && analysis ? summarize(evidence, analysis) : [];

  return (
    <div className="ds-page" style={{ gap: 16 }} data-testid="generation-view">
      <section className="ds-card">
        <div className="ds-between">
          <div className="ds-list-main">
            <h2 className="ds-heading">生成任务 #{detail.id}</h2>
            <div className="ds-row" style={{ marginTop: 8 }}>
              {verifyState ? (
                <span data-testid="verify-state">
                  <StatusBadge
                    status={VERIFY_STATE_KIND[verifyState]}
                    label={translateTerm(VERIFY_STATE_TERMS, verifyState)}
                  />
                </span>
              ) : null}
              {stale ? (
                <StatusBadge compact status="flaky_passed" label="已过期" />
              ) : null}
              <span className="ds-hint">
                {[
                  isPlaywright ? 'UI 自动化测试' : '接口测试',
                  activeAttempt ? formatDateTime(activeAttempt.created_at) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
          </div>

          <div className="ds-row">
            {canAutoPoll ? (
              <label className="ds-row ds-hint" style={{ cursor: 'pointer' }}>
                <Switch
                  size="small"
                  checked={autoPoll}
                  onChange={(checked) => setAutoPoll(checked)}
                  aria-label="自动刷新"
                />
                <span>自动刷新</span>
              </label>
            ) : null}
            {safeReportUrl ? (
              <a href={safeReportUrl} target="_blank" rel="noopener noreferrer">
                查看 CI 运行报告
              </a>
            ) : null}
            <ActionButton loading={refreshing} onClick={onRefresh}>
              刷新
            </ActionButton>
            {embedded ? (
              <ActionButton onClick={() => navigate(`/generations/${detail.id}`)}>单独打开</ActionButton>
            ) : null}
            {onNavigateScenario ? (
              <ActionButton onClick={() => onNavigateScenario(detail.scenario_id)}>
                返回场景 #{detail.scenario_id}
              </ActionButton>
            ) : null}
          </div>
        </div>

        <AttemptBanner
          attempt={activeAttempt}
          analysis={analysis}
          stale={stale}
          readOnly={isReadOnly}
        />

        {summary.length > 0 ? (
          <dl className="ds-metrics" data-testid="verify-summary">
            {summary.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>
                  <StatusBadge status={item.status} label={item.text} />
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="ds-hint">还没有验证结果。</p>
        )}

        {retryError ? (
          <Alert
            type="error"
            showIcon
            message="重试失败"
            description={retryError.message}
            action={
              retryError.conflict ? <ActionButton onClick={onRefresh}>刷新最新状态</ActionButton> : undefined
            }
          />
        ) : null}

        {showRetry ? (
          <div className="ds-actions">
            {retryDisabledReason ? <span className="ds-hint">{retryDisabledReason}</span> : null}
            <ActionButton
              variant="primary"
              disabled={!canRetry}
              loading={retrying}
              onClick={() => void handleRetry()}
            >
              重试生成任务
            </ActionButton>
          </div>
        ) : null}

        {attempts.length > 1 ? (
          <div className="ds-row" role="tablist" aria-label="执行记录">
            {attempts.map((item) => {
              const selected = item.number === activeAttempt?.number;
              return (
                <ActionButton
                  key={item.number}
                  size="small"
                  role="tab"
                  aria-selected={selected}
                  className={selected ? 'strong' : undefined}
                  onClick={() => setSelectedAttemptNum(item.number)}
                >
                  #{item.number} {translateTerm(VERIFY_STATE_TERMS, getVerifyState(item.status))}
                </ActionButton>
              );
            })}
          </div>
        ) : null}
      </section>

      <PublicationSection
        detail={detail}
        repoName={repoName}
        onUpdated={onUpdated}
        onRefresh={onRefresh}
        onInspectSymbol={onInspectSymbol}
      />

      <div className="ds-folds">
        {activeAttempt && analysis ? (
          <TechDetails
            key={`details-${detail.id}-${activeAttempt.number}-${verifyState}`}
            title="执行详情"
            // 失败时直接展开；其余情况跟随「显示技术细节」偏好
            defaultOpen={verifyState === 'failed' || undefined}
          >
            <ExecutionDetails
              detail={detail}
              attempt={activeAttempt}
              analysis={analysis}
              readOnly={isReadOnly}
              onInspectSymbol={onInspectSymbol}
            />
          </TechDetails>
        ) : null}
        <TechDetails title="生成任务技术信息">
          <GenerationTechInfo
            detail={detail}
            attempt={activeAttempt}
            repoName={repoName}
            readOnly={isReadOnly}
            onInspectSymbol={onInspectSymbol}
          />
        </TechDetails>
      </div>
    </div>
  );
}
