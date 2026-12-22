import type { ApiSchemas } from '../api/client';
import { RESULT_STATUS_TERMS, translateTerm } from '../i18n/terms';
import type { StatusKind, StatusView } from './ui';

type ResultStatus = ApiSchemas['Result-Output']['status'];

const RESULT_STATUS_KIND: Record<ResultStatus, StatusKind> = {
  passed: 'passed',
  failed: 'failed',
  error: 'failed',
  healed: 'healed',
  skipped: 'skipped',
};

/** 单条用例结果的主状态。重试后才通过的用例单独标明，不和一次通过混在一起。 */
export function describeResultStatus(
  result: Pick<ApiSchemas['Result-Output'], 'status' | 'retry_count'>,
): StatusView {
  const key = result.status === 'passed' && result.retry_count > 0 ? 'flaky_passed' : result.status;
  return {
    kind: key === 'flaky_passed' ? key : (RESULT_STATUS_KIND[key] ?? 'neutral'),
    label: translateTerm(RESULT_STATUS_TERMS, key, '未知'),
  };
}
