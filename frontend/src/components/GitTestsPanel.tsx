import { Alert, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../config/routes';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { CLEANUP_STATUS_TERMS, translateTerm } from '../i18n/terms';
import { StudioIcon } from './StudioIcon';
import {
  CLEANUP_STATUS_CLASS,
  formatShortSha,
  safeGithubUrl,
} from './symbolUtils';
import { SymbolDetailDrawer } from './SymbolDetailDrawer';

type RepositoryView = ApiSchemas['RepositoryView'];
type Entry = ApiSchemas['Entry'];
type Progress = ApiSchemas['Progress'];

export function GitTestsPanel() {
  const navigate = useNavigate();
  const { session, isGuest, isReadOnly, projectEpoch } = useSession();

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [rootFilter, setRootFilter] = useState('');
  const [frameworkFilter, setFrameworkFilter] = useState<'' | 'pytest' | 'playwright'>('');
  const [shaFilter, setShaFilter] = useState('');
  const [query, setQuery] = useState('');

  const [syncs, setSyncs] = useState<Progress[]>([]);
  const [tests, setTests] = useState<Entry[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [queued, setQueued] = useState<number[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingTests, setLoadingTests] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  const reposSeqRef = useRef(0);
  const testsSeqRef = useRef(0);
  const reposAbortRef = useRef<AbortController | null>(null);
  const testsAbortRef = useRef<AbortController | null>(null);

  const pid = session?.project_id ?? null;

  const cancelAll = useCallback(() => {
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
    testsAbortRef.current?.abort();
    testsAbortRef.current = null;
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
        setError('加载已接入仓库失败');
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
    testsSeqRef.current += 1;
    cancelAll();
    setRepos([]);
    setSelectedRepoId(null);
    setRootFilter('');
    setFrameworkFilter('');
    setShaFilter('');
    setSyncs([]);
    setTests([]);
    setError(null);
    setDrawerOpen(false);
    setDrawerSid(null);
    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
  }, [pid, isGuest, projectEpoch, loadRepos, cancelAll]);

  const loadTests = useCallback(
    async (repoId: number, searchText?: string) => {
      const seq = ++testsSeqRef.current;
      testsAbortRef.current?.abort();
      const controller = new AbortController();
      testsAbortRef.current = controller;
      setChecked([]);
      setLoadingTests(true);
      setError(null);
      const qVal = (searchText ?? query).trim();
      const baseQuery = {
        ...(rootFilter ? { root: rootFilter } : {}),
        ...(frameworkFilter ? { framework: frameworkFilter } : {}),
        ...(shaFilter ? { commit_sha: shaFilter } : {}),
      };
      try {
        const [syncRes, testsRes] = await Promise.all([
          apiClient.GET('/api/v1/repositories/{rid}/syncs', {
            params: { path: { rid: repoId }, query: { ...baseQuery, limit: 50 } },
            signal: controller.signal,
          }),
          apiClient.GET('/api/v1/repositories/{rid}/tests', {
            params: {
              path: { rid: repoId },
              query: { ...baseQuery, ...(qVal ? { q: qVal } : {}), limit: 100 },
            },
            signal: controller.signal,
          }),
        ]);
        if (seq !== testsSeqRef.current || controller.signal.aborted) return;
        if (syncRes.response.ok && syncRes.data) setSyncs(syncRes.data);
        if (testsRes.response.ok && testsRes.data) setTests(testsRes.data);
        else setError('加载 Git 测试索引失败');
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        if (seq === testsSeqRef.current) setError('网络异常，无法读取 Git 测试索引');
      } finally {
        if (seq === testsSeqRef.current) setLoadingTests(false);
      }
    },
    [query, rootFilter, frameworkFilter, shaFilter],
  );

  useEffect(() => {
    if (selectedRepoId === null || isGuest) return;
    void loadTests(selectedRepoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepoId, rootFilter, frameworkFilter, shaFilter, isGuest]);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === selectedRepoId) ?? null,
    [repos, selectedRepoId],
  );

  const uniqueShas = useMemo(() => {
    const map = new Map<string, Progress>();
    for (const s of syncs) {
      if ((s.status === 'published' || s.status === 'archived') && !map.has(s.commit_sha)) {
        map.set(s.commit_sha, s);
      }
    }
    return Array.from(map.values());
  }, [syncs]);

  const selectable = (item: Entry) => Boolean(item.test_id && item.instances?.length &&
    syncs.some(s => s.root === item.root && s.commit_sha === item.commit_sha && s.status === 'published'));
  const submit = async () => {
    if (!selectedRepoId || sending) return;
    setError(null);
    setQueued([]);
    setSending(true);
    try {
      const selected = tests.filter(t => checked.includes(t.sid) && selectable(t));
      for (const root of new Set(selected.map(t => t.root))) {
        const group = selected.filter(t => t.root === root);
        const { data, response } = await apiClient.POST('/api/v1/repositories/{rid}/regressions', {
          params: { path: { rid: selectedRepoId } },
          body: { root, commit_sha: group[0].commit_sha, exact: true, extra: group.map(t => t.test_id!) },
        });
        if (!response.ok || !data) throw new Error(root);
        setQueued(prev => [...prev, data.id]);
        setChecked(prev => prev.filter(id => !group.some(t => t.sid === id)));
      }
    } catch {
      setError('部分任务未提交，请刷新快照后重试。');
    } finally {
      setSending(false);
    }
  };

  if (isGuest) {
    return (
      <div className="empty">
        <div className="mb">免登录模式暂不支持查看外部仓库的测试用例</div>
        <div className="sm muted">登录正式账号并接入 GitHub 仓库后可查看测试用例。</div>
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
        <div className="mb">当前项目尚未接入 GitHub 仓库</div>
        <button type="button" className="btn primary" onClick={() => navigate('/settings')}>
          前往项目设置 → 仓库接入
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb">
        <Alert
          type="info"
          showIcon
          message="从 Git 仓库选择测试用例"
          description={
            isReadOnly
              ? '只读浏览：可检索与查看用例源码及依赖，登录后可勾选并触发 CI 执行。'
              : '勾选当前版本的用例，点击「执行所选」提交到 CI。点击用例名称可查看源码位置与依赖，历史版本仅供查阅。'
          }
        />
      </div>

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

        <select
          className="cx-select"
          aria-label="历史版本追溯"
          value={shaFilter}
          onChange={(e) => setShaFilter(e.target.value)}
        >
          <option value="">最新已发布版本</option>
          {uniqueShas.map((s) => (
            <option key={s.commit_sha} value={s.commit_sha}>
              {formatShortSha(s.commit_sha)} · {s.status === 'archived' ? '历史归档' : '当前发布'}
            </option>
          ))}
        </select>

        <label className="input" style={{ minWidth: 220 }}>
          <StudioIcon name="search" size={14} />
          <input
            aria-label="搜索测试用例"
            placeholder="搜索名称、路径或 test_id"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && selectedRepoId !== null) {
                void loadTests(selectedRepoId, query);
              }
            }}
          />
        </label>

        <button
          type="button"
          className="btn mini"
          disabled={loadingTests || selectedRepoId === null}
          onClick={() => selectedRepoId !== null && void loadTests(selectedRepoId, query)}
        >
          <StudioIcon name="refresh" size={13} />
          刷新
        </button>

        {!loadingTests || tests.length > 0 ? (
          <span
            className="pill font-mono tiny"
            data-testid="git-official-regression-count"
          >
            正式回归用例数：{tests.length}
          </span>
        ) : null}
      </div>

      <div className="row wrap mb" style={{ gap: 12 }}>
        {!isReadOnly ? (
          <>
            <button className="btn mini" disabled={sending || loadingTests}
              onClick={() => setChecked(checked.length ? [] : tests.filter(selectable).map(t => t.sid))}>
              {checked.length ? '清空选择' : '全选当前列表'}
            </button>
            <button className="btn primary" disabled={sending || loadingTests || !checked.length} onClick={submit}>
              {sending ? '提交中…' : `执行所选（${checked.length}）`}
            </button>
            <span className="sm muted">按测试目录分别提交 CI，参数化用例包含所有实例</span>
          </>
        ) : (
          <span className="sm muted">只读浏览：可检索与查看用例源码及依赖，登录后可勾选并触发 CI 执行</span>
        )}
        <button className="btn mini" onClick={() => navigate('/regression?repoId=' + selectedRepoId)}>
          {queued.length ? '已提交 #' + queued.join('、#') + ' · 查看进度' : '任务进度'}
        </button>
        <button className="btn mini" onClick={() => navigate(TASKS_PATH)}>历史报告</button>
      </div>
      {error ? (
        <div className="mb">
          <Alert type="error" showIcon message={error} />
        </div>
      ) : null}

      {loadingTests && tests.length === 0 ? (
        <div className="empty">正在加载测试用例...</div>
      ) : tests.length === 0 ? (
        <div className="empty">暂无匹配的测试用例（可尝试切换历史版本或检查仓库同步状态）</div>
      ) : (
        tests.map((item) => {
          const cleanup = item.cleanup_status ?? 'unknown';
          const srcUrl = safeGithubUrl(item.source_url);
          return (
            <div
              key={item.sid}
              className="listrow between wrap"
              style={{ padding: '14px 4px', cursor: 'pointer', gap: 12 }}
              onClick={() => {
                setDrawerSid(item.sid);
                setDrawerOpen(true);
              }}
            >
              {!isReadOnly ? (
                <input type="checkbox" aria-label={item.name} checked={checked.includes(item.sid)}
                  disabled={sending || loadingTests || !selectable(item)}
                  onClick={e => e.stopPropagation()}
                  onChange={() => setChecked(prev => prev.includes(item.sid)
                    ? prev.filter(id => id !== item.sid) : [...prev, item.sid])} />
              ) : null}
              <div style={{ minWidth: 240, flex: 1 }}>
                <div className="row wrap" style={{ gap: 8, marginBottom: 4 }}>
                  <b>{item.name}</b>
                  <span className="pill">{item.framework}</span>
                  <span className="mono muted sm">{item.root}</span>
                  {item.needs_review ? (
                    <span className="pill warn">文件移动/重命名待确认</span>
                  ) : null}
                  {item.parameterized ? (
                    <span className="pill font-mono">
                      参数化 · {item.instances?.length ?? 0} 实例
                    </span>
                  ) : null}
                  <span className={item.evidence === 'collection' ? 'pill ok' : 'pill'}>
                    {item.evidence === 'collection' ? '收集验证' : '静态推断'}
                  </span>
                  <span className={CLEANUP_STATUS_CLASS[cleanup]}>
                    {translateTerm(CLEANUP_STATUS_TERMS, cleanup)}
                  </span>
                  {(item.unresolved ?? []).length > 0 ? (
                    <span className="pill warn">缺口 {item.unresolved!.length}</span>
                  ) : null}
                </div>
                <div className="row wrap sm muted" style={{ gap: 14 }}>
                  <span className="mono">{item.path}:{item.line}</span>
                  <Tooltip title={item.commit_sha}>
                    <span className="mono">{formatShortSha(item.commit_sha)}</span>
                  </Tooltip>
                  {item.test_id ? (
                    <Tooltip title={item.test_id}>
                      <span className="mono">test_id:{item.test_id.slice(0, 10)}</span>
                    </Tooltip>
                  ) : null}
                  <span>依赖 {item.dependency_ids.length}</span>
                </div>
              </div>
              <div className="row" style={{ gap: 10 }}>
                {srcUrl ? (
                  <a
                    href={srcUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="link accent sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    固定版本源码
                    <StudioIcon name="share" size={12} />
                  </a>
                ) : null}
                <StudioIcon name="right" size={14} />
              </div>
            </div>
          );
        })
      )}

      <SymbolDetailDrawer
        repoId={selectedRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
