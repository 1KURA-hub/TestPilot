import { useState } from 'react';
import { CLEANUP_STRATEGY_TERMS, translateTerm } from '../../i18n/terms';
import {
  describeRepairOp,
  explainAttempt,
  parseRepairScope,
  REPAIR_LAYER_LABEL,
  REPAIR_STATUS_VIEW,
  safeHttpsUrl,
  type AttemptInfo,
} from '../repairUtils';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, StatusBadge } from '../ui';
import { CodeDiff } from './CodeDiff';
import { ExternalLink } from './ExternalLink';
import { RepairPublicationSection } from './RepairPublicationSection';
import { RepairScreenshots } from './RepairScreenshots';
import { RepairTechDetails } from './RepairTechDetails';
import { RepairVerification } from './RepairVerification';

/** 一次自动修复：改了什么、为什么、验证结果和 PR 进展 */
export function RepairAttemptCard({
  runId,
  attempt,
  parentMissing,
  onInspectSymbol,
}: {
  runId: number;
  attempt: AttemptInfo;
  /** 第二轮修复找不到对应的第一轮记录 */
  parentMissing: boolean;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}) {
  const [showFiles, setShowFiles] = useState(false);
  const status = REPAIR_STATUS_VIEW[attempt.status];
  const scope = parseRepairScope(attempt.evidence.scope);
  const scoped = scope?.kind === 'scoped' ? scope : null;
  const explanation = explainAttempt(attempt);
  const { reason, refusal } = explanation;
  const publication = attempt.evidence.publication ?? null;
  const prUrl = publication ? null : safeHttpsUrl(attempt.pr_url);
  const ops = attempt.ops ?? [];
  const positions = scoped
    ? [`${scoped.path}:${scoped.line}`]
    : [...new Set(ops.map((op) => `${op.file}:${op.line}`))];

  return (
    <article className="ds-card" data-testid={`repair-attempt-${attempt.id}`}>
      <div className="ds-between" style={{ alignItems: 'center' }}>
        <div className="ds-row">
          <h4 className="rpr-title">{REPAIR_LAYER_LABEL[attempt.layer]}</h4>
          <StatusBadge status={status.kind} label={status.label} />
        </div>
        {prUrl ? <ExternalLink href={prUrl}>查看修复 PR</ExternalLink> : null}
      </div>

      {parentMissing ? <p className="ds-warn">没有找到对应的第一轮修复记录。</p> : null}

      {refusal ? (
        <div className="rpr-refusal" data-testid={`repair-refusal-${attempt.id}`}>
          <p className="rpr-refusal-title">{refusal.label}</p>
          <p>{refusal.detail}</p>
        </div>
      ) : null}

      {reason || ops.length > 0 || scoped ? (
        <dl className="ds-dl" data-testid={scoped ? `repair-scope-${attempt.id}` : undefined}>
          {reason ? (
            <>
              <dt>修改原因</dt>
              <dd>{reason}</dd>
            </>
          ) : null}
          {ops.length > 0 ? (
            <>
              <dt>修改内容</dt>
              <dd>
                {ops.map((op, index) => (
                  <div key={index}>{describeRepairOp(op)}</div>
                ))}
              </dd>
            </>
          ) : null}
          {positions.length > 0 ? (
            <>
              <dt>修改位置</dt>
              <dd>
                {scoped ? (
                  <div className="ds-row">
                    <span>{scoped.method ? `PO 方法修复：${scoped.method}` : '直接定位器修复'}</span>
                    {onInspectSymbol ? (
                      <ActionButton
                        size="small"
                        icon={<StudioIcon name="nodes" size={13} />}
                        onClick={() => onInspectSymbol(scoped.repositoryId, scoped.symbol)}
                      >
                        查看 PO 符号定义
                      </ActionButton>
                    ) : null}
                  </div>
                ) : null}
                {positions.map((position) => (
                  <div key={position} className="rpr-mono">
                    {position}
                  </div>
                ))}
              </dd>
            </>
          ) : null}
          {scoped ? (
            <>
              <dt>影响范围</dt>
              <dd>
                <div className="ds-row">
                  <span>受影响调用方 {scoped.callers.length} 个</span>
                  <span>涉及文件 {scoped.files.length} 个</span>
                  <span>应测实例 {scoped.instances.length} 个</span>
                  {scoped.files.length > 0 ? (
                    <button
                      type="button"
                      className="ds-text-button"
                      aria-expanded={showFiles}
                      onClick={() => setShowFiles((value) => !value)}
                    >
                      {showFiles ? '收起文件' : '查看文件'}
                    </button>
                  ) : null}
                </div>
                {showFiles ? (
                  <ul className="rpr-list" aria-label="涉及的测试文件">
                    {scoped.files.map((file) => (
                      <li key={file} className="rpr-mono">
                        {file}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </dd>
              <dt>清理方式</dt>
              <dd>{translateTerm(CLEANUP_STRATEGY_TERMS, scoped.cleanup, '未指定清理方式')}</dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {attempt.diff.trim() ? (
        <div className="rpr-section">
          <h5 className="rpr-section-title">代码改动</h5>
          <CodeDiff diff={attempt.diff} />
        </div>
      ) : ops.length > 0 ? (
        <p className="ds-hint">CI 没有上传代码差异。</p>
      ) : null}

      <RepairVerification attempt={attempt} scope={scope} />
      <RepairScreenshots runId={runId} evidence={attempt.evidence} />
      {publication ? <RepairPublicationSection publication={publication} /> : null}
      <RepairTechDetails attempt={attempt} scope={scope} explanation={explanation} />
    </article>
  );
}
