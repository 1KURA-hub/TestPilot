import { Button } from 'antd';
import type { ReactNode } from 'react';
import { ExecutionDetails } from './ExecutionDetails';
import { FailureLogs, FailureReasonSection, FailureSceneSection } from './FailureSections';
import { ResultSummary } from './ResultSummary';
import { ResultTechDetails } from './ResultTechDetails';
import type { RepairAttempt, ResultDetail } from './resultDetailUtils';

const REPAIR_PROGRESS: Partial<Record<RepairAttempt['status'], string>> = {
  proposed: '已生成修复方案，等待 CI 验证。',
  verify_failed: '已尝试自动修复，但修复后验证没有通过。',
  abandoned: '自动修复已停止，未修改代码。',
};

export function FailedView({
  detail,
  runId,
  ciFiles,
  sourceActions,
  latestRepair,
  onViewRepairs,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
  sourceActions?: ReactNode;
  latestRepair: RepairAttempt | null;
  onViewRepairs?: () => void;
}) {
  const repairText = latestRepair
    ? REPAIR_PROGRESS[latestRepair.status]
    : detail.triage?.repairable
      ? '该失败可能由页面定位变化引起，可由 CI 中的修复任务处理。'
      : null;

  return (
    <div className="rd-body" data-testid="result-view-failed">
      <ResultSummary
        detail={detail}
        status="failed"
        statusLabel={detail.status === 'error' ? '执行异常' : undefined}
        actions={sourceActions}
      />
      <FailureReasonSection detail={detail} />
      {repairText ? (
        <section className="rd-section" data-testid="result-repair-entry">
          <p className="rd-note">{repairText}</p>
          {onViewRepairs ? (
            <div>
              <Button size="small" onClick={onViewRepairs}>
                {latestRepair ? '查看修复记录' : '可尝试自动修复'}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      <FailureSceneSection detail={detail} runId={runId} ciFiles={ciFiles} />
      <div className="rd-folds">
        <FailureLogs detail={detail} />
        <ExecutionDetails detail={detail} runId={runId} ciFiles={ciFiles} />
        <ResultTechDetails detail={detail} diagnostics />
      </div>
    </div>
  );
}
