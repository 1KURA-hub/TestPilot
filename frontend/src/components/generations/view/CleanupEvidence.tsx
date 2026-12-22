import { HelpTip, MetaList, StatusBadge } from '../../ui';
import {
  formatShortHash,
  isPlaywrightDiff,
  RESIDUE_META,
  type EvidenceAnalysis,
  type GenerationEvidence,
} from '../generationUtils';

function Value({ bad, children }: { bad: boolean; children: string | number }) {
  return <span className={bad ? 'gv-bad' : undefined}>{children}</span>;
}

/** 测试数据是否全部清理。结果独立于用例通过率，不提供跳过操作。 */
export function CleanupEvidence({
  evidence,
  analysis,
}: {
  evidence: GenerationEvidence;
  analysis: EvidenceAnalysis;
}) {
  const { cleanup, registered_count: registered } = evidence;
  const tracked = isPlaywrightDiff(evidence.diff) && evidence.diff.tracked;
  // 类型检查或收集没有通过时，测试没有运行，不会写入数据
  const executed = (evidence.ui ?? []).some((item) => item.phase !== 'collecting');
  const environmentLast = analysis.cleanupLastIsEnv && !analysis.cleanupEarlierHasEnv;
  return (
    <section className="gv-section" aria-label="数据清理与残留检查">
      <div className="ds-between">
        <div className="gv-head">
          <h3>数据清理与残留检查</h3>
          <HelpTip label="查看数据清理说明">
            测试创建的数据会逐项登记，结束后按相反顺序删除，最后回收测试环境。全部删除并确认没有残留才算通过。
          </HelpTip>
        </div>
        <StatusBadge
          compact
          status={analysis.cleanupPassed ? 'passed' : 'failed'}
          label={analysis.cleanupPassed ? '清理通过 · 无残留' : '清理阻断 · 不可跳过'}
        />
      </div>
      <MetaList
        dense
        items={[
          { label: '已登记', value: `${registered} 项` },
          {
            label: '清理记录',
            value: <Value bad={cleanup.length !== registered}>{`${cleanup.length} 项`}</Value>,
          },
          {
            label: '确认无残留',
            value: (
              <Value bad={analysis.cleanupAbsentCount !== registered}>
                {`${analysis.cleanupAbsentCount} 项`}
              </Value>
            ),
          },
          {
            label: '测试环境回收',
            value: (
              <Value bad={!environmentLast}>{environmentLast ? '已在最后完成' : '缺失或顺序不对'}</Value>
            ),
          },
        ]}
      />
      {cleanup.length === 0 ? (
        <p className="ds-error">CI 没有上报清理记录，不能提交。</p>
      ) : null}
      {tracked || cleanup.length > 0 ? (
        <ul className="gv-rows">
          {tracked ? (
            <li className="gv-row">
              <div className="gv-row-main">
                <div className="ds-list-title">UI 写入操作服务端残留核验（track）</div>
                <div className="ds-list-sub">每次运行结束后，都要确认创建的数据已从服务端删除。</div>
              </div>
              <StatusBadge
                compact
                status={!executed ? 'neutral' : analysis.uiResiduePassed ? 'passed' : 'failed'}
                label={
                  !executed
                    ? '测试没有运行'
                    : analysis.uiResiduePassed
                      ? '服务端无残留'
                      : '存在残留或未核验 · 阻断'
                }
              />
            </li>
          ) : null}
          {cleanup.map((item, index) => {
            const residue = RESIDUE_META[item.residue];
            const isEnvironment = item.kind === 'environment';
            return (
              <li key={`${item.resource_hash}-${index}`} className="gv-row">
                <div className="gv-row-main">
                  <div className="ds-list-title">
                    <span className="gv-mono">#{index + 1}</span>{' '}
                    <span className="font-mono">{item.kind}</span>
                  </div>
                  {isEnvironment && index < cleanup.length - 1 ? (
                    <div className="ds-error">顺序不对，测试环境应当最后回收</div>
                  ) : isEnvironment ? (
                    <div className="ds-list-sub">测试环境</div>
                  ) : null}
                  <div className="gv-mono" title={item.resource_hash}>
                    资源标识 {formatShortHash(item.resource_hash)}
                  </div>
                </div>
                <div className="ds-row">
                  <StatusBadge compact status={residue.kind} label={residue.label} />
                  {item.removed ? (
                    <span className="ds-list-sub">已删除</span>
                  ) : (
                    <StatusBadge compact status="failed" label="未删除" />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
