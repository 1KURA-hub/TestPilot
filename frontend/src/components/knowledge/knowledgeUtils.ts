import type { ApiSchemas } from '../../api/client';
import type { ErrorMessages } from '../../api/requestErrors';
import { formatDateTime } from '../symbolUtils';

export type KnowledgeDocument = ApiSchemas['Document'];
export type DocType = KnowledgeDocument['doc_type'];
export type ApiSpec = ApiSchemas['Spec'];
export type RepositoryView = ApiSchemas['RepositoryView'];
export type SyncProgress = ApiSchemas['Progress'];

export type DocTab = 'business' | 'api' | 'defects';
export type KnowledgeTab = DocTab | 'automation';

export const KNOWLEDGE_TABS: ReadonlyArray<{ key: KnowledgeTab; label: string }> = [
  { key: 'business', label: '业务资料' },
  { key: 'api', label: '接口文档' },
  { key: 'defects', label: '历史缺陷' },
  { key: 'automation', label: '自动化资源' },
];

export const TAB_LABEL = Object.fromEntries(
  KNOWLEDGE_TABS.map((item) => [item.key, item.label]),
) as Record<KnowledgeTab, string>;

/** 每种资料所在的分类 */
export const DOC_TYPE_TAB: Record<DocType, DocTab> = {
  requirement: 'business',
  rule: 'business',
  insight: 'business',
  openapi: 'api',
  defect: 'defects',
};

/** 在某个分类中点击「上传资料」时默认选中的类型 */
export const DEFAULT_DOC_TYPE: Record<KnowledgeTab, DocType> = {
  business: 'requirement',
  api: 'openapi',
  defects: 'defect',
  automation: 'requirement',
};

export function parseKnowledgeTab(value: string | null): KnowledgeTab {
  return KNOWLEDGE_TABS.find((item) => item.key === value)?.key ?? 'business';
}

/** 后端限制：每个项目最多 10 份资料，每份不超过 1MB */
export const MAX_DOCUMENTS = 10;
export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const DOCUMENT_EXTENSIONS = ['.md', '.txt', '.json', '.yaml', '.yml'];
/** 后端限制：搜索词最多 160 个字符 */
export const MAX_QUERY_LENGTH = 160;

export const KNOWLEDGE_ERRORS: ErrorMessages = [
  [/exceeds 1 MiB/i, '文件超过 1MB，请拆分后再上传。'],
  [/Expected md, txt/i, `只支持 ${DOCUMENT_EXTENSIONS.join('、')} 文件。`],
  [
    /Invalid document or OpenAPI/i,
    '文件内容无法识别。请确认文件不为空、使用 UTF-8 编码，JSON 或 YAML 格式正确且没有使用 YAML 别名。接口定义只支持 OpenAPI 3.x，Swagger 2.0 需要先转换。',
  ],
  [/Project limit: 10 documents/i, `资料已达到 ${MAX_DOCUMENTS} 份上限，请先删除不需要的资料。`],
  [/Document access denied/i, '没有找到这份资料，可能已被删除。'],
  [/^503 cache_only/i, '服务器还没有配置处理资料内容的 AI 服务，请联系管理员。'],
  [/^429 (cache_only|AI quota exhausted)/i, '今天的 AI 额度已用完，请明天再试。'],
  [/provider unavailable/i, 'AI 服务暂时不可用，请稍后重试。'],
];

/** 列表中的一行：上传的资料或导入的接口定义 */
export type LibraryItem =
  | { kind: 'document'; key: string; tab: DocTab; name: string; createdAt: string; document: KnowledgeDocument }
  | { kind: 'spec'; key: string; tab: 'api'; name: string; createdAt: string; spec: ApiSpec };

/** 按编号去重；翻页期间有新数据时，相邻两页可能包含同一条 */
export function uniqueBy<T>(items: readonly T[], idOf: (item: T) => string | number): T[] {
  return [...new Map(items.map((item) => [idOf(item), item])).values()];
}

/** 合并资料与接口定义，最近更新的在前 */
export function buildLibrary(
  documents: readonly KnowledgeDocument[],
  specs: readonly ApiSpec[],
): LibraryItem[] {
  const items: LibraryItem[] = [
    ...documents.map((document) => ({
      kind: 'document' as const,
      key: `document-${document.id}`,
      tab: DOC_TYPE_TAB[document.doc_type],
      name: document.title,
      createdAt: document.created_at,
      document,
    })),
    ...specs.map((spec) => ({
      kind: 'spec' as const,
      key: `spec-${spec.id}`,
      tab: 'api' as const,
      name: `接口定义 ${spec.version}`,
      createdAt: spec.created_at,
      spec,
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function matchesName(item: LibraryItem, query: string): boolean {
  const text = item.kind === 'document' ? `${item.name}\n${item.document.source_name}` : item.name;
  return text.toLowerCase().includes(query.trim().toLowerCase());
}

/** 内容中的一段匹配 */
export interface ContentHit {
  chunkId: number;
  docType: DocType;
  title: string;
  content: string;
  /** 与搜索词的相关度，0–1；按原文匹配时没有相关度 */
  score: number | null;
}

const EXCERPT_LENGTH = 160;

/** 列表中显示的摘录：去掉 Markdown 标题符号，关键词靠后时从关键词附近开始截取 */
export function excerptOf(content: string, query: string): string {
  const text = content.replace(/^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim();
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  const start = at > EXCERPT_LENGTH / 2 ? at - 40 : 0;
  const end = start + EXCERPT_LENGTH;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** 把文字按关键词切开，奇数位是匹配到的部分；不区分大小写 */
export function splitByQuery(text: string, query: string): string[] {
  const q = query.trim();
  if (!q) return [text];
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${escaped})`, 'gi'));
}

/**
 * 当前显示的内容与仓库是否一致。没有需要提醒的情况时返回空数组。
 * 同步记录按时间倒序，每个测试目录各自同步。
 */
export function describeSyncState(
  /** commit_sha 为空时，不判断仓库代码是否有更新 */
  repo: Pick<RepositoryView, 'commit_sha' | 'roots'>,
  syncs: readonly SyncProgress[],
  root: string,
  /** 是否已取得全部同步记录；为 false 时，找不到可用版本不代表没有 */
  complete = true,
): string[] {
  const configured = repo.roots.map((item) => item.root);
  const roots = root
    ? [root]
    : [...new Set(configured.length > 0 ? configured : syncs.map((item) => item.root))];
  const notices = new Map<string, string[]>();
  for (const name of roots) {
    const history = syncs.filter((item) => item.root === name);
    const latest = history[0];
    const published = history.find((item) => item.status === 'published');
    const showing = published
      ? `当前显示的是 ${formatDateTime(published.created_at)} 同步的内容。`
      : complete
        ? '目前还没有可用的内容。'
        : '当前显示的是更早版本的内容。';
    let text: string | null = null;
    if (latest?.status === 'pending') text = `最近一次同步还没有完成，${showing}`;
    else if (latest?.status === 'failed') text = `最近一次同步失败，${showing}`;
    else if (published && repo.commit_sha && published.commit_sha !== repo.commit_sha) {
      text = `仓库代码已有更新，${showing}`;
    }
    if (text) notices.set(text, [...(notices.get(text) ?? []), name]);
  }
  return [...notices].map(([text, names]) =>
    roots.length > 1 && names.length < roots.length ? `${names.join('、')}：${text}` : text,
  );
}

/**
 * 这次同步的内容是否已被更新的版本取代。CI 对同一提交重新运行时，旧记录也会归档，
 * 但这个提交仍是正在使用的版本。
 */
export function isSuperseded(sync: SyncProgress, syncs: readonly SyncProgress[]): boolean {
  if (sync.status !== 'archived') return false;
  const current = syncs.find((item) => item.root === sync.root && item.status === 'published');
  return current?.commit_sha !== sync.commit_sha;
}
