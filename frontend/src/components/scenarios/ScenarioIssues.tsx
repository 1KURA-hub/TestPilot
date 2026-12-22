import { ActionButton } from '../ui';
import { listIssues, type ScenarioAssessment } from './scenarioUtils';

/** 确认前需要处理的问题，用可读文案说明并给出下一步；原始问题码在「技术信息」中。 */
export function ScenarioIssues({
  evidence,
  onInspect,
  onMarkDuplicate,
}: {
  evidence: ScenarioAssessment;
  onInspect: (sid: string) => void;
  /** 未提供时不渲染标记操作（只读或状态不允许） */
  onMarkDuplicate?: (sid: string) => void;
}) {
  const { design, matches, symbols } = evidence;
  const gaps = design?.gaps ?? [];
  const items = listIssues(evidence);
  if (items.length === 0 && gaps.length === 0) return null;
  const covered = matches[0];
  return (
    <section className="ds-issues" data-testid="scenario-issues" aria-label="确认前需要处理">
      <h3 className="ds-heading" style={{ fontSize: 15 }}>
        确认前需要处理（{items.length + gaps.length}）
      </h3>
      {items.map((item) => {
        const symbol = symbols.find((row) => row.sid === item.targetId);
        const duplicate = item.code === 'already_covered' ? covered : undefined;
        return (
          <div key={item.code} className="ds-between">
            <div className="ds-list-main">
              <div className="ds-issue-title">
                {duplicate ? `${item.label}：${duplicate.name}` : item.label}
              </div>
              <div className="ds-list-sub">{item.detail}</div>
            </div>
            <div className="ds-row">
              {duplicate || symbol ? (
                <ActionButton size="small" onClick={() => onInspect((duplicate ?? symbol)!.sid)}>
                  查看
                </ActionButton>
              ) : null}
              {duplicate && onMarkDuplicate ? (
                <ActionButton size="small" onClick={() => onMarkDuplicate(duplicate.sid)}>
                  标记为此用例重复
                </ActionButton>
              ) : null}
            </div>
          </div>
        );
      })}
      {gaps.length > 0 ? (
        <div>
          <div className="ds-issue-title">还缺少</div>
          <ul className="ds-hint" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {gaps.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
