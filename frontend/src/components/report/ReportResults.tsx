import { Image } from 'antd';
import { FRAMEWORK_TERMS, translateTerm } from '../../i18n/terms';
import { formatDuration } from '../resultDetail/resultDetailUtils';
import { describeResultStatus } from '../statusViews';
import { StudioIcon } from '../StudioIcon';
import { EmptyState, StatusBadge } from '../ui';
import {
  describeResultReason,
  RESULT_FILTERS,
  selectResults,
  type Result,
  type ResultFilterKey,
} from './reportUtils';

function ResultRow({
  result,
  causeNumber,
  onSelect,
}: {
  result: Result;
  /** 对应「失败原因」中的序号 */
  causeNumber: number | null;
  onSelect?: (resultId: number) => void;
}) {
  const status = describeResultStatus(result);
  const facts = [
    describeResultReason(result),
    result.data_row ? `数据行 ${result.data_row}` : null,
    result.case_type ? translateTerm(FRAMEWORK_TERMS, result.case_type) : null,
    formatDuration(result.duration_ms),
    result.retry_count > 0 ? `执行 ${result.retry_count + 1} 次` : null,
    causeNumber !== null ? `见失败原因 ${causeNumber}` : null,
    result.triage?.repairable ? '可尝试自动修复' : null,
  ].filter(Boolean);
  const content = (
    <>
      <span className="ds-list-main rp-result-main">
        <span className="ds-list-title">{result.title}</span>
        <span className="ds-list-sub">{facts.join(' · ')}</span>
      </span>
      <span className="rp-result-status">
        <StatusBadge status={status.kind} label={status.label} />
        {result.quarantined ? (
          <StatusBadge compact status="pending_review" label="已隔离" />
        ) : null}
      </span>
    </>
  );
  return (
    <div className="rp-result">
      {onSelect ? (
        <button type="button" className="listrow result" onClick={() => onSelect(result.id)}>
          {content}
          <StudioIcon name="right" size={14} />
        </button>
      ) : (
        <div className="listrow result rp-result--static">{content}</div>
      )}
      {result.screenshot ? (
        <Image
          src={result.screenshot}
          alt={`${result.title} 截图`}
          width={48}
          height={32}
          style={{ objectFit: 'cover', borderRadius: 3 }}
        />
      ) : null}
    </div>
  );
}

export function ReportResults({
  results,
  causeIds,
  filter,
  onFilterChange,
  onSelectResult,
}: {
  results: readonly Result[];
  /** 失败原因的编号，按页面显示顺序排列 */
  causeIds: readonly string[];
  filter: ResultFilterKey;
  onFilterChange: (key: ResultFilterKey) => void;
  onSelectResult?: (resultId: number) => void;
}) {
  const filters = RESULT_FILTERS.map((item) => ({
    ...item,
    count: results.filter(item.match).length,
  })).filter((item) => item.key === 'all' || item.count > 0);
  // 刷新后所选状态可能不再有结果，此时显示全部
  const active = filters.some((item) => item.key === filter) ? filter : 'all';

  return (
    <section id="detail" className="ds-field rp-anchor">
      <div className="ds-between rp-section-head">
        <h2 className="ds-heading">用例明细</h2>
        {results.length > 0 ? (
          <div className="seg rp-filters" role="group" aria-label="按状态筛选">
            {filters.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={active === item.key}
                className={active === item.key ? 'active' : ''}
                onClick={() => onFilterChange(item.key)}
              >
                {item.label} {item.count}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {results.length === 0 ? (
        <EmptyState compact title="还没有用例结果" />
      ) : (
        <div data-testid="report-results">
          <Image.PreviewGroup>
            {selectResults(results, active).map((result) => {
              const cause = result.cluster_id ? causeIds.indexOf(result.cluster_id) : -1;
              return (
                <ResultRow
                  key={result.id}
                  result={result}
                  causeNumber={causeIds.length > 1 && cause >= 0 ? cause + 1 : null}
                  onSelect={onSelectResult}
                />
              );
            })}
          </Image.PreviewGroup>
        </div>
      )}
    </section>
  );
}
