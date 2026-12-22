import { CLEANUP_STRATEGY_TERMS, formatTechTerm } from '../../i18n/terms';
import {
  describeRepairRefusal,
  isKnownRefusal,
  isScopedOp,
  parseRepairVerify,
  type AttemptExplanation,
  type AttemptInfo,
  type ParsedRepairScope,
} from '../repairUtils';
import { formatDuration } from '../resultDetail/resultDetailUtils';
import { formatDateTime } from '../symbolUtils';
import { MetaList, TechDetails } from '../ui';

const NO_RECORD = '没有记录';

/** 已知原因同时显示说明和原始值，未知原因只显示原始值 */
function formatReason(raw: string): string {
  return isKnownRefusal(raw) ? `${describeRepairRefusal(raw).label}（${raw}）` : raw;
}

function CodeList({ items }: { items: string[] }) {
  return (
    <ul className="rpr-list">
      {items.map((item, index) => (
        <li key={index} className="rpr-mono">
          {item}
        </li>
      ))}
    </ul>
  );
}

/** 没有内容时返回 null，由 MetaList 隐藏整项 */
function codeList(items: string[]) {
  return items.length > 0 ? <CodeList items={items} /> : null;
}

/** 修复记录的编号、原始值、用量和执行过程 */
export function RepairTechDetails({
  attempt,
  scope,
  explanation,
}: {
  attempt: AttemptInfo;
  scope: ParsedRepairScope | null;
  explanation: AttemptExplanation;
}) {
  const verify = parseRepairVerify(attempt.verify);
  const usage = attempt.usage ?? {};
  const trace = attempt.evidence.trace ?? [];
  const ops = attempt.ops ?? [];
  const scoped = scope?.kind === 'scoped' ? scope : null;
  const rawReason = (attempt.evidence.reason ?? '').trim();
  // 界面上已经原样显示的说明不再重复
  const shown = [explanation.reason, explanation.refusal?.detail].includes(rawReason);
  const reasons = [
    ...new Set([scope?.kind === 'blocked' ? scope.blocked : '', shown ? '' : rawReason]),
  ].filter(Boolean);

  return (
    <TechDetails title="修复技术信息">
      <div className="rpr-section">
        <MetaList
          dense
          columns={2}
          items={[
            { label: '修复记录', value: `#${attempt.id}`, mono: true },
            { label: '修复层级', value: attempt.layer, mono: true },
            {
              label: '上一轮记录',
              value: attempt.parent_id === null ? null : `#${attempt.parent_id}`,
              mono: true,
            },
            { label: '状态代码', value: attempt.status, mono: true },
            { label: '创建时间', value: formatDateTime(attempt.created_at) },
            { label: '原因代码', value: codeList(reasons.map(formatReason)) },
            {
              label: '修改操作',
              value: codeList(
                ops.map(
                  (op) =>
                    `${op.op} · ${op.strategy}=${op.value}${op.within ? ` within ${op.within}` : ''}`,
                ),
              ),
            },
            { label: '定位器指纹', value: codeList(ops.map((op) => op.fingerprint)) },
            {
              label: '定位器编号',
              value: codeList(ops.filter(isScopedOp).map((op) => op.symbol)),
            },
            { label: '用例文件', value: scoped?.testPath, mono: true },
            { label: '用例编号', value: scoped?.testId, mono: true },
            { label: '测试目录', value: scoped?.root, mono: true },
            { label: '运行目录', value: scoped?.workdir, mono: true },
            {
              label: '清理方式',
              value: scoped ? formatTechTerm(CLEANUP_STRATEGY_TERMS, scoped.cleanup) : null,
              mono: true,
            },
            { label: 'candidate_sha256', value: verify.candidateSha256, mono: true },
            { label: 'cleanup_sha256', value: verify.cleanupSha256, mono: true },
            { label: '修复前截图编号', value: attempt.evidence.before, mono: true },
            { label: '修复后截图编号', value: attempt.evidence.after, mono: true },
            { label: '调用方编号', value: codeList(scoped?.callers ?? []) },
          ]}
        />
        <h6 className="rpr-section-title">本轮用量</h6>
        <p className="ds-hint">由仓库 CI 单独统计，不计入报告的 AI 用量。</p>
        <MetaList
          dense
          columns={2}
          items={[
            { label: '工具步数', value: usage.tool_steps ?? NO_RECORD },
            {
              label: '耗时',
              value: usage.duration_ms === undefined ? NO_RECORD : formatDuration(usage.duration_ms),
            },
            { label: '输入 Token', value: usage.prompt_tokens ?? NO_RECORD },
            { label: '输出 Token', value: usage.completion_tokens ?? NO_RECORD },
          ]}
        />
        {trace.length > 0 ? (
          <>
            <h6 className="rpr-section-title">执行过程（{trace.length} 步）</h6>
            <CodeList items={trace} />
          </>
        ) : null}
      </div>
    </TechDetails>
  );
}
