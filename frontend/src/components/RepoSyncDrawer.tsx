import { Drawer } from 'antd';
import { useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient, type ApiSchemas } from '../api/client';
import { unwrap } from '../api/requestErrors';
import { usePagedRequest } from '../api/useRequest';
import { KNOWLEDGE_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';
import { describeTerm, formatTechTerm, FRAMEWORK_TERMS, SYNC_STATUS_TERMS, translateTerm } from '../i18n/terms';
import './knowledge/knowledge.css';
import { isSuperseded, uniqueBy } from './knowledge/knowledgeUtils';
import { LoadMore } from './knowledge/ResourceTable';
import { StudioIcon } from './StudioIcon';
import { formatDateTime } from './symbolUtils';
import {
  ActionButton,
  EmptyState,
  LoadError,
  MetaList,
  StatusBadge,
  TechDetails,
  type StatusKind,
} from './ui';
import { useLast } from './useLast';

type Progress = ApiSchemas['Progress'];
type RepositoryView = ApiSchemas['RepositoryView'];
type DetectedRoot = ApiSchemas['DetectedRoot'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });
const PAGE_SIZE = 20;

const SYNC_STATUS_KIND: Record<Progress['status'], StatusKind> = {
  published: 'passed',
  pending: 'running',
  archived: 'neutral',
  failed: 'failed',
  stale: 'skipped',
};

/** 同步时发现的问题。除固定代码外，其余都是没有解析成功的文件路径。 */
function describeIssues(issues: readonly string[]): string | null {
  if (issues.length === 0) return null;
  const files = issues.filter((item) => item !== 'invalid_graph');
  return [
    files.length < issues.length ? '依赖关系不完整' : '',
    files.length > 0 ? `${files.length} 处内容没有解析成功：${files.join('、')}` : '',
  ]
    .filter(Boolean)
    .join('；');
}

function SyncItem({ sync, onView }: { sync: Progress; onView: () => void }) {
  const issues = describeIssues(sync.issues ?? []);
  const viewable = sync.status === 'published' || sync.status === 'archived';
  return (
    <li className="ds-list-item" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div className="ds-between">
        <div className="ds-field" style={{ gap: 4 }}>
          <StatusBadge
            status={SYNC_STATUS_KIND[sync.status] ?? 'neutral'}
            label={translateTerm(SYNC_STATUS_TERMS, sync.status, '未知状态')}
          />
          <div className="ds-list-sub">
            {formatDateTime(sync.created_at)} · {sync.root}
          </div>
          <div className="ds-list-sub">{describeTerm(SYNC_STATUS_TERMS, sync.status)}</div>
          {issues ? <div className="ds-warn">{issues}</div> : null}
        </div>
        {viewable ? (
          <ActionButton
            size="small"
            aria-label={`查看这个版本：${formatDateTime(sync.created_at)} ${sync.root}`}
            onClick={onView}
          >
            查看这个版本
          </ActionButton>
        ) : null}
      </div>
      <TechDetails>
        <MetaList
          dense
          columns={1}
          items={[
            { label: '版本 SHA', value: sync.commit_sha, mono: true },
            { label: 'PR', value: sync.pr_number > 0 ? `#${sync.pr_number}` : null, mono: true },
            { label: '测试框架', value: formatTechTerm(FRAMEWORK_TERMS, sync.framework), mono: true },
            { label: '上传进度', value: `${sync.received} / ${sync.total} 批次`, mono: true },
            { label: 'CI 运行', value: `Run #${sync.run_number}（第 ${sync.attempt} 次）`, mono: true },
            { label: '快照编号', value: sync.id, mono: true },
            { label: '状态代码', value: sync.status, mono: true },
          ]}
        />
      </TechDetails>
    </li>
  );
}

const CONFIG_FILE = 'roots.json';

/** CI 能否同步这个目录。同步时会重新识别；人工校正和配置文件中的目录以配置为准，不受识别问题影响。 */
const isSyncable = (item: DetectedRoot) =>
  item.framework !== 'unknown' &&
  (item.source !== 'detected' || (item.issues ?? []).every((issue) => issue === 'missing_report'));

/**
 * 仓库还没有同步过时，说明下一步。命令不指定 --root：指定后，配置中的路径不能超出这个目录，
 * 而报告和公共代码常常放在目录之外。
 */
function SyncGuide({ repo, isReadOnly }: { repo: RepositoryView; isReadOnly: boolean }) {
  const { roots } = repo;
  const unresolved = roots.filter((item) => !isSyncable(item));
  const configured = roots.filter((item) => item.source !== 'detected');
  // 有任何一处没有识别完成，整次同步都会失败
  const blocked = repo.issues.length > 0 || unresolved.length > 0;
  const ready = !blocked && roots.length > 0;
  let reason = '请先按「CI 指引」完成仓库识别，识别出测试目录后，这里会给出同步命令。';
  if (isReadOnly) {
    reason = '仓库的 CI 还没有同步过自动化资源，需要项目成员在工作流中配置。';
  } else if (blocked) {
    const names = unresolved.length > 0 ? `（${unresolved.map((item) => item.root).join('、')}）` : '';
    reason = `仓库的识别结果中还有问题没有处理${names}，现在同步会失败。请先按仓库卡片上的提示处理，或用「编辑 / 校正」补全测试目录。`;
  } else if (ready) {
    reason = '仓库已经识别，但工作流里还缺少同步步骤。请在 inspect 之后，用同一个凭证运行下面的命令。';
  }
  const config = JSON.stringify(
    configured.map(({ source: _source, issues: _issues, ...item }) => item),
    null,
    2,
  );
  return (
    <>
      <EmptyState compact title="还没有同步记录" reason={reason} />
      {ready && !isReadOnly ? (
        <pre className="kb-code" aria-label="同步命令" tabIndex={0}>
          {`aitp-ci sync --checkout "$GITHUB_WORKSPACE"${configured.length > 0 ? ` --config ${CONFIG_FILE}` : ''} --upload ${repo.id}`}
        </pre>
      ) : null}
      {ready && !isReadOnly ? (
        <p className="ds-hint">
          要在「测试用例」页勾选执行，还需要在 CI 中收集用例，并用 --collection 上传收集清单，每次只能同步一个测试目录。
        </p>
      ) : null}
      {ready && !isReadOnly && configured.length > 0 ? (
        <>
          <p className="ds-hint">
            {configured.map((item) => item.root).join('、')}{' '}
            的测试范围经过人工校正，或由仓库中的配置文件指定，CI 同步时需要用 --config 再次指定。请先把下面的内容保存为仓库根目录的{' '}
            {CONFIG_FILE}。
          </p>
          <TechDetails title={`配置文件 ${CONFIG_FILE}`}>
            <pre className="kb-code" aria-label={`配置文件 ${CONFIG_FILE}`} tabIndex={0}>
              {config}
            </pre>
          </TechDetails>
        </>
      ) : null}
    </>
  );
}

/** 仓库的同步记录：每次 CI 同步的结果、时间与问题 */
export function RepoSyncDrawer({
  repo: selected,
  onClose,
}: {
  repo: RepositoryView | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();
  const repo = useLast(selected);
  const syncs = usePagedRequest(
    selected ? `syncs-${selected.id}` : null,
    (offset, signal) =>
      unwrap(
        scopedClient.GET('/api/v1/repositories/{rid}/syncs', {
          params: {
            path: { rid: selected!.id },
            query: { limit: PAGE_SIZE, ...(offset > 0 ? { offset } : {}) },
          },
          signal,
        }),
        '同步记录加载失败，请稍后重试。',
      ),
    (page) => page.length,
    PAGE_SIZE,
  );
  // 只在关闭动画期间沿用旧内容，换仓库时不能显示上一个仓库的记录
  const lastPages = useLast(syncs.pages);
  const pages = selected ? syncs.pages : lastPages;
  const items = uniqueBy(pages?.flat() ?? [], (item) => item.id);

  const listRef = useRef<HTMLUListElement>(null);
  const itemElements = useCallback(() => listRef.current?.children ?? [], []);

  const viewVersion = (sync: Progress) => {
    const params = new URLSearchParams({ tab: 'automation', repoId: String(repo?.id ?? '') });
    // 正在使用的版本就是知识库的默认内容，不需要指定
    if (isSuperseded(sync, items)) params.set('sha', sync.commit_sha);
    navigate(`${KNOWLEDGE_PATH}?${params.toString()}`);
  };

  return (
    <Drawer
      title={repo ? `同步记录 · ${repo.full_name}` : '同步记录'}
      width={600}
      open={selected !== null}
      onClose={onClose}
      extra={
        <div className="cx-app ds-portal">
          <ActionButton
            size="small"
            icon={<StudioIcon name="refresh" size={13} />}
            loading={syncs.loading}
            onClick={syncs.reload}
          >
            刷新
          </ActionButton>
        </div>
      }
    >
      <div className="cx-app ds-portal">
        <p className="ds-hint">仓库 CI 每次同步都会更新知识库中的自动化资源。同步没有完成时，继续使用上一个版本。</p>
        <LoadError message={syncs.error} onRetry={syncs.reload} />
        {!pages ? (
          syncs.error ? null : (
            <p className="ds-hint" role="status">
              正在加载同步记录…
            </p>
          )
        ) : items.length === 0 ? (
          repo ? (
            <SyncGuide repo={repo} isReadOnly={isReadOnly} />
          ) : null
        ) : (
          <ul ref={listRef} className="ds-list" aria-label="同步记录">
            {items.map((sync) => (
              <SyncItem key={sync.id} sync={sync} onView={() => viewVersion(sync)} />
            ))}
          </ul>
        )}
        <LoadMore request={syncs} items={itemElements} />
      </div>
    </Drawer>
  );
}
