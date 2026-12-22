import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExecutionDetails } from './ExecutionDetails';
import { ResultSummary } from './ResultSummary';
import { ResultTechDetails } from './ResultTechDetails';
import { describeSkip, getExternalMeta, type ResultDetail } from './resultDetailUtils';

export const FLAKY_SETTINGS_PATH = '/settings?tab=flaky';

/** 通过 / 跳过：只展示结果本身，不渲染任何失败诊断字段。 */
export function PassedView({
  detail,
  runId,
  ciFiles,
  sourceActions,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
  sourceActions?: ReactNode;
}) {
  const skipped = detail.status === 'skipped';
  const retried = !skipped && detail.retry_count > 0;
  const expected = getExternalMeta(detail)?.expected;
  const expectedFailure = !skipped && Boolean(expected) && expected !== 'passed';

  let note: ReactNode = null;
  if (skipped) {
    note = describeSkip(detail).note;
  } else if (retried) {
    note = (
      <>
        {expectedFailure
          ? `该用例被标记为预期失败，第 ${detail.retry_count + 1} 次执行的结果才符合标记，可能不稳定。`
          : `第 ${detail.retry_count + 1} 次执行通过，可能不稳定。`}{' '}
        <Link className="rd-link" to={FLAKY_SETTINGS_PATH}>
          查看 Flaky 治理
        </Link>
      </>
    );
  } else if (expectedFailure) {
    note = '该用例被标记为预期失败，本次结果符合标记。';
  }

  return (
    <div className="rd-body" data-testid="result-view-passed">
      <ResultSummary
        detail={detail}
        status={skipped ? 'skipped' : retried ? 'flaky_passed' : 'passed'}
        note={note}
        actions={sourceActions}
      />
      <div className="rd-folds">
        <ExecutionDetails detail={detail} runId={runId} ciFiles={ciFiles} />
        <ResultTechDetails detail={detail} diagnostics={false} />
      </div>
    </div>
  );
}
