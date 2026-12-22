import { useId, useMemo } from 'react';
import type { ApiSchemas } from '../api/client';
import { TRIAGE_CATEGORY_TERMS, translateTerm } from '../i18n/terms';
import { RepairAttemptCard } from './repair/RepairAttemptCard';
import './repair/repair.css';
import type { AttemptInfo } from './repairUtils';
import { describeResultStatus } from './statusViews';
import { StudioIcon } from './StudioIcon';
import { ActionButton, EmptyState, HelpTip, StatusBadge } from './ui';

type Result = ApiSchemas['Result-Output'];

interface RepairGroup {
  resultId: number;
  result: Result | null;
  attempts: AttemptInfo[];
}

/** 按失败用例分组，组内按时间排列，第二轮修复自然排在第一轮之后 */
function groupByResult(repairs: AttemptInfo[], results: Result[]): RepairGroup[] {
  const groups = new Map<number, AttemptInfo[]>();
  const sorted = [...repairs].sort(
    (a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || a.id - b.id,
  );
  for (const attempt of sorted) {
    groups.set(attempt.result_id, [...(groups.get(attempt.result_id) ?? []), attempt]);
  }
  return [...groups].map(([resultId, attempts]) => ({
    resultId,
    result: results.find((item) => item.id === resultId) ?? null,
    attempts,
  }));
}

/** 没有修复记录时，说明失败用例的情况和下一步 */
function describeEmpty(results: Result[]): string {
  const failed = results.filter((item) => item.status === 'failed' || item.status === 'error');
  if (failed.length === 0) return '本次构建没有失败的用例。';
  const quarantined = failed.filter((item) => item.quarantined).length;
  const repairable = failed.filter((item) => !item.quarantined && item.triage?.repairable).length;
  const manual = failed.length - quarantined - repairable;
  const parts = [
    repairable > 0 ? `${repairable} 条可尝试自动修复` : '',
    quarantined > 0 ? `${quarantined} 条已隔离` : '',
    manual > 0 ? `${manual} 条需要人工处理` : '',
  ].filter(Boolean);
  const summary = `共 ${failed.length} 条失败：${parts.join('，')}。`;
  return repairable > 0
    ? `${summary}请检查 CI 凭证是否有修复权限、模型是否可用，以及测试目录是否设置了数据清理方式。`
    : summary;
}

export function CiRepairPanel({
  runId,
  repairs,
  results,
  refreshing = false,
  originalGateFailed = false,
  onRefresh,
  onSelectResult,
  onInspectSymbol,
}: {
  runId: number;
  repairs: AttemptInfo[];
  results: Result[];
  refreshing?: boolean;
  originalGateFailed?: boolean;
  onRefresh?: () => void;
  onSelectResult?: (resultId: number) => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}) {
  const headingId = useId();
  const groups = useMemo(() => groupByResult(repairs, results), [repairs, results]);

  return (
    <section className="rpr-panel" aria-labelledby={headingId}>
      <div className="ds-between" style={{ alignItems: 'center' }}>
        <div className="ds-row">
          <h2 className="ds-heading" id={headingId}>
            CI 自动修复记录
          </h2>
          <HelpTip label="自动修复说明">
            修复在仓库的 CI 中执行和验证，平台不会直接修改仓库，也不会自动合并
            PR。第一轮根据失败时的页面内容提出修改；没有成功时，第二轮会打开预览环境继续查找。
          </HelpTip>
          {repairs.length > 0 ? <span className="ds-count">{repairs.length} 条</span> : null}
        </div>
        {onRefresh ? (
          <ActionButton
            size="small"
            icon={<StudioIcon name="refresh" size={13} />}
            loading={refreshing}
            onClick={onRefresh}
          >
            刷新修复记录
          </ActionButton>
        ) : null}
      </div>

      {originalGateFailed ? (
        <p className="ds-hint">原构建失败仍保留，修复或合并 PR 都不会改变这次构建的结论。</p>
      ) : null}

      {groups.length === 0 ? (
        <EmptyState compact title="本次构建没有自动修复记录" reason={describeEmpty(results)} />
      ) : (
        groups.map(({ resultId, result, attempts }) => {
          const status = result ? describeResultStatus(result) : null;
          const ids = new Set(attempts.map((item) => item.id));
          const canOpen = Boolean(onSelectResult && result);
          return (
            <div key={resultId} className="rpr-group">
              <div className="ds-between">
                <div className="rpr-group-main">
                  <div className="ds-row">
                    <h3 className="rpr-title">{result?.title ?? `用例结果 #${resultId}`}</h3>
                    {status ? <StatusBadge status={status.kind} label={status.label} /> : null}
                    {result?.quarantined ? (
                      <StatusBadge compact status="pending_review" label="已隔离" />
                    ) : null}
                  </div>
                  {result?.triage ? (
                    <p className="ds-hint">
                      初步判断：
                      {translateTerm(TRIAGE_CATEGORY_TERMS, result.triage.category, '待确认原因')}
                    </p>
                  ) : null}
                </div>
                {canOpen ? (
                  <ActionButton size="small" onClick={() => onSelectResult?.(resultId)}>
                    查看原始失败
                  </ActionButton>
                ) : null}
              </div>

              {result?.error_message ? (
                <p className={canOpen ? 'rpr-error rpr-error--clamped' : 'rpr-error'}>
                  {result.error_message}
                </p>
              ) : null}

              {attempts.map((attempt) => (
                <RepairAttemptCard
                  key={attempt.id}
                  runId={runId}
                  attempt={attempt}
                  parentMissing={attempt.parent_id !== null && !ids.has(attempt.parent_id)}
                  onInspectSymbol={onInspectSymbol}
                />
              ))}
            </div>
          );
        })
      )}
    </section>
  );
}
