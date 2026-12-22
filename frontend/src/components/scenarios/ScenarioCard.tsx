import type { ReactNode } from 'react';
import { describeSource, explainInvalidSource, type ScenarioAssessment } from './scenarioUtils';

/** 场景内容：目标、前置条件、操作、预期（含依据来源）与清理方式。 */
export function ScenarioCard({
  evidence,
  empty,
  onShowSource,
}: {
  evidence: ScenarioAssessment;
  /** 没有场景内容时的占位与操作 */
  empty: ReactNode;
  /** 未提供时不显示「查看依据」（如历史版本） */
  onShowSource?: (source: string, keyword: string) => void;
}) {
  const { design, references, blockers } = evidence;
  if (!design) return <>{empty}</>;
  const context = [
    design.condition ? `条件：${design.condition}` : null,
    design.partition ? `输入：${design.partition}` : null,
  ].filter(Boolean);
  return (
    <dl className="ds-dl">
      <dt>测试目标</dt>
      <dd>{design.goal}</dd>
      {design.preconditions.length > 0 ? (
        <>
          <dt>前置条件</dt>
          <dd>
            <ul>
              {design.preconditions.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </dd>
        </>
      ) : null}
      <dt>操作</dt>
      <dd>
        {design.operation || '未填写'}
        {context.length > 0 ? <div className="ds-list-sub">{context.join(' · ')}</div> : null}
      </dd>
      <dt>预期结果</dt>
      <dd>
        {design.expectations.length === 0 ? (
          <span className="ds-error">还没有预期结果</span>
        ) : (
          <ul>
            {design.expectations.map((item, index) => {
              const known = references.some((ref) => ref.ref === item.source);
              const problem =
                !known || blockers.includes(`invalid_source:${item.source}`)
                  ? explainInvalidSource(item, evidence)
                  : null;
              return (
                <li key={index}>
                  {item.expected}
                  <div className="ds-row" style={{ gap: '2px 10px' }}>
                    <span className={problem ? 'ds-error' : 'ds-list-sub'}>
                      依据：{describeSource(item.source, references)}
                      {problem ? `，${problem.short}` : ''}
                    </span>
                    {known && onShowSource ? (
                      <button
                        type="button"
                        className="ds-text-button"
                        style={{ fontSize: 12.5 }}
                        onClick={() => onShowSource(item.source, item.expected)}
                      >
                        查看依据
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </dd>
      <dt>清理方式</dt>
      <dd>{design.cleanup || '未填写'}</dd>
    </dl>
  );
}
