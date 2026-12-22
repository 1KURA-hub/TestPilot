import { App as AntdApp, Input, Modal } from 'antd';
import { useId, useMemo, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../api/client';
import { readApiErrorMessage, translateApiError, type ErrorMessages } from '../api/requestErrors';
import { useSession } from '../contexts/SessionContext';
import { TRIAGE_CATEGORY_TERMS, translateTerm } from '../i18n/terms';
import { extractBugId } from './cases/caseConstants';
import { KNOWLEDGE_ERRORS } from './knowledge/knowledgeUtils';
import { describeResultReason, type Result } from './report/reportUtils';
import { StudioIcon } from './StudioIcon';
import { ActionButton, EmptyState } from './ui';

type Analysis = ApiSchemas['Analysis'];
type Cluster = ApiSchemas['Cluster'];

export interface AnalysisPanelProps {
  runId: number;
  analysis: Analysis;
  results: readonly Result[];
  /** 公开分享页：只展示结论，不提供操作，也不提示登录 */
  readOnly?: boolean;
  onUpdated?: (analysis: Analysis) => void;
  onSelectResult?: (resultId: number) => void;
}

// 限流（429）由全局提示统一处理，其余错误在这里转换成中文说明
const analysisClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 500, 502, 503],
});

const ANALYSIS_ERRORS: ErrorMessages = [
  [/Run still active/i, '测试还在执行，结束后再分析。'],
  [/Unknown failure cluster/i, '失败原因已更新，请刷新报告后重试。'],
  ...KNOWLEDGE_ERRORS,
];

function CauseItem({
  cluster,
  number,
  resultById,
  onSelectResult,
  onWriteKb,
}: {
  cluster: Cluster;
  number: number;
  resultById: ReadonlyMap<number, Result>;
  onSelectResult?: (resultId: number) => void;
  /** 未提供时不显示写入入口 */
  onWriteKb?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const category = translateTerm(TRIAGE_CATEGORY_TERMS, cluster.category, '待确认原因');
  // 分享页不返回具体原因，root_cause 的内容是分类代码
  const hasCause = cluster.root_cause !== cluster.category;
  const root = resultById.get(cluster.root_result_id);
  const reason = root ? describeResultReason(root) : null;
  const affected = [
    ...cluster.result_ids.map((id) => ({
      id,
      note: id === cluster.root_result_id && cluster.result_ids.length > 1 ? '代表用例' : null,
    })),
    ...cluster.downstream_result_ids.map((id) => ({ id, note: '受其他失败影响' })),
  ];
  const facts = [
    hasCause ? `初步判断：${category}` : null,
    reason && reason !== category ? reason : null,
    `影响 ${affected.length} 条用例`,
    `置信度 ${Math.round(cluster.confidence * 100)}%`,
  ].filter(Boolean);
  const reference = cluster.related_chunks[0] ?? null;
  const bugId = reference ? extractBugId(reference.title) : null;

  return (
    <li className="rp-cause">
      <h3>
        <button
          type="button"
          className="rp-cause-title"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="rp-cause-number">{number}</span>
          <span className={open ? 'rp-cause-text' : 'rp-cause-text rp-cause-text--clamp'}>
            {hasCause ? cluster.root_cause : category}
          </span>
          <StudioIcon name={open ? 'down' : 'right'} size={15} />
        </button>
      </h3>
      <p className="ds-hint">{facts.join(' · ')}</p>
      {cluster.suggestion ? <p className="rp-cause-advice">建议：{cluster.suggestion}</p> : null}
      {reference || onWriteKb ? (
        <div className="ds-row">
          {reference ? (
            <span className="ds-hint">
              {bugId ? `相关缺陷：${bugId}` : `参考资料：${reference.title}`}
            </span>
          ) : null}
          {onWriteKb ? (
            cluster.kb_doc_id !== null ? (
              <span className="ds-hint">已写入知识库</span>
            ) : (
              <button type="button" className="ds-text-button" onClick={onWriteKb}>
                写入知识库
              </button>
            )
          ) : null}
        </div>
      ) : null}
      {open ? (
        <ul id={listId} className="rp-affected" aria-label="受影响的用例">
          {affected.map(({ id, note }) => {
            const title = resultById.get(id)?.title ?? `结果 #${id}`;
            return (
              <li key={id}>
                {onSelectResult ? (
                  <button type="button" className="ds-case-open" onClick={() => onSelectResult(id)}>
                    {title}
                  </button>
                ) : (
                  <span>{title}</span>
                )}
                {note ? <span className="ds-hint">{note}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

export function AnalysisPanel({
  runId,
  analysis,
  results,
  readOnly = false,
  onUpdated,
  onSelectResult,
}: AnalysisPanelProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession, isReadOnly } = useSession();
  const canOperate = !readOnly && !isReadOnly;
  const causeInputId = useId();

  const [reanalyzing, setReanalyzing] = useState(false);
  const [modalCluster, setModalCluster] = useState<Cluster | null>(null);
  const [editedRootCause, setEditedRootCause] = useState('');
  const [writingKb, setWritingKb] = useState(false);

  const resultById = useMemo(
    () => new Map(results.map((item) => [item.id, item] as const)),
    [results],
  );

  const showError = (error: unknown, status: number, fallback: string) => {
    if (status === 429) return;
    void message.error(
      translateApiError(readApiErrorMessage(error), fallback, ANALYSIS_ERRORS, status),
    );
  };

  const handleReanalyze = async () => {
    setReanalyzing(true);
    try {
      const { data, error, response } = await analysisClient.POST('/api/v1/runs/{id}/analysis', {
        params: { path: { id: runId } },
      });
      if (!response.ok || !data) {
        showError(error, response.status, '分析没有完成，请稍后重试。');
        return;
      }
      const { meta: _meta, ...analysisBody } = data;
      onUpdated?.(analysisBody);
      void refreshSession();
      void message.success(
        analysisBody.clusters.length > 0
          ? `分析完成，失败归为 ${analysisBody.clusters.length} 类原因`
          : '分析完成，没有失败用例',
      );
    } catch {
      // 网络错误已由请求客户端统一提示
    } finally {
      setReanalyzing(false);
    }
  };

  const handleConfirmWriteKb = async () => {
    if (!modalCluster) return;
    setWritingKb(true);
    try {
      const { data, error, response } = await analysisClient.POST(
        '/api/v1/runs/{id}/analysis/clusters/{cid}/to-kb',
        {
          params: { path: { id: runId, cid: modalCluster.cluster_id } },
          body: { edited_root_cause: editedRootCause.trim() || null },
        },
      );
      if (!response.ok || !data) {
        showError(error, response.status, '写入知识库失败，请稍后重试。');
        return;
      }
      onUpdated?.({
        ...analysis,
        clusters: analysis.clusters.map((item) =>
          item.cluster_id === modalCluster.cluster_id
            ? { ...item, kb_doc_id: data.kb_doc_id }
            : item,
        ),
      });
      setModalCluster(null);
      void refreshSession();
      void message.success('已写入知识库');
    } catch {
      // 网络错误已由请求客户端统一提示
    } finally {
      setWritingKb(false);
    }
  };

  const reanalyzeButton = canOperate ? (
    <ActionButton
      size="small"
      icon={<StudioIcon name="refresh" size={13} />}
      loading={reanalyzing}
      onClick={() => void handleReanalyze()}
    >
      重新分析
    </ActionButton>
  ) : null;

  if (analysis.status === 'running') {
    return (
      <p className="ds-hint" role="status">
        正在分析失败原因…
      </p>
    );
  }

  if (analysis.status !== 'done' || analysis.clusters.length === 0) {
    return (
      <EmptyState
        compact
        title={analysis.status === 'failed' ? '失败原因分析没有完成' : '还没有分析失败原因'}
        action={reanalyzeButton}
        readOnly={isReadOnly && !readOnly}
      />
    );
  }

  return (
    <>
      <ol className="rp-causes" data-testid="report-causes">
        {analysis.clusters.map((cluster, index) => (
          <CauseItem
            key={cluster.cluster_id}
            cluster={cluster}
            number={index + 1}
            resultById={resultById}
            onSelectResult={onSelectResult}
            onWriteKb={
              canOperate
                ? () => {
                    setModalCluster(cluster);
                    setEditedRootCause(cluster.root_cause);
                  }
                : undefined
            }
          />
        ))}
      </ol>
      {reanalyzeButton ? <div className="ds-row">{reanalyzeButton}</div> : null}

      <Modal
        title="写入知识库"
        open={modalCluster !== null}
        onCancel={() => setModalCluster(null)}
        onOk={() => void handleConfirmWriteKb()}
        confirmLoading={writingKb}
        okText="确认写入"
        cancelText="取消"
      >
        {modalCluster ? (
          <div className="cx-app ds-portal">
            <div className="ds-field">
              <label className="ds-label" htmlFor={causeInputId}>
                失败原因
              </label>
              <Input.TextArea
                id={causeInputId}
                rows={4}
                value={editedRootCause}
                onChange={(event) => setEditedRootCause(event.target.value)}
              />
              <p className="ds-hint">可以修改后再写入，内容会保存为一份「经验」资料。</p>
            </div>
            {modalCluster.suggestion ? (
              <p className="ds-hint">一起写入的修复建议：{modalCluster.suggestion}</p>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
