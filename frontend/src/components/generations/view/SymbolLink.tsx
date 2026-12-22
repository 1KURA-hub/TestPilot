import { formatShortHash, type GenerationDetail } from '../generationUtils';

export type InspectSymbol = (repoId: number, sid: string) => void;

/**
 * 授权时选用的测试封装或已有测试，点击查看详情。
 * 授权记录只保存封装和最相似的几条已有测试的名称，关联的已有测试可能没有名称。
 */
export function SymbolLink({
  detail,
  sid,
  fallback = formatShortHash(sid),
  onInspect,
}: {
  detail: GenerationDetail;
  sid: string;
  /** 没有名称时显示的文字，默认为编号；编号只在技术信息中使用 */
  fallback?: string;
  onInspect?: InspectSymbol;
}) {
  const { symbols, matches } = detail.approval.evidence;
  const name = [...symbols, ...matches].find((item) => item.sid === sid)?.name ?? fallback;
  if (!onInspect) return <span className="gv-symbol">{name}</span>;
  return (
    <button
      type="button"
      className="ds-text-button gv-symbol"
      onClick={() => onInspect(detail.repository_id, sid)}
    >
      {name}
    </button>
  );
}
