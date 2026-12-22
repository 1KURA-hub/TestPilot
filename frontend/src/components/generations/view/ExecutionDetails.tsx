import { type EvidenceAnalysis, type GenerationAttempt, type GenerationDetail } from '../generationUtils';
import { CheckResults } from './CheckResults';
import { CleanupEvidence } from './CleanupEvidence';
import { CodeSummary } from './CodeSummary';
import { StageProgress } from './StageProgress';
import type { InspectSymbol } from './SymbolLink';
import { UiEvidence } from './UiEvidence';

/** 「执行详情」：先说明哪里没有通过，再按执行顺序给出完整证据 */
export function ExecutionDetails({
  detail,
  attempt,
  analysis,
  readOnly,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  attempt: GenerationAttempt;
  analysis: EvidenceAnalysis;
  readOnly: boolean;
  onInspectSymbol?: InspectSymbol;
}) {
  const { evidence } = attempt;
  const { firstFailure } = analysis;
  return (
    <div className="gv-sections">
      {attempt.status === 'blocked' && analysis.gateIssues.length > 0 ? (
        <section className="gv-section" aria-label="未通过的检查项">
          <h3>未通过的检查项</h3>
          <ul className="ds-hint" style={{ paddingLeft: 18 }}>
            {analysis.gateIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {firstFailure ? (
        <section className="gv-section" aria-label="首次失败">
          <h3>首次失败：{firstFailure.stage}</h3>
          <div className="ds-field" style={{ gap: 4 }}>
            <p className="ds-error">{firstFailure.failureLabel}</p>
            <p className="ds-hint">{firstFailure.detail}</p>
          </div>
        </section>
      ) : null}
      <StageProgress detail={detail} attempt={attempt} />
      {evidence ? (
        <>
          <CheckResults
            detail={detail}
            evidence={evidence}
            isPlaywright={analysis.isPlaywright}
            onInspectSymbol={onInspectSymbol}
          />
          {evidence.ui?.length ? (
            <UiEvidence
              detail={detail}
              attempt={attempt}
              results={evidence.ui}
              analysis={analysis}
              readOnly={readOnly}
              onInspectSymbol={onInspectSymbol}
            />
          ) : null}
          <CleanupEvidence evidence={evidence} analysis={analysis} />
          <CodeSummary detail={detail} evidence={evidence} onInspectSymbol={onInspectSymbol} />
        </>
      ) : null}
    </div>
  );
}
