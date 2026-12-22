import { Alert } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient, type ApiSchemas } from '../api/client';
import { describeSubmitFailure, isAbortError } from '../api/requestErrors';
import { REGRESSION_PATH, repoSyncsPath, TASKS_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';
import { CLEANUP_STATUS_TERMS, translateTerm } from '../i18n/terms';
import { LoginPrompt } from './LoginPrompt';
import { formatSnapshotLabel, isSupportedFramework, TEST_TYPE_LABEL } from './scenarios/scenarioUtils';
import { StudioIcon } from './StudioIcon';
import { SymbolDetailDrawer } from './SymbolDetailDrawer';
import { safeGithubUrl } from './symbolUtils';
import { ActionButton, EmptyState, HelpTip, StatusBadge, type StatusView } from './ui';

type RepositoryView = ApiSchemas['RepositoryView'];
type Entry = ApiSchemas['Entry'];
type Progress = ApiSchemas['Progress'];

/** 错误在页面内说明，不再另外弹出提示 */
const scopedClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 500, 502, 503, 504],
});

/** 一次最多读取的用例数；列表没有翻页，超出时需要用户缩小范围 */
const TEST_LIMIT = 100;

type Blocked = 'history' | 'uncollected';

/** 用例不能勾选的原因 */
const BLOCKED_REASON: Record<Blocked, string> = {
  history: '历史版本只能查看，不能执行。',
  uncollected: 'CI 还没有上传收集清单，暂时不能执行。',
};

const BLOCKED_HINT_ID = 'cases-blocked';

interface PanelError {
  message: string;
  onRetry?: () => void;
}

/** 需要处理的状态：最多一个主状态和一个辅助状态，其余信息在详情中查看 */
function describeCaseStatus(item: Entry): StatusView[] {
  const views: StatusView[] = [];
  if (item.needs_review) views.push({ kind: 'pending_review', label: '文件移动/重命名待确认' });
  if (item.cleanup_status === 'residue' || item.cleanup_status === 'failed') {
    views.push({ kind: 'failed', label: translateTerm(CLEANUP_STATUS_TERMS, item.cleanup_status) });
  }
  return views;
}

function CaseFacts({ item }: { item: Entry }) {
  const instances = item.instances?.length ?? 0;
  const unresolved = item.unresolved?.length ?? 0;
  return (
    <div className="ds-row ds-list-sub">
      <span>{isSupportedFramework(item.framework) ? TEST_TYPE_LABEL[item.framework] : item.framework}</span>
      {/* 没有收集清单时实例数未知，不能显示为 0 */}
      {item.parameterized ? <span>{instances > 0 ? `参数化 · ${instances} 实例` : '参数化'}</span> : null}
      {unresolved > 0 ? <span>{unresolved} 处依赖无法识别</span> : null}
      <span className="font-mono">
        {item.path}:{item.line}
      </span>
    </div>
  );
}

function ErrorAlert({ error }: { error: PanelError }) {
  return (
    <Alert
      type="error"
      showIcon
      message={error.message}
      action={
        error.onRetry ? (
          <ActionButton size="small" onClick={error.onRetry}>
            重试
          </ActionButton>
        ) : undefined
      }
    />
  );
}

/** 切换项目或账号时由上层更换 key 重新挂载，这里不处理跨项目的状态清理。 */
export function GitTestsPanel() {
  const navigate = useNavigate();
  const { session, isReadOnly } = useSession();

  const [repos, setRepos] = useState<RepositoryView[] | null>(null);
  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [rootFilter, setRootFilter] = useState('');
  const [frameworkFilter, setFrameworkFilter] = useState<'' | 'pytest' | 'playwright'>('');
  const [shaFilter, setShaFilter] = useState('');
  const [query, setQuery] = useState('');
  /** 当前列表使用的搜索词；输入框中的内容在重新加载列表后才生效 */
  const [appliedQuery, setAppliedQuery] = useState('');

  const [syncs, setSyncs] = useState<Progress[]>([]);
  const [tests, setTests] = useState<Entry[] | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [queued, setQueued] = useState<number[]>([]);
  const [loadingTests, setLoadingTests] = useState(false);
  const [error, setError] = useState<PanelError | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  const reposAbortRef = useRef<AbortController | null>(null);
  const testsAbortRef = useRef<AbortController | null>(null);

  const pid = session?.project_id ?? null;

  const loadRepos = useCallback(async (projectId: number) => {
    reposAbortRef.current?.abort();
    const controller = new AbortController();
    reposAbortRef.current = controller;
    setError(null);
    const fail = (message: string) =>
      setError({ message, onRetry: () => void loadRepos(projectId) });
    try {
      const { data, response } = await scopedClient.GET('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid: projectId } },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos(data);
        setSelectedRepoId(data[0]?.id ?? null);
      } else {
        fail('仓库加载失败，请稍后重试。');
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      fail('网络异常，仓库没有加载成功。');
    }
  }, []);

  useEffect(() => {
    if (pid === null) return undefined;
    void loadRepos(pid);
    return () => {
      reposAbortRef.current?.abort();
      testsAbortRef.current?.abort();
    };
  }, [pid, loadRepos]);

  const loadTests = useCallback(
    async (repoId: number) => {
      testsAbortRef.current?.abort();
      const controller = new AbortController();
      testsAbortRef.current = controller;
      const search = query.trim();
      setChecked([]);
      setLoadingTests(true);
      setError(null);
      const fail = (message: string) => setError({ message, onRetry: () => void loadTests(repoId) });
      const baseQuery = {
        ...(rootFilter ? { root: rootFilter } : {}),
        ...(frameworkFilter ? { framework: frameworkFilter } : {}),
        ...(shaFilter ? { commit_sha: shaFilter } : {}),
      };
      try {
        const [syncRes, testsRes] = await Promise.all([
          scopedClient.GET('/api/v1/repositories/{rid}/syncs', {
            params: { path: { rid: repoId }, query: { ...baseQuery, limit: 50 } },
            signal: controller.signal,
          }),
          scopedClient.GET('/api/v1/repositories/{rid}/tests', {
            params: {
              path: { rid: repoId },
              query: { ...baseQuery, ...(search ? { q: search } : {}), limit: TEST_LIMIT },
            },
            signal: controller.signal,
          }),
        ]);
        if (controller.signal.aborted) return;
        if (syncRes.response.ok && syncRes.data) setSyncs(syncRes.data);
        if (testsRes.response.ok && testsRes.data) {
          setTests(testsRes.data);
          setAppliedQuery(search);
          if (!syncRes.response.ok) fail('版本信息加载失败，暂时不能查看历史版本。');
        } else {
          fail('测试用例加载失败，请稍后重试。');
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        fail('网络异常，测试用例没有加载成功。');
      } finally {
        if (!controller.signal.aborted) setLoadingTests(false);
      }
    },
    [query, rootFilter, frameworkFilter, shaFilter],
  );

  useEffect(() => {
    if (selectedRepoId === null) return;
    void loadTests(selectedRepoId);
    // 搜索词只在用户确认后生效，不随输入重新加载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepoId, rootFilter, frameworkFilter, shaFilter]);

  const activeRepo = repos?.find((item) => item.id === selectedRepoId) ?? null;

  const versions = useMemo(() => {
    const map = new Map<string, Progress>();
    for (const sync of syncs) {
      if ((sync.status === 'published' || sync.status === 'archived') && !map.has(sync.commit_sha)) {
        map.set(sync.commit_sha, sync);
      }
    }
    return [...map.values()];
  }, [syncs]);

  const blockedBy = (item: Entry): Blocked | null => {
    const records = syncs.filter(
      (sync) => sync.root === item.root && sync.commit_sha === item.commit_sha,
    );
    // CI 对同一提交重新运行时旧记录会归档，只要还有一条正在使用就不是历史版本。
    // 同步记录只取最近的一部分；没有找到记录时，列表中的用例来自正在使用的版本。
    if (
      records.some((sync) => sync.status === 'archived') &&
      !records.some((sync) => sync.status === 'published')
    ) {
      return 'history';
    }
    return item.test_id && item.instances?.length ? null : 'uncollected';
  };
  const selectable = (item: Entry) => blockedBy(item) === null;

  const submit = async () => {
    if (selectedRepoId === null || sending) return;
    setError(null);
    setQueued([]);
    setSending(true);
    try {
      const selected = (tests ?? []).filter((item) => checked.includes(item.sid) && selectable(item));
      for (const root of new Set(selected.map((item) => item.root))) {
        const group = selected.filter((item) => item.root === root);
        const {
          data,
          error: payload,
          response,
        } = await scopedClient.POST('/api/v1/repositories/{rid}/regressions', {
          params: { path: { rid: selectedRepoId } },
          body: {
            root,
            commit_sha: group[0].commit_sha,
            exact: true,
            extra: group.map((item) => item.test_id!),
          },
        });
        if (!response.ok || !data) {
          const reason = describeSubmitFailure(payload, response.status, '请刷新后重新选择用例。');
          setError({ message: `${root} 中的用例没有提交成功。${reason}` });
          return;
        }
        setQueued((prev) => [...prev, data.id]);
        setChecked((prev) => prev.filter((id) => !group.some((item) => item.sid === id)));
      }
    } catch {
      setError({ message: '网络异常，部分用例没有提交成功，请稍后重试。' });
    } finally {
      setSending(false);
    }
  };

  // 没有项目时由外层布局引导创建
  if (pid === null) return null;
  if (repos === null) {
    return error ? (
      <ErrorAlert error={error} />
    ) : (
      <p className="ds-hint" role="status">
        正在加载仓库…
      </p>
    );
  }
  if (repos.length === 0) {
    return (
      <EmptyState
        title="还没有接入仓库"
        reason="接入仓库后，CI 会自动同步其中的测试用例，不需要手动录入。"
        readOnly={isReadOnly}
        action={
          <ActionButton variant="primary" onClick={() => navigate(repoSyncsPath(null))}>
            去接入仓库
          </ActionButton>
        }
      />
    );
  }

  const list = tests ?? [];
  const capped = list.length >= TEST_LIMIT;
  const filtered = Boolean(rootFilter || frameworkFilter || shaFilter || appliedQuery);
  /** 还没有同步过用例，而不是筛选后没有结果 */
  const nothingYet = tests !== null && list.length === 0 && !filtered;
  const busy = sending || loadingTests;
  // 全部用例因为同一个原因不能勾选时只说明一次，否则在各行分别说明
  const blockers = new Set(isReadOnly ? [] : list.map(blockedBy));
  const [sharedBlock = null] = blockers.size === 1 ? blockers : [];
  let blockedHint: string | null = null;
  if (sharedBlock) blockedHint = BLOCKED_REASON[sharedBlock];
  else if (blockers.has('uncollected')) blockedHint = '部分用例还没有收集清单，不能勾选。';

  return (
    <div className="ds-page">
      <div className="ds-row" role="group" aria-label="筛选测试用例">
        <select
          className="cx-select"
          aria-label="选择仓库"
          disabled={sending}
          value={selectedRepoId ?? ''}
          onChange={(event) => {
            setSelectedRepoId(Number(event.target.value));
            setRootFilter('');
            setShaFilter('');
            // 原仓库的用例和任务不能与新仓库混在一起
            setTests(null);
            setSyncs([]);
            setQueued([]);
          }}
        >
          {repos.map((item) => (
            <option key={item.id} value={item.id}>
              {item.full_name}
            </option>
          ))}
        </select>
        <select
          className="cx-select"
          aria-label="测试目录"
          value={rootFilter}
          onChange={(event) => setRootFilter(event.target.value)}
        >
          <option value="">全部测试目录</option>
          {(activeRepo?.roots ?? []).map((item) => (
            <option key={item.root} value={item.root}>
              {item.root}
            </option>
          ))}
        </select>
        <select
          className="cx-select"
          aria-label="测试类型"
          value={frameworkFilter}
          onChange={(event) => setFrameworkFilter(event.target.value as typeof frameworkFilter)}
        >
          <option value="">全部测试类型</option>
          <option value="pytest">{TEST_TYPE_LABEL.pytest}</option>
          <option value="playwright">{TEST_TYPE_LABEL.playwright}</option>
        </select>
        <select
          className="cx-select"
          aria-label="历史版本追溯"
          value={shaFilter}
          onChange={(event) => setShaFilter(event.target.value)}
        >
          <option value="">最新版本</option>
          {versions.map((sync) => (
            <option key={sync.commit_sha} value={sync.commit_sha}>
              {formatSnapshotLabel(sync, false)} · {sync.status === 'archived' ? '历史版本' : '正在使用'}
            </option>
          ))}
        </select>
        <div className="input" style={{ flex: '1 1 220px', maxWidth: 320 }}>
          <StudioIcon name="search" size={14} />
          <input
            type="text"
            aria-label="搜索测试用例"
            placeholder="搜索名称或文件"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && selectedRepoId !== null) void loadTests(selectedRepoId);
            }}
          />
        </div>
        <ActionButton
          icon={<StudioIcon name="refresh" size={14} />}
          loading={loadingTests}
          onClick={() => selectedRepoId !== null && void loadTests(selectedRepoId)}
        >
          刷新
        </ActionButton>
      </div>

      <div className="ds-between" style={{ alignItems: 'center' }}>
        {isReadOnly ? (
          nothingYet ? null : (
            <LoginPrompt>当前为只读模式，登录后可以勾选用例并提交 CI 执行。</LoginPrompt>
          )
        ) : (
          <div className="ds-row">
            <ActionButton
              variant="primary"
              loading={sending}
              disabled={loadingTests || checked.length === 0}
              onClick={() => void submit()}
            >
              执行所选（{checked.length}）
            </ActionButton>
            <ActionButton
              disabled={busy || !list.some(selectable)}
              onClick={() =>
                setChecked(checked.length > 0 ? [] : list.filter(selectable).map((item) => item.sid))
              }
            >
              {checked.length > 0 ? '清空选择' : '全选当前列表'}
            </ActionButton>
            {blockedHint ? (
              <span id={BLOCKED_HINT_ID} className="ds-hint">
                {blockedHint}
              </span>
            ) : null}
            {blockers.has('uncollected') ? (
              <HelpTip label="怎样上传收集清单">
                先在 CI 中单独收集用例并把输出保存为文件：pytest 运行 pytest --collect-only -q，Playwright 运行
                playwright test --list --reporter=json。再用 aitp-ci sync 同步这个测试目录，并加上 --collection
                文件路径。每次只能同步一个测试目录的清单。
              </HelpTip>
            ) : null}
          </div>
        )}
        <div className="ds-row">
          <ActionButton onClick={() => navigate(`${REGRESSION_PATH}?repoId=${selectedRepoId}`)}>
            查看回归任务
          </ActionButton>
          <ActionButton onClick={() => navigate(TASKS_PATH)}>查看执行结果</ActionButton>
        </div>
      </div>
      {queued.length > 0 ? (
        <p className="ds-hint" role="status">
          已提交回归任务 #{queued.join('、#')}，等待仓库 CI 执行。
        </p>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}

      {tests === null ? (
        error ? null : (
          <p className="ds-hint" role="status">
            正在加载测试用例…
          </p>
        )
      ) : (
        <section className="ds-field">
          <span className="ds-hint tabular-nums" data-testid="git-official-regression-count">
            正式回归用例数：{capped ? `至少 ${list.length}` : list.length}
          </span>
          {list.length > 0 ? (
            <ul className="ds-list" aria-label="测试用例列表">
              {list.map((item) => {
                const sourceUrl = safeGithubUrl(item.source_url);
                const statuses = describeCaseStatus(item);
                const blocked = isReadOnly ? null : blockedBy(item);
                const reasonId = `case-blocked-${item.sid}`;
                return (
                  <li key={item.sid} className="ds-list-item">
                    {isReadOnly ? null : (
                      <input
                        type="checkbox"
                        aria-label={item.name}
                        style={{ flex: 'none', width: 16, height: 16, accentColor: 'var(--accent-indigo)' }}
                        checked={checked.includes(item.sid)}
                        disabled={busy || blocked !== null}
                        aria-describedby={
                          blocked ? (sharedBlock ? BLOCKED_HINT_ID : reasonId) : undefined
                        }
                        onChange={() =>
                          setChecked((prev) =>
                            prev.includes(item.sid)
                              ? prev.filter((id) => id !== item.sid)
                              : [...prev, item.sid],
                          )
                        }
                      />
                    )}
                    <div className="ds-list-main">
                      <button
                        type="button"
                        className="ds-case-open"
                        onClick={() => {
                          setDrawerSid(item.sid);
                          setDrawerOpen(true);
                        }}
                      >
                        {item.name}
                      </button>
                      {statuses.length > 0 ? (
                        <div className="ds-row">
                          {statuses.map((view, index) => (
                            <StatusBadge
                              key={view.label}
                              compact={index > 0}
                              status={view.kind}
                              label={view.label}
                            />
                          ))}
                        </div>
                      ) : null}
                      <CaseFacts item={item} />
                      {blocked && !sharedBlock ? (
                        <div id={reasonId} className="ds-list-sub">
                          {BLOCKED_REASON[blocked]}
                        </div>
                      ) : null}
                    </div>
                    {sourceUrl ? (
                      <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                        查看源码
                      </a>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : filtered ? (
            <EmptyState title="没有符合条件的测试用例" reason="可以调整搜索和筛选条件。" />
          ) : (
            <EmptyState
              title="还没有测试用例"
              reason="仓库 CI 完成同步后，测试用例会显示在这里。"
              readOnly={isReadOnly}
              action={
                <ActionButton onClick={() => navigate(repoSyncsPath(selectedRepoId))}>
                  查看同步记录
                </ActionButton>
              }
            />
          )}
          {capped ? (
            <p className="ds-hint">
              最多显示 {TEST_LIMIT} 条，请用搜索或筛选查找其他用例。
            </p>
          ) : null}
        </section>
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
