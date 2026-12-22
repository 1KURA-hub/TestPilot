import { useState } from 'react';
import { LoginModal } from '../AuthProjectModals';
import { ActionButton, ConclusionBanner, type ConclusionMetric, type ConclusionTone } from '../ui';
import {
  describeExpansionReason,
  isManualOnly,
  SUPPLEMENT_HINT,
  type GitImpact,
  type ImpactConclusion,
  type ImpactConclusionKind,
} from './gitRegressionUtils';
import type { Regression } from './useRegression';

const TONE: Record<ImpactConclusionKind, ConclusionTone> = {
  precise: 'positive',
  no_change: 'neutral',
  conservative_full: 'warning',
};

function buildMetrics(
  impact: GitImpact,
  conclusion: ImpactConclusion,
  extraCount: number,
): ConclusionMetric[] {
  const metrics: ConclusionMetric[] = [
    {
      label: '变更文件',
      value: conclusion.changesKnown ? impact.changes.length : '—',
      hint: conclusion.changesKnown ? undefined : '未获取到变更记录',
    },
    conclusion.kind === 'conservative_full'
      ? { label: '受影响用例', value: '—', hint: '按全量执行' }
      : {
          label: '受影响用例',
          value: conclusion.selected,
          hint: extraCount > 0 ? `另外手动补选 ${extraCount} 条` : undefined,
        },
  ];
  if (conclusion.supplement !== 'hidden') {
    metrics.push({
      label: '建议补测',
      value: conclusion.supplement === 'unknown' ? '—' : impact.candidates.length,
      hint: SUPPLEMENT_HINT[conclusion.supplement],
    });
  }
  return metrics;
}

/** 为什么得出这个结论：无法缩小范围的原因，以及参与比较的变更文件 */
function ConclusionDetail({ impact, kind }: { impact: GitImpact; kind: ImpactConclusionKind }) {
  return (
    <div className="ds-field" style={{ gap: 12 }}>
      {impact.reasons.length > 0 ? (
        <ul data-testid="git-impact-expansion-alert" className="rg-reasons" style={{ padding: 0 }}>
          {impact.reasons.map(describeExpansionReason).map((reason) => (
            <li key={reason.code}>
              <div className="ds-issue-title">{reason.label}</div>
              <div className="ds-list-sub">{reason.detail}</div>
            </li>
          ))}
        </ul>
      ) : null}
      {impact.changes.length > 0 ? (
        <div className="ds-field">
          <div className="ds-issue-title">变更文件（{impact.changes.length}）</div>
          <ul className="ds-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {impact.changes.map((path) => (
              <li key={path} className="ds-list-item" style={{ minHeight: 0 }}>
                <span className="rg-path ds-list-main">{path}</span>
                {/* 全量时关联关系不可信，只标出接口明确给出的未关联文件 */}
                {impact.candidates.includes(path) ? (
                  <span className="ds-warn">未关联用例</span>
                ) : kind === 'precise' ? (
                  <span className="ds-list-sub">已关联用例</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function RegressionConclusion({
  regression,
  impact,
  conclusion,
  onChooseBaseline,
}: {
  regression: Regression;
  impact: GitImpact;
  conclusion: ImpactConclusion;
  onChooseBaseline: () => void;
}) {
  const [loginOpen, setLoginOpen] = useState(false);
  const { isReadOnly, analysis, extraIds, submitCount } = regression;
  const isHistory = analysis?.taskId != null;
  const isFull = conclusion.kind === 'conservative_full';
  const reasons = impact.reasons.map((code) => describeExpansionReason(code).label);

  return (
    <div
      className="ds-field"
      style={{ gap: 10 }}
      data-testid="git-impact-conclusion"
      data-conclusion={conclusion.kind}
    >
      {isHistory ? (
        <div className="ds-row">
          <span className="ds-hint">正在查看回归任务 #{analysis.taskId} 当时的分析。</span>
          <button type="button" className="ds-text-button" onClick={regression.showLatest}>
            查看最新版本
          </button>
        </div>
      ) : null}
      <ConclusionBanner
        key={`${impact.commit_sha}-${impact.baseline ?? ''}-${conclusion.kind}`}
        tone={TONE[conclusion.kind]}
        headline={conclusion.headline}
        reason={
          isFull && reasons.length > 0
            ? `${conclusion.reason}原因：${reasons.join('、')}。`
            : conclusion.reason
        }
        metrics={buildMetrics(
          impact,
          conclusion,
          extraIds.length + impact.tests.filter(isManualOnly).length,
        )}
        secondaryAction={
          isFull && !isHistory ? (
            <ActionButton onClick={onChooseBaseline}>选择对比版本</ActionButton>
          ) : undefined
        }
        primaryAction={
          isReadOnly || isHistory ? undefined : (
            <ActionButton
              variant="primary"
              loading={regression.submitting}
              disabled={!regression.canSubmit}
              onClick={() => void regression.submit()}
            >
              提交回归任务{submitCount > 0 ? `（${submitCount}）` : ''}
            </ActionButton>
          )
        }
        detailTriggerLabel={isFull ? '查看详细原因' : '查看变更文件'}
        detailContent={
          impact.reasons.length > 0 || impact.changes.length > 0 ? (
            <ConclusionDetail impact={impact} kind={conclusion.kind} />
          ) : undefined
        }
      />
      {conclusion.kind === 'precise' && conclusion.selected > 0 ? (
        <p className="ds-hint" data-testid="git-impact-partial-alert">
          只覆盖受本次变更影响的用例，通过后不能代替默认分支的完整回归。
        </p>
      ) : null}
      {isReadOnly ? (
        <div className="ds-row">
          <span className="ds-hint">当前为只读模式，登录后可以提交回归任务。</span>
          <ActionButton onClick={() => setLoginOpen(true)}>登录</ActionButton>
          <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
