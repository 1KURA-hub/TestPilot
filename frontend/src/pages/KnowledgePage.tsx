import { App as AntdApp, Tabs } from 'antd';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createApiClient } from '../api/client';
import { readApiErrorMessage, translateApiError, unwrap } from '../api/requestErrors';
import { useRequest } from '../api/useRequest';
import { EngineeringKnowledgePanel } from '../components/EngineeringKnowledgePanel';
import { restoreFocus } from '../components/focus';
import '../components/knowledge/knowledge.css';
import { KnowledgeDetailDrawer, type DetailTarget } from '../components/knowledge/KnowledgeDetailDrawer';
import { KnowledgeDocuments } from '../components/knowledge/KnowledgeDocuments';
import {
  buildLibrary,
  DEFAULT_DOC_TYPE,
  DOC_TYPE_TAB,
  KNOWLEDGE_ERRORS,
  KNOWLEDGE_TABS,
  MAX_QUERY_LENGTH,
  parseKnowledgeTab,
  type KnowledgeTab,
} from '../components/knowledge/knowledgeUtils';
import { UploadDrawer } from '../components/knowledge/UploadDrawer';
import { useDocumentSearch } from '../components/knowledge/useDocumentSearch';
import { StudioIcon } from '../components/StudioIcon';
import { ActionButton, PageHeader } from '../components/ui';
import { useSession } from '../contexts/SessionContext';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422, 502, 503] });

const HEADER = {
  title: '知识库',
  description: '团队资料和仓库中的自动化资源。AI 设计用例时，可以从这里选择参考资料。',
  helpTip: '业务资料、接口文档和历史缺陷由团队上传；自动化资源由仓库 CI 自动同步，不需要手动维护。',
};

export function KnowledgePage() {
  const { session, isReadOnly, projectEpoch, loading } = useSession();
  const [, setParams] = useSearchParams();
  const pid = session?.project_id ?? null;

  // 仓库与版本只属于原来的项目，切换项目后不再适用；从只读模式登录时保留正在搜索的内容
  const scopeRef = useRef({ epoch: projectEpoch, visitor: isReadOnly });
  useEffect(() => {
    const previous = scopeRef.current;
    scopeRef.current = { epoch: projectEpoch, visitor: isReadOnly };
    if (previous.epoch === projectEpoch) return;
    setParams(
      (current) => {
        const next = new URLSearchParams();
        for (const key of previous.visitor ? ['tab', 'q'] : ['tab']) {
          const value = current.get(key);
          if (value) next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  }, [projectEpoch, isReadOnly, setParams]);

  if (loading || pid === null || scopeRef.current.epoch !== projectEpoch) {
    return (
      <>
        <PageHeader {...HEADER} />
        <p className="ds-hint" role="status">
          正在加载知识库…
        </p>
      </>
    );
  }
  return <KnowledgeContent key={projectEpoch} pid={pid} />;
}

function KnowledgeContent({ pid }: { pid: number }) {
  const { message } = AntdApp.useApp();
  const { isReadOnly, refreshSession } = useSession();
  const [params, setParams] = useSearchParams();
  const query = (params.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  const repoId = Number(params.get('repoId')) || null;
  const requestedSha = /^[a-f0-9]{40}$/.test(params.get('sha') ?? '') ? params.get('sha')! : '';

  const [draft, setDraft] = useState(query);
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDraft(query), [query]);

  /** 修改地址栏参数；值为空时移除 */
  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  const documents = useRequest(`documents-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/kb/documents', { params: { path: { pid } }, signal }),
      '资料加载失败，请稍后重试。',
    ),
  );
  const specs = useRequest(`specs-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/specs', { params: { path: { pid } }, signal }),
      '接口定义加载失败，请稍后重试。',
    ),
  );
  const repos = useRequest(`repositories-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/repositories', { params: { path: { pid } }, signal }),
      '仓库加载失败，请稍后重试。',
    ),
  );

  // 访客不能上传资料。项目中没有任何资料时，默认打开由 CI 同步的自动化资源
  const requestedTab = params.get('tab');
  const defaultTab: KnowledgeTab =
    isReadOnly && documents.data?.length === 0 && specs.data?.length === 0
      ? 'automation'
      : 'business';
  const tab = requestedTab === null ? defaultTab : parseKnowledgeTab(requestedTab);

  // 搜索资料内容会消耗 AI 额度，只在看过文档分类后才搜索，切换分类时不重复请求
  const documentQueryRef = useRef('');
  if (tab !== 'automation') documentQueryRef.current = query;
  const search = useDocumentSearch({
    pid,
    query,
    active: documentQueryRef.current === query,
    isReadOnly,
    repos,
  });

  // 额度用完时，同步顶部的剩余次数
  useEffect(() => {
    if (search.error) void refreshSession();
  }, [search.error, refreshSession]);

  // 地址中的仓库可能已经解绑，或属于其他项目；版本必须和仓库一起使用
  const repoMissing = repoId !== null && repos.data?.some((item) => item.id === repoId) === false;
  const commitSha = repoId === null || repoMissing ? '' : requestedSha;

  const [deletedIds, setDeletedIds] = useState<number[]>([]);
  const remaining = documents.data?.filter((item) => !deletedIds.includes(item.id)) ?? null;
  const settled = (documents.data || documents.error) && (specs.data || specs.error);
  const items = settled ? buildLibrary(remaining ?? [], specs.data ?? []) : null;

  // 删除后原来的按钮已经消失，把焦点留在列表
  useEffect(() => {
    if (deletedIds.length > 0) restoreFocus(listRef.current);
  }, [deletedIds]);

  const deleteDocument = async (id: number) => {
    setDeletingId(id);
    try {
      const { error, response } = await scopedClient.DELETE('/api/v1/kb/documents/{id}', {
        params: { path: { id } },
      });
      if (response.ok) {
        setDeletedIds((prev) => [...prev, id]);
        void message.success('资料已删除');
        // 搜索结果中没有资料编号，无法单独去掉已删除的内容，需要重新搜索
        search.refresh();
      } else {
        void message.error(
          translateApiError(
            readApiErrorMessage(error),
            '删除失败，请稍后重试。',
            KNOWLEDGE_ERRORS,
            response.status,
          ),
        );
      }
    } catch {
      // 网络错误已由接口层统一提示
    } finally {
      setDeletingId(null);
    }
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    setDraft(next);
    if (next !== query) update({ q: next });
    else if (search.error) search.retry();
    else if (search.narrowed?.error) search.narrowed.retry();
  };
  const clearQuery = () => {
    setDraft('');
    update({ q: null });
    searchInputRef.current?.focus();
  };

  const renderTab = (key: KnowledgeTab) =>
    key === 'automation' ? (
      <EngineeringKnowledgePanel
        repos={repos}
        repoId={repoId}
        commitSha={commitSha}
        query={query}
        isReadOnly={isReadOnly}
        repoMissing={repoMissing}
        onSelectRepo={(id) => update({ repoId: String(id), sha: null })}
        onSelectVersion={(id, sha) => update({ repoId: String(id), sha })}
        onClearQuery={clearQuery}
        onOpenTab={(next) => update({ tab: next })}
      />
    ) : (
      <KnowledgeDocuments
        listRef={listRef}
        tab={key}
        items={items}
        errors={[documents.error, key === 'api' || query ? specs.error : null]}
        onReload={() => {
          if (documents.error) documents.reload();
          if (specs.error) specs.reload();
        }}
        query={query}
        search={search}
        isReadOnly={isReadOnly}
        deletingId={deletingId}
        onOpen={setDetail}
        onDelete={(id) => void deleteDocument(id)}
        onClearQuery={clearQuery}
      />
    );

  return (
    <div className="ds-page">
      <PageHeader
        {...HEADER}
        primaryAction={
          isReadOnly ? undefined : (
            <ActionButton
              variant="primary"
              icon={<StudioIcon name="plus" size={15} />}
              onClick={() => setUploadOpen(true)}
            >
              上传资料
            </ActionButton>
          )
        }
      />
      <form className="ds-row" role="search" onSubmit={submitSearch}>
        <div className="input kb-search">
          <StudioIcon name="search" size={16} />
          <input
            ref={searchInputRef}
            type="text"
            aria-label="搜索知识库"
            placeholder={tab === 'automation' ? '搜索名称、文件或团队约定' : '搜索资料名称或内容'}
            maxLength={MAX_QUERY_LENGTH}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {draft ? (
            <ActionButton
              variant="icon"
              aria-label="清空搜索"
              icon={<StudioIcon name="close" size={14} />}
              onClick={clearQuery}
            />
          ) : null}
        </div>
        <ActionButton type="submit">搜索</ActionButton>
      </form>
      <Tabs
        activeKey={tab}
        onChange={(key) => update({ tab: key === defaultTab ? null : key })}
        destroyOnHidden
        items={KNOWLEDGE_TABS.map(({ key, label }) => ({ key, label, children: renderTab(key) }))}
      />
      <KnowledgeDetailDrawer target={detail} onClose={() => setDetail(null)} />
      {isReadOnly ? null : (
        <UploadDrawer
          pid={pid}
          open={uploadOpen}
          defaultType={DEFAULT_DOC_TYPE[tab]}
          count={remaining?.length ?? null}
          onClose={() => setUploadOpen(false)}
          onUploaded={(type) => {
            setUploadOpen(false);
            documents.reload();
            // 资料处理会消耗 AI 额度，同步顶部的剩余次数
            void refreshSession();
            const next = DOC_TYPE_TAB[type];
            update({ tab: next === 'business' ? null : next, q: null });
          }}
        />
      )}
    </div>
  );
}
