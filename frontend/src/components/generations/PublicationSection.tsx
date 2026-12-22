import { Alert, Modal } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import '../scenarios/design.css';
import { TEST_TYPE_LABEL } from '../scenarios/scenarioUtils';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, MetaList, StatusBadge, TechDetails, type StatusKind } from '../ui';
import {
  extractGenerationApiError,
  formatShortHash,
  formatShortSha,
  isAbortError,
  safeGithubUrl,
  type GenerationDetail,
} from './generationUtils';
import {
  ANCESTRY_LABEL,
  buildGithubActionsRunUrl,
  buildGithubCommitUrl,
  describePublishBlocker,
  getLatestRegression,
  getPrNumber,
  getPublicationLifecycleStages,
  PUBLICATION_STATUS_META,
  PUBLISH_BLOCKER_META,
  PULL_EVENT_STATE_LABEL,
  REGRESSION_OUTCOME_META,
  type LifecycleVisual,
  type Publication,
  type PublicationRegression,
} from './publicationUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422, 500] });

const insetStyle: React.CSSProperties = {
  background: 'var(--bg-inset)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 10,
  padding: '10px 12px',
};

const PUBLICATION_STATUS_KIND: Record<Publication['status'], StatusKind> = {
  requested: 'running',
  draft: 'pending_review',
  review: 'pending_review',
  rejected: 'failed',
  closed: 'failed',
  changed: 'flaky_passed',
  merged: 'running',
  admitted: 'passed',
  removed: 'skipped',
};

const REGRESSION_OUTCOME_KIND: Record<PublicationRegression['outcome'], StatusKind> = {
  passed: 'passed',
  failed: 'failed',
  skipped: 'skipped',
  uncollected: 'flaky_passed',
  missing: 'flaky_passed',
};

function lifecycleColors(state: LifecycleVisual): {
  borderColor: string;
  bg: string;
  fg: string;
  marker: string;
} {
  switch (state) {
    case 'done':
      return {
        borderColor: 'var(--pass-border)',
        bg: 'var(--bg-inset)',
        fg: 'var(--pass-fg)',
        marker: '✓',
      };
    case 'active':
      return {
        borderColor: 'var(--accent-indigo-border)',
        bg: 'var(--accent-indigo-soft)',
        fg: 'var(--accent-indigo-text)',
        marker: '●',
      };
    case 'warn':
      return {
        borderColor: 'var(--heal-border)',
        bg: 'var(--heal-bg)',
        fg: 'var(--heal-fg)',
        marker: '!',
      };
    case 'failed':
      return {
        borderColor: 'var(--fail-border)',
        bg: 'var(--fail-bg)',
        fg: 'var(--fail-fg)',
        marker: '✕',
      };
    default:
      return {
        borderColor: 'var(--border-subtle)',
        bg: 'var(--bg-inset)',
        fg: 'var(--text-muted)',
        marker: '○',
      };
  }
}

export interface PublicationSectionProps {
  detail: GenerationDetail;
  repoName?: string;
  onUpdated: (next: GenerationDetail) => void;
  onRefresh: () => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}

export function PublicationSection({
  detail,
  repoName,
  onUpdated,
  onRefresh,
  onInspectSymbol,
}: PublicationSectionProps) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<{
    status?: number;
    message: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setConfirmOpen(false);
    setPublishError(null);
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [detail.id]);

  const blockers = useMemo(
    () => (Array.isArray(detail.publish_blockers) ? detail.publish_blockers : []),
    [detail.publish_blockers],
  );
  const blockerItems = useMemo(
    () => blockers.map((code) => describePublishBlocker(code)),
    [blockers],
  );

  const pub: Publication | null = detail.publication ?? null;
  const pubMeta = pub ? PUBLICATION_STATUS_META[pub.status] : null;
  const latestReg = getLatestRegression(pub);
  const prNumber = getPrNumber(pub);
  const stages = useMemo(() => getPublicationLifecycleStages(detail), [detail]);
  const latestAttempt = detail.attempts[detail.attempts.length - 1] ?? null;
  const latestEvidence = latestAttempt?.evidence ?? null;

  const canPublish = !pub && blockers.length === 0 && !publishing;
  const safePrUrl = safeGithubUrl(pub?.pr_url);
  const safeSourceUrl = safeGithubUrl(pub?.source_url);
  const safeMergeCommitUrl = buildGithubCommitUrl(pub?.repo, pub?.merge_sha);
  const regressions = pub?.regressions ?? [];
  const events = pub?.events ?? [];

  const handlePublishConfirm = async () => {
    if (publishing || pub || blockers.length > 0) return;
    setPublishError(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPublishing(true);
    try {
      const { data, error: apiError, response } = await scopedClient.POST(
        '/api/v1/generations/{id}/publish',
        {
          params: { path: { id: detail.id } },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setConfirmOpen(false);
        setPublishError(null);
        onUpdated(data);
      } else {
        setConfirmOpen(false);
        const fallback =
          response.status === 409
            ? '当前不满足提交条件，请刷新后查看原因。'
            : response.status === 403
              ? '当前账号没有权限创建 Draft PR。'
              : response.status === 401
                ? '会话已过期，请重新登录后重试。'
                : '申请创建 Draft PR 失败，请稍后重试。';
        setPublishError({
          status: response.status,
          message: extractGenerationApiError(apiError, fallback, PUBLISH_BLOCKER_META),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setConfirmOpen(false);
      setPublishError({ message: '网络异常，无法提交 Draft PR 发布申请，请重试。' });
    } finally {
      if (!controller.signal.aborted) {
        setPublishing(false);
      }
    }
  };

  const renderPublicationBanner = (publication: Publication) => {
    const reg = getLatestRegression(publication);
    switch (publication.status) {
      case 'requested':
        return (
          <Alert
            type="info"
            showIcon
            data-testid="publication-banner"
            message="已申请，等待仓库 CI 创建 Draft PR"
            description="请在 GitHub 上运行发布工作流。同一个生成任务只会创建一个 Draft PR，不会自动合并。"
          />
        );
      case 'draft':
        return (
          <Alert
            type="info"
            showIcon
            data-testid="publication-banner"
            message={
              prNumber ? `Draft PR #${prNumber} 已创建，等待人工审核` : 'Draft PR 已创建，等待人工审核'
            }
            description="新测试还没有合入默认分支，不计入正式回归用例。请核对代码改动和验证结果，再决定是否合并；平台不会自动合并。"
          />
        );
      case 'review':
        return (
          <Alert
            type="info"
            showIcon
            data-testid="publication-banner"
            message={
              prNumber ? `PR #${prNumber} 审核中（仍需人工合并）` : 'PR 审核中（仍需人工合并）'
            }
            description="请完成审核并手动合并。合并后，默认分支的完整回归实际执行过这条测试，才会标记为已入库。"
          />
        );
      case 'rejected':
        return (
          <Alert
            type="error"
            showIcon
            data-testid="publication-banner"
            message="PR 审核已驳回（未入库）"
            description="新测试没有合入默认分支，不计入正式回归用例。请根据审核意见修改场景，再重新验证。"
          />
        );
      case 'closed':
        return (
          <Alert
            type="error"
            showIcon
            data-testid="publication-banner"
            message="PR 未合并已关闭（未入库）"
            description="Draft PR 在合并前已关闭，新测试没有入库。之前的验证和审核记录仍可查看。"
          />
        );
      case 'changed':
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="PR 分支已变更，旧验证结果失效（禁止直接入库）"
            description="PR 中的代码与验证时不一致，之前的结论不能用于入库。请同步最新代码后重新验证。"
          />
        );
      case 'merged': {
        if (!reg) {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="已合并待回归 · 尚未确认入库"
              description="PR 已合并，但还没有收到默认分支的回归结果。只有合并记录不能证明测试已入库。"
            />
          );
        }
        if (reg.outcome === 'missing') {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="合并后未发现新增用例 · 尚未入库"
              description="默认分支中没有找到同名同路径的新测试。请确认合并的内容是否完整。"
            />
          );
        }
        if (reg.outcome === 'uncollected') {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="默认分支未收集到该用例 · 尚未入库"
              description="默认分支中有这条测试，但回归没有执行它。请检查文件命名规则和用例筛选配置。"
            />
          );
        }
        if (reg.outcome === 'skipped') {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="默认分支常规回归仅跳过 · 尚未入库"
              description="回归跳过了这条测试，没有实际执行，不能证明已入库。请检查跳过条件。"
            />
          );
        }
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="已合并待回归 · 等待完整常规回归确认"
            description="默认分支的完整回归实际执行过这条测试后，才会标记为已入库。"
          />
        );
      }
      case 'admitted':
        if (reg?.outcome === 'failed') {
          return (
            <Alert
              type="error"
              showIcon
              data-testid="publication-banner"
              message="已入库（最近常规回归执行失败）"
              description="默认分支的回归已执行这条测试，但结果是失败。请打开下方的测试任务或报告排查原因。"
            />
          );
        }
        return (
          <Alert
            type="success"
            showIcon
            data-testid="publication-banner"
            message="已入库 · 默认分支常规回归已确认执行"
            description="合并后的默认分支回归已执行这条测试并通过，它现在是正式的回归用例。"
          />
        );
      case 'removed':
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="已移除（历史记录已保留）"
            description="这条测试已从默认分支删除，或不再被回归执行。之前的 PR、回归记录和场景仍可查看。"
          />
        );
    }
  };

  return (
    <section className="ds-card" data-testid="publication-section">
      <div className="ds-between">
        <div className="ds-list-main">
          <h3 className="ds-heading" style={{ fontSize: 15 }}>
            提交 Draft PR
          </h3>
          <div className="ds-row" style={{ marginTop: 6 }}>
            {pub && pubMeta ? (
              <span data-testid="publication-status-pill">
                <StatusBadge status={PUBLICATION_STATUS_KIND[pub.status]} label={pubMeta.label} />
              </span>
            ) : blockers.length === 0 ? (
              <span data-testid="publish-ready-pill">
                <StatusBadge status="passed" label="可以提交" />
              </span>
            ) : (
              <span data-testid="publish-blocked-pill">
                <StatusBadge status="neutral" label={`暂时不能提交（${blockers.length} 项）`} />
              </span>
            )}
            {!pub || pub.status !== 'admitted' ? (
              <span className="ds-hint" data-testid="candidate-excluded-badge">
                还没有计入正式回归用例
              </span>
            ) : null}
          </div>
        </div>

        <div className="ds-row">
          {pub ? (
            <>
              {safePrUrl ? (
                <a
                  href={safePrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="publication-pr-link"
                >
                  {prNumber ? `打开 PR #${prNumber}` : '打开 Draft PR'}
                </a>
              ) : null}
              {safeSourceUrl ? (
                <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer">
                  查看源码
                </a>
              ) : null}
              {pub.sid && onInspectSymbol ? (
                <ActionButton onClick={() => onInspectSymbol(detail.repository_id, pub.sid!)}>
                  查看测试用例
                </ActionButton>
              ) : null}
            </>
          ) : isReadOnly ? null : (
            <ActionButton
              variant="primary"
              disabled={!canPublish}
              loading={publishing}
              onClick={() => {
                setPublishError(null);
                setConfirmOpen(true);
              }}
              data-testid="request-draft-pr-btn"
            >
              申请创建 Draft PR
            </ActionButton>
          )}
        </div>
      </div>

      {/* 5-stage lifecycle strip */}
      {pub ? (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 8,
        }}
        aria-label="从提交到入库的进度"
      >
        {stages.map((st) => {
          const colors = lifecycleColors(st.state);
          return (
            <div
              key={st.key}
              data-pub-stage={st.key}
              data-pub-stage-state={st.state}
              style={{
                border: `1px solid ${colors.borderColor}`,
                background: colors.bg,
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
                <span className="tiny font-mono bold" style={{ color: colors.fg }}>
                  {colors.marker}
                </span>
              </div>
              <div className="tiny font-mono" style={{ color: colors.fg }}>
                {st.summary}
              </div>
            </div>
          );
        })}
      </div>
      ) : null}

      {/* Publish error (recoverable) */}
      {publishError ? (
        <Alert
          type="error"
          showIcon
          data-testid="publish-error-alert"
          message={
            publishError.status === 409
              ? '发布申请冲突'
              : publishError.status === 403
                ? '无发布申请权限'
                : '发布申请失败'
          }
          description={publishError.message}
          action={
            <div className="row gap6">
              {publishError.status === 409 ? (
                <button type="button" className="btn sm" onClick={onRefresh}>
                  刷新最新状态
                </button>
              ) : canPublish ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => void handlePublishConfirm()}
                >
                  重试申请
                </button>
              ) : null}
            </div>
          }
        />
      ) : null}

      {/* Pre-publish gate view */}
      {!pub ? (
        blockers.length > 0 ? (
          <div
            data-testid="publish-blockers-list"
            style={{
              ...insetStyle,
              borderColor: 'var(--heal-border)',
              display: 'grid',
              gap: 8,
            }}
          >
            {blockerItems.map((item) => (
              <div key={item.code}>
                <div className="ds-issue-title">{item.label}</div>
                <div className="ds-list-sub">{item.detail}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="ds-hint" data-testid="publish-ready-banner">
            提交后由仓库 CI 在新分支创建 Draft PR，需要人工审核和合并，平台不会自动合并。
          </p>
        )
      ) : (
        <>
          {/* Contextual banner */}
          {renderPublicationBanner(pub)}

          {/* Forward links */}
          {latestReg ? (
            <div className="row wrap gap8">
              <button
                type="button"
                className="btn sm"
                onClick={() => navigate(`${TASKS_PATH}/${latestReg.group_id}`)}
              >
                <StudioIcon name="layers" size={13} />
                查看最新回归测试任务 #{latestReg.group_id}
              </button>
              {latestReg.run_id ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => navigate(`/runs/${latestReg.run_id}/report`)}
                >
                  <StudioIcon name="doc" size={13} />
                  查看最新运行报告 #{latestReg.run_id}
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Default-branch collection & regression history */}
          <div style={insetStyle} className="stack gap8" data-testid="publication-regressions">
            <div className="between wrap" style={{ gap: 6 }}>
              <span className="sm bold">
                默认分支回归记录（{regressions.length}）
              </span>
              <span className="tiny muted">只统计合并之后的完整回归，跳过或未执行不算入库</span>
            </div>

            {regressions.length === 0 ? (
              <div className="tiny muted">
                还没有回归记录。PR 合并并在默认分支执行回归后，会自动显示在这里。
              </div>
            ) : (
              <div className="stack gap6">
                {regressions
                  .slice()
                  .reverse()
                  .map((reg, idx) => {
                    const meta = REGRESSION_OUTCOME_META[reg.outcome];
                    return (
                      <div
                        key={`${reg.group_id}-${reg.commit_sha}-${idx}`}
                        style={{
                          background: 'var(--bg-card)',
                          border: `1px solid ${
                            reg.outcome === 'passed'
                              ? 'var(--pass-border)'
                              : reg.outcome === 'failed' || reg.outcome === 'missing'
                                ? 'var(--fail-border)'
                                : 'var(--heal-border)'
                          }`,
                          borderRadius: 8,
                          padding: '8px 10px',
                          display: 'grid',
                          gap: 6,
                        }}
                      >
                        <div className="between wrap" style={{ gap: 8 }}>
                          <div className="row wrap gap6">
                            <StatusBadge
                              compact
                              status={REGRESSION_OUTCOME_KIND[reg.outcome]}
                              label={meta.label}
                            />
                          </div>
                          <div className="row wrap gap6">
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => navigate(`${TASKS_PATH}/${reg.group_id}`)}
                            >
                              测试任务 #{reg.group_id}
                            </button>
                            {reg.run_id ? (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() => navigate(`/runs/${reg.run_id}/report`)}
                              >
                                报告 #{reg.run_id}
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="tiny muted">{meta.detail}</div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          <TechDetails title="发布技术信息" summary={`${events.length} 条 PR 事件`}>
            <div className="ds-field" style={{ gap: 12 }}>
          {/* PR & Merge & Digest Metadata Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 10,
            }}
          >
            <div style={insetStyle} className="stack gap4">
              <div className="tiny muted">发布分支与基线</div>
              <div className="tiny font-mono" style={{ wordBreak: 'break-all' }}>
                head: <b>{pub.head_branch}</b>
              </div>
              <div className="tiny font-mono muted">
                base: {pub.branch} · {formatShortSha(pub.baseline)}
              </div>
            </div>

            <div style={insetStyle} className="stack gap4">
              <div className="tiny muted">审核与合并提交</div>
              <div className="tiny font-mono">
                PR：{safePrUrl ? (
                  <a
                    href={safePrUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="link accent"
                  >
                    {prNumber ? `#${prNumber}` : '查看 PR'}
                  </a>
                ) : (
                  <span className="muted">待 CI 创建</span>
                )}
              </div>
              <div className="tiny font-mono">
                merge:{' '}
                {pub.merge_sha ? (
                  safeMergeCommitUrl ? (
                    <a
                      href={safeMergeCommitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="link accent"
                      title={pub.merge_sha}
                    >
                      {formatShortSha(pub.merge_sha)}
                    </a>
                  ) : (
                    <span title={pub.merge_sha}>{formatShortSha(pub.merge_sha)}</span>
                  )
                ) : (
                  <span className="muted">未合并</span>
                )}
              </div>
            </div>

            <div style={insetStyle} className="stack gap4">
              <div className="tiny muted">目标用例与测试根</div>
              <div className="tiny font-mono" style={{ wordBreak: 'break-all' }}>
                <b>{pub.path}</b>
              </div>
              <div className="tiny font-mono muted" style={{ wordBreak: 'break-all' }}>
                {pub.root} · {pub.name}
              </div>
            </div>

            <div style={insetStyle} className="stack gap4">
              <div className="tiny muted">锁定摘要与幂等键</div>
              <div className="tiny font-mono" title={pub.candidate_sha256}>
                candidate: {formatShortHash(pub.candidate_sha256)}
              </div>
              <div className="tiny font-mono muted" title={pub.artifact_sha256}>
                artifact: {formatShortHash(pub.artifact_sha256)}
              </div>
              <div className="tiny font-mono muted" title={pub.approval_digest}>
                approval: {formatShortHash(pub.approval_digest)}
              </div>
            </div>
          </div>

          {regressions.length > 0 ? (
            <MetaList
              dense
              columns={1}
              items={regressions.map((reg) => {
                const commitUrl = buildGithubCommitUrl(pub.repo, reg.commit_sha);
                return {
                  label: `测试任务 #${reg.group_id} 的回归提交`,
                  mono: true,
                  value: (
                    <>
                      {commitUrl ? (
                        <a href={commitUrl} target="_blank" rel="noopener noreferrer">
                          {reg.commit_sha}
                        </a>
                      ) : (
                        reg.commit_sha
                      )}
                      {reg.result_id ? ` · result #${reg.result_id}` : ''}
                    </>
                  ),
                };
              })}
            />
          ) : null}

          {/* PR Observation Event Timeline */}
          <div style={insetStyle} className="stack gap8" data-testid="publication-events">
            <div className="between wrap" style={{ gap: 6 }}>
              <span className="sm bold">
                PR 状态与受信回调事件（{events.length}）
              </span>
              <span className="tiny muted">
                由受保护工作流校验仓库与事件来源后按序回传，重放幂等
              </span>
            </div>

            {events.length === 0 ? (
              <div className="tiny muted">
                尚未收到受信 CI 回传的 PR 事件，请确认发布工作流已运行。
              </div>
            ) : (
              <div className="stack gap6">
                {events.map((ev, idx) => {
                  const stMeta = PULL_EVENT_STATE_LABEL[ev.state];
                  const runUrl = buildGithubActionsRunUrl(pub.repo, ev.run_id);
                  return (
                    <div
                      key={`${ev.run_id}-${ev.run_number}-${ev.attempt}-${idx}`}
                      style={{
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 8,
                        padding: '8px 10px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div className="row wrap gap6">
                        <span className="pill tiny font-mono">#{idx + 1}</span>
                        <span className={`${stMeta.cls} tiny`}>{stMeta.label}</span>
                        <span className="pill tiny font-mono">
                          {ev.action} · {ev.event}
                        </span>
                        <span className="tiny font-mono">PR #{ev.number}</span>
                        <span className="tiny font-mono muted" title={ev.head_sha}>
                          head:{formatShortSha(ev.head_sha)}
                        </span>
                        {ev.merge_sha ? (
                          <span className="tiny font-mono muted" title={ev.merge_sha}>
                            merge:{formatShortSha(ev.merge_sha)}
                          </span>
                        ) : null}
                        {ev.ancestry ? (
                          <span className="pill tiny font-mono">
                            {ANCESTRY_LABEL[ev.ancestry]}
                          </span>
                        ) : null}
                        {ev.full_regression ? (
                          <span className="pill ok tiny">常规全量回归</span>
                        ) : null}
                      </div>
                      <div className="row wrap gap6">
                        {ev.group_id ? (
                          <button
                            type="button"
                            className="quiet tiny font-mono"
                            style={{ padding: 0 }}
                            onClick={() => navigate(`${TASKS_PATH}/${ev.group_id}`)}
                          >
                            测试任务 #{ev.group_id}
                          </button>
                        ) : null}
                        {runUrl ? (
                          <a
                            href={runUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="quiet tiny font-mono"
                          >
                            Actions #{ev.run_number}
                          </a>
                        ) : (
                          <span className="tiny font-mono muted">
                            run #{ev.run_number} (attempt {ev.attempt})
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
            </div>
          </TechDetails>
        </>
      )}

      {!pub && blockers.length > 0 ? (
        <TechDetails title="发布技术信息">
          <MetaList
            dense
            columns={1}
            items={[{ label: '不满足的条件', value: blockers.join('、'), mono: true }]}
          />
        </TechDetails>
      ) : null}

      {/* Confirmation Modal */}
      <Modal
        title="确认申请创建 Draft PR"
        open={confirmOpen}
        width={540}
        footer={null}
        destroyOnClose
        onCancel={() => !publishing && setConfirmOpen(false)}
      >
        <div className="cx-app ds-portal">
          <Alert
            type="info"
            showIcon
            message="仅创建 Draft PR，不会自动合并"
            description="仓库 CI 会在新分支创建 Draft PR。人工合并并在默认分支执行过后，才计入正式回归用例。"
          />

          <MetaList
            columns={1}
            items={[
              { label: '仓库', value: repoName ?? `#${detail.repository_id}` },
              { label: '测试类型', value: TEST_TYPE_LABEL[detail.request.framework] },
              { label: '新增文件', value: detail.request.target_path },
            ]}
          />
          <TechDetails defaultOpen={false}>
            <MetaList
              dense
              columns={1}
              items={[
                { label: '测试框架', value: detail.request.framework, mono: true },
                { label: '测试目录', value: detail.request.root, mono: true },
                { label: '基线提交', value: detail.request.commit_sha, mono: true },
                { label: '场景版本', value: `v${detail.approval.version}`, mono: true },
                { label: '发布凭证权限', value: 'ci:publish', mono: true },
                { label: 'candidate_sha256', value: latestEvidence?.candidate_sha256, mono: true },
                { label: 'artifact_sha256', value: latestEvidence?.artifact_sha256, mono: true },
              ]}
            />
          </TechDetails>

          <div className="ds-actions">
            <ActionButton disabled={publishing} onClick={() => setConfirmOpen(false)}>
              取消
            </ActionButton>
            <ActionButton
              variant="primary"
              loading={publishing}
              onClick={() => void handlePublishConfirm()}
              data-testid="confirm-draft-pr-btn"
            >
              确认申请创建 Draft PR
            </ActionButton>
          </div>
        </div>
      </Modal>
    </section>
  );
}
