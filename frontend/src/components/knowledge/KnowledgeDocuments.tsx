import { Popconfirm } from 'antd';
import type { ReactNode, RefObject } from 'react';
import { DOC_TYPE_TERMS, translateTerm } from '../../i18n/terms';
import { LoginPrompt } from '../LoginPrompt';
import { formatDateTime } from '../symbolUtils';
import { ActionButton, EmptyState, LoadError, StatusBadge } from '../ui';
import type { DetailTarget } from './KnowledgeDetailDrawer';
import {
  DOC_TYPE_TAB,
  excerptOf,
  matchesName,
  splitByQuery,
  TAB_LABEL,
  type ContentHit,
  type DocTab,
  type LibraryItem,
} from './knowledgeUtils';
import { ResourceTable, type ResourceRow } from './ResourceTable';
import { SEARCH_LIMIT, type DocumentSearch } from './useDocumentSearch';

const EMPTY_REASON: Record<DocTab, string> = {
  business: '上传需求说明、业务规则或经验总结后，可以在这里搜索，也可以在设计用例时选为参考资料。',
  api: '上传 OpenAPI 定义或接口说明后，可以搜索接口的参数和返回值，也可以在设计用例时选为参考资料。',
  defects: '上传历史缺陷后，可以在这里搜索，也可以在设计用例时选为参考资料。',
};

const typeOf = (item: LibraryItem) =>
  item.kind === 'spec' ? '接口定义' : translateTerm(DOC_TYPE_TERMS, item.document.doc_type);

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitByQuery(text, query).map((part, index) =>
        index % 2 === 1 ? <mark key={index}>{part}</mark> : part,
      )}
    </>
  );
}

export interface KnowledgeDocumentsProps {
  /** 操作后按钮消失时，用来接收焦点 */
  listRef: RefObject<HTMLDivElement>;
  tab: DocTab;
  items: LibraryItem[] | null;
  /** 资料和接口定义加载失败的说明，没有失败时为 null */
  errors: Array<string | null>;
  onReload: () => void;
  query: string;
  search: DocumentSearch;
  isReadOnly: boolean;
  deletingId: number | null;
  onOpen: (target: DetailTarget) => void;
  onDelete: (documentId: number) => void;
  onClearQuery: () => void;
}

/** 业务资料、接口文档、历史缺陷共用的列表；有搜索词时改为显示搜索结果 */
export function KnowledgeDocuments({
  listRef,
  tab,
  items,
  errors,
  onReload,
  query,
  search,
  isReadOnly,
  deletingId,
  onOpen,
  onDelete,
  onClearQuery,
}: KnowledgeDocumentsProps) {
  const actionsFor = (item: LibraryItem) => (
    <>
      <ActionButton
        size="small"
        aria-label={`查看「${item.name}」的详情`}
        onClick={() => onOpen(item)}
      >
        详情
      </ActionButton>
      {item.kind === 'document' && !isReadOnly ? (
        <Popconfirm
          title={`删除「${item.name}」？`}
          description="删除后无法恢复，也不能再选为参考资料。"
          okText="删除"
          cancelText="取消"
          onConfirm={() => onDelete(item.document.id)}
        >
          <ActionButton
            size="small"
            loading={deletingId === item.document.id}
            aria-label={`删除「${item.name}」`}
          >
            删除
          </ActionButton>
        </Popconfirm>
      ) : null}
    </>
  );

  const itemRow = (item: LibraryItem, meta: ReactNode): ResourceRow => ({
    key: item.key,
    name:
      item.kind === 'document' && item.document.status === 'failed' ? (
        <span className="ds-row">
          {item.name}
          <StatusBadge compact status="failed" label="处理失败" />
        </span>
      ) : (
        item.name
      ),
    type: typeOf(item),
    meta,
    actions: actionsFor(item),
  });

  const hitRow = (hit: ContentHit): ResourceRow => ({
    key: `hit-${hit.chunkId}`,
    name: <Highlighted text={hit.title} query={query} />,
    detail: <Highlighted text={excerptOf(hit.content, query)} query={query} />,
    type: translateTerm(DOC_TYPE_TERMS, hit.docType),
    meta: hit.score === null ? '包含原文' : `相关度 ${(Math.min(1, Math.max(0, hit.score)) * 100).toFixed(1)}%`,
    actions: (
      <ActionButton
        size="small"
        aria-label={`查看「${hit.title}」中匹配的内容`}
        onClick={() => onOpen({ kind: 'hit', hit })}
      >
        详情
      </ActionButton>
    ),
  });

  const loadErrors = errors.map((message, index) => (
    <LoadError key={index} message={message} onRetry={onReload} />
  ));
  const loadFailed = errors.some((message) => message !== null);

  if (query) {
    const label = TAB_LABEL[tab];
    const named = (items ?? []).filter((item) => matchesName(item, query));
    const rowsFor = (inTab: boolean) => [
      ...named.filter((item) => (item.tab === tab) === inTab).map((item) => itemRow(item, '名称匹配')),
      ...search.hits.filter((hit) => (DOC_TYPE_TAB[hit.docType] === tab) === inTab).map(hitRow),
    ];
    const current = rowsFor(true);
    const others = rowsFor(false);
    const searching = search.loading || (items === null && !loadFailed);
    const { searchTab } = search;
    const narrowed = search.narrowed?.tab === tab ? search.narrowed : null;
    const capped = narrowed ? narrowed.capped : search.capped;
    // 有一部分没有加载或搜索成功时，不能断言没有结果
    const complete = !loadFailed && !search.error && !narrowed?.error;
    const narrow =
      capped && !narrowed && searchTab ? (
        <ActionButton
          size="small"
          onClick={() => {
            searchTab(tab);
            listRef.current?.focus();
          }}
        >
          只搜索{label}
        </ActionButton>
      ) : null;
    return (
      <div ref={listRef} tabIndex={-1} className="ds-field kb-list" style={{ gap: 14 }}>
        <div className="ds-row">
          <span className="ds-hint" role="status">
            {searching
              ? `正在搜索「${query}」…`
              : `「${query}」：${label}中${complete ? '有' : '目前找到'} ${current.length} 条结果${
                  others.length > 0 ? `，其他分类中有 ${others.length} 条` : ''
                }${complete ? '' : '，结果可能不完整'}`}
          </span>
          <span className="ds-hint">
            <button type="button" className="ds-text-button" onClick={onClearQuery}>
              返回全部资料
            </button>
          </span>
        </div>
        {isReadOnly ? (
          <LoginPrompt>
            {search.noRepository
              ? '当前为只读模式，项目还没有接入仓库，只能按名称查找。登录后可以搜索资料内容。'
              : '当前为只读模式，只能查找包含搜索词原文的内容。登录后可以按相关度搜索。'}
          </LoginPrompt>
        ) : null}
        {loadErrors}
        <LoadError message={search.error} onRetry={search.retry} />
        {search.error && !searching ? (
          <p className="ds-hint">
            {search.contentSearched
              ? '下面只列出名称匹配或包含搜索词原文的资料。'
              : '下面只列出名称匹配的资料，没有查找资料内容。'}
          </p>
        ) : null}
        {narrowed ? (
          <LoadError
            message={narrowed.error && `单独搜索${label}没有完成。${narrowed.error}`}
            onRetry={narrowed.retry}
          />
        ) : null}
        {searching ? null : current.length > 0 ? (
          <ResourceTable label={`${label}的搜索结果`} metaHeader="匹配程度" rows={current} />
        ) : !complete ? null : capped ? (
          <EmptyState
            compact
            title={`最先找到的 ${SEARCH_LIMIT} 处内容都不在${label}中`}
            reason={
              narrow ? `${label}中可能还有相关内容，可以单独搜索。` : '登录后可以单独搜索这个分类。'
            }
            action={narrow}
          />
        ) : (
          <EmptyState compact title={`${label}中没有找到相关内容`} />
        )}
        {!searching && capped && current.length > 0 ? (
          <div className="ds-row">
            <span className="ds-hint">每次最多列出 {SEARCH_LIMIT} 处内容。</span>
            {narrow}
          </div>
        ) : null}
        {!searching && others.length > 0 ? (
          <section className="ds-field" aria-label="其他分类的搜索结果">
            <h2 className="ds-label">其他分类中的结果</h2>
            <ResourceTable label="其他分类的搜索结果" metaHeader="匹配程度" rows={others} />
          </section>
        ) : null}
      </div>
    );
  }

  const rows = (items ?? [])
    .filter((item) => item.tab === tab)
    .map((item) => itemRow(item, formatDateTime(item.createdAt)));

  return (
    <div ref={listRef} tabIndex={-1} className="ds-field kb-list" style={{ gap: 14 }}>
      {loadErrors}
      {items === null ? (
        loadFailed ? null : (
          <p className="ds-hint" role="status">
            正在加载资料…
          </p>
        )
      ) : rows.length > 0 ? (
        <ResourceTable label={TAB_LABEL[tab]} metaHeader="更新时间" rows={rows} />
      ) : loadFailed ? null : (
        <EmptyState
          title={`还没有${TAB_LABEL[tab]}`}
          reason={EMPTY_REASON[tab]}
          readOnly={isReadOnly}
          readOnlyHint="当前为只读模式，登录后可以上传资料。"
        />
      )}
    </div>
  );
}
