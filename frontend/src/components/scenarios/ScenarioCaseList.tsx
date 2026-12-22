import { SCENARIO_STATUS_TERMS, translateTerm } from '../../i18n/terms';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, StatusBadge, type StatusKind } from '../ui';
import {
  formatDateTime,
  TEST_TYPE_LABEL,
  type RecentScenarioEntry,
  type ScenarioRevision,
} from './scenarioUtils';

export const SCENARIO_STATUS_KIND: Record<ScenarioRevision['status'], StatusKind> = {
  draft: 'neutral',
  pending: 'pending_review',
  confirmed: 'passed',
  rejected: 'failed',
  duplicate: 'skipped',
};

/** 打开过的真实场景记录；状态以打开时服务端返回的为准。 */
export function ScenarioCaseList({
  items,
  label,
  onOpen,
  onRemove,
}: {
  items: readonly RecentScenarioEntry[];
  label: string;
  onOpen: (id: number) => void;
  onRemove?: (id: number) => void;
}) {
  return (
    <ul className="ds-list" aria-label={label}>
      {items.map((item) => (
        <li key={item.id} className="ds-list-item">
          <div className="ds-list-main">
            <button type="button" className="ds-case-open" onClick={() => onOpen(item.id)}>
              {item.goal}
            </button>
            <div className="ds-list-sub">
              #{item.id} · {TEST_TYPE_LABEL[item.framework]} · {formatDateTime(item.updated_at)}
            </div>
          </div>
          <div className="ds-row" style={{ flexWrap: 'nowrap' }}>
            <StatusBadge
              compact
              status={SCENARIO_STATUS_KIND[item.status]}
              label={translateTerm(SCENARIO_STATUS_TERMS, item.status)}
            />
            {item.stale ? <StatusBadge compact status="flaky_passed" label="版本已更新" /> : null}
            {onRemove ? (
              <ActionButton
                variant="icon"
                size="small"
                aria-label={`从列表移除 ${item.goal}`}
                icon={<StudioIcon name="close" size={12} />}
                onClick={() => onRemove(item.id)}
              />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
