import { createApiClient, type ApiSchemas } from '../../api/client';
import { RequestError, unwrap } from '../../api/requestErrors';
import { symbolKey } from '../symbolUtils';

type Entry = ApiSchemas['Entry'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

/**
 * 已读取的资源，键为 sid；已不存在的资源记为 null，不再重复请求。
 * sid 包含快照编号，同一个 sid 的内容不会变化，可以一直复用。
 */
export type SymbolCache = Map<string, Entry | null>;

/** 每次最多逐个读取的资源数，以及同时进行的请求数；后端每次都要读取整个版本，不能并发太多 */
const LOOKUP_LIMIT = 40;
const CONCURRENCY = 4;
/** 缺少的名称较多时，先从资源列表中一次读取一页 */
const LIST_THRESHOLD = 3;
const LIST_LIMIT = 200;
const LOOKUP_FAILED = '资源名称加载失败，请稍后重试。';

/** 逐个读取资源并放入缓存。返回因数量限制还没有读取的资源数，再次调用会继续读取。 */
export async function lookupSymbols(
  repoId: number,
  sids: readonly string[],
  cache: SymbolCache,
  signal: AbortSignal,
): Promise<number> {
  const missing = sids.filter((sid) => !cache.has(sid));
  const queue = missing.slice(0, LOOKUP_LIMIT);
  const worker = async () => {
    for (let sid = queue.shift(); sid !== undefined; sid = queue.shift()) {
      try {
        const { symbol } = await unwrap(
          scopedClient.GET('/api/v1/repositories/{rid}/symbols/{sid}', {
            params: { path: { rid: repoId, sid } },
            signal,
          }),
          LOOKUP_FAILED,
        );
        cache.set(sid, symbol);
      } catch (err) {
        if (!(err instanceof RequestError) || err.status !== 404) throw err;
        cache.set(sid, null);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return Math.max(0, missing.length - LOOKUP_LIMIT);
}

/** 从资源列表中一次读取多个依赖的名称，适合依赖较多的资源。依赖与资源属于同一个版本。 */
export async function listDependencies(
  repoId: number,
  symbol: Entry,
  cache: SymbolCache,
  signal: AbortSignal,
): Promise<void> {
  const missing = symbol.dependency_ids.filter((sid) => !cache.has(sid));
  if (missing.length <= LIST_THRESHOLD) return;
  const page = await unwrap(
    scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
      params: {
        path: { rid: repoId },
        query: {
          root: symbol.root,
          commit_sha: symbol.commit_sha,
          pr_number: symbol.pr_number,
          limit: LIST_LIMIT,
        },
      },
      signal,
    }),
    LOOKUP_FAILED,
  );
  // 同一提交重新同步后快照编号会变，按符号键对应
  const byKey = new Map(page.symbols.map((entry) => [symbolKey(entry.sid), entry]));
  for (const sid of missing) {
    const entry = byKey.get(symbolKey(sid));
    if (entry) cache.set(sid, entry);
  }
}
