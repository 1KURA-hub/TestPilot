import { Button } from 'antd';
import type { ReactNode } from 'react';
import { PrivateAttachmentItem } from '../buildGroups/PrivateAttachmentItem';
import { parseRepairVerify } from '../repairUtils';
import { StatusBadge } from '../ui';
import { ExecutionDetails } from './ExecutionDetails';
import { FailureLogs, FailureReasonSection, FailureSceneSection } from './FailureSections';
import { ResultSummary } from './ResultSummary';
import { ResultTechDetails } from './ResultTechDetails';
import {
  formatLocator,
  parseCodeChange,
  type Heal,
  type HealMatch,
  type RepairAttempt,
  type ResultDetail,
} from './resultDetailUtils';

const DECISION_LABEL: Record<Heal['decision'], string> = {
  pending: '待确认，尚未写回用例',
  applied: '已写回用例',
  rejected: '已驳回，用例保持原样',
};

const MAX_CHANGE_LINES = 6;

function CodeLines({ lines }: { lines: string[] }) {
  return (
    <>
      <pre className="rd-code">{lines.slice(0, MAX_CHANGE_LINES).join('\n')}</pre>
      {lines.length > MAX_CHANGE_LINES ? (
        <span className="rd-muted">另有 {lines.length - MAX_CHANGE_LINES} 行，见修复记录</span>
      ) : null}
    </>
  );
}

function HealRecord({ heal }: { heal: Heal }) {
  const isLocator = heal.heal_type === 'locator';
  return (
    <>
      <section className="rd-section">
        <h4 className="rd-section-title">修复内容（第 {heal.step_index} 步）</h4>
        <dl className="rd-compare">
          <dt>{isLocator ? '原定位' : '原字段'}</dt>
          <dd className="rd-code">{formatLocator(heal.before)}</dd>
          <dt>{isLocator ? '新定位' : '新字段'}</dt>
          <dd className="rd-code">{formatLocator(heal.after)}</dd>
        </dl>
      </section>
      <section className="rd-section">
        <h4 className="rd-section-title">验证结果</h4>
        <dl className="rd-compare">
          <dt>首次</dt>
          <dd>
            {isLocator
              ? `第 ${heal.step_index} 步没有找到原定位对应的元素`
              : `第 ${heal.step_index} 步没有取到原字段的值`}
          </dd>
          <dt>修复后</dt>
          <dd>
            <StatusBadge
              compact
              status={heal.verify_status === 'passed' ? 'passed' : 'failed'}
              label={heal.verify_status === 'passed' ? '验证通过' : '验证未通过'}
            />
          </dd>
          <dt>用例更新</dt>
          <dd>{DECISION_LABEL[heal.decision]}</dd>
        </dl>
      </section>
    </>
  );
}

function RepairRecord({
  repair,
  runId,
  onViewRepairs,
}: {
  repair: RepairAttempt;
  runId: number;
  onViewRepairs?: () => void;
}) {
  const change = parseCodeChange(repair.diff);
  const verify = parseRepairVerify(repair.verify);
  const images = [
    { key: 'before', label: '修复前截图', id: repair.evidence.before },
    { key: 'after', label: '修复后截图', id: repair.evidence.after },
  ].filter((item): item is { key: string; label: string; id: string } => Boolean(item.id));
  const checks = [
    verify.passed !== null ? `连续通过 ${verify.passed} 次` : null,
    verify.filePassed === true
      ? '同文件用例全部通过'
      : verify.filePassed === false
        ? '同文件用例未全部通过'
        : null,
    verify.clean === true ? '数据清理已验证' : null,
  ].filter((item): item is string => item !== null);

  return (
    <>
      {change ? (
        <section className="rd-section">
          <h4 className="rd-section-title">修复内容</h4>
          <dl className="rd-compare">
            {change.before.length > 0 ? (
              <>
                <dt>修改前</dt>
                <dd>
                  <CodeLines lines={change.before} />
                </dd>
              </>
            ) : null}
            {change.after.length > 0 ? (
              <>
                <dt>修改后</dt>
                <dd>
                  <CodeLines lines={change.after} />
                </dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}
      <section className="rd-section">
        <h4 className="rd-section-title">验证结果</h4>
        <dl className="rd-compare">
          <dt>首次</dt>
          <dd>
            <StatusBadge compact status="failed" label="失败（原始构建）" />
          </dd>
          <dt>修复后</dt>
          <dd>
            <StatusBadge compact status="passed" label="验证通过" />
            {checks.length > 0 ? <div className="rd-muted">{checks.join(' · ')}</div> : null}
          </dd>
          {images.map((item) => (
            <div key={item.key} style={{ display: 'contents' }}>
              <dt>{item.label}</dt>
              <dd>
                <PrivateAttachmentItem
                  runId={runId}
                  artifactId={item.id}
                  fileName={`${repair.id}-${item.key}.png`}
                  compact
                />
              </dd>
            </div>
          ))}
        </dl>
        {onViewRepairs ? (
          <div>
            <Button size="small" onClick={onViewRepairs}>
              查看修复记录
            </Button>
          </div>
        ) : null}
      </section>
    </>
  );
}

function describeHeals(heals: Heal[]): string {
  const hasLocator = heals.some((heal) => heal.heal_type === 'locator');
  const hasField = heals.some((heal) => heal.heal_type === 'field_drift');
  if (hasLocator && hasField) return '页面元素和接口字段发生变化，自动调整后用例通过。';
  if (hasLocator) return '页面元素发生变化，自动更换定位方式后用例通过。';
  if (hasField) return '接口返回字段发生变化，自动调整取值路径后用例通过。';
  return '执行过程中自动修复后，用例通过。';
}

export type HealedSource =
  | { source: 'heal'; match: HealMatch }
  | { source: 'repair'; repair: RepairAttempt };

export function HealedView({
  detail,
  runId,
  ciFiles,
  sourceActions,
  record,
  onViewRepairs,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
  sourceActions?: ReactNode;
  record: HealedSource;
  onViewRepairs?: () => void;
}) {
  const isRepair = record.source === 'repair';
  return (
    <div className="rd-body" data-testid="result-view-healed">
      <ResultSummary
        detail={detail}
        status="healed"
        auxiliary={
          isRepair ? <StatusBadge compact status="failed" label="原始构建：失败" /> : undefined
        }
        note={
          isRepair
            ? '修复方案已在 CI 中验证通过；原始构建仍记录为失败，不会因修复改变结论。'
            : describeHeals(record.match.heals)
        }
        actions={sourceActions}
      />
      {isRepair ? (
        <RepairRecord repair={record.repair} runId={runId} onViewRepairs={onViewRepairs} />
      ) : record.match.ambiguous ? (
        <p className="rd-note">
          该用例在本次运行中有多条结果，无法确定修复记录对应哪一条，请在测试报告的「脚本自愈」中查看。
        </p>
      ) : (
        record.match.heals.map((heal) => <HealRecord key={heal.id} heal={heal} />)
      )}
      {isRepair ? (
        <>
          <FailureReasonSection detail={detail} title="原始失败原因" />
          <FailureSceneSection detail={detail} runId={runId} ciFiles={ciFiles} />
        </>
      ) : null}
      <div className="rd-folds">
        {isRepair ? <FailureLogs detail={detail} /> : null}
        <ExecutionDetails detail={detail} runId={runId} ciFiles={ciFiles} />
        <ResultTechDetails detail={detail} diagnostics={isRepair} />
      </div>
    </div>
  );
}
