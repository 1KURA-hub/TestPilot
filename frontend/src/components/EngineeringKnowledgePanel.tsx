import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient, type ApiSchemas } from '../api/client';
import { unwrap } from '../api/requestErrors';
import { usePagedRequest, useRequest, type Request } from '../api/useRequest';
import { repoSyncsPath } from '../config/routes';
import { FRAMEWORK_TERMS, SYMBOL_KIND_TERMS, translateTerm } from '../i18n/terms';
import {
  describeSyncState,
  DOC_TYPE_TAB,
  isSuperseded,
  TAB_LABEL,
  uniqueBy,
  type DocTab,
  type DocType,
  type RepositoryView,
} from './knowledge/knowledgeUtils';
import { LoadMore, ResourceTable, UnreadNames, type ResourceRow } from './knowledge/ResourceTable';
import { formatSnapshotLabel } from './scenarios/scenarioUtils';
import { StudioIcon } from './StudioIcon';
import { SymbolDetailDrawer } from './SymbolDetailDrawer';
import { lookupSymbols, type SymbolCache } from './symbolDetail/symbolLookup';
import { directoryOf, formatShortSha } from './symbolUtils';
import { ActionButton, EmptyState, LoadError, TechDetails } from './ui';

type Annotation = ApiSchemas['Annotation'];
type Entry = ApiSchemas['Entry'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

/** 每次加载的资源数；团队约定没有翻页参数，一次取接口允许的最大数量 */
const PAGE_SIZE = 50;
const NOTE_LIMIT = 200;
const SYNC_LIMIT = 50;
/** 类型筛选中的「团队约定」，不是接口的符号类型 */
const NOTES = 'notes';

function Filter({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="kb-filter">
      <span>{label}</span>
      <select
        className="cx-select"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  );
}

export interface EngineeringKnowledgePanelProps {
  repos: Request<RepositoryView[]>;
  repoId: number | null;
  /** 地址中的仓库不在当前项目中，改为显示第一个仓库 */
  repoMissing: boolean;
  /** 正在查看的历史版本；为空时显示最新版本 */
  commitSha: string;
  query: string;
  isReadOnly: boolean;
  onSelectRepo: (repoId: number) => void;
  onSelectVersion: (repoId: number, commitSha: string) => void;
  onClearQuery: () => void;
  onOpenTab: (tab: DocTab) => void;
}

/** 自动化资源：由仓库 CI 同步的测试夹具、页面对象、用例等，以及团队补充的约定 */
export function EngineeringKnowledgePanel({
  repos,
  repoId,
  repoMissing,
  commitSha,
  query,
  isReadOnly,
  onSelectRepo,
  onSelectVersion,
  onClearQuery,
  onOpenTab,
}: EngineeringKnowledgePanelProps) {
  const navigate = useNavigate();
  const repo = repos.data?.find((item) => item.id === repoId) ?? repos.data?.[0] ?? null;
  const rid = repo?.id ?? null;

  const [root, setRoot] = useState('');
  const [kind, setKind] = useState('');
  const [framework, setFramework] = useState('');
  const [openSid, setOpenSid] = useState<string | null>(null);
  const [addedNotes, setAddedNotes] = useState<Annotation[]>([]);
  // 从同步记录进入历史版本时默认展开；之后由用户自己控制
  const [showMoreFilters] = useState(commitSha ? true : undefined);

  const syncs = useRequest(rid === null ? null : `syncs-${rid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/repositories/{rid}/syncs', {
        params: { path: { rid: rid! }, query: { limit: SYNC_LIMIT } },
        signal,
      }),
      '同步状态加载失败。',
    ),
  );

  const showNotes = kind === NOTES;
  const requestKey =
    rid === null ? null : JSON.stringify([rid, root, kind, framework, commitSha, query]);
  const resources = usePagedRequest(
    requestKey,
    (offset, signal) =>
      unwrap(
        scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
          params: {
            path: { rid: rid! },
            query: {
              ...(root ? { root } : {}),
              ...(framework ? { framework: framework as 'pytest' | 'playwright' } : {}),
              ...(kind && !showNotes ? { kind } : {}),
              ...(commitSha ? { commit_sha: commitSha } : {}),
              ...(query ? { q: query } : {}),
              limit: showNotes ? NOTE_LIMIT : PAGE_SIZE,
              ...(offset > 0 ? { offset } : {}),
            },
          },
          signal,
        }),
        '自动化资源加载失败，请稍后重试。',
      ),
    (page) => page.symbols.length,
    PAGE_SIZE,
  );

  const requestKeyRef = useRef(requestKey);
  requestKeyRef.current = requestKey;
  useEffect(() => setAddedNotes([]), [requestKey]);
  const noteAdded = (note: Annotation) => {
    // 保存期间可能已经换了仓库或筛选条件，这时以接口结果为准
    if (requestKeyRef.current === requestKey) setAddedNotes((prev) => [note, ...prev]);
    else resources.reload();
  };

  const { symbols, notes, documents } = useMemo(() => {
    const pages = resources.pages ?? [];
    return {
      symbols: uniqueBy(pages.flatMap((page) => page.symbols), (item) => item.sid),
      notes: pages[0]?.notes ?? [],
      documents: pages[0]?.documents ?? [],
    };
  }, [resources.pages]);
  // 搜索时只统计包含搜索词的约定，与接口一致
  const allNotes = uniqueBy(
    [...addedNotes.filter((note) => note.content.toLowerCase().includes(query.toLowerCase())), ...notes],
    (item) => item.id,
  );

  // 接口返回的约定只有资源编号，不在已加载列表中的资源需要另外读取
  const symbolIndex = useMemo(() => new Map(symbols.map((item) => [item.sid, item])), [symbols]);
  const noteSymbols = useRef<SymbolCache>(new Map());
  const unlisted = showNotes
    ? uniqueBy(allNotes, (note) => note.sid)
        .map((note) => note.sid)
        .filter((id) => !symbolIndex.has(id))
    : [];
  const noteNames = useRequest(
    rid === null || !resources.pages || unlisted.length === 0 ? null : JSON.stringify([rid, unlisted]),
    (signal) => lookupSymbols(rid!, unlisted, noteSymbols.current, signal),
  );
  const unreadNames = noteNames.error ? 0 : (noteNames.data ?? 0);

  const panelRef = useRef<HTMLDivElement>(null);
  const rowElements = useCallback(() => panelRef.current?.querySelectorAll('tbody tr') ?? [], []);

  if (repos.error && !repos.data) return <LoadError message={repos.error} onRetry={repos.reload} />;
  if (!repos.data) {
    return (
      <p className="ds-hint" role="status">
        正在加载仓库…
      </p>
    );
  }
  if (!repo) {
    return (
      <EmptyState
        title="还没有接入仓库"
        reason="接入仓库后，CI 会自动同步其中的测试夹具、页面对象和测试用例，不需要手动上传。"
        action={<ActionButton onClick={() => navigate(repoSyncsPath(null))}>去接入仓库</ActionButton>}
        readOnly={isReadOnly}
      />
    );
  }

  const roots = repo.roots;
  const usable = (syncs.data ?? []).filter((item) => item.status === 'published' || item.status === 'archived');
  // 正在使用的版本就是「最新版本」，不重复列出
  const versions = uniqueBy(
    usable.filter((item) => isSuperseded(item, usable)),
    (item) => item.commit_sha,
  );
  const version = usable.find((item) => item.commit_sha === commitSha);
  const isHistory = versions.some((item) => item.commit_sha === commitSha);
  const versionLabel = version ? formatSnapshotLabel(version, false) : formatShortSha(commitSha);
  // 只取到最近的一部分记录时，更早的记录中可能还有可用的版本
  const allSyncs = syncs.data !== null && syncs.data.length < SYNC_LIMIT;
  const syncNotices =
    commitSha || !syncs.data || syncs.error
      ? []
      : describeSyncState(
          // 仓库信息和同步记录要一起刷新成功，才能比较版本
          repos.loading || repos.error || syncs.loading ? { ...repo, commit_sha: null } : repo,
          syncs.data,
          root,
          allSyncs,
        );
  const neverSynced = !commitSha && syncs.data?.length === 0;
  const nothingUsable = !commitSha && allSyncs && !neverSynced && usable.length === 0;
  const filtered = Boolean(root || kind || framework || query);

  const clearFilters = () => {
    setRoot('');
    setKind('');
    setFramework('');
    if (query) onClearQuery();
  };

  const openButton = (sid: string, name: string) => (
    <ActionButton size="small" aria-label={`查看「${name}」的详情`} onClick={() => setOpenSid(sid)}>
      详情
    </ActionButton>
  );

  const symbolRow = (item: Entry): ResourceRow => ({
    key: item.sid,
    name: item.name,
    type: translateTerm(SYMBOL_KIND_TERMS, item.kind, '其他'),
    meta: <span className="kb-mono">{directoryOf(item.path)}</span>,
    metaTitle: item.path,
    actions: openButton(item.sid, item.name),
  });

  const noteRow = (note: Annotation): ResourceRow => {
    const symbol = symbolIndex.get(note.sid) ?? noteSymbols.current.get(note.sid);
    return {
      key: `note-${note.id}`,
      name: note.content,
      detail: symbol
        ? `关于「${symbol.name}」`
        : noteNames.loading
          ? '正在读取所属资源…'
          : unreadNames > 0 && !noteSymbols.current.has(note.sid)
            ? '还没有读取所属资源'
            : '未能读取所属资源，可以在详情中查看',
      type: '团队约定',
      meta: symbol ? <span className="kb-mono">{directoryOf(symbol.path)}</span> : '—',
      metaTitle: symbol?.path,
      actions: openButton(note.sid, symbol?.name ?? note.content),
    };
  };

  const rows = showNotes ? allNotes.map(noteRow) : symbols.map(symbolRow);
  const documentCounts = new Map<DocTab, number>();
  for (const item of documents) {
    const tab = DOC_TYPE_TAB[item.doc_type as DocType] ?? 'business';
    documentCounts.set(tab, (documentCounts.get(tab) ?? 0) + 1);
  }
  const moreFilters = [
    framework ? translateTerm(FRAMEWORK_TERMS, framework) : '',
    commitSha ? `版本 ${versionLabel}` : '',
  ].filter(Boolean);

  return (
    <div ref={panelRef} className="ds-field" style={{ gap: 14 }}>
      <div className="kb-filters" role="group" aria-label="筛选自动化资源">
        {repos.data.length > 1 ? (
          <Filter
            label="仓库"
            value={repo.id}
            onChange={(value) => {
              setRoot('');
              setFramework('');
              onSelectRepo(Number(value));
            }}
          >
            {repos.data.map((item) => (
              <option key={item.id} value={item.id}>
                {item.full_name}
              </option>
            ))}
          </Filter>
        ) : null}
        {roots.length > 1 ? (
          <Filter label="测试目录" value={root} onChange={setRoot}>
            <option value="">全部目录</option>
            {roots.map((item) => (
              <option key={item.root} value={item.root}>
                {item.root}
              </option>
            ))}
          </Filter>
        ) : null}
        <Filter label="资源类型" value={kind} onChange={setKind}>
          <option value="">全部类型</option>
          {Object.entries(SYMBOL_KIND_TERMS).map(([value, term]) => (
            <option key={value} value={value}>
              {term.label}
            </option>
          ))}
          <option value={NOTES}>团队约定</option>
        </Filter>
        <ActionButton
          icon={<StudioIcon name="refresh" size={14} />}
          loading={resources.loading}
          onClick={() => {
            // 同步提醒要和仓库最近一次扫描的版本比较，三者一起刷新
            repos.reload();
            syncs.reload();
            resources.reload();
            noteNames.reload();
          }}
        >
          刷新
        </ActionButton>
      </div>

      <TechDetails
        title="更多筛选"
        summary={moreFilters.length > 0 ? moreFilters.join(' · ') : undefined}
        defaultOpen={showMoreFilters}
      >
        <div className="kb-filters">
          <Filter label="测试框架" value={framework} onChange={setFramework}>
            <option value="">全部框架</option>
            {(['pytest', 'playwright'] as const).map((value) => (
              <option key={value} value={value}>
                {translateTerm(FRAMEWORK_TERMS, value)}
              </option>
            ))}
          </Filter>
          <Filter label="版本" value={commitSha} onChange={(sha) => onSelectVersion(repo.id, sha)}>
            <option value="">最新版本</option>
            {commitSha && !isHistory ? <option value={commitSha}>{versionLabel}</option> : null}
            {versions.map((item) => (
              <option key={item.commit_sha} value={item.commit_sha}>
                {formatSnapshotLabel(item, false)}（{formatShortSha(item.commit_sha)}）
              </option>
            ))}
          </Filter>
        </div>
      </TechDetails>

      {repoMissing ? (
        <p className="ds-warn">链接中的仓库不在当前项目中，下面显示的是 {repo.full_name} 的最新版本。</p>
      ) : null}
      {commitSha ? (
        <div className="kb-notice">
          <p className="ds-hint">
            正在查看 {versionLabel} 的{isHistory ? '历史' : ''}版本。
            <button type="button" className="ds-text-button" onClick={() => onSelectVersion(repo.id, '')}>
              回到最新版本
            </button>
          </p>
        </div>
      ) : syncNotices.length > 0 ? (
        <div className="kb-notice" role="status" data-testid="knowledge-sync-notice">
          {syncNotices.map((text) => (
            <p key={text} className="ds-warn">
              {text}
            </p>
          ))}
          <p className="ds-hint">
            <button type="button" className="ds-text-button" onClick={() => navigate(repoSyncsPath(repo.id))}>
              查看同步记录
            </button>
          </p>
        </div>
      ) : null}
      <LoadError message={repos.error} onRetry={repos.reload} />
      <LoadError message={syncs.error} onRetry={syncs.reload} />

      <div className="ds-row">
        <span className="ds-hint" role="status">
          {resources.pages
            ? `${query ? `「${query}」：` : ''}${
                showNotes
                  ? notes.length >= NOTE_LIMIT
                    ? `只显示最近 ${NOTE_LIMIT} 条，可以通过搜索查找更早的约定`
                    : `共 ${rows.length} 条`
                  : resources.hasMore
                    ? `已显示 ${rows.length} 项，还有更多`
                    : `共 ${rows.length} 项`
              }`
            : resources.error
              ? ''
              : '正在加载自动化资源…'}
        </span>
        {query ? (
          <span className="ds-hint">
            <button type="button" className="ds-text-button" onClick={onClearQuery}>
              返回全部资源
            </button>
          </span>
        ) : null}
        {resources.pages && !showNotes && allNotes.length > 0 ? (
          <span className="ds-hint">
            <button type="button" className="ds-text-button" onClick={() => setKind(NOTES)}>
              查看团队约定（{notes.length >= PAGE_SIZE ? `${PAGE_SIZE} 条以上` : `${allNotes.length} 条`}）
            </button>
          </span>
        ) : null}
      </div>
      {documentCounts.size > 0 ? (
        <p className="ds-hint">
          知识库文档中也有相关内容：
          {[...documentCounts].map(([tab, count]) => (
            <button
              key={tab}
              type="button"
              className="ds-text-button"
              style={{ marginRight: 12 }}
              onClick={() => onOpenTab(tab)}
            >
              {TAB_LABEL[tab]}（{count}）
            </button>
          ))}
        </p>
      ) : null}

      <LoadError message={resources.error} onRetry={resources.reload} />
      {!resources.pages ? null : rows.length > 0 ? (
        <ResourceTable label={showNotes ? '团队约定' : '自动化资源'} metaHeader="所属目录" rows={rows} />
      ) : neverSynced ? (
        <EmptyState
          title="还没有同步过自动化资源"
          reason="仓库 CI 完成一次同步后，这里会列出测试夹具、页面对象和测试用例。"
          action={
            <ActionButton onClick={() => navigate(repoSyncsPath(repo.id))}>查看同步记录</ActionButton>
          }
        />
      ) : nothingUsable ? (
        <EmptyState compact title="还没有可用的自动化资源" reason="同步成功后，这里会列出仓库中的资源。" />
      ) : filtered ? (
        <EmptyState
          compact
          title={showNotes ? '没有符合条件的团队约定' : '没有符合条件的资源'}
          reason={
            showNotes && !query && !isReadOnly ? '打开任意资源的详情，就可以补充团队约定。' : undefined
          }
          action={<ActionButton onClick={clearFilters}>清除筛选</ActionButton>}
        />
      ) : !commitSha && !syncs.data ? (
        // 没有同步记录时，不知道是没有资源，还是没有同步成功
        syncs.loading ? (
          <p className="ds-hint" role="status">
            正在读取同步状态…
          </p>
        ) : null
      ) : (
        <EmptyState compact title="这个版本中没有自动化资源" />
      )}
      {showNotes ? (
        <>
          <LoadError message={noteNames.error} onRetry={noteNames.reload} />
          <UnreadNames count={unreadNames} loading={noteNames.loading} onLoad={noteNames.reload} />
        </>
      ) : (
        <LoadMore request={resources} items={rowElements} />
      )}

      <SymbolDetailDrawer
        repoId={repo.id}
        sid={openSid}
        open={openSid !== null}
        onClose={() => setOpenSid(null)}
        onNoteCreated={noteAdded}
      />
    </div>
  );
}
