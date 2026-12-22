import { Alert, Modal, Popconfirm, Radio } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import {
  CLEANUP_STATUS_TERMS,
  SCENARIO_COVERAGE_TERMS,
  SCENARIO_KIND_TERMS,
  SCENARIO_MODEL_TERMS,
  SCENARIO_STATUS_TERMS,
  SYMBOL_KIND_TERMS,
  describeTerm,
  formatTechTerm,
  translateTerm,
} from '../../i18n/terms';
import { analyzePlaywrightSymbols } from '../generations/generationUtils';
import { NativeIntentModal } from '../generations/NativeIntentModal';
import { ScenarioGenerationSection } from '../generations/ScenarioGenerationSection';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, EmptyState, MetaList, StatusBadge, TechDetails } from '../ui';
import { ScenarioCard } from './ScenarioCard';
import { SCENARIO_STATUS_KIND, ScenarioCaseList } from './ScenarioCaseList';
import { ScenarioEditorDrawer } from './ScenarioEditorDrawer';
import { ScenarioIssues } from './ScenarioIssues';
import {
  ACTION_LABEL,
  ALL_DIMENSIONS,
  describeSource,
  DIMENSION_LABEL,
  extractScenarioApiError,
  formatDateTime,
  getAllRevisions,
  isAbortError,
  listIssues,
  safeGithubUrl,
  TEST_TYPE_LABEL,
  type RecentScenarioEntry,
  type RepositoryView,
  type ScenarioDetail,
  type ScenarioRevision,
} from './scenarioUtils';
import { useScenarioMerged } from './useScenarioMerged';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

type ReviewAction = 'confirm' | 'reject' | 'duplicate';

function Highlighted({ text, keyword }: { text: string; keyword: string }) {
  const at = keyword ? text.indexOf(keyword) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{keyword}</mark>
      {text.slice(at + keyword.length)}
    </>
  );
}

function SourceLink({ url }: { url: string | null | undefined }) {
  const safe = safeGithubUrl(url);
  return safe ? (
    <a href={safe} target="_blank" rel="noopener noreferrer">
      查看源码
    </a>
  ) : null;
}

/** 历史版本的完整内容：场景、当时的问题与判断；原始代码收进技术信息。 */
function RevisionContent({ revision }: { revision: ScenarioRevision }) {
  const { evidence } = revision;
  const issues = listIssues(evidence);
  const duplicate = evidence.matches.find((item) => item.sid === evidence.duplicate_sid);
  return (
    <div className="ds-field" style={{ gap: 14 }}>
      <ScenarioCard evidence={evidence} empty={<p className="ds-hint">这个版本没有场景内容。</p>} />
      <dl className="ds-dl">
        <dt>内容来源</dt>
        <dd>{translateTerm(SCENARIO_MODEL_TERMS, evidence.model_status)}</dd>
        <dt>相似用例</dt>
        <dd>
          {translateTerm(SCENARIO_COVERAGE_TERMS, evidence.coverage)}
          {duplicate ? `，标记为「${duplicate.name}」的重复场景` : ''}
        </dd>
        {issues.length > 0 || (evidence.design?.gaps.length ?? 0) > 0 ? (
          <>
            <dt>当时的问题</dt>
            <dd>
              <ul>
                {issues.map((item) => (
                  <li key={item.code}>
                    {item.label}
                    <div className="ds-list-sub">{item.detail}</div>
                  </li>
                ))}
                {evidence.design?.gaps.map((item, index) => <li key={`gap-${index}`}>还缺少：{item}</li>)}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>
      <TechDetails title={`第 ${revision.version} 版技术信息`}>
        <MetaList
          dense
          columns={1}
          items={[
            { label: '判断说明', value: evidence.confidence_reason },
            { label: '问题代码', value: evidence.blockers.join('、'), mono: true },
            { label: '重复用例 ID', value: evidence.duplicate_sid, mono: true },
            { label: '知识摘要', value: evidence.knowledge_digest, mono: true },
          ]}
        />
      </TechDetails>
    </div>
  );
}

export function ScenarioReviewPanel({
  scenario,
  step,
  repoName,
  activeRoot,
  refreshing,
  siblings,
  onRefresh,
  onUpdated,
  onGoToStep,
  onRedesign,
  onOpenScenario,
  onInspectSymbol,
}: {
  scenario: ScenarioDetail;
  step: 'review' | 'verify';
  repoName?: string;
  activeRoot?: RepositoryView['roots'][number] | null;
  refreshing: boolean;
  /** 同一需求下的其他场景 */
  siblings: RecentScenarioEntry[];
  onRefresh: () => void;
  onUpdated: (detail: ScenarioDetail) => void;
  onGoToStep: (step: 'review' | 'verify') => void;
  /** 带着同一条需求回到第一步；keepTarget 为 false 时重新推荐目标文件 */
  onRedesign: (options: { keepTarget: boolean }) => void;
  onOpenScenario: (id: number) => void;
  onInspectSymbol: (repoId: number, sid: string) => void;
}) {
  const { isReadOnly } = useSession();
  const { current, request, stale } = scenario;
  const evidence = current.evidence;
  const { design, matches, references, symbols, blockers } = evidence;

  const [editorOpen, setEditorOpen] = useState(false);
  const [nativeOpen, setNativeOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateSid, setDuplicateSid] = useState('');
  const [acting, setActing] = useState<ReviewAction | null>(null);
  const [error, setError] = useState<{ conflict: boolean; message: string } | null>(null);
  // 点击「查看依据」时展开原文并定位；key 递增使折叠区按展开状态重新挂载
  const [source, setSource] = useState<{ ref: string; keyword: string; key: number } | null>(null);

  const [openRevision, setOpenRevision] = useState<number | null>(null);

  const sourceRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSource(null);
    setEditorOpen(false);
    setNativeOpen(false);
    setDuplicateOpen(false);
  }, [scenario.id, current.version]);

  // 刷新后发现场景已过期时，页面会给出新的说明，旧提示不再适用
  useEffect(() => setError(null), [scenario.id, current.version, stale]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (source) sourceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [source]);

  const mergeState = useScenarioMerged(scenario);
  // 「验证与提交」中会刷新生成任务，合并后以最新结果为准
  const [mergedScenarioId, setMergedScenarioId] = useState<number | null>(null);
  const merged = stale && (mergeState === 'merged' || mergedScenarioId === scenario.id);
  const needsRedesign = stale && !merged && mergeState === 'unmerged';

  const reviewable = current.status === 'pending' || current.status === 'draft';
  const editable = !isReadOnly && !stale;
  const canConfirm = editable && current.status === 'pending' && blockers.length === 0;
  const canReject = editable && reviewable;
  const canMarkDuplicate = editable && reviewable && matches.length > 0;

  const isPlaywright = request.framework === 'playwright';
  const uiGaps = useMemo(
    () =>
      isPlaywright && !evidence.native
        ? analyzePlaywrightSymbols(symbols, design?.symbol_ids, activeRoot?.cleanup).gaps
        : [],
    [isPlaywright, evidence.native, symbols, design?.symbol_ids, activeRoot?.cleanup],
  );

  const revisions = useMemo(() => getAllRevisions(scenario), [scenario]);
  const usedSymbols = symbols.filter((item) => design?.symbol_ids.includes(item.sid));
  const otherSymbols = symbols.filter((item) => !design?.symbol_ids.includes(item.sid));
  const duplicateOf = matches.find((item) => item.sid === evidence.duplicate_sid);

  const review = async (action: ReviewAction, sid?: string) => {
    if (acting) return;
    setError(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setActing(action);
    try {
      const { data, error: apiError, response } = await scopedClient.POST('/api/v1/scenarios/{id}/review', {
        params: { path: { id: scenario.id } },
        body: {
          version: current.version,
          action,
          ...(action === 'duplicate' ? { duplicate_sid: sid } : {}),
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setDuplicateOpen(false);
        onUpdated(data);
        return;
      }
      const conflict = response.status === 409;
      setError({
        conflict,
        message: extractScenarioApiError(
          apiError,
          conflict
            ? '场景已被修改，或还有问题没有处理。请刷新后再试。'
            : '操作失败，请稍后重试。',
        ),
      });
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError({ conflict: false, message: '网络异常，请稍后重试。' });
    } finally {
      if (!controller.signal.aborted) setActing(null);
    }
  };

  const openDuplicate = (sid?: string) => {
    setDuplicateSid(sid ?? matches[0]?.sid ?? '');
    setDuplicateOpen(true);
  };

  const renderSymbols = (items: typeof symbols) => (
    <ul className="ds-list">
      {items.map((item) => (
        <li key={item.sid} className="ds-list-item">
          <div className="ds-list-main">
            <div className="ds-list-title">{item.name}</div>
            <div className="ds-list-sub">
              {translateTerm(SYMBOL_KIND_TERMS, item.kind, '其他封装')} ·{' '}
              {translateTerm(CLEANUP_STATUS_TERMS, item.cleanup_status, '需确认数据清理')}
            </div>
          </div>
          <div className="ds-row">
            <ActionButton size="small" onClick={() => onInspectSymbol(scenario.repository_id, item.sid)}>
              详情
            </ActionButton>
            <SourceLink url={item.source_url} />
          </div>
        </li>
      ))}
    </ul>
  );

  const renderReview = () => (
    <>
      {!stale && reviewable ? (
        <ScenarioIssues
          evidence={evidence}
          onInspect={(sid) => onInspectSymbol(scenario.repository_id, sid)}
          onMarkDuplicate={canMarkDuplicate ? openDuplicate : undefined}
        />
      ) : null}

      <section className="ds-card" aria-label="场景内容" data-testid="scenario-card">
        <ScenarioCard
          evidence={evidence}
          onShowSource={(ref, keyword) =>
            setSource((prev) => ({ ref, keyword, key: (prev?.key ?? 0) + 1 }))
          }
          empty={
            <EmptyState
              compact
              title="还没有场景内容"
              reason={[
                evidence.model_status === 'unavailable'
                  ? 'AI 暂不可用，已保留找到的相似用例和参考资料。'
                  : '',
                isReadOnly ? '' : '请手工补充场景内容后再审核。',
              ].join('')}
              readOnly={isReadOnly}
              action={
                <ActionButton disabled={!editable} onClick={() => setEditorOpen(true)}>
                  手工补充设计
                </ActionButton>
              }
            />
          }
        />
      </section>

      {uiGaps.length > 0 && !stale ? (
        <section className="ds-issues" data-testid="playwright-capability-gaps">
          <h3 className="ds-heading" style={{ fontSize: 15 }}>
            生成 UI 测试还缺少（{uiGaps.length}）
          </h3>
          {uiGaps.map((gap, index) => (
            <div key={`${gap.code}-${index}`} className="ds-between">
              <div className="ds-list-main">
                <div className="ds-issue-title">{gap.title}</div>
                <div className="ds-list-sub">{gap.detail}</div>
                {gap.sourcePath ? (
                  <div className="ds-list-sub font-mono">{gap.sourcePath}</div>
                ) : null}
              </div>
              {gap.sid ? (
                <ActionButton size="small" onClick={() => onInspectSymbol(scenario.repository_id, gap.sid!)}>
                  查看
                </ActionButton>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {!isReadOnly && (reviewable || needsRedesign) ? (
        <div className="ds-actions" role="group" aria-label="审核操作">
          {!canConfirm && !stale ? (
            <span className="ds-hint">处理完上面的问题后才能确认</span>
          ) : null}
          {matches.length > 0 && !blockers.includes('already_covered') ? (
            <ActionButton disabled={!canMarkDuplicate || acting !== null} onClick={() => openDuplicate()}>
              标记重复
            </ActionButton>
          ) : null}
          <Popconfirm
            title="退回这个场景？"
            description="退回后仍可编辑并重新提交审核。"
            okText="确认退回"
            cancelText="取消"
            disabled={!canReject || acting !== null}
            onConfirm={() => void review('reject')}
          >
            <ActionButton disabled={!canReject || acting !== null} loading={acting === 'reject'}>
              退回
            </ActionButton>
          </Popconfirm>
          <ActionButton
            disabled={!canConfirm || acting !== null}
            loading={acting === 'confirm'}
            title="只确认内容，之后需要重新编辑才能生成测试"
            onClick={() => void review('confirm')}
          >
            仅确认场景
          </ActionButton>
          <ActionButton
            variant="primary"
            disabled={!canConfirm || acting !== null}
            onClick={() => setNativeOpen(true)}
          >
            确认并授权生成
          </ActionButton>
        </div>
      ) : null}

      {(!stale || merged) && current.status === 'confirmed' ? (
        <div className="ds-actions">
          <span className="ds-hint">场景已确认</span>
          <ActionButton variant="primary" onClick={() => onGoToStep('verify')}>
            前往验证与提交
          </ActionButton>
        </div>
      ) : null}
      {!stale && current.status === 'rejected' ? (
        <p className="ds-hint">场景已退回{editable ? '，编辑后可以重新提交审核。' : '。'}</p>
      ) : null}
      {!stale && current.status === 'duplicate' ? (
        <p className="ds-hint">
          已标记为{duplicateOf ? `「${duplicateOf.name}」` : '已有用例'}的重复场景，不会生成新测试。
        </p>
      ) : null}

      <div className="ds-folds">
        <TechDetails
          key={`matches-${scenario.id}-${current.version}`}
          title={`相似用例（${matches.length}）`}
          summary={translateTerm(SCENARIO_COVERAGE_TERMS, evidence.coverage)}
          defaultOpen={
            matches.length > 0 &&
            (!design || evidence.coverage === 'equivalent' || evidence.coverage === 'partial')
          }
        >
          <p className="ds-hint" style={{ marginBottom: 10 }}>
            <b>{translateTerm(SCENARIO_COVERAGE_TERMS, evidence.coverage)}</b>
            {'：'}
            {describeTerm(SCENARIO_COVERAGE_TERMS, evidence.coverage)}
          </p>
          {matches.length > 0 ? (
            <ul className="ds-list">
              {matches.map((item) => (
                <li key={item.sid} className="ds-list-item">
                  <div className="ds-list-main">
                    <div className="ds-list-title">{item.name}</div>
                    <div className="ds-list-sub">
                      {item.matched.length}/4 项一致
                      {item.matched.length > 0
                        ? `：${ALL_DIMENSIONS.filter((key) => item.matched.includes(key))
                            .map((key) => DIMENSION_LABEL[key])
                            .join('、')}`
                        : ''}
                    </div>
                  </div>
                  <div className="ds-row">
                    <ActionButton
                      size="small"
                      onClick={() => onInspectSymbol(scenario.repository_id, item.sid)}
                    >
                      查看用例
                    </ActionButton>
                    <SourceLink url={item.source_url} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ds-hint">没有找到相似的用例。</p>
          )}
        </TechDetails>

        {references.length > 0 ? (
          <TechDetails
            key={`refs-${scenario.id}-${source?.key ?? 0}`}
            title={`依据原文（${references.length}）`}
            defaultOpen={source !== null}
          >
            <div className="ds-field" style={{ gap: 10 }}>
              {references.map((item) => {
                const active = source?.ref === item.ref;
                return (
                  <div
                    key={item.ref}
                    ref={active ? sourceRef : undefined}
                    className={active ? 'ds-reference ds-reference--active' : 'ds-reference'}
                  >
                    <div className="ds-between" style={{ marginBottom: 4 }}>
                      <span className="ds-list-sub">
                        {describeSource(item.ref, references)}
                        {active ? ' · 当前依据' : ''}
                      </span>
                      <SourceLink url={item.source_url} />
                    </div>
                    <div className="ds-list-title" style={{ whiteSpace: 'pre-wrap' }}>
                      <Highlighted text={item.text} keyword={active ? source.keyword : ''} />
                    </div>
                  </div>
                );
              })}
            </div>
          </TechDetails>
        ) : null}

        {symbols.length > 0 ? (
          <TechDetails
            key={`symbols-${scenario.id}`}
            title={`可复用的测试封装（${symbols.length}）`}
            summary={`已选用 ${usedSymbols.length} 个`}
          >
            <div className="ds-field" style={{ gap: 12 }}>
              {usedSymbols.length > 0 ? (
                <>
                  <span className="ds-label">已选用</span>
                  {renderSymbols(usedSymbols)}
                </>
              ) : null}
              {otherSymbols.length > 0 ? (
                <>
                  <span className="ds-label">其他可用</span>
                  {renderSymbols(otherSymbols)}
                </>
              ) : null}
            </div>
          </TechDetails>
        ) : null}
      </div>
    </>
  );

  return (
    <div className="ds-page" style={{ gap: 18 }}>
      <header className="ds-between">
        <div className="ds-list-main">
          <h2 className="ds-heading">
            场景 #{scenario.id}：{design?.goal ?? request.requirement}
          </h2>
          <div className="ds-row" style={{ marginTop: 8 }}>
            <StatusBadge
              status={SCENARIO_STATUS_KIND[current.status]}
              label={translateTerm(SCENARIO_STATUS_TERMS, current.status)}
            />
            {stale ? <StatusBadge compact status="flaky_passed" label="知识版本已更新" /> : null}
            <span className="ds-hint">
              {[
                TEST_TYPE_LABEL[request.framework],
                translateTerm(SCENARIO_KIND_TERMS, request.kind),
                translateTerm(SCENARIO_MODEL_TERMS, evidence.model_status),
                `第 ${current.version} 版`,
                formatDateTime(current.created_at),
              ].join(' · ')}
            </span>
          </div>
        </div>
        <div className="ds-row">
          <ActionButton
            icon={<StudioIcon name="refresh" size={14} />}
            loading={refreshing}
            onClick={onRefresh}
          >
            刷新
          </ActionButton>
          {!isReadOnly ? (
            <ActionButton
              icon={<StudioIcon name="edit" size={14} />}
              disabled={!editable || acting !== null}
              onClick={() => setEditorOpen(true)}
            >
              编辑设计
            </ActionButton>
          ) : null}
        </div>
      </header>

      {merged ? <p className="ds-hint">这个场景生成的测试已经合并，不需要重新设计。</p> : null}
      {!merged && mergeState === 'unknown' ? (
        <p className="ds-warn">
          知识版本已更新，但没有读取到这个场景的发布状态。请刷新后再确认是否需要重新设计。
        </p>
      ) : null}
      {needsRedesign ? (
        <Alert
          type="warning"
          showIcon
          message="知识版本已更新，这个场景需要重新设计"
          description="仓库代码、团队约定或目录配置在设计后发生了变化，原来的审核结论不再有效。"
          action={
            isReadOnly ? undefined : (
              <ActionButton variant="primary" onClick={() => onRedesign({ keepTarget: true })}>
                用最新版本重新设计
              </ActionButton>
            )
          }
        />
      ) : null}

      {error ? (
        <Alert
          type="error"
          showIcon
          message={error.conflict ? '场景状态已变化' : '操作失败'}
          description={error.message}
          action={error.conflict ? <ActionButton onClick={onRefresh}>刷新最新状态</ActionButton> : undefined}
        />
      ) : null}

      <div className="ds-field">
        <span className="ds-list-sub">原始需求</span>
        <div className="ds-list-title" style={{ whiteSpace: 'pre-wrap' }}>
          {request.requirement}
        </div>
      </div>

      {step === 'review' ? (
        renderReview()
      ) : (
        <ScenarioGenerationSection
          scenario={scenario}
          repoName={repoName}
          onBackToReview={() => onGoToStep('review')}
          onEdit={editable ? () => setEditorOpen(true) : undefined}
          onInspectSymbol={onInspectSymbol}
          onMerged={() => setMergedScenarioId(scenario.id)}
        />
      )}

      {siblings.length > 0 || !isReadOnly ? (
        <section className="ds-field" aria-label="同一需求下的场景">
          {siblings.length > 0 ? (
            <>
              <h3 className="ds-heading" style={{ fontSize: 15 }}>
                同一需求下的其他场景（{siblings.length}）
              </h3>
              <ScenarioCaseList
                items={siblings}
                label="同一需求下的其他场景"
                onOpen={onOpenScenario}
              />
            </>
          ) : null}
          {!isReadOnly ? (
            <div>
              <ActionButton
                icon={<StudioIcon name="plus" size={14} />}
                onClick={() => onRedesign({ keepTarget: false })}
              >
                基于此需求再设计一个场景
              </ActionButton>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="ds-folds">
        <TechDetails
          key={`history-${scenario.id}`}
          title={`审核记录（共 ${revisions.length} 个版本）`}
          defaultOpen={isReadOnly}
        >
          <ul className="ds-list" aria-label="审核记录">
            {revisions.map((item) => (
              <li key={item.version} className="ds-list-item" style={{ flexWrap: 'wrap' }}>
                <div className="ds-list-main">
                  <div className="ds-list-title">
                    第 {item.version} 版 · {ACTION_LABEL[item.action]}
                    {item.version === current.version ? '（当前）' : ''}
                  </div>
                  <div className="ds-list-sub">
                    {formatDateTime(item.created_at)}
                    {item.evidence.design ? ` · ${item.evidence.design.goal}` : ' · 没有场景内容'}
                    {item.evidence.blockers.length > 0
                      ? ` · ${item.evidence.blockers.length} 项待处理`
                      : ''}
                  </div>
                </div>
                <div className="ds-row">
                  <StatusBadge
                    compact
                    status={SCENARIO_STATUS_KIND[item.status]}
                    label={translateTerm(SCENARIO_STATUS_TERMS, item.status)}
                  />
                  {item.version !== current.version ? (
                    <ActionButton
                      size="small"
                      aria-expanded={openRevision === item.version}
                      aria-label={`${openRevision === item.version ? '收起' : '查看'}第 ${item.version} 版内容`}
                      onClick={() =>
                        setOpenRevision((prev) => (prev === item.version ? null : item.version))
                      }
                    >
                      {openRevision === item.version ? '收起' : '查看内容'}
                    </ActionButton>
                  ) : null}
                </div>
                {openRevision === item.version && item.version !== current.version ? (
                  <div style={{ flex: '1 0 100%', padding: '6px 0 8px' }}>
                    <RevisionContent revision={item} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </TechDetails>

        <TechDetails>
          <div className="ds-field" style={{ gap: 12 }}>
            <MetaList
              dense
              columns={2}
              items={[
                { label: '场景 ID', value: scenario.id, mono: true },
                { label: '版本', value: `v${current.version}`, mono: true },
                { label: '仓库', value: repoName ?? `#${scenario.repository_id}`, mono: true },
                { label: '测试目录', value: request.root, mono: true },
                { label: '测试框架', value: request.framework, mono: true },
                { label: '目标文件', value: request.target_path, mono: true },
                { label: '知识版本提交', value: request.commit_sha, mono: true },
                { label: '知识版本 ID', value: scenario.snapshot_id, mono: true },
                {
                  label: '覆盖判断',
                  value: formatTechTerm(SCENARIO_COVERAGE_TERMS, evidence.coverage),
                  mono: true,
                },
                { label: '判断说明', value: evidence.confidence_reason },
                {
                  label: '内容来源',
                  value: formatTechTerm(SCENARIO_MODEL_TERMS, evidence.model_status),
                  mono: true,
                },
                {
                  label: '模型结果',
                  value: evidence.ai ? (evidence.ai.cache_hit ? '使用缓存' : '实时生成') : null,
                },
                { label: '模型用量', value: evidence.ai ? `${evidence.ai.tokens} Token` : null, mono: true },
                { label: '模型耗时', value: evidence.ai ? `${evidence.ai.latency_ms} ms` : null, mono: true },
                { label: '重复用例 ID', value: evidence.duplicate_sid, mono: true },
                { label: '发送给模型的资料', value: request.approved_refs?.join('、'), mono: true },
                { label: '依据编号', value: references.map((item) => item.ref).join('、'), mono: true },
                { label: '知识摘要', value: evidence.knowledge_digest, mono: true },
              ]}
            />
            {blockers.length > 0 ? (
              <div>
                <span className="ds-list-sub">问题代码</span>
                <div className="ds-row">
                  {blockers.map((code) => (
                    <code key={code} className="font-mono" style={{ overflowWrap: 'anywhere' }}>
                      {code}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </TechDetails>
      </div>

      <ScenarioEditorDrawer
        open={editorOpen}
        scenario={scenario}
        onClose={() => setEditorOpen(false)}
        onUpdated={onUpdated}
        onVersionConflictReload={onRefresh}
      />

      <NativeIntentModal
        open={nativeOpen}
        scenario={scenario}
        activeRoot={activeRoot}
        onClose={() => setNativeOpen(false)}
        onConfirmed={onUpdated}
        onVersionConflictReload={onRefresh}
        onInspectSymbol={onInspectSymbol}
      />

      <Modal
        title="标记为重复场景"
        open={duplicateOpen}
        okText="确认标记重复"
        cancelText="取消"
        confirmLoading={acting === 'duplicate'}
        okButtonProps={{ disabled: !duplicateSid }}
        onCancel={() => setDuplicateOpen(false)}
        onOk={() => void review('duplicate', duplicateSid)}
      >
        <p className="ds-hint" style={{ marginBottom: 12 }}>
          选择内容相同的已有用例。标记后不会为这个场景生成新测试。
        </p>
        <Radio.Group
          value={duplicateSid}
          onChange={(event) => setDuplicateSid(event.target.value as string)}
          style={{ display: 'grid', gap: 10 }}
        >
          {matches.map((item) => (
            <Radio key={item.sid} value={item.sid}>
              {item.name}（{item.matched.length}/4 项一致）
            </Radio>
          ))}
        </Radio.Group>
      </Modal>
    </div>
  );
}
