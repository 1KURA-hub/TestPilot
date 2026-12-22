import { useEffect, useRef, useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import { useRequest } from '../../api/useRequest';
import { SYMBOL_KIND_TERMS, translateTerm } from '../../i18n/terms';
import { LoadError, UnreadNames } from '../knowledge/ResourceTable';
import { symbolKey } from '../symbolUtils';
import { ActionButton } from '../ui';
import { listDependencies, lookupSymbols, type SymbolCache } from './symbolLookup';

type Entry = ApiSchemas['Entry'];

const VISIBLE = 20;

export function SymbolDependencies({
  repoId,
  symbol,
  cache,
  onOpen,
}: {
  repoId: number;
  symbol: Entry;
  /** 抽屉内各层共用，来回查看依赖时不重复请求 */
  cache: SymbolCache;
  onOpen: (sid: string) => void;
}) {
  const ids = symbol.dependency_ids;
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? ids : ids.slice(0, VISIBLE);
  const named = visible.every((id) => cache.has(id));
  const listed = useRef(false);
  const names = useRequest(named ? null : JSON.stringify([repoId, symbol.sid, showAll]), async (signal) => {
    if (!listed.current) await listDependencies(repoId, symbol, cache, signal);
    listed.current = true;
    return lookupSymbols(repoId, visible, cache, signal);
  });
  const unread = named || names.error ? 0 : (names.data ?? 0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    // 「显示全部」按钮会消失，把焦点移到第一个新增的依赖
    if (showAll) listRef.current?.querySelectorAll('button')[VISIBLE]?.focus();
  }, [showAll]);

  return (
    <section className="kb-section" aria-label="依赖">
      <h3>依赖{ids.length > 0 ? `（${ids.length}）` : ''}</h3>
      {ids.length === 0 ? (
        <p className="ds-hint">没有识别到依赖。</p>
      ) : (
        <ul className="ds-list" ref={listRef}>
          {visible.map((id) => {
            const entry = cache.get(id);
            const label =
              entry?.name ??
              (names.loading
                ? '正在读取名称…'
                : `${unread > 0 && !cache.has(id) ? '还没有读取名称' : '未能读取名称'}（${symbolKey(id).slice(0, 8)}）`);
            return (
              <li key={id} className="ds-list-item">
                <div className="ds-list-main">
                  <div className="ds-list-title">{label}</div>
                  {entry ? (
                    <div className="ds-list-sub">{translateTerm(SYMBOL_KIND_TERMS, entry.kind, '其他')}</div>
                  ) : null}
                </div>
                <ActionButton size="small" aria-label={`查看依赖「${label}」`} onClick={() => onOpen(id)}>
                  查看
                </ActionButton>
              </li>
            );
          })}
        </ul>
      )}
      <LoadError message={names.error} onRetry={names.reload} />
      <UnreadNames count={unread} loading={names.loading} onLoad={names.reload} />
      {ids.length > visible.length ? (
        <div>
          <ActionButton size="small" onClick={() => setShowAll(true)}>
            显示全部 {ids.length} 项
          </ActionButton>
        </div>
      ) : null}
    </section>
  );
}
