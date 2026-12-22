import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ApiSchemas } from '../../api/client';
import { unwrap } from '../../api/requestErrors';
import { useRequest, type Request } from '../../api/useRequest';
import { repoSyncsPath } from '../../config/routes';
import { useSession } from '../../contexts/SessionContext';
import { SYNC_STATUS_TERMS, translateTerm } from '../../i18n/terms';
import { describeSyncState } from '../knowledge/knowledgeUtils';
import '../knowledge/knowledge.css';
import { formatDateTime } from '../symbolUtils';
import {
  ActionButton,
  EmptyState,
  LoadError,
  StatusBadge,
  type StatusKind,
  type StatusView,
} from '../ui';
import type { RepositoryView } from './repoConfig';
import { settingsClient } from './settingsApi';

type Sync = ApiSchemas['Progress'];

const PAGE_SIZE = 20;

const SYNC_KIND: Record<Sync['status'], StatusKind> = {
  published: 'passed',
  pending: 'running',
  archived: 'neutral',
  failed: 'failed',
  stale: 'neutral',
};

/**
 * 仓库当前配置的测试目录的同步记录。已经不用的目录不会再同步，它留下的失败不代表现在的状态。
 * 没有配置目录时使用全部记录，与 describeSyncState 一致。
 */
function currentSyncs(repo: Pick<RepositoryView, 'roots'>, syncs: readonly Sync[]): Sync[] {
  const roots = new Set(repo.roots.map((item) => item.root));
  return syncs.filter((item) => roots.size === 0 || roots.has(item.root));
}

/** 每个测试目录各自同步，任何一个没有成功都要显示出来 */
export function summarizeSyncs(
  syncs: readonly Sync[],
  /** 是否已取得全部同步记录；为 false 时，没有找到记录不代表没有同步过 */
  complete: boolean,
): StatusView {
  const latest = [...new Set(syncs.map((item) => item.root))].map(
    (root) => syncs.find((item) => item.root === root)!,
  );
  const main =
    latest.find((item) => item.status === 'failed') ??
    latest.find((item) => item.status === 'pending') ??
    latest[0];
  if (!main) return { kind: 'neutral', label: complete ? '还没有同步过' : '最近没有同步' };
  return {
    kind: SYNC_KIND[main.status] ?? 'neutral',
    label: translateTerm(SYNC_STATUS_TERMS, main.status, '未知状态'),
  };
}

function SyncRow({ repo, version }: { repo: RepositoryView; version: number }) {
  const syncs = useRequest(`sync-state-${repo.id}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/repositories/{rid}/syncs', {
        params: { path: { rid: repo.id }, query: { limit: PAGE_SIZE } },
        signal,
      }),
      '同步状态加载失败。',
    ),
  );
  const { reload } = syncs;
  const loadedVersion = useRef(version);
  useEffect(() => {
    // 首次显示时已经读取过
    if (loadedVersion.current === version) return;
    loadedVersion.current = version;
    reload();
  }, [version, reload]);

  const complete = syncs.data !== null && syncs.data.length < PAGE_SIZE;
  const items = syncs.data && currentSyncs(repo, syncs.data);
  const status = items ? summarizeSyncs(items, complete) : null;
  // 识别时间晚于最近一次同步，才能说明仓库代码又有了更新；否则只是列表中的仓库信息比较旧
  const synced = items?.[0]?.created_at;
  const newerCode = synced && repo.synced_at && Date.parse(repo.synced_at) > Date.parse(synced);
  const notices = items
    ? describeSyncState(newerCode ? repo : { ...repo, commit_sha: null }, items, '', complete)
    : [];
  return (
    <li className="ds-list-item">
      <div className="ds-list-main">
        <div className="ds-list-title">{repo.full_name}</div>
        {items?.length ? (
          <div className="ds-list-sub">最近一次同步：{formatDateTime(items[0].created_at)}</div>
        ) : null}
        {notices.map((notice) => (
          <div key={notice} className="ds-warn">
            {notice}
          </div>
        ))}
        <LoadError message={syncs.error} onRetry={syncs.reload} />
      </div>
      <div className="ds-row">
        {status ? <StatusBadge status={status.kind} label={status.label} /> : null}
        <Link to={repoSyncsPath(repo.id)} aria-label={`查看 ${repo.full_name} 的同步记录`}>
          同步记录
        </Link>
      </div>
    </li>
  );
}

/** 每个仓库的自动化资源是否已经同步到知识库 */
export function SyncOverview({
  repositories,
  version,
}: {
  repositories: Request<RepositoryView[]>;
  /** 变化时重新读取各仓库的同步记录 */
  version: number;
}) {
  const { isReadOnly } = useSession();
  const navigate = useNavigate();
  const { data: repos, error, reload } = repositories;
  return (
    <section className="ds-field" aria-labelledby="stats-syncs">
      <h2 id="stats-syncs" className="ds-heading">
        自动化资源同步
      </h2>
      <LoadError message={error} onRetry={reload} />
      {!repos ? (
        error ? null : (
          <p className="ds-hint" role="status">
            正在加载…
          </p>
        )
      ) : repos.length === 0 ? (
        <EmptyState
          compact
          title="还没有接入仓库"
          reason="接入仓库后，这里会显示自动化资源的同步情况。"
          readOnly={isReadOnly}
          readOnlyHint="仓库由项目成员接入。"
          action={
            <ActionButton onClick={() => navigate(repoSyncsPath(null))}>去接入仓库</ActionButton>
          }
        />
      ) : (
        <ul className="ds-list set-list" aria-label="自动化资源同步">
          {repos.map((repo) => (
            <SyncRow key={repo.id} repo={repo} version={version} />
          ))}
        </ul>
      )}
    </section>
  );
}
