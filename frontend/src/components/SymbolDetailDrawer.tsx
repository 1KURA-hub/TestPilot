import { Drawer } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../api/client';
import { unwrap, type ErrorMessages } from '../api/requestErrors';
import { useRequest } from '../api/useRequest';
import { useSession } from '../contexts/SessionContext';
import { SYMBOL_KIND_TERMS, translateTerm } from '../i18n/terms';
import './knowledge/knowledge.css';
import { uniqueBy } from './knowledge/knowledgeUtils';
import { LoadError } from './knowledge/ResourceTable';
import './scenarios/design.css';
import { StudioIcon } from './StudioIcon';
import { SymbolDependencies } from './symbolDetail/SymbolDependencies';
import { SymbolBasics, SymbolCleanup, SymbolTechDetails, SymbolWarnings } from './symbolDetail/SymbolFacts';
import { SymbolNotes } from './symbolDetail/SymbolNotes';
import type { SymbolCache } from './symbolDetail/symbolLookup';
import { SymbolPublications } from './symbolDetail/SymbolPublications';
import { ActionButton } from './ui';
import { useLast } from './useLast';

type Annotation = ApiSchemas['Annotation'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

const DETAIL_ERRORS: ErrorMessages = [
  [/Unknown symbol|Unknown resource/i, '没有找到这个资源，它可能已随版本更新被移除。'],
];

/** 自动化资源详情：需要处理的问题、签名与参数、源码位置、依赖、清理方式、用例来源、团队约定和版本 */
export function SymbolDetailDrawer({
  repoId,
  sid,
  open,
  onClose,
  onNoteCreated,
}: {
  repoId: number | null;
  sid: string | null;
  open: boolean;
  onClose: () => void;
  onNoteCreated?: (note: Annotation) => void;
}) {
  const { projectEpoch } = useSession();
  // 从入口资源开始，依次点进去的依赖
  const [trail, setTrail] = useState<string[]>([]);
  const [added, setAdded] = useState<Annotation[]>([]);
  const epochRef = useRef(projectEpoch);

  useEffect(() => {
    if (epochRef.current === projectEpoch) return;
    epochRef.current = projectEpoch;
    // 切换项目后，原来的资源不再可见
    if (open) onClose();
  }, [projectEpoch, open, onClose]);

  useEffect(() => {
    setTrail([]);
    setAdded([]);
  }, [open, sid, repoId]);

  const activeSid = trail[trail.length - 1] ?? sid;
  const detail = useRequest(
    open && repoId !== null && activeSid ? `${repoId}-${activeSid}` : null,
    (signal) =>
      unwrap(
        scopedClient.GET('/api/v1/repositories/{rid}/symbols/{sid}', {
          params: { path: { rid: repoId!, sid: activeSid! } },
          signal,
        }),
        '资源详情加载失败，请稍后重试。',
        DETAIL_ERRORS,
      ),
  );
  const last = useLast(detail.data);
  const data = open ? detail.data : last;
  const symbol = data?.symbol ?? null;
  const notes = uniqueBy(
    [...(data?.notes ?? []), ...added.filter((note) => note.sid === symbol?.sid)],
    (note) => note.id,
  );

  const cacheRef = useRef<SymbolCache>(new Map());
  const titleRef = useRef<HTMLDivElement>(null);
  /** 切换后原来的按钮会消失，把焦点移到标题，键盘操作和读屏可以继续 */
  const navigateTo = (next: string[]) => {
    setTrail(next);
    titleRef.current?.focus();
  };

  return (
    <Drawer
      title={
        <div className="cx-app ds-portal" style={{ gap: 6 }}>
          {trail.length > 0 ? (
            <div>
              <ActionButton
                size="small"
                icon={<StudioIcon name="back" size={13} />}
                onClick={() => navigateTo(trail.slice(0, -1))}
              >
                返回上一项
              </ActionButton>
            </div>
          ) : null}
          <div
            ref={titleRef}
            tabIndex={-1}
            aria-live="polite"
            style={{ outline: 'none', fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}
          >
            {symbol
              ? `${symbol.name} · ${translateTerm(SYMBOL_KIND_TERMS, symbol.kind, '其他')}`
              : '资源详情'}
          </div>
        </div>
      }
      width={640}
      open={open}
      onClose={onClose}
    >
      <div className="cx-app ds-portal">
        <LoadError message={detail.error} onRetry={detail.reload} />
        {symbol && data && repoId !== null ? (
          <>
            <SymbolWarnings symbol={symbol} />
            <SymbolBasics symbol={symbol} />
            <SymbolDependencies
              key={`dependencies-${symbol.sid}`}
              repoId={repoId}
              symbol={symbol}
              cache={cacheRef.current}
              onOpen={(next) => navigateTo([...trail, next])}
            />
            <SymbolCleanup symbol={symbol} />
            <SymbolPublications publications={data.publications ?? []} onLeave={onClose} />
            <SymbolNotes
              key={`notes-${symbol.sid}`}
              repoId={repoId}
              sid={symbol.sid}
              open={open}
              notes={notes}
              onCreated={(note) => {
                setAdded((prev) => [...prev, note]);
                onNoteCreated?.(note);
              }}
            />
            <SymbolTechDetails symbol={symbol} notes={notes} />
          </>
        ) : detail.error ? null : (
          <p className="ds-hint" role="status">
            正在加载资源详情…
          </p>
        )}
      </div>
    </Drawer>
  );
}
