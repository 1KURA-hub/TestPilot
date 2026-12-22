import { Alert, App as AntdApp, Checkbox, Drawer, Input, Tooltip } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DESIGN_PATH, TASKS_PATH } from '../config/routes';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import {
  buildGithubCommitUrl,
  getLatestRegression,
  getPrNumber,
  PUBLICATION_STATUS_META,
  REGRESSION_OUTCOME_META,
} from './generations/publicationUtils';
import { StudioIcon } from './StudioIcon';

type Entry = ApiSchemas['Entry'];
type Annotation = ApiSchemas['Annotation'];
type Detail = ApiSchemas['app__api__v1__knowledge__Detail'];

export const SYMBOL_KIND_LABEL: Record<Entry['kind'], string> = {
  test: '测试用例',
  fixture: 'Fixture',
  client: 'API Client',
  class: '类',
  method: '方法',
  function: '函数',
  page: 'Page Object',
  component: '组件',
  locator: '定位器',
  custom_test: '自定义 test',
};

export const CLEANUP_STATUS_META: Record<
  NonNullable<Entry['cleanup_status']>,
  { label: string; cls: string; risk: boolean; desc: string }
> = {
  verified: {
    label: '运行验证通过',
    cls: 'pill ok',
    risk: false,
    desc: '已在隔离 CI 运行中完成残留校验且无脏数据。',
  },
  inferred: {
    label: '静态推断有清理',
    cls: 'pill',
    risk: false,
    desc: '静态语法识别到删除/清理调用，但尚未经运行验证确认无残留。',
  },
  unknown: {
    label: '清理未知',
    cls: 'pill warn',
    risk: true,
    desc: '未识别到明确的业务数据清理证据（关闭连接不等于删除业务记录），使用前请人工确认。',
  },
  residue: {
    label: '检测到残留',
    cls: 'pill bad',
    risk: true,
    desc: '运行验证发现未清理的资源残留，需修复收尾机制。',
  },
  failed: {
    label: '清理失败',
    cls: 'pill bad',
    risk: true,
    desc: '最近一次运行验证的清理步骤失败，阻断自动入库。',
  },
};

export function safeGithubUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && u.hostname === 'github.com') return u.toString();
    return null;
  } catch {
    return null;
  }
}

export function formatShortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function SymbolDetailDrawer({
  repoId,
  sid,
  open,
  onClose,
  onNoteCreated,
}: {
  repoId: number | null;
  sid: string | null;
  open: boolean;
  onClose: () => void;
  onNoteCreated?: (note: Annotation) => void;
}) {
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const { projectEpoch, isReadOnly } = useSession();

  const [history, setHistory] = useState<string[]>([]);
  const [activeSid, setActiveSid] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Note creation
  const [noteContent, setNoteContent] = useState('');
  const [allowEmbedding, setAllowEmbedding] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const abortPending = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => {
    abortPending();
    seqRef.current += 1;
    setDetail(null);
    setError(null);
    setHistory([]);
    setActiveSid(null);
    setNoteContent('');
    setNoteError(null);
    setAllowEmbedding(false);
    if (open) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectEpoch]);

  useEffect(() => {
    if (!open || !sid) {
      abortPending();
      setActiveSid(null);
      setHistory([]);
      return;
    }
    setActiveSid(sid);
    setHistory([]);
    setNoteContent('');
    setNoteError(null);
    setAllowEmbedding(false);
  }, [open, sid, abortPending]);

  const loadDetail = useCallback(
    async (repositoryId: number, symbolId: string) => {
      const seq = ++seqRef.current;
      abortPending();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      setDetail(null);
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/repositories/{rid}/symbols/{sid}',
          {
            params: { path: { rid: repositoryId, sid: symbolId } },
            signal: controller.signal,
          },
        );
        if (seq !== seqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setDetail(data);
        } else {
          setError(response.status === 404 ? '未找到该符号（可能已过期或无权限）' : '加载符号详情失败');
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === seqRef.current) setError('网络异常，无法加载符号详情');
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [abortPending],
  );

  useEffect(() => {
    if (!open || repoId === null || !activeSid) return undefined;
    void loadDetail(repoId, activeSid);
    return () => {
      abortPending();
    };
  }, [open, repoId, activeSid, loadDetail, abortPending]);

  const jumpToDep = (depSid: string) => {
    if (!activeSid || depSid === activeSid) return;
    setHistory((prev) => [...prev, activeSid]);
    setNoteContent('');
    setNoteError(null);
    setActiveSid(depSid);
  };

  const goBack = () => {
    if (history.length === 0) return;
    const prevSid = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setNoteContent('');
    setNoteError(null);
    setActiveSid(prevSid);
  };

  const handleSubmitNote = async () => {
    if (repoId === null || !detail || noteSaving) return;
    const trimmed = noteContent.trim();
    if (!trimmed) {
      setNoteError('请输入团队约定或补充说明');
      return;
    }
    setNoteSaving(true);
    setNoteError(null);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/repositories/{rid}/knowledge/notes',
        {
          params: { path: { rid: repoId } },
          body: {
            sid: detail.symbol.sid,
            content: trimmed,
            allow_embedding: allowEmbedding,
          },
        },
      );
      if (response.ok && data) {
        setNoteContent('');
        setAllowEmbedding(false);
        setDetail((prev) => (prev ? { ...prev, notes: [...prev.notes, data] } : prev));
        onNoteCreated?.(data);
        void message.success('已补充团队约定（不会覆盖静态代码事实）');
      } else {
        let msg = '提交失败，请检查内容是否包含敏感信息';
        try {
          const payload = (await response.clone().json()) as {
            error?: { message?: string };
            detail?: unknown;
          };
          if (payload?.error?.message) msg = payload.error.message;
          else if (typeof payload?.detail === 'string') msg = payload.detail;
        } catch {
          // keep default
        }
        setNoteError(msg);
      }
    } finally {
      setNoteSaving(false);
    }
  };

  const sym = detail?.symbol ?? null;
  const publications = detail?.publications ?? [];
  const sourceUrl = safeGithubUrl(sym?.source_url);
  const cleanupMeta = sym
    ? (CLEANUP_STATUS_META[sym.cleanup_status ?? 'unknown'] ?? CLEANUP_STATUS_META.unknown)
    : null;

  return (
    <Drawer
      title={
        <div className="row" style={{ gap: 8 }}>
          {history.length > 0 ? (
            <button
              type="button"
              className="btn mini"
              onClick={goBack}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-inset)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
              }}
            >
              返回上级
            </button>
          ) : null}
          <span>{sym ? `${sym.name} · ${SYMBOL_KIND_LABEL[sym.kind] ?? sym.kind}` : '符号详情'}</span>
        </div>
      }
      width={680}
      open={open}
      onClose={onClose}
      destroyOnClose={false}
    >
      {loading ? (
        <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
          正在加载符号详情与依赖...
        </div>
      ) : error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            repoId !== null && activeSid ? (
              <button
                type="button"
                className="btn mini"
                onClick={() => void loadDetail(repoId, activeSid)}
              >
                重试
              </button>
            ) : undefined
          }
        />
      ) : sym && cleanupMeta ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Basic metadata & fixed-SHA link */}
          <div
            style={{
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-card)',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <span className="pill-indigo font-mono">{sym.kind}</span>
              <span className="pill-info">{sym.framework}</span>
              <span className="pill-info font-mono">{sym.root}</span>
              {sym.fixture_scope ? (
                <span className="pill-info font-mono">scope: {sym.fixture_scope}</span>
              ) : null}
              <span className={sym.evidence === 'collection' ? 'pill-pass' : 'pill-info'}>
                {sym.evidence === 'collection' ? '收集验证' : '静态推断'}
              </span>
              <span className={cleanupMeta.risk ? (sym.cleanup_status === 'unknown' ? 'pill-heal' : 'pill-fail') : (sym.cleanup_status === 'verified' ? 'pill-pass' : 'pill-info')}>
                {cleanupMeta.label}
              </span>
              {sym.needs_review ? <span className="pill-heal">移动/重命名待确认</span> : null}
              {sym.parameterized ? (
                <span className="pill-info font-mono">
                  参数化 · {sym.instances?.length ?? 0} 个实例
                </span>
              ) : null}
              {sym.pr_number > 0 ? <span className="pill-info font-mono">PR #{sym.pr_number}</span> : null}
            </div>

            <div className="font-mono" style={{ fontSize: 12.5, color: 'var(--text-primary)', wordBreak: 'break-all', marginBottom: 8 }}>
              {sym.signature || sym.name}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text-secondary)', alignItems: 'center' }}>
              <span>
                源码位置：<span className="font-mono">{sym.path}:{sym.line}</span>
              </span>
              <span>
                作用域：<span className="font-mono">{sym.scope}</span>
              </span>
              <Tooltip title={sym.commit_sha}>
                <span>
                  版本：<span className="font-mono">{formatShortSha(sym.commit_sha)}</span>
                </span>
              </Tooltip>
              {sym.test_id ? (
                <Tooltip title={sym.test_id}>
                  <span>
                    test_id：<span className="font-mono">{sym.test_id.slice(0, 10)}</span>
                  </span>
                </Tooltip>
              ) : null}
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent-indigo-text)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  查看固定版本源码
                  <StudioIcon name="share" size={12} />
                </a>
              ) : null}
            </div>
            <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
              提示：私有仓库跳转源码需具备对应 GitHub 访问权限；无访问权时可依据上方签名、依赖与团队约定核对。
            </div>
          </div>

          {/* Cleanup risk banner */}
          {cleanupMeta.risk ? (
            <Alert
              type={sym.cleanup_status === 'unknown' ? 'warning' : 'error'}
              showIcon
              message={`生命周期风险：${cleanupMeta.label}`}
              description={cleanupMeta.desc}
            />
          ) : null}

          {/* Lifecycle & verification evidence */}
          <div
            style={{
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-inset)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 12.5,
            }}
          >
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              数据准备、资源与清理证据
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Setup 准备：</span>
              <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                {(sym.setup ?? []).length > 0 ? (sym.setup ?? []).join(', ') : '未识别'}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>涉及资源：</span>
              <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                {(sym.resources ?? []).length > 0 ? (sym.resources ?? []).join(', ') : '未识别'}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Cleanup 清理：</span>
              <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                {(sym.cleanup ?? []).length > 0 ? (sym.cleanup ?? []).join(', ') : '未识别'}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>清理验证：</span>
              {sym.cleanup_check ? (
                <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                  {sym.cleanup_check.result} · run #{sym.cleanup_check.run_number} (attempt {sym.cleanup_check.attempt}) · sha256:{sym.cleanup_check.artifact_sha256.slice(0, 10)}
                </span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>{cleanupMeta.desc}</span>
              )}
            </div>
            {(sym.unresolved ?? []).length > 0 ? (
              <div>
                <span style={{ color: 'var(--heal-fg)' }}>未解析依赖/缺口：</span>
                <span className="font-mono" style={{ color: 'var(--heal-fg)' }}>
                  {(sym.unresolved ?? []).join(', ')}
                </span>
              </div>
            ) : null}
          </div>

          {/* Dependencies */}
          <div
            style={{
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-card)',
            }}
          >
            <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8, fontSize: 13 }}>
              直接依赖符号（{sym.dependency_ids.length}）
            </div>
            {sym.dependency_ids.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>无已解析的直接依赖</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {sym.dependency_ids.map((depId) => (
                  <button
                    key={depId}
                    type="button"
                    onClick={() => jumpToDep(depId)}
                    className="font-mono"
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-inset)',
                      color: 'var(--accent-indigo-text)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {depId.split('-')[1]?.slice(0, 12) ?? depId} →
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Publication & Regression Traceability (V4-7) */}
          {sym.kind === 'test' || publications.length > 0 ? (
            <div
              data-testid="symbol-publications-card"
              style={{
                padding: 14,
                borderRadius: 8,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-card)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>
                  发布来源与回归入库追溯（{publications.length}）
                </span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  追溯最初场景、Draft PR、合并提交与默认分支回归历史
                </span>
              </div>

              {publications.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  该测试为仓库存量用例，无 AITP Draft PR 发布入库记录。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {publications.map((pub) => {
                    const pMeta = PUBLICATION_STATUS_META[pub.status];
                    const latestReg = getLatestRegression(pub);
                    const latestRegMeta = latestReg ? REGRESSION_OUTCOME_META[latestReg.outcome] : null;
                    const prNum = getPrNumber(pub);
                    const prHref = safeGithubUrl(pub.pr_url);
                    const pubSourceHref = safeGithubUrl(pub.source_url);
                    const mergeHref = buildGithubCommitUrl(pub.repo, pub.merge_sha);
                    const regs = pub.regressions ?? [];

                    return (
                      <div
                        key={`${pub.generation_id}-${pub.candidate_sha256}`}
                        data-testid={`symbol-pub-${pub.generation_id}`}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: 'var(--bg-inset)',
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <span className={pMeta.cls}>
                            {pMeta.dot ? <i className={`dot ${pMeta.dot}`} /> : null}
                            {pMeta.label}
                          </span>
                          {latestRegMeta ? (
                            <span className={`${latestRegMeta.cls} tiny`}>{latestRegMeta.label}</span>
                          ) : null}
                          <span className="font-mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            v{pub.version} · {pub.head_branch}
                          </span>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
                          <span className="font-mono">
                            {pub.path} · {pub.name}
                          </span>
                          {pub.merge_sha ? (
                            <span className="font-mono">
                              merge:{' '}
                              {mergeHref ? (
                                <a
                                  href={mergeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: 'var(--accent-indigo-text)' }}
                                >
                                  {formatShortSha(pub.merge_sha)}
                                </a>
                              ) : (
                                formatShortSha(pub.merge_sha)
                              )}
                            </span>
                          ) : null}
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <button
                            type="button"
                            className="btn mini"
                            onClick={() => {
                              onClose();
                              navigate(`${DESIGN_PATH}/${pub.scenario_id}`);
                            }}
                            style={{
                              padding: '3px 9px',
                              borderRadius: 6,
                              border: '1px solid var(--border-subtle)',
                              background: 'var(--bg-card)',
                              color: 'var(--text-primary)',
                              fontSize: 12,
                              cursor: 'pointer',
                            }}
                          >
                            追溯场景 #{pub.scenario_id} (v{pub.version})
                          </button>
                          <button
                            type="button"
                            className="btn mini"
                            onClick={() => {
                              onClose();
                              navigate(`/generations/${pub.generation_id}`);
                            }}
                            style={{
                              padding: '3px 9px',
                              borderRadius: 6,
                              border: '1px solid var(--border-subtle)',
                              background: 'var(--bg-card)',
                              color: 'var(--text-primary)',
                              fontSize: 12,
                              cursor: 'pointer',
                            }}
                          >
                            查看生成任务 #{pub.generation_id}
                          </button>
                          {prHref ? (
                            <a
                              href={prHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                padding: '3px 9px',
                                borderRadius: 6,
                                border: '1px solid var(--border-subtle)',
                                background: 'var(--bg-card)',
                                color: 'var(--accent-indigo-text)',
                                fontSize: 12,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              {prNum ? `查看 PR #${prNum}` : '查看 PR'}
                              <StudioIcon name="share" size={11} />
                            </a>
                          ) : null}
                          {pubSourceHref ? (
                            <a
                              href={pubSourceHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                padding: '3px 9px',
                                borderRadius: 6,
                                border: '1px solid var(--border-subtle)',
                                background: 'var(--bg-card)',
                                color: 'var(--accent-indigo-text)',
                                fontSize: 12,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              默认分支源码
                              <StudioIcon name="share" size={11} />
                            </a>
                          ) : null}
                        </div>

                        {regs.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              回归记录（{regs.length}）：
                            </span>
                            {regs
                              .slice()
                              .reverse()
                              .map((reg, idx) => {
                                const rMeta = REGRESSION_OUTCOME_META[reg.outcome];
                                return (
                                  <div
                                    key={`${reg.group_id}-${reg.commit_sha}-${idx}`}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      flexWrap: 'wrap',
                                      gap: 6,
                                      padding: '5px 8px',
                                      borderRadius: 6,
                                      background: 'var(--bg-card)',
                                      border: '1px solid var(--border-subtle)',
                                      fontSize: 11.5,
                                    }}
                                  >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                      <span className={`${rMeta.cls} tiny`}>{rMeta.label}</span>
                                      <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                                        {formatShortSha(reg.commit_sha)}
                                      </span>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                      <button
                                        type="button"
                                        className="font-mono"
                                        onClick={() => {
                                          onClose();
                                          navigate(`${TASKS_PATH}/${reg.group_id}`);
                                        }}
                                        style={{
                                          padding: '1px 6px',
                                          borderRadius: 5,
                                          border: '1px solid var(--border-subtle)',
                                          background: 'var(--bg-inset)',
                                          color: 'var(--accent-indigo-text)',
                                          cursor: 'pointer',
                                          fontSize: 11,
                                        }}
                                      >
                                        测试任务 #{reg.group_id}
                                      </button>
                                      {reg.run_id ? (
                                        <button
                                          type="button"
                                          className="font-mono"
                                          onClick={() => {
                                            onClose();
                                            navigate(`/runs/${reg.run_id}/report`);
                                          }}
                                          style={{
                                            padding: '1px 6px',
                                            borderRadius: 5,
                                            border: '1px solid var(--border-subtle)',
                                            background: 'var(--bg-inset)',
                                            color: 'var(--accent-indigo-text)',
                                            cursor: 'pointer',
                                            fontSize: 11,
                                          }}
                                        >
                                          报告 #{reg.run_id}
                                        </button>
                                      ) : null}
                                    </div>
                                  </div>
                                );
                              })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {/* Human Notes (separated from static code facts) */}
          <div
            style={{
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-card)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>
                团队约定与人工确认（{detail?.notes.length ?? 0}）
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                人工补充独立保存，不覆盖静态代码事实
              </span>
            </div>

            {!detail?.notes.length ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                暂无团队补充约定
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                {detail.notes.map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span className="pill-pass">人工确认</span>
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        #{n.id} · {formatDateTime(n.created_at)}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                      {n.content}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {noteError ? (
              <Alert type="error" showIcon message={noteError} style={{ marginBottom: 10 }} />
            ) : null}

            {isReadOnly ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                只读模式：登录后可补充团队约定
              </div>
            ) : (
              <>
                <Input.TextArea
                  rows={3}
                  maxLength={500}
                  placeholder="补充该符号的使用约定、前置条件或清理说明（禁止填入密钥/密码/邮箱/Token）"
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 10, flexWrap: 'wrap' }}>
                  <Checkbox
                    checked={allowEmbedding}
                    onChange={(e) => setAllowEmbedding(e.target.checked)}
                  >
                    <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      允许语义检索（默认关闭，仅脱敏说明开启）
                    </span>
                  </Checkbox>
                  <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
                    <button
                      type="button"
                      className="btn primary mini"
                      disabled={noteSaving || !noteContent.trim()}
                      onClick={() => void handleSubmitNote()}
                    >
                      {noteSaving ? '提交中...' : '补充约定'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
