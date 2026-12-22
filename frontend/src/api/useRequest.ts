import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, RequestError } from './requestErrors';

const NETWORK_ERROR = '网络异常，请稍后重试。';

function describeFailure(err: unknown): string {
  return err instanceof RequestError ? err.message : NETWORK_ERROR;
}

export interface PagedRequest<P> {
  /** 已加载的页；第一页还没有返回时为 null */
  pages: P[] | null;
  /** 正在加载第一页或重新加载 */
  loading: boolean;
  loadingMore: boolean;
  /** 第一页加载失败，或重新加载失败 */
  error: string | null;
  /** 加载下一页失败；已加载的内容不受影响，再次调用 loadMore 会从失败的那一页继续 */
  moreError: string | null;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

/**
 * 按 key 分页加载。key 变化或组件卸载时取消旧请求，也不会返回旧 key 的数据；key 为 null 时不加载。
 * `sizeOf` 返回一页的条数，少于 pageSize 说明已经是最后一页。
 */
export function usePagedRequest<P>(
  key: string | null,
  load: (offset: number, signal: AbortSignal) => Promise<P>,
  sizeOf: (page: P) => number,
  pageSize: number,
): PagedRequest<P> {
  const [state, setState] = useState<{
    key: string | null;
    pages: P[] | null;
    error: string | null;
    moreError: string | null;
    pending: 'first' | 'more' | null;
  }>({ key: null, pages: null, error: null, moreError: null, pending: null });
  const controllerRef = useRef<AbortController | null>(null);
  const loaderRef = useRef(load);
  loaderRef.current = load;
  // 请求返回后才调用 reload 时，key 可能已经变化，始终按最新的 key 加载
  const keyRef = useRef(key);
  keyRef.current = key;

  const run = useCallback((requestKey: string, loaded: P[], offset: number) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState((prev) => ({
      key: requestKey,
      // 重新加载时保留已有内容，换了 key 则清空
      pages: prev.key === requestKey ? prev.pages : null,
      error: null,
      moreError: null,
      pending: offset === 0 ? 'first' : 'more',
    }));
    loaderRef.current(offset, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setState({
          key: requestKey,
          pages: [...loaded, page],
          error: null,
          moreError: null,
          pending: null,
        });
      },
      (err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        const failure = describeFailure(err);
        setState((prev) => ({
          ...prev,
          ...(offset === 0 ? { error: failure } : { moreError: failure }),
          pending: null,
        }));
      },
    );
  }, []);

  useEffect(() => {
    if (key !== null) run(key, [], 0);
    return () => controllerRef.current?.abort();
  }, [key, run]);

  const current = key !== null && state.key === key;
  const pages = current ? state.pages : null;
  const last = pages?.[pages.length - 1];

  return {
    pages,
    loading: key !== null && (!current || state.pending === 'first'),
    loadingMore: current && state.pending === 'more',
    error: current ? state.error : null,
    moreError: current ? state.moreError : null,
    hasMore: last !== undefined && sizeOf(last) >= pageSize,
    loadMore: () => {
      if (!current || !pages || state.pending !== null || keyRef.current !== key) return;
      run(key, pages, pages.reduce((sum, page) => sum + sizeOf(page), 0));
    },
    reload: () => {
      if (keyRef.current !== null) run(keyRef.current, [], 0);
    },
  };
}

export interface Request<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** 按 key 加载一次。规则与 usePagedRequest 相同。 */
export function useRequest<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): Request<T> {
  const { pages, loading, error, reload } = usePagedRequest<T>(
    key,
    (_offset, signal) => load(signal),
    () => 0,
    1,
  );
  return { data: pages ? pages[0] : null, loading, error, reload };
}
