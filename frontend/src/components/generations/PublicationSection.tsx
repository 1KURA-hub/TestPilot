import { Alert, Modal, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { StudioIcon } from '../StudioIcon';
import {
  extractScenarioApiError,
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
  PULL_EVENT_STATE_LABEL,
  REGRESSION_OUTCOME_META,
  type LifecycleVisual,
  type Publication,
} from './publicationUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422, 500] });

function extractApiErrorFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as { error?: { message?: unknown }; detail?: unknown };
  if (typeof obj.error?.message === 'string' && obj.error.message.trim()) {
    return obj.error.message;
  }
  if (typeof obj.detail === 'string' && obj.detail.trim()) {
    return obj.detail;
  }
  return null;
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
            ? '当前不满足发布条件（可能基线提交已漂移、任务已过期或验证证据不完整），请刷新最新状态后核查。'
            : response.status === 403
              ? '无权限申请创建 Draft PR，请确认当前账号拥有项目权限且任务已获授权。'
              : response.status === 401
                ? '会话已过期，请重新登录后重试。'
                : '申请创建 Draft PR 失败，请稍后重试。';
        setPublishError({
          status: response.status,
          message:
            extractApiErrorFromPayload(apiError) ??
            (await extractScenarioApiError(response, fallback)),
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
            message="已申请发布，等候受信 CI 工作流创建 Draft PR"
            description={
              <span>
                平台仅登记发布请求并锁定独立分支 <code className="font-mono">{publication.head_branch}</code>{' '}
                与候选哈希 <code className="font-mono">{formatShortHash(publication.candidate_sha256)}</code>。
                请在仓库触发携带 <code>ci:publish</code> 专用凭证的工作流；同一任务与候选哈希只会创建唯一 Draft PR，不会自动合并。
              </span>
            }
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
            description="候选测试目前位于独立分支 Draft PR 中，尚未合入默认分支，不计入正式回归总数。平台不提供自动合并能力，请人工审查差异、验证及清理证据后决定是否合并。"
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
            description="请完成人工评审并手动合并。合并后仍须等待默认分支同步与常规全量回归实际收集并执行该测试，才会标记为已入库。"
          />
        );
      case 'rejected':
        return (
          <Alert
            type="error"
            showIcon
            data-testid="publication-banner"
            message="PR 审核已驳回（未入库）"
            description="人工审核已驳回本次 Draft PR，候选测试未合入默认分支，也不计入正式回归总数。请回到场景修订并重新执行验证。"
          />
        );
      case 'closed':
        return (
          <Alert
            type="error"
            showIcon
            data-testid="publication-banner"
            message="PR 未合并已关闭（未入库）"
            description="该 Draft PR 在合并前已关闭，候选测试未入库。历史验证、审批摘要与观测事件已保留供审计。"
          />
        );
      case 'changed':
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="PR 分支已变更，旧验证结果失效（禁止直接入库）"
            description="远端 PR 头提交与已验证的候选哈希不一致，已阻止旧审批结果合并入库。请同步最新代码并在场景下重新验证。"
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
              description="PR 已人工合并至默认分支，但尚未收到默认分支同步与常规回归运行证据。仅有合并记录不能证明测试已入库。"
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
              description="已完成默认分支常规回归对账，但默认分支快照中未找到匹配路径与名称的新测试定义，仍未计入已入库资产。"
            />
          );
        }
        if (reg.outcome === 'uncollected') {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="默认分支未收集到该用例（0 实例）· 尚未入库"
              description="默认分支快照中虽存在测试定义，但常规回归实际收集实例为 0，不能证明已入库。请检查测试发现规则与筛选配置。"
            />
          );
        }
        if (reg.outcome === 'skipped') {
          return (
            <Alert
              type="warning"
              showIcon
              data-testid="publication-banner"
              message="默认分支常规回归仅跳过（skipped）· 尚未入库"
              description="新增用例在常规回归中被标记为 skipped，仅跳过或选择性试跑不能证明已入库，当前保持已合并待回归状态。"
            />
          );
        }
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="已合并待回归 · 等待完整常规回归确认"
            description="仅当默认分支常规全量回归实际收集并执行该新增测试时，才会标记为已入库。"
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
              description="默认分支常规回归已确认收集并实际执行该测试，但执行结果为失败。已保留失败状态，请点击下方测试任务或运行报告排查根因。"
            />
          );
        }
        return (
          <Alert
            type="success"
            showIcon
            data-testid="publication-banner"
            message="已入库 · 默认分支常规回归已确认执行"
            description="新增测试已在合并提交或其后代提交的默认分支常规回归中被完整收集并执行通过，正式归档为项目 Git 测试资产。"
          />
        );
      case 'removed':
        return (
          <Alert
            type="warning"
            showIcon
            data-testid="publication-banner"
            message="已移除（历史记录已保留）"
            description="源文件已从默认分支删除或移出常规回归收集范围。原有的 Draft PR、合并提交、回归历史与关联场景仍完整保留。"
          />
        );
    }
  };

  return (
    <section
      style={{
        ...cardStyle,
        borderColor: pub
          ? pub.status === 'admitted' && latestReg?.outcome !== 'failed'
            ? 'var(--pass-border)'
            : pub.status === 'rejected' ||
                pub.status === 'closed' ||
                (pub.status === 'admitted' && latestReg?.outcome === 'failed')
              ? 'var(--fail-border)'
              : pub.status === 'changed' || pub.status === 'removed' || pub.status === 'merged'
                ? 'var(--heal-border)'
                : 'var(--border-subtle)'
          : blockers.length === 0
            ? 'var(--accent-indigo-border)'
            : 'var(--border-subtle)',
      }}
      data-testid="publication-section"
    >
      {/* Header */}
      <div className="between wrap" style={{ gap: 12, alignItems: 'flex-start' }}>
        <div className="stack gap4 min grow">
          <div className="row wrap gap6">
            <h3 className="row gap6">
              <StudioIcon name="branch" size={16} />
              Draft PR 发布与回归入库
            </h3>
            {pub && pubMeta ? (
              <span className={pubMeta.cls} data-testid="publication-status-pill">
                {pubMeta.dot ? <i className={`dot ${pubMeta.dot}`} /> : null}
                {pubMeta.label}
              </span>
            ) : blockers.length === 0 ? (
              <span className="pill ok tiny" data-testid="publish-ready-pill">
                允许申请发布
              </span>
            ) : (
              <span className="pill warn tiny" data-testid="publish-blocked-pill">
                暂不可发布（{blockers.length} 项阻断）
              </span>
            )}
            {!pub || pub.status !== 'admitted' ? (
              <span className="pill tiny" data-testid="candidate-excluded-badge">
                候选未计入正式回归总数
              </span>
            ) : null}
          </div>
          <div className="hint">
            {pub
              ? '同一任务与候选哈希仅对应唯一 Draft PR，重复操作或重复回调不会制造第二个 PR；平台不自动合并，也不直接修改 Git 源码。'
              : '验证通过后经人工确认申请创建 Draft PR。平台不直接编辑 Git 文件，也不自动合并；合并后须在默认分支常规回归实际执行才确认入库。'}
          </div>
        </div>

        <div className="row wrap gap6">
          {pub ? (
            <>
              {safePrUrl ? (
                <a
                  href={safePrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn sm"
                  data-testid="publication-pr-link"
                >
                  <StudioIcon name="out" size={13} />
                  {prNumber ? `打开 PR #${prNumber}` : '打开 Draft PR'}
                </a>
              ) : null}
              {safeSourceUrl ? (
                <a
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn sm"
                >
                  <StudioIcon name="code" size={13} />
                  默认分支源码
                </a>
              ) : null}
              {pub.sid && onInspectSymbol ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => onInspectSymbol(detail.repository_id, pub.sid!)}
                >
                  <StudioIcon name="cases" size={13} />
                  查看测试用例
                </button>
              ) : null}
            </>
          ) : (
            <Tooltip
              title={
                blockers.length > 0
                  ? `存在发布阻断：${blockerItems.map((b) => b.label).join('；')}`
                  : '确认后将由受信 CI 在独立分支创建 Draft PR，不会自动合并'
              }
            >
              <span>
                <button
                  type="button"
                  className="btn primary sm"
                  disabled={!canPublish}
                  onClick={() => {
                    setPublishError(null);
                    setConfirmOpen(true);
                  }}
                  data-testid="request-draft-pr-btn"
                >
                  <StudioIcon name="branch" size={14} />
                  {publishing ? '提交中...' : '申请创建 Draft PR'}
                </button>
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* 5-stage lifecycle strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 8,
        }}
        aria-label="发布与回归入库生命周期"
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
            <div className="sm bold" style={{ color: 'var(--heal-fg)' }}>
              当前不允许申请创建 Draft PR，阻断原因如下：
            </div>
            <div className="stack gap6">
              {blockerItems.map((item) => (
                <div
                  key={item.code}
                  style={{
                    background: 'var(--bg-card)',
                    border: `1px solid ${
                      item.severity === 'error' ? 'var(--fail-border)' : 'var(--heal-border)'
                    }`,
                    borderRadius: 8,
                    padding: '8px 10px',
                    display: 'grid',
                    gap: 3,
                  }}
                >
                  <div className="row wrap gap6">
                    <span className="sm bold">{item.label}</span>
                    <code className="tiny font-mono muted">{item.code}</code>
                  </div>
                  <div className="tiny muted">{item.detail}</div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <Alert
            type="success"
            showIcon
            data-testid="publish-ready-banner"
            message="满足 Draft PR 发布门禁"
            description="隔离验证、测试收集、三次无重试通过、关联回归、可控反例与数据清理核验均已通过，基线提交未漂移且目标路径位于受控测试根内。点击右上角「申请创建 Draft PR」完成人工确认后，将由受信 CI 流程发起 Draft PR（不自动合并）。"
          />
        )
      ) : (
        <>
          {/* Contextual banner */}
          {renderPublicationBanner(pub)}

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
                默认分支常规回归核验记录（{regressions.length}）
              </span>
              <span className="tiny muted">
                仅接收合并提交或其后代的常规全量回归；跳过/未收集/试跑不计入入库
              </span>
            </div>

            {regressions.length === 0 ? (
              <div className="tiny muted">
                暂无默认分支常规回归对账记录。PR 人工合并后，触发默认分支常规回归并同步快照即可自动核验。
              </div>
            ) : (
              <div className="stack gap6">
                {regressions
                  .slice()
                  .reverse()
                  .map((reg, idx) => {
                    const meta = REGRESSION_OUTCOME_META[reg.outcome];
                    const commitUrl = buildGithubCommitUrl(pub.repo, reg.commit_sha);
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
                            <span className={`${meta.cls} tiny`}>{meta.label}</span>
                            <span className="tiny font-mono muted">
                              commit:{' '}
                              {commitUrl ? (
                                <a
                                  href={commitUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="link accent"
                                  title={reg.commit_sha}
                                >
                                  {formatShortSha(reg.commit_sha)}
                                </a>
                              ) : (
                                formatShortSha(reg.commit_sha)
                              )}
                            </span>
                            {reg.result_id ? (
                              <span className="pill tiny font-mono">
                                result #{reg.result_id}
                              </span>
                            ) : null}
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
        </>
      )}

      {/* Confirmation Modal */}
      <Modal
        title="确认申请创建 Draft PR"
        open={confirmOpen}
        width={540}
        footer={null}
        destroyOnClose
        onCancel={() => !publishing && setConfirmOpen(false)}
      >
        <div className="stack gap12">
          <Alert
            type="info"
            showIcon
            message="仅创建 Draft PR，不会自动合并，也不在平台直接改写 Git 文件"
            description="提交后将由仓库内受保护的 CI 工作流（ci:publish 专用凭证）复核基线与制品哈希并在独立分支创建 Draft PR。人工合并后，仍须等待默认分支常规回归实际执行才确认入库。"
          />

          <div
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: '12px 14px',
              display: 'grid',
              gap: 6,
            }}
            className="tiny font-mono"
          >
            <div>
              仓库：{repoName ?? `Repo #${detail.repository_id}`}
            </div>
            <div>
              测试框架：{detail.request.framework} · 测试根：{detail.request.root}
            </div>
            <div style={{ wordBreak: 'break-all' }}>
              目标文件：{detail.request.target_path}
            </div>
            <div>
              锁定基线 SHA：{formatShortSha(detail.request.commit_sha)}（审批版本 v{detail.approval.version}）
            </div>
            {latestEvidence ? (
              <>
                <div>candidate_sha256：{formatShortHash(latestEvidence.candidate_sha256)}</div>
                <div>artifact_sha256：{formatShortHash(latestEvidence.artifact_sha256)}</div>
              </>
            ) : null}
          </div>

          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={publishing}
                onClick={() => setConfirmOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={publishing}
                onClick={() => void handlePublishConfirm()}
                data-testid="confirm-draft-pr-btn"
              >
                {publishing ? '提交申请中...' : '确认申请创建 Draft PR'}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </section>
  );
}
