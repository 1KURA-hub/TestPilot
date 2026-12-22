import { HelpTip, StatusBadge } from '../../ui';
import {
  formatShortHash,
  getPrivateScreenshotLinkState,
  mapUiResultToScenarioStep,
  RESIDUE_META,
  safeGithubUrl,
  type EvidenceAnalysis,
  type GenerationAttempt,
  type GenerationDetail,
  type UIResult,
} from '../generationUtils';
import { SymbolLink, type InspectSymbol } from './SymbolLink';

function Screenshot({
  attempt,
  sha256,
  readOnly,
  testId,
}: {
  attempt: GenerationAttempt;
  sha256: string;
  readOnly: boolean;
  testId: string;
}) {
  const reportUrl = safeGithubUrl(attempt.report_url);
  const link = getPrivateScreenshotLinkState(attempt, sha256, reportUrl);
  const available = link.state === 'valid' && reportUrl !== null;
  return (
    <div data-testid={testId}>
      <div className="ds-row">
        <span className={available ? 'ds-hint' : 'ds-error'}>{link.label}</span>
        {/* 截图需要仓库权限，访客打不开，只说明保存位置 */}
        {readOnly ? null : available ? (
          <a href={reportUrl} target="_blank" rel="noopener noreferrer">
            前往 CI 私有制品查看截图
          </a>
        ) : (
          <span className="ds-hint">链接不可用（请重新验证获取）</span>
        )}
      </div>
      <div className="ds-list-sub">{link.detail}</div>
      <div className="gv-mono" title={sha256}>
        截图校验值 {formatShortHash(sha256)}
      </div>
    </div>
  );
}

/** UI 测试每个阶段停在场景的哪一步，以及对应的截图 */
export function UiEvidence({
  detail,
  attempt,
  results,
  analysis,
  readOnly,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  attempt: GenerationAttempt;
  results: UIResult[];
  analysis: EvidenceAnalysis;
  readOnly: boolean;
  onInspectSymbol?: InspectSymbol;
}) {
  return (
    <section className="gv-section" aria-label="页面步骤与截图" data-testid="playwright-ui-evidence">
      <div className="gv-head">
        <h3>页面步骤与截图</h3>
        <HelpTip label="查看页面步骤说明">
          依次为测试收集、三次验证、关联流程回归和反例验证，每个阶段都有一份 Playwright 报告。
        </HelpTip>
        <span className={analysis.uiSequencePassed ? 'ds-hint' : 'ds-error'}>
          {results.length}/6 阶段记录{analysis.uiSequencePassed ? '' : '，不完整或有异常'}
        </span>
      </div>
      <ol className="gv-rows">
        {results.map((result, index) => {
          const step = mapUiResultToScenarioStep(result, index, results, detail);
          const residue = result.residue ? RESIDUE_META[result.residue] : null;
          return (
            <li key={`${result.phase}-${index}`} className="gv-row">
              <div className="gv-row-main">
                <div className="ds-list-title">
                  <span className="gv-mono">#{index + 1}</span> {step.phaseLabel}
                </div>
                <div className="ds-list-sub">
                  定位步骤：<b style={{ color: 'var(--text-primary)' }}>{step.scenarioStep}</b>
                </div>
                <div className="ds-list-sub">{step.stepDetail}</div>
                {step.symbols.length > 0 ? (
                  <div className="ds-row">
                    {step.symbols.map(({ role, sid }) => (
                      <span key={`${role}-${sid}`} className="ds-list-sub">
                        {role}：
                        <SymbolLink
                          detail={detail}
                          sid={sid}
                          fallback="查看详情"
                          onInspect={onInspectSymbol}
                        />
                      </span>
                    ))}
                  </div>
                ) : null}
                {result.screenshot_sha256 ? (
                  <Screenshot
                    attempt={attempt}
                    sha256={result.screenshot_sha256}
                    readOnly={readOnly}
                    testId={`ui-screenshot-${index}`}
                  />
                ) : null}
                <div className="gv-mono" title={result.report_sha256 ?? undefined}>
                  {result.phase}
                  {result.failure_step ? ` / ${result.failure_step}` : ''} · 报告校验值{' '}
                  {formatShortHash(result.report_sha256)}
                </div>
              </div>
              <div className="ds-row">
                <StatusBadge compact status={step.outcome.kind} label={step.outcome.label} />
                {!residue ? null : result.residue === 'absent' ? (
                  <span className="ds-list-sub">服务端{residue.label}</span>
                ) : (
                  <StatusBadge compact status={residue.kind} label={`服务端${residue.label}`} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
