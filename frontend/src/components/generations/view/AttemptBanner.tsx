import { Alert } from 'antd';
import type { ReactNode } from 'react';
import {
  ATTEMPT_STATUS_META,
  describeGateIssues,
  INTERRUPTION_LABEL,
  type EvidenceAnalysis,
  type GenerationAttempt,
} from '../generationUtils';

interface Notice {
  type: 'info' | 'warning' | 'error';
  message: string;
  reason?: ReactNode;
  /** 需要登录用户处理的步骤，访客不显示 */
  nextStep?: string;
}

function describeNotice(attempt: GenerationAttempt, analysis: EvidenceAnalysis): Notice | null {
  const interruption = attempt.evidence?.interruption;
  const failure = analysis.firstFailure?.summary;
  switch (attempt.status) {
    case 'waiting':
      return {
        type: 'info',
        message: '等待仓库 CI 开始执行',
        nextStep: '请在 GitHub 上运行测试生成工作流，开始后刷新即可看到进度。',
      };
    case 'expired':
      return {
        type: 'warning',
        message: 'CI 没有在规定时间内返回结果',
        nextStep: '请检查工作流运行情况，然后重试。',
      };
    case 'failed':
      if (failure) {
        return {
          type: 'error',
          message: failure.title,
          reason: failure.reason,
          // 重试仍然使用场景确认时的提交，修改仓库代码后只能重新设计
          nextStep:
            '请查看「执行详情」和 CI 运行日志。偶发问题可以直接重试；如果修改了仓库代码，需要重新设计场景。',
        };
      }
      return {
        type: 'error',
        message: analysis.hasPreviewFailure
          ? '预览环境没有启动成功，还没有执行到检查步骤'
          : '执行中断，没有得到完整结果',
        reason: interruption ? `中断原因：${INTERRUPTION_LABEL[interruption]}。` : undefined,
        nextStep: '请检查 CI 运行日志，处理后重试。',
      };
    case 'assertion_failed':
      return {
        type: 'error',
        message: '测试没有通过，可能是产品缺陷',
        reason: '实际结果与预期不一致。',
        nextStep: '请先核对产品行为和需求，不要直接放宽预期。',
      };
    case 'cleanup_blocked':
      return {
        type: 'error',
        message: analysis.targetsPassedButCleanupBlocked
          ? '测试已通过，但测试数据没有清理干净，不能提交'
          : '测试数据清理没有通过，不能提交',
        nextStep: '请先排查残留的数据。清理检查不能跳过。',
      };
    case 'blocked':
      return {
        type: 'warning',
        message: '有检查项没有通过，不能提交',
        reason: (
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {describeGateIssues(analysis, attempt.evidence).map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ),
      };
    default:
      return null;
  }
}

/** 当前执行的结论。只有需要处理的情况使用提示框，其余用文字说明。 */
export function AttemptBanner({
  attempt,
  analysis,
  stale,
  readOnly,
}: {
  attempt: GenerationAttempt | null;
  analysis: EvidenceAnalysis | null;
  stale: boolean;
  readOnly: boolean;
}) {
  if (!stale) {
    if (!attempt || !analysis) return null;
    if (attempt.status === 'verified') {
      return (
        <p className="ds-hint">
          <b style={{ color: 'var(--text-primary)' }}>验证通过</b>
          {'：新测试连续通过 3 次，相关测试没有受影响，测试数据已清理。'}
        </p>
      );
    }
    if (attempt.status !== 'waiting' && ATTEMPT_STATUS_META[attempt.status].active) {
      return <p className="ds-hint">CI {ATTEMPT_STATUS_META[attempt.status].label}。</p>;
    }
    if (attempt.status === 'waiting' && readOnly) {
      return <p className="ds-hint">等待仓库 CI 开始执行。</p>;
    }
  }

  const notice: Notice | null = stale
    ? {
        type: 'warning',
        message: '场景或知识版本已更新，这次验证不再有效',
        nextStep: '请返回场景，用最新版本重新设计并确认。',
      }
    : attempt && analysis
      ? describeNotice(attempt, analysis)
      : null;
  if (!notice) return null;
  const nextStep = readOnly ? undefined : notice.nextStep;
  return (
    <Alert
      type={notice.type}
      showIcon
      message={notice.message}
      description={
        notice.reason || nextStep ? (
          <>
            {notice.reason}
            {nextStep}
          </>
        ) : undefined
      }
    />
  );
}
