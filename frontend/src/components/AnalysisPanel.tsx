import { App as AntdApp, Input, Modal, Space, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { extractBugId } from './cases/caseConstants';
import { StudioIcon } from './StudioIcon';

type Analysis = ApiSchemas['Analysis'];
type Cluster = ApiSchemas['Cluster'];
type Result = ApiSchemas['Result-Output'];
type FailureCategory = Cluster['category'];

export interface AnalysisPanelProps {
  runId: number;
  analysis: Analysis | null;
  results: Result[];
  readOnly?: boolean;
  loading?: boolean;
  onUpdated?: (analysis: Analysis) => void;
  onSelectResult?: (resultId: number) => void;
}

const CATEGORY_META: Record<FailureCategory, { label: string; cls: string }> = {
  code_bug: { label: '代码缺陷', cls: 'bad' },
  env_timeout: { label: '环境超时', cls: 'warn' },
  script_outdated: { label: '脚本过时', cls: 'accent' },
  unknown: { label: '未知', cls: '' },
};

export function AnalysisPanel({
  runId,
  analysis,
  results,
  readOnly = false,
  loading = false,
  onUpdated,
  onSelectResult,
}: AnalysisPanelProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession, isReadOnly } = useSession();
  const effectiveReadOnly = readOnly || isReadOnly;

  const [reanalyzing, setReanalyzing] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [modalCluster, setModalCluster] = useState<Cluster | null>(null);
  const [editedRootCause, setEditedRootCause] = useState('');
  const [writingKb, setWritingKb] = useState(false);

  const resultById = useMemo(() => {
    const map = new Map<number, Result>();
    for (const item of results) map.set(item.id, item);
    return map;
  }, [results]);

  const handleReanalyze = async () => {
    setReanalyzing(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/runs/{id}/analysis', {
        params: { path: { id: runId } },
      });
      if (response.ok && data) {
        const { meta: _meta, ...analysisBody } = data;
        onUpdated?.(analysisBody);
        void refreshSession();
        void message.success(
          analysisBody.status === 'skipped'
            ? '分析完成：本次运行无失败用例'
            : `分析完成：聚出 ${analysisBody.clusters.length} 个根因簇`,
        );
      }
    } finally {
      setReanalyzing(false);
    }
  };

  const openWriteKbModal = (cluster: Cluster) => {
    setModalCluster(cluster);
    setEditedRootCause(cluster.root_cause);
  };

  const handleConfirmWriteKb = async () => {
    if (!modalCluster || !analysis) return;
    setWritingKb(true);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/runs/{id}/analysis/clusters/{cid}/to-kb',
        {
          params: { path: { id: runId, cid: modalCluster.cluster_id } },
          body: { edited_root_cause: editedRootCause.trim() || null },
        },
      );
      if (response.ok && data) {
        const nextClusters = analysis.clusters.map((c) =>
          c.cluster_id === modalCluster.cluster_id
            ? { ...c, kb_doc_id: data.kb_doc_id }
            : c,
        );
        onUpdated?.({ ...analysis, clusters: nextClusters });
        setModalCluster(null);
        void refreshSession();
        void message.success(`已写入 RAG 知识库 #${data.kb_doc_id}`);
      }
    } finally {
      setWritingKb(false);
    }
  };

  if (loading) {
    return <div className="empty">正在加载根因分析...</div>;
  }

  if (!analysis) {
    return (
      <div className="empty">
        <div>当前运行尚未生成根因分析</div>
        {!effectiveReadOnly ? (
          <button
            type="button"
            className="btn mini primary"
            style={{ marginTop: 12 }}
            disabled={reanalyzing}
            onClick={() => void handleReanalyze()}
          >
            <StudioIcon name="refresh" size={14} />
            重新分析
          </button>
        ) : null}
      </div>
    );
  }

  if (analysis.status === 'running') {
    return <div className="empty">正在进行失败分类、指纹聚类与 AI 根因诊断...</div>;
  }

  if (analysis.status === 'failed') {
    return (
      <div className="empty">
        <div className="bad">根因分析执行失败</div>
        {!effectiveReadOnly ? (
          <button
            type="button"
            className="btn mini primary"
            style={{ marginTop: 12 }}
            disabled={reanalyzing}
            onClick={() => void handleReanalyze()}
          >
            <StudioIcon name="refresh" size={14} />
            重新分析
          </button>
        ) : null}
      </div>
    );
  }

  if (analysis.status === 'skipped') {
    return (
      <div className="empty">
        <div className="ok">本次运行无失败用例，无需根因分析</div>
        {!effectiveReadOnly ? (
          <button
            type="button"
            className="btn mini"
            style={{ marginTop: 12 }}
            disabled={reanalyzing}
            onClick={() => void handleReanalyze()}
          >
            <StudioIcon name="refresh" size={14} />
            重新分析
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      {analysis.clusters.length === 0 ? (
        <div className="empty">暂无根因簇记录</div>
      ) : (
        analysis.clusters.map((cluster, index) => {
          const catMeta = CATEGORY_META[cluster.category] ?? CATEGORY_META.unknown;
          const isOpen = Boolean(expanded[cluster.cluster_id]);
          const primaryCount = cluster.result_ids.length;
          const downstreamCount = cluster.downstream_result_ids.length;
          const totalImpact = primaryCount + downstreamCount;
          const bugChunk = cluster.related_chunks[0] ?? null;
          const bugId = bugChunk ? extractBugId(bugChunk.title) : null;
          const rootResult = resultById.get(cluster.root_result_id);
          const errorType = rootResult?.error_type ?? null;

          return (
            <article key={cluster.cluster_id} className="cause">
              <span className="cid mono">C{index + 1}</span>
              <div className="grow">
                <button
                  type="button"
                  className="cause-title"
                  onClick={() =>
                    setExpanded((prev) => ({
                      ...prev,
                      [cluster.cluster_id]: !prev[cluster.cluster_id],
                    }))
                  }
                >
                  <span>{cluster.root_cause}</span>
                  <StudioIcon name={isOpen ? 'down' : 'right'} size={15} />
                </button>

                <div className="row wrap cmeta">
                  <span className={`pill ${catMeta.cls}`}>{catMeta.label}</span>
                  {errorType ? <span className="mono bad">{errorType}</span> : null}
                  <i />
                  <span>影响 {totalImpact} 条</span>
                  <i />
                  <span>置信度 {cluster.confidence.toFixed(2)}</span>
                </div>

                <p>{cluster.suggestion}</p>

                <div className="between cfoot wrap" style={{ gap: 10 }}>
                  {bugChunk ? (
                    <span className="row gap6 muted sm">
                      <StudioIcon name="book" size={14} />
                      <span>
                        关联缺陷 <code>{bugId || bugChunk.title}</code>
                      </span>
                    </span>
                  ) : (
                    <span />
                  )}

                  {effectiveReadOnly ? null : cluster.kb_doc_id !== null ? (
                    <span className="pill ok">已写入</span>
                  ) : (
                    <button
                      type="button"
                      className="link"
                      onClick={() => openWriteKbModal(cluster)}
                    >
                      写入 RAG 知识库
                      <StudioIcon name="plus" size={14} />
                    </button>
                  )}
                </div>

                {isOpen ? (
                  <div style={{ marginTop: 12, borderTop: '1px solid var(--rule)' }}>
                    {cluster.result_ids.map((rid) => {
                      const row = resultById.get(rid);
                      return (
                        <button
                          key={`p-${rid}`}
                          type="button"
                          className="listrow result"
                          disabled={!onSelectResult}
                          onClick={() => onSelectResult?.(rid)}
                        >
                          <span className="grow row gap6 min">
                            <i className="dot bad" />
                            <span className="truncate">{row?.title ?? `结果 #${rid}`}</span>
                          </span>
                          <span className="mono muted">
                            {rid === cluster.root_result_id ? '代表失败' : '主失败'}
                          </span>
                          <StudioIcon name="right" size={13} />
                        </button>
                      );
                    })}
                    {cluster.downstream_result_ids.map((rid) => {
                      const row = resultById.get(rid);
                      return (
                        <button
                          key={`d-${rid}`}
                          type="button"
                          className="listrow result"
                          disabled={!onSelectResult}
                          onClick={() => onSelectResult?.(rid)}
                        >
                          <span className="grow row gap6 min">
                            <i className="dot warn" />
                            <span className="truncate">{row?.title ?? `结果 #${rid}`}</span>
                          </span>
                          <span className="mono warn">下游连锁</span>
                          <StudioIcon name="right" size={13} />
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })
      )}

      {!effectiveReadOnly ? (
        <div className="between" style={{ paddingTop: 12 }}>
          <span className="hint">
            {analysis.summary
              ? `降噪率 ${(analysis.summary.noise_reduction * 100).toFixed(1)}% · ${analysis.summary.failed_total} 条失败归为 ${analysis.summary.cluster_count} 组`
              : ''}
          </span>
          <button
            type="button"
            className="link"
            disabled={reanalyzing}
            onClick={() => void handleReanalyze()}
          >
            <StudioIcon name="refresh" size={13} />
            {reanalyzing ? '分析中...' : '重新分析'}
          </button>
        </div>
      ) : null}

      <Modal
        title={modalCluster ? `写入 RAG 知识库 · 根因簇 ${modalCluster.cluster_id}` : '写入 RAG 知识库'}
        open={Boolean(modalCluster)}
        onCancel={() => setModalCluster(null)}
        onOk={() => void handleConfirmWriteKb()}
        confirmLoading={writingKb}
        okText="确认写入"
        cancelText="取消"
      >
        {modalCluster ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text style={{ fontSize: 12.5, color: 'var(--sub)' }}>
                根因描述（可修订后沉淀为 <code>insight</code> 文档）：
              </Typography.Text>
              <Input.TextArea
                rows={4}
                style={{ marginTop: 6 }}
                value={editedRootCause}
                onChange={(e) => setEditedRootCause(e.target.value)}
              />
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sub)' }}>
              修复建议：{modalCluster.suggestion}
            </div>
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}
