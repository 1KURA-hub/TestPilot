import { Alert } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, MetaList, StatusBadge, TechDetails } from '../ui';
import {
  extractGenerationApiError,
  isAbortError,
  safeGithubUrl,
  type GenerationDetail,
} from './generationUtils';
import { RegressionRecords } from './publication/PublicationRecords';
import { PublicationStatusNote } from './publication/PublicationStatusNote';
import { PublicationTechInfo } from './publication/PublicationTechInfo';
import { PublishConfirmModal } from './publication/PublishConfirmModal';
import {
  describePublishBlocker,
  getLatestRegression,
  getPrNumber,
  getPublicationLifecycleStages,
  PUBLICATION_STATUS_KIND,
  PUBLICATION_STATUS_META,
  PUBLISH_BLOCKER_META,
} from './publicationUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422, 500] });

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

  // 冲突说明页面不是最新状态；拿到新状态后，原因已在下方列出
  useEffect(() => {
    setPublishError((prev) => (prev?.status === 409 ? null : prev));
  }, [detail]);

  // 快照过期和场景有新版本都会加入 stale，后端没有去重
  const blockers = useMemo(() => [...new Set(detail.publish_blockers ?? [])], [detail.publish_blockers]);
  const blocked = blockers.length > 0;

  const pub = detail.publication ?? null;
  const latestReg = getLatestRegression(pub);
  const prNumber = getPrNumber(pub);
  const stages = useMemo(() => getPublicationLifecycleStages(detail), [detail]);
  const safePrUrl = safeGithubUrl(pub?.pr_url);
  const safeSourceUrl = safeGithubUrl(pub?.source_url);

  const handlePublishConfirm = async () => {
    if (publishing || pub || blocked) return;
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

  const renderState = () => {
    if (pub) {
      return (
        <StatusBadge
          data-testid="publication-status-pill"
          status={PUBLICATION_STATUS_KIND[pub.status]}
          label={PUBLICATION_STATUS_META[pub.status].label}
        />
      );
    }
    if (blocked) {
      return (
        <StatusBadge
          data-testid="publish-blocked-pill"
          status="neutral"
          label={`暂时不能提交（${blockers.length} 项）`}
        />
      );
    }
    // 访客不能提交，下方说明当前进展
    return isReadOnly ? null : (
      <StatusBadge data-testid="publish-ready-pill" status="passed" label="可以提交" />
    );
  };

  return (
    <section className="ds-card" data-testid="publication-section">
      <div className="ds-between">
        <div className="ds-list-main">
          <h3 className="ds-heading" style={{ fontSize: 15 }}>
            提交 Draft PR
          </h3>
          <div className="ds-row" style={{ marginTop: 6 }}>
            {renderState()}
            {pub?.status !== 'admitted' ? (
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
              disabled={blocked}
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
            publishError.status === 409 ? (
              <ActionButton size="small" onClick={onRefresh}>
                刷新最新状态
              </ActionButton>
            ) : !pub && !blocked ? (
              <ActionButton size="small" onClick={() => void handlePublishConfirm()}>
                重试申请
              </ActionButton>
            ) : undefined
          }
        />
      ) : null}

      {pub ? (
        <>
          <section aria-label="从提交到入库的进度">
            <dl className="ds-metrics">
              {stages.map((stage) => (
                <div key={stage.key} data-pub-stage={stage.key}>
                  <dt>{stage.label}</dt>
                  <dd>
                    <StatusBadge compact status={stage.status} label={stage.summary} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <PublicationStatusNote publication={pub} readOnly={isReadOnly} />

          {latestReg ? (
            <div className="ds-row">
              <ActionButton
                size="small"
                icon={<StudioIcon name="layers" size={13} />}
                onClick={() => navigate(`${TASKS_PATH}/${latestReg.group_id}`)}
              >
                查看最新回归测试任务 #{latestReg.group_id}
              </ActionButton>
              {latestReg.run_id ? (
                <ActionButton
                  size="small"
                  icon={<StudioIcon name="doc" size={13} />}
                  onClick={() => navigate(`/runs/${latestReg.run_id}/report`)}
                >
                  查看最新运行报告 #{latestReg.run_id}
                </ActionButton>
              ) : null}
            </div>
          ) : null}

          <RegressionRecords items={pub.regressions ?? []} />
          <PublicationTechInfo publication={pub} />
        </>
      ) : blocked ? (
        <>
          <div className="ds-field" style={{ gap: 12 }} data-testid="publish-blockers-list">
            {blockers.map(describePublishBlocker).map((item) => (
              <div key={item.code}>
                <div className="ds-issue-title">{item.label}</div>
                {isReadOnly ? null : <div className="ds-list-sub">{item.detail}</div>}
              </div>
            ))}
          </div>
          <TechDetails title="发布技术信息">
            <MetaList
              dense
              columns={1}
              items={[{ label: '不满足的条件', value: blockers.join('、'), mono: true }]}
            />
          </TechDetails>
        </>
      ) : (
        <p className="ds-hint" data-testid="publish-ready-banner">
          {isReadOnly
            ? '验证已通过，还没有提交 Draft PR。'
            : '提交后由仓库 CI 在新分支创建 Draft PR，需要人工审核和合并，平台不会自动合并。'}
        </p>
      )}

      <PublishConfirmModal
        detail={detail}
        repoName={repoName}
        open={confirmOpen}
        publishing={publishing}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void handlePublishConfirm()}
      />
    </section>
  );
}
