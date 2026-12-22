import type { ReactNode } from 'react';
import { StatusBadge, type StatusView } from '../../ui';
import {
  describeCheckFailure,
  describeFailureKind,
  findUiResult,
  INTERRUPTION_LABEL,
  isCheckPassed,
  isCollectionPassed,
  isCounterexamplePassed,
  type GenerationCheck,
  type GenerationDetail,
  type GenerationEvidence,
  type UIResult,
} from '../generationUtils';
import { SymbolLink, type InspectSymbol } from './SymbolLink';

const NOT_REPORTED: StatusView = { kind: 'neutral', label: '未上报' };

function describeCollection(check: GenerationCheck | null, expected: number): StatusView {
  if (!check) return NOT_REPORTED;
  if (isCollectionPassed(check, expected)) return { kind: 'passed', label: '收集正常' };
  if (check.collected === 0) return { kind: 'failed', label: '收集为零 · 阻断' };
  if (check.collected !== expected) return { kind: 'failed', label: '数量不符 · 阻断' };
  return { kind: 'failed', label: '收集异常' };
}

function describeRun(check: GenerationCheck | null, expected: number, ui?: UIResult): StatusView {
  if (!check) return NOT_REPORTED;
  if (isCheckPassed(check, expected)) return { kind: 'passed', label: '通过' };
  return {
    kind: 'failed',
    label: check.failure ? describeCheckFailure(check.failure, ui).label : '未通过',
  };
}

function describeCounterexample(check: GenerationCheck | null, expected: number): StatusView {
  if (!check) return NOT_REPORTED;
  return isCounterexamplePassed(check, expected)
    ? { kind: 'passed', label: '已检出断言失败' }
    : { kind: 'failed', label: '没有按预期失败' };
}

function describeExitCode(exitCode: number | null): StatusView {
  if (exitCode === null) return NOT_REPORTED;
  return exitCode === 0 ? { kind: 'passed', label: '通过' } : { kind: 'failed', label: '未通过' };
}

function CheckNumbers({
  check,
  expected,
  status,
}: {
  check: GenerationCheck;
  expected: number;
  status: StatusView;
}) {
  const failure = check.failure ? describeFailureKind(check.failure) : null;
  const mark = (bad: boolean) => (bad ? 'gv-bad' : undefined);
  return (
    <div className="gv-numbers">
      <span className={mark(check.collected !== expected)}>
        收集 {check.collected}/{expected}
      </span>
      <span>通过 {check.passed}</span>
      <span className={mark(check.skipped > 0)}>跳过 {check.skipped}</span>
      <span className={mark(check.retries > 0)}>重试 {check.retries}</span>
      <span>退出码 {check.exit_code}</span>
      {failure && failure !== status.label ? <span>失败类型：{failure}</span> : null}
    </div>
  );
}

function CheckRow({
  title,
  note,
  status,
  children,
}: {
  title: string;
  note?: ReactNode;
  status: StatusView;
  children?: ReactNode;
}) {
  return (
    <li className="gv-row">
      <div className="gv-row-main">
        <div className="ds-list-title">{title}</div>
        {note ? <div className="ds-list-sub">{note}</div> : null}
        {children}
      </div>
      <StatusBadge compact status={status.kind} label={status.label} />
    </li>
  );
}

/** 按执行顺序列出每项检查的结果和数量 */
export function CheckResults({
  detail,
  evidence,
  isPlaywright,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  evidence: GenerationEvidence;
  isPlaywright: boolean;
  onInspectSymbol?: InspectSymbol;
}) {
  const expected = detail.expected_collection;
  const regressionSid = detail.approval.evidence.native?.intent.regression;
  const exitCode = evidence.project_exit_code;
  const rows: Array<{
    title: string;
    note?: ReactNode;
    check: GenerationCheck | null;
    status: StatusView;
  }> = [
    ...[0, 1, 2].map((index) => {
      const check = evidence.targets[index] ?? null;
      const ui = findUiResult(evidence, 'validating', index);
      return { title: `第 ${index + 1} 次验证`, check, status: describeRun(check, expected, ui) };
    }),
    {
      title: isPlaywright ? '关联流程回归验证' : '相关测试验证',
      note: regressionSid ? (
        <>
          关联测试：
          <SymbolLink
            detail={detail}
            sid={regressionSid}
            fallback="查看详情"
            onInspect={onInspectSymbol}
          />
        </>
      ) : undefined,
      check: evidence.regression,
      status: describeRun(evidence.regression, expected, findUiResult(evidence, 'regression')),
    },
    {
      title: '反例验证',
      note: '注入故障后测试应当失败，才能证明它能发现问题。',
      check: evidence.counterexample,
      status: describeCounterexample(evidence.counterexample, expected),
    },
  ];
  const collection = describeCollection(evidence.collection, expected);

  return (
    <section className="gv-section" aria-label="检查结果">
      <h3>检查结果</h3>
      {evidence.interruption ? (
        <p className="ds-error">执行中断：{INTERRUPTION_LABEL[evidence.interruption]}</p>
      ) : null}
      <ul className="gv-rows">
        <CheckRow title="测试收集" status={collection}>
          {evidence.collection ? (
            <CheckNumbers check={evidence.collection} expected={expected} status={collection} />
          ) : null}
        </CheckRow>
        <CheckRow title={isPlaywright ? '类型检查' : '代码检查'} status={describeExitCode(exitCode)}>
          {exitCode !== null ? <div className="gv-numbers">退出码 {exitCode}</div> : null}
        </CheckRow>
        {rows.map(({ title, note, check, status }) => (
          <CheckRow key={title} title={title} note={note} status={status}>
            {check ? <CheckNumbers check={check} expected={expected} status={status} /> : null}
          </CheckRow>
        ))}
      </ul>
    </section>
  );
}
