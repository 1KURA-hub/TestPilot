import { useState } from 'react';
import { createApiClient } from '../../api/client';
import { unwrap } from '../../api/requestErrors';
import { useRequest, type Request } from '../../api/useRequest';
import {
  DOC_TYPE_TAB,
  KNOWLEDGE_ERRORS,
  type ContentHit,
  type DocTab,
  type DocType,
  type RepositoryView,
} from './knowledgeUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422, 429, 502, 503] });

/** 一次搜索返回的片段数；只读接口固定最多返回 10 段，没有翻页参数 */
export const SEARCH_LIMIT = 10;
const SEARCH_FAILED = '搜索失败，请稍后重试。';

export interface DocumentSearch {
  hits: ContentHit[];
  loading: boolean;
  /** 搜索没有完成的原因；这时 hits 可能仍有按原文找到的内容 */
  error: string | null;
  retry: () => void;
  /** 资料有变化时重新搜索 */
  refresh: () => void;
  /** 是否查找过资料内容；为 false 时只按名称匹配 */
  contentSearched: boolean;
  /** 项目没有接入仓库，不能按原文查找 */
  noRepository: boolean;
  /** 结果达到数量上限，不能说明某个分类中没有相关内容 */
  capped: boolean;
  /** 单独搜索过的分类。搜索失败只影响这个分类，全部资料的搜索结果仍然有效 */
  narrowed: { tab: DocTab; capped: boolean; error: string | null; retry: () => void } | null;
  /** 只在这个分类中再搜索一次；不支持时为 null */
  searchTab: ((tab: DocTab) => void) | null;
}

/**
 * 搜索资料内容。登录后使用语义搜索；只读模式不能调用语义搜索，语义搜索失败时也一样，
 * 改用仓库知识接口按原文查找。
 */
export function useDocumentSearch({
  pid,
  query,
  active,
  isReadOnly,
  repos,
}: {
  pid: number;
  query: string;
  active: boolean;
  isReadOnly: boolean;
  repos: Request<RepositoryView[]>;
}): DocumentSearch {
  const enabled = active && query !== '';
  const [narrowed, setNarrowed] = useState<{ query: string; tab: DocTab } | null>(null);
  const narrowedTab = narrowed?.query === query ? narrowed.tab : null;

  const semanticSearch = async (docTypes: DocType[] | null, signal: AbortSignal) => {
    const hits = await unwrap(
      scopedClient.POST('/api/v1/projects/{pid}/kb/search', {
        params: { path: { pid } },
        body: { query, doc_types: docTypes, top_k: SEARCH_LIMIT },
        signal,
      }),
      SEARCH_FAILED,
      KNOWLEDGE_ERRORS,
    );
    return hits.map<ContentHit>((hit) => ({
      chunkId: hit.chunk_id,
      docType: hit.doc_type,
      title: hit.title,
      content: hit.content,
      score: hit.score,
    }));
  };

  const semantic = useRequest(enabled && !isReadOnly ? JSON.stringify([pid, query]) : null, (signal) =>
    semanticSearch(null, signal),
  );
  const inTab = useRequest(
    enabled && !isReadOnly && narrowedTab ? JSON.stringify([pid, query, narrowedTab]) : null,
    (signal) =>
      semanticSearch(
        (Object.keys(DOC_TYPE_TAB) as DocType[]).filter((type) => DOC_TYPE_TAB[type] === narrowedTab),
        signal,
      ),
  );

  const needsExact = enabled && (isReadOnly || semantic.error !== null);
  const repoId = repos.data?.[0]?.id ?? null;
  const exact = useRequest(
    needsExact && repoId !== null ? JSON.stringify([repoId, query]) : null,
    async (signal) => {
      const { documents } = await unwrap(
        scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
          params: { path: { rid: repoId! }, query: { q: query, limit: 1 } },
          signal,
        }),
        SEARCH_FAILED,
      );
      return documents.map<ContentHit>((item) => ({
        chunkId: item.chunk_id,
        docType: item.doc_type as DocType,
        title: item.title,
        content: item.snippet,
        score: null,
      }));
    },
  );

  // 重新搜索失败时，原来的结果可能包含已删除的资料，不再使用
  const usable = needsExact ? exact : semantic;
  const found = (usable.error ? null : usable.data) ?? [];
  const hits =
    narrowedTab && inTab.data && !inTab.error
      ? [...inTab.data, ...found.filter((hit) => DOC_TYPE_TAB[hit.docType] !== narrowedTab)]
      : found;
  const waitingForRepos = needsExact && !repos.data && !repos.error;
  const reposFailed = needsExact && !repos.data && repos.error !== null;

  return {
    hits,
    loading: semantic.loading || inTab.loading || waitingForRepos || exact.loading,
    error: isReadOnly ? (reposFailed ? SEARCH_FAILED : exact.error) : semantic.error,
    retry: () => {
      if (reposFailed) repos.reload();
      if (isReadOnly) exact.reload();
      else semantic.reload();
    },
    refresh: () => {
      setNarrowed(null);
      semantic.reload();
    },
    contentSearched: usable.data !== null && !usable.error,
    noRepository: repos.data?.length === 0,
    capped: found.length >= SEARCH_LIMIT,
    narrowed: narrowedTab && {
      tab: narrowedTab,
      capped: (inTab.data?.length ?? 0) >= SEARCH_LIMIT,
      error: inTab.error,
      retry: inTab.reload,
    },
    searchTab: isReadOnly || semantic.error ? null : (tab) => setNarrowed({ query, tab }),
  };
}
