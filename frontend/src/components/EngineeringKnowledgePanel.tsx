import { Alert, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { StudioIcon } from './StudioIcon';
import {
  CLEANUP_STATUS_META,
  formatDateTime,
  formatShortSha,
  safeGithubUrl,
  SYMBOL_KIND_LABEL,
} from './symbolUtils';
import { SymbolDetailDrawer } from './SymbolDetailDrawer';

type RepositoryView = ApiSchemas['RepositoryView'];
type Knowledge = ApiSchemas['Knowledge'];
type Progress = ApiSchemas['Progress'];
type Entry = ApiSchemas['Entry'];

const SYNC_STATUS_META: Record<Progress['status'], { label: string; cls: string }> = {
  published: { label: '已发布', cls: 'pill ok' },
  pending: { label: '同步中', cls: 'pill warn' },
  archived: { label: '已归档', cls: 'pill' },
  failed: { label: '同步失败', cls: 'pill bad' },
  stale: { label: '已过期', cls: 'pill warn' },
};

const KIND_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部类型' },
  { value: 'fixture', label: 'Fixture' },
  { value: 'client', label: 'API Client' },
  { value: 'page', label: 'Page Object' },
  { value: 'component', label: '组件' },
  { value: 'locator', label: '定位器' },
  { value: 'custom_test', label: '自定义 test' },
  { value: 'test', label: '测试用例' },
  { value: 'class', label: '类' },
  { value: 'method', label: '方法' },
  { value: 'function', label: '函数' },
];

export function EngineeringKnowledgePanel({ mode }: { mode: 'symbols' | 'syncs' }) {
  const navigate = useNavigate();
  const { session, isGuest, projectEpoch } = useSession();

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [rootFilter, setRootFilter] = useState('');
  const [frameworkFilter, setFrameworkFilter] = useState<'' | 'pytest' | 'playwright'>('');
  const [kindFilter, setKindFilter] = useState('');
  const [shaFilter, setShaFilter] = useState('');
  const [query, setQuery] = useState('');

  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [syncs, setSyncs] = useState<Progress[]>([]);
  const [knowledge, setKnowledge] = useState<Knowledge>({
    symbols: [],
    notes: [],
    documents: [],
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  const reposSeqRef = useRef(0);
  const dataSeqRef = useRef(0);
  const reposAbortRef = useRef<AbortController | null>(null);
  const dataAbortRef = useRef<AbortController | null>(null);

  const pid = session?.project_id ?? null;

  const cancelAll = useCallback(() => {
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
    dataAbortRef.current?.abort();
    dataAbortRef.current = null;
  }, []);

  const loadRepos = useCallback(async (projectId: number) => {
    const seq = ++reposSeqRef.current;
    reposAbortRef.current?.abort();
    const controller = new AbortController();
    reposAbortRef.current = controller;
    setLoadingRepos(true);
    setError(null);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid: projectId } },
        signal: controller.signal,
      });
      if (seq !== reposSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos(data);
        setSelectedRepoId((prev) =>
          prev !== null && data.some((r) => r.id === prev) ? prev : (data[0]?.id ?? null),
        );
      } else {
        setError('加载已接入仓库失败，请稍后重试');
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      if (seq === reposSeqRef.current) setError('网络异常，无法加载仓库列表');
    } finally {
      if (seq === reposSeqRef.current) setLoadingRepos(false);
    }
  }, []);

  useEffect(() => {
    reposSeqRef.current += 1;
    dataSeqRef.current += 1;
    cancelAll();
    setRepos([]);
    setSelectedRepoId(null);
    setRootFilter('');
    setFrameworkFilter('');
    setKindFilter('');
    setShaFilter('');
    setSyncs([]);
    setKnowledge({ symbols: [], notes: [], documents: [] });
    setError(null);
    setDrawerOpen(false);
    setDrawerSid(null);
    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
  }, [pid, isGuest, projectEpoch, loadRepos, cancelAll]);

  const loadSyncsAndKnowledge = useCallback(
    async (repoId: number, searchText?: string) => {
      const seq = ++dataSeqRef.current;
      dataAbortRef.current?.abort();
      const controller = new AbortController();
      dataAbortRef.current = controller;
      setLoadingData(true);
      setError(null);
      const qVal = (searchText ?? query).trim();
      const baseQuery = {
        ...(rootFilter ? { root: rootFilter } : {}),
        ...(frameworkFilter ? { framework: frameworkFilter } : {}),
        ...(shaFilter ? { commit_sha: shaFilter } : {}),
      };
      try {
        const [syncRes, knowRes] = await Promise.all([
          apiClient.GET('/api/v1/repositories/{rid}/syncs', {
            params: { path: { rid: repoId }, query: { ...baseQuery, limit: 50 } },
            signal: controller.signal,
          }),
          mode === 'symbols'
            ? apiClient.GET('/api/v1/repositories/{rid}/knowledge', {
                params: {
                  path: { rid: repoId },
                  query: {
                    ...baseQuery,
                    ...(qVal ? { q: qVal } : {}),
                    ...(kindFilter ? { kind: kindFilter } : {}),
                    limit: 50,
                  },
                },
                signal: controller.signal,
              })
            : Promise.resolve(null),
        ]);
        if (seq !== dataSeqRef.current || controller.signal.aborted) return;
        if (syncRes.response.ok && syncRes.data) {
          setSyncs(syncRes.data);
        } else {
          setError('加载同步快照失败');
        }
        if (knowRes) {
          if (knowRes.response.ok && knowRes.data) {
            setKnowledge(knowRes.data);
          } else {
            setError('加载工程知识库失败');
          }
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        if (seq === dataSeqRef.current) setError('网络异常，无法读取工程知识库');
      } finally {
        if (seq === dataSeqRef.current) setLoadingData(false);
      }
    },
    [query, rootFilter, frameworkFilter, shaFilter, kindFilter, mode],
  );

  useEffect(() => {
    if (selectedRepoId === null || isGuest) return;
    void loadSyncsAndKnowledge(selectedRepoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepoId, rootFilter, frameworkFilter, shaFilter, kindFilter, mode, isGuest]);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === selectedRepoId) ?? null,
    [repos, selectedRepoId],
  );

  const uniqueShas = useMemo(() => {
    const map = new Map<string, Progress>();
    for (const s of syncs) {
      if (!map.has(s.commit_sha)) map.set(s.commit_sha, s);
    }
    return Array.from(map.values());
  }, [syncs]);

  const latestSync = syncs[0] ?? null;
  const latestPublished = useMemo(
    () => syncs.find((s) => s.status === 'published') ?? null,
    [syncs],
  );
  const indexPotentiallyStale = Boolean(
    activeRepo?.commit_sha &&
      latestPublished &&
      activeRepo.commit_sha !== latestPublished.commit_sha,
  );

  if (isGuest) {
    return (
      <div className="empty">
        <div className="mb">免登录模式仅可查看业务资料</div>
        <div className="sm muted">
          登录正式账号并接入 GitHub 仓库后，可精确检索 Fixture、PO、清理证据与同步快照。
        </div>
      </div>
    );
  }

  if (pid === null) {
    return <div className="empty">请先创建或选择一个项目</div>;
  }

  if (loadingRepos && repos.length === 0) {
    return <div className="empty">正在加载已接入仓库...</div>;
  }

  if (repos.length === 0) {
    return (
      <div className="empty">
        <div className="mb">当前项目尚未接入任何 GitHub 仓库</div>
        <div className="sm muted mb">
          首次接入由 CI 工作流自动同步工程符号与用例索引，无需手工逐文件上传 Fixture 或 PO。
        </div>
        <button type="button" className="btn primary" onClick={() => navigate('/settings')}>
          前往项目设置 → 仓库接入
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* Compact filter bar */}
      <div className="row wrap mb" style={{ gap: 8 }}>
        <select
          className="cx-select"
          aria-label="选择仓库"
          value={selectedRepoId ?? ''}
          onChange={(e) => {
            setSelectedRepoId(e.target.value ? Number(e.target.value) : null);
            setRootFilter('');
            setShaFilter('');
          }}
        >
          {repos.map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name}
            </option>
          ))}
        </select>

        <select
          className="cx-select"
          aria-label="测试根筛选"
          value={rootFilter}
          onChange={(e) => setRootFilter(e.target.value)}
        >
          <option value="">全部测试根</option>
          {(activeRepo?.roots ?? []).map((r) => (
            <option key={r.root} value={r.root}>
              {r.root}
            </option>
          ))}
        </select>

        <select
          className="cx-select"
          aria-label="框架筛选"
          value={frameworkFilter}
          onChange={(e) => setFrameworkFilter(e.target.value as '' | 'pytest' | 'playwright')}
        >
          <option value="">全部框架</option>
          <option value="pytest">pytest</option>
          <option value="playwright">Playwright TS</option>
        </select>

        {mode === 'symbols' ? (
          <select
            className="cx-select"
            aria-label="符号类型筛选"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
          >
            {KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : null}

        <select
          className="cx-select"
          aria-label="快照版本筛选"
          value={shaFilter}
          onChange={(e) => setShaFilter(e.target.value)}
        >
          <option value="">最新已发布快照</option>
          {uniqueShas.map((s) => (
            <option key={s.commit_sha} value={s.commit_sha}>
              {formatShortSha(s.commit_sha)} · {SYNC_STATUS_META[s.status]?.label ?? s.status}
              {s.pr_number > 0 ? ` · PR #${s.pr_number}` : ''}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="btn mini"
          disabled={loadingData || selectedRepoId === null}
          onClick={() => selectedRepoId !== null && void loadSyncsAndKnowledge(selectedRepoId)}
        >
          <StudioIcon name="refresh" size={13} />
          刷新
        </button>
      </div>

      {/* Sync health & stale warning banner */}
      {latestSync && (latestSync.status === 'pending' || latestSync.status === 'failed' || latestSync.status === 'stale') ? (
        <div className="mb">
          <Alert
            type={latestSync.status === 'failed' ? 'error' : 'warning'}
            showIcon
            message={`最新同步 ${formatShortSha(latestSync.commit_sha)} 状态：${SYNC_STATUS_META[latestSync.status].label}（${latestSync.received} / ${latestSync.total} 批次）`}
            description={
              latestSync.status === 'failed' || latestSync.status === 'pending'
                ? '未完成发布的同步不会覆盖旧快照，下方仍可继续查询上一个已发布版本。'
                : '该同步已被更新的运行覆盖。'
            }
          />
        </div>
      ) : null}

      {indexPotentiallyStale ? (
        <div className="mb">
          <Alert
            type="warning"
            showIcon
            message={`索引可能过期：仓库最新扫描 SHA 为 ${formatShortSha(activeRepo!.commit_sha!)}，当前已发布快照为 ${formatShortSha(latestPublished!.commit_sha)}`}
          />
        </div>
      ) : null}

      {error ? (
        <div className="mb">
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              selectedRepoId !== null ? (
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void loadSyncsAndKnowledge(selectedRepoId)}
                >
                  重试
                </button>
              ) : undefined
            }
          />
        </div>
      ) : null}

      {mode === 'syncs' ? (
        <div>
          {loadingData && syncs.length === 0 ? (
            <div className="empty">正在加载同步快照...</div>
          ) : syncs.length === 0 ? (
            <div className="empty">
              <div className="mb">暂无快照同步记录</div>
              <div className="sm muted">请在可信 CI 工作流执行快照同步后刷新查看。</div>
            </div>
          ) : (
            syncs.map((s) => {
              const st = SYNC_STATUS_META[s.status] ?? { label: s.status, cls: 'pill' };
              return (
                <div
                  key={s.id}
                  className="listrow between wrap"
                  style={{ padding: '14px 4px', cursor: 'default', gap: 12 }}
                >
                  <div>
                    <div className="row wrap" style={{ gap: 8, marginBottom: 4 }}>
                      <span className={st.cls}>{st.label}</span>
                      <span className="mono">{s.root}</span>
                      <span className="pill">{s.framework}</span>
                      <Tooltip title={s.commit_sha}>
                        <span className="mono muted">{formatShortSha(s.commit_sha)}</span>
                      </Tooltip>
                      {s.pr_number > 0 ? <span className="pill warn">PR #{s.pr_number}</span> : null}
                    </div>
                    <div className="sm sub">
                      批次：<b className="mono">{s.received} / {s.total}</b>
                      {'　·　'}Run #{s.run_number} (attempt {s.attempt})
                      {'　·　'}{formatDateTime(s.created_at)}
                    </div>
                    {(s.issues ?? []).length > 0 ? (
                      <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                        <span className="sm muted">解析缺口：</span>
                        {s.issues.map((iss, idx) => (
                          <span key={idx} className="pill warn font-mono">{iss}</span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    {s.status === 'published' || s.status === 'archived' ? (
                      <button
                        type="button"
                        className="btn mini"
                        onClick={() => setShaFilter(s.commit_sha)}
                      >
                        筛选此版本
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div>
          {/* Search box */}
          <div className="input kbsearch mb">
            <StudioIcon name="search" size={19} />
            <input
              aria-label="检索工程符号与团队约定"
              placeholder="精确查询 Fixture、PO、Client、签名、资源或清理方法（无向量结果也可查符号）"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && selectedRepoId !== null) {
                  void loadSyncsAndKnowledge(selectedRepoId, query);
                }
              }}
            />
            {query ? (
              <button
                type="button"
                className="icon"
                aria-label="清空工程检索"
                onClick={() => {
                  setQuery('');
                  if (selectedRepoId !== null) void loadSyncsAndKnowledge(selectedRepoId, '');
                }}
              >
                <StudioIcon name="close" size={15} />
              </button>
            ) : null}
            <button
              type="button"
              className="btn primary"
              disabled={loadingData || selectedRepoId === null}
              onClick={() => selectedRepoId !== null && void loadSyncsAndKnowledge(selectedRepoId, query)}
            >
              检索
            </button>
          </div>

          {/* Info note when query yields symbols without vector/document hits */}
          {query.trim() && knowledge.documents.length === 0 && knowledge.symbols.length > 0 ? (
            <div className="sm muted mb">
              无匹配业务文档或向量结果，已展示精确符号索引结果（{knowledge.symbols.length} 条）。
            </div>
          ) : null}

          <div className="cols kb">
            <div>
              <div className="head">
                <h2>代码符号与依赖</h2>
                <div className="meta">{knowledge.symbols.length} 条</div>
              </div>
              {loadingData && knowledge.symbols.length === 0 ? (
                <div className="empty">正在查询工程符号...</div>
              ) : knowledge.symbols.length === 0 ? (
                <div className="empty">
                  {syncs.length === 0
                    ? '该仓库尚未同步工程快照，请先在 CI 上传快照。'
                    : '未找到匹配的符号'}
                </div>
              ) : (
                knowledge.symbols.map((sym: Entry) => {
                  const cleanupMeta =
                    CLEANUP_STATUS_META[sym.cleanup_status ?? 'unknown'] ??
                    CLEANUP_STATUS_META.unknown;
                  const srcUrl = safeGithubUrl(sym.source_url);
                  return (
                    <div
                      key={sym.sid}
                      className="listrow docrow"
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        setDrawerSid(sym.sid);
                        setDrawerOpen(true);
                      }}
                    >
                      <div className="grow">
                        <div className="row wrap sm sub" style={{ gap: 6, marginBottom: 4 }}>
                          <span className="pill">{SYMBOL_KIND_LABEL[sym.kind] ?? sym.kind}</span>
                          <span className="mono">{sym.framework}</span>
                          <span className="mono muted">{sym.root}</span>
                          {sym.fixture_scope ? (
                            <span className="mono muted">scope:{sym.fixture_scope}</span>
                          ) : null}
                          <span className={sym.evidence === 'collection' ? 'pill ok' : 'pill'}>
                            {sym.evidence === 'collection' ? '收集验证' : '静态推断'}
                          </span>
                          <span className={cleanupMeta.cls}>{cleanupMeta.label}</span>
                          {(sym.unresolved ?? []).length > 0 ? (
                            <span className="pill warn">缺口 {sym.unresolved!.length}</span>
                          ) : null}
                        </div>
                        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span>{sym.name}</span>
                          <Tooltip title={sym.commit_sha}>
                            <span className="mono muted sm">{formatShortSha(sym.commit_sha)}</span>
                          </Tooltip>
                        </h3>
                        <div className="mono sm sub" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                          {sym.signature || `${sym.path}:${sym.line}`}
                        </div>
                        <div className="row wrap sm muted" style={{ gap: 12, marginTop: 6 }}>
                          <span className="mono">{sym.path}:{sym.line}</span>
                          <span>依赖 {sym.dependency_ids.length} 项</span>
                          {srcUrl ? (
                            <a
                              href={srcUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="link accent sm"
                              onClick={(e) => e.stopPropagation()}
                            >
                              查看源码
                              <StudioIcon name="share" size={12} />
                            </a>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div>
              <div className="head">
                <h2>
                  <StudioIcon name="book" size={16} />
                  团队约定与关联资料
                </h2>
                <div className="meta">
                  {knowledge.notes.length + knowledge.documents.length} 条
                </div>
              </div>

              {knowledge.notes.length > 0 ? (
                knowledge.notes.map((n) => (
                  <div
                    key={n.id}
                    className="listrow"
                    style={{ cursor: 'pointer', alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}
                    onClick={() => {
                      setDrawerSid(n.sid);
                      setDrawerOpen(true);
                    }}
                  >
                    <div className="row" style={{ gap: 6 }}>
                      <span className="pill ok">人工确认</span>
                      <span className="sm muted">{formatDateTime(n.created_at)}</span>
                    </div>
                    <div className="sm" style={{ color: 'var(--ink)' }}>{n.content}</div>
                  </div>
                ))
              ) : null}

              {knowledge.documents.length > 0 ? (
                knowledge.documents.map((doc) => (
                  <div key={doc.chunk_id} className="listrow" style={{ cursor: 'default', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="pill">{doc.doc_type}</span>
                      <b className="sm">{doc.title}</b>
                    </div>
                    <div className="sm sub">{doc.snippet}</div>
                  </div>
                ))
              ) : null}

              {knowledge.notes.length === 0 && knowledge.documents.length === 0 ? (
                <div className="empty">
                  点击左侧任意符号可补充人工团队约定（不会覆盖代码事实）。
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <SymbolDetailDrawer
        repoId={selectedRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onNoteCreated={(note) =>
          setKnowledge((prev) => ({ ...prev, notes: [note, ...prev.notes] }))
        }
      />
    </div>
  );
}
