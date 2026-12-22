import { StatusBadge, type StatusKind } from '../../ui';
import {
  ATTEMPT_STATUS_META,
  getPipelineStageStates,
  getVerifyState,
  VERIFY_STATE_KIND,
  type GenerationAttempt,
  type GenerationDetail,
  type PipelineStageVisual,
} from '../generationUtils';

const STAGE_KIND: Record<PipelineStageVisual, StatusKind> = {
  done: 'passed',
  active: 'running',
  failed: 'failed',
  blocked: 'failed',
  pending: 'neutral',
};

export function StageProgress({
  detail,
  attempt,
}: {
  detail: GenerationDetail;
  attempt: GenerationAttempt;
}) {
  return (
    <section className="gv-section" aria-label="阶段进度">
      <div className="ds-between">
        <h3>阶段进度（第 {attempt.number} 次执行）</h3>
        <StatusBadge
          compact
          status={VERIFY_STATE_KIND[getVerifyState(attempt.status)]}
          label={ATTEMPT_STATUS_META[attempt.status].label}
        />
      </div>
      <ol className="gv-stages">
        {getPipelineStageStates(detail, attempt).map((stage) => (
          <li key={stage.key} data-stage={stage.key} data-stage-state={stage.state}>
            <div className="ds-list-sub">{stage.label}</div>
            <StatusBadge compact status={STAGE_KIND[stage.state]} label={stage.summary} />
          </li>
        ))}
      </ol>
    </section>
  );
}
