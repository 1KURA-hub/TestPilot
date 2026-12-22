import type { RunReport } from './reportUtils';

/** 平台回归：本次从全部用例中选了多少条，依据哪些接口变更 */
export function ReportSelection({ selection }: { selection: NonNullable<RunReport['selection']> }) {
  const { selected_count: selected, total_count: total, breaking_changes: breaking } = selection;
  return (
    <section className="ds-field" data-testid="report-selection">
      <h2 className="ds-heading rp-section-head">执行范围</h2>
      <p className="ds-hint">
        从 {total} 条用例中选出 {selected} 条，其余 {Math.max(0, total - selected)} 条没有执行。
        {breaking > 0 ? `本次有 ${breaking} 项不兼容的接口变更。` : ''}
      </p>
      {selection.top_changes.length > 0 ? (
        <ul className="rp-plain-list">
          {selection.top_changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
