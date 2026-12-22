import { Alert, Modal, Popconfirm, Radio, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { AiMetaBadges } from '../AiMetaBadges';
import { NativeIntentModal } from '../generations/NativeIntentModal';
import { ScenarioGenerationSection } from '../generations/ScenarioGenerationSection';
import { StudioIcon } from '../StudioIcon';
import { ScenarioEditorDrawer } from './ScenarioEditorDrawer';
import {
  ACTION_LABEL,
  ALL_DIMENSIONS,
  CLEANUP_STATUS_META,
  COVERAGE_META,
  describeBlocker,
  DIMENSION_LABEL,
  extractScenarioApiError,
  formatDateTime,
  formatShortSha,
  getAllRevisions,
  getSourceBlocker,
  getSymbolBlockerCodes,
  isAbortError,
  KIND_LABEL,
  MODEL_STATUS_META,
  safeGithubUrl,
  STATUS_META,
  SYMBOL_KIND_LABEL,
  type RepositoryView,
  type ScenarioDetail,
  type ScenarioRevision,
} from './scenarioUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioReviewPanelProps {
  scenario: ScenarioDetail;
  repoName?: string;
  activeRoot?: RepositoryView['roots'][number] | null;
  refreshing: boolean;
  onRefresh: () => void;
  onUpdated: (detail: ScenarioDetail) => void;
  onRedesignFromStale: (scenario: ScenarioDetail) => void;
  onInspectSymbol: (repoId: number, sid: string) => void;
}

function HighlightedSnippet({ text, keyword }: { text: string; keyword?: string }) {
  const kw = keyword?.trim();
  if (!kw) return <>{text}</>;
  const idx = text.indexOf(kw);
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + kw.length)}</mark>
      {text.slice(idx + kw.length)}
    </>
  );
}

export function ScenarioReviewPanel({
  scenario,
  repoName,
  activeRoot,
  refreshing,
  onRefresh,
  onUpdated,
  onRedesignFromStale,
  onInspectSymbol,
}: ScenarioReviewPanelProps) {
  const { isReadOnly } = useSession();
  const { current, request, stale } = scenario;
  const ev = current.evidence;
  const design = ev.design;

  const [editorOpen, setEditorOpen] = useState(false);
  const [nativeModalOpen, setNativeModalOpen] = useState(false);
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [selectedDupSid, setSelectedDupSid] = useState<string>('');
  const [actionLoading, setActionLoading] = useState<'confirm' | 'reject' | 'duplicate' | null>(null);
  const [reviewError, setReviewError] = useState<{ conflict: boolean; message: string } | null>(null);

  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [highlightTerm, setHighlightTerm] = useState<string>('');
  const [expandedRev, setExpandedRev] = useState<number | null>(null);

  const refElementsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const actionAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setReviewError(null);
    setHighlightedRef(null);
    setHighlightTerm('');
    setDupModalOpen(false);
    setEditorOpen(false);
    setNativeModalOpen(false);
    setExpandedRev(null);
  }, [scenario.id, current.version]);

  useEffect(
    () => () => {
      actionAbortRef.current?.abort();
    },
    [],
  );

  const statusMeta = STATUS_META[current.status];
  const coverageMeta = COVERAGE_META[ev.coverage];
  const modelMeta = MODEL_STATUS_META[ev.model_status];

  const isReviewableStatus = current.status === 'pending' || current.status === 'draft';
  const canConfirm = !isReadOnly && !stale && current.status === 'pending' && ev.blockers.length === 0;
  const canReject = !isReadOnly && !stale && isReviewableStatus;
  const canMarkDuplicate = !isReadOnly && !stale && isReviewableStatus && ev.matches.length > 0;
  const canEdit = !isReadOnly && !stale;

  const confirmDisabledReason = stale
    ? '当前快照已过期，请基于最新快照重新设计'
    : current.status === 'confirmed'
      ? '当前版本已确认'
      : current.status === 'rejected'
        ? '当前场景已驳回'
        : current.status === 'duplicate'
          ? '当前场景已标记重复'
          : ev.blockers.length > 0 || current.status === 'draft'
            ? '存在未解决阻塞项或依据不足，仅可保留草稿，禁止确认或生成'
            : '';

  const blockerInfos = useMemo(
    () => ev.blockers.map((code) => describeBlocker(code)),
    [ev.blockers],
  );

  const refMap = useMemo(() => {
    const map = new Map<string, (typeof ev.references)[number]>();
    for (const r of ev.references) map.set(r.ref, r);
    return map;
  }, [ev.references]);

  const selectedSymbolSet = useMemo(
    () => new Set(design?.symbol_ids ?? []),
    [design?.symbol_ids],
  );

  const invalidSelectedSids = useMemo(() => {
    if (!design) return [];
    const present = new Set(ev.symbols.map((s) => s.sid));
    return design.symbol_ids.filter((sid) => !present.has(sid));
  }, [design, ev.symbols]);

  const allRevisions = useMemo(() => getAllRevisions(scenario), [scenario]);

  const jumpToRef = (refKey: string, term = '') => {
    setHighlightedRef(refKey);
    setHighlightTerm(term);
    const el = refElementsRef.current[refKey];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const executeReviewAction = async (
    action: 'confirm' | 'reject' | 'duplicate',
    duplicateSid?: string,
  ) => {
    if (actionLoading) return;
    setReviewError(null);
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;
    setActionLoading(action);
    try {
      const body =
        action === 'duplicate'
          ? { version: current.version, action, duplicate_sid: duplicateSid }
          : { version: current.version, action };
      const { data, response } = await scopedClient.POST(
        '/api/v1/scenarios/{id}/review',
        {
          params: { path: { id: scenario.id } },
          body,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setDupModalOpen(false);
        onUpdated(data);
      } else {
        const isConflict = response.status === 409;
        setReviewError({
          conflict: isConflict,
          message: await extractScenarioApiError(
            response,
            isConflict
              ? '审核版本已变更或存在未解决阻塞项，请刷新最新状态后重试'
              : '审核操作失败，请稍后重试',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setReviewError({ conflict: false, message: '网络异常，无法提交审核操作' });
    } finally {
      if (!controller.signal.aborted) setActionLoading(null);
    }
  };

  const openDuplicateModal = (presetSid?: string) => {
    setSelectedDupSid(presetSid || ev.matches[0]?.sid || '');
    setDupModalOpen(true);
  };

  const sectionCardStyle: React.CSSProperties = {
    background: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 12,
    padding: 18,
    display: 'grid',
    gap: 14,
  };

  const insetStyle: React.CSSProperties = {
    background: 'var(--bg-inset)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 10,
    padding: '10px 12px',
  };

  return (
    <div className="stack gap16">
      {/* Header & Review Actions */}
      <section style={sectionCardStyle}>
        <div className="between wrap" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div className="stack gap6 min grow">
            <div className="row wrap gap6">
              <h2 className="font-mono">Scenario #{scenario.id}</h2>
              <span className="pill font-mono tiny">v{current.version}</span>
              <span className={statusMeta.cls}>
                {statusMeta.dot ? <i className={`dot ${statusMeta.dot}`} /> : null}
                {statusMeta.label}
              </span>
              <span className={coverageMeta.cls}>{coverageMeta.label}</span>
              <span className={modelMeta.cls}>{modelMeta.label}</span>
              {stale ? <span className="pill bad">快照已过期</span> : null}
            </div>
            <div className="row wrap gap6 tiny muted font-mono">
              {repoName ? <span>{repoName}</span> : <span>Repo #{scenario.repository_id}</span>}
              <span>·</span>
              <span>{request.root}</span>
              <span>·</span>
              <span>{request.framework}</span>
              <span>·</span>
              <span>{formatShortSha(request.commit_sha)}</span>
              <span>·</span>
              <span>{KIND_LABEL[request.kind]}</span>
              <span>·</span>
              <span style={{ wordBreak: 'break-all' }}>{request.target_path}</span>
            </div>
            {ev.ai ? (
              <div style={{ marginTop: 2 }}>
                <AiMetaBadges meta={ev.ai} />
              </div>
            ) : null}
          </div>

          <div className="row wrap gap6">
            <button
              type="button"
              className="btn sm"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <StudioIcon name="refresh" size={14} />
              {refreshing ? '刷新中...' : '刷新'}
            </button>
            <Tooltip title={stale ? '快照已过期，请基于最新快照重新设计' : ''}>
              <button
                type="button"
                className="btn sm"
                disabled={!canEdit || actionLoading !== null}
                onClick={() => setEditorOpen(true)}
              >
                <StudioIcon name="edit" size={14} />
                编辑设计
              </button>
            </Tooltip>
            <Tooltip title={!canMarkDuplicate ? '当前状态不支持标记重复或无匹配用例' : ''}>
              <button
                type="button"
                className="btn sm"
                disabled={!canMarkDuplicate || actionLoading !== null}
                onClick={() => openDuplicateModal()}
              >
                <StudioIcon name="copy" size={14} />
                标记重复
              </button>
            </Tooltip>
            <Popconfirm
              title="驳回此场景设计？"
              description="驳回后将记录在审核历史中，不影响现有 Git 用例库。"
              okText="确认驳回"
              cancelText="取消"
              disabled={!canReject || actionLoading !== null}
              onConfirm={() => void executeReviewAction('reject')}
            >
              <button
                type="button"
                className="btn sm"
                disabled={!canReject || actionLoading !== null}
              >
                <StudioIcon name="close" size={14} />
                {actionLoading === 'reject' ? '驳回中...' : '驳回'}
              </button>
            </Popconfirm>
            <Tooltip title={confirmDisabledReason}>
              <span>
                <button
                  type="button"
                  className="btn primary sm"
                  disabled={!canConfirm || actionLoading !== null}
                  onClick={() => void executeReviewAction('confirm')}
                >
                  <StudioIcon name="check" size={14} />
                  {actionLoading === 'confirm' ? '确认中...' : '确认场景'}
                </button>
              </span>
            </Tooltip>
            {request.framework === 'pytest' || request.framework === 'playwright' ? (
              <Tooltip title={confirmDisabledReason}>
                <span>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={!canConfirm || actionLoading !== null}
                    onClick={() => setNativeModalOpen(true)}
                  >
                    <StudioIcon name="terminal" size={14} />
                    确认并授权生成
                  </button>
                </span>
              </Tooltip>
            ) : null}
          </div>
        </div>

        {/* Boundary & state banners */}
        {stale ? (
          <Alert
            type="warning"
            showIcon
            message="知识快照或工程约定已变更，当前审批已过期"
            description="检测到目标快照已不再是当前最新已发布版本，或工程备注/配置已发生变化。旧版本审批不可沿用，所有编辑与审核操作已锁定。"
            action={
              <button
                type="button"
                className="btn primary sm"
                onClick={() => onRedesignFromStale(scenario)}
              >
                基于最新快照重新设计
              </button>
            }
          />
        ) : null}

        {ev.model_status === 'unavailable' ? (
          <Alert
            type="warning"
            showIcon
            message="模型当前不可用，已降级保留检索证据"
            description="平台已基于当前快照完成已有覆盖、引用原文与可复用封装检索。您可以点击「编辑设计」手工补充草稿，或在模型恢复后重新发起。"
          />
        ) : null}

        {current.status === 'confirmed' ? (
          <Alert
            type="info"
            showIcon
            message={`场景设计已确认（v${current.version}）`}
            description={
              ev.native
                ? `确认场景仅冻结已审核的测试意图，不代表原生测试脚本已生成、已通过 CI 验证或已入库回归。当前版本已附带 ${
                    request.framework === 'playwright' ? 'Playwright' : 'pytest'
                  } 原生生成授权意图，可在下方发起隔离验证。若后续编辑修订，将产生新版本并使旧审批与授权失效。`
                : '确认场景仅冻结已审核的测试意图，不代表原生测试脚本已生成、已通过 CI 验证或已入库回归。若后续编辑修订，将产生新版本并使旧审批失效。'
            }
          />
        ) : null}

        {!stale && (current.status === 'draft' || ev.blockers.length > 0) && current.status !== 'rejected' && current.status !== 'duplicate' ? (
          <Alert
            type="warning"
            showIcon
            message="存在未解决阻塞项或依据不足"
            description="当前仅可保留草稿继续修订，禁止确认或发起生成脚本。请逐项处理下方阻塞项后保存为新版本重新校验。"
          />
        ) : null}

        {reviewError ? (
          <Alert
            type="error"
            showIcon
            message={reviewError.conflict ? '版本或审核冲突' : '审核操作失败'}
            description={reviewError.message}
            action={
              reviewError.conflict ? (
                <button type="button" className="btn sm" onClick={onRefresh}>
                  刷新最新状态
                </button>
              ) : undefined
            }
          />
        ) : null}

        <div style={insetStyle}>
          <div className="tiny muted bold" style={{ marginBottom: 4 }}>
            原始输入（{KIND_LABEL[request.kind]}）
          </div>
          <div className="sm" style={{ color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
            {request.requirement}
          </div>
        </div>
      </section>

      {/* Generation & Isolation Verification */}
      <ScenarioGenerationSection
        scenario={scenario}
        repoName={repoName}
        activeRoot={activeRoot}
        canConfirm={canConfirm}
        onOpenNativeConfirm={() => setNativeModalOpen(true)}
        onInspectSymbol={onInspectSymbol}
      />

      {/* Blockers & Gaps */}
      {blockerInfos.length > 0 || (design?.gaps.length ?? 0) > 0 ? (
        <section
          style={{
            ...sectionCardStyle,
            borderColor: 'var(--fail-border)',
            background: 'var(--bg-card)',
          }}
        >
          <div className="between wrap" style={{ gap: 8 }}>
            <h3 className="row gap6">
              <StudioIcon name="alert" size={16} />
              阻塞项与缺失项（{blockerInfos.length + (design?.gaps.length ?? 0)}）
            </h3>
            <span className="pill bad tiny">需解决后方可确认</span>
          </div>

          {blockerInfos.length > 0 ? (
            <div className="stack gap6">
              {blockerInfos.map((b, idx) => (
                <div
                  key={`${b.code}-${idx}`}
                  style={{
                    background: 'var(--fail-bg)',
                    border: '1px solid var(--fail-border)',
                    borderRadius: 8,
                    padding: '9px 12px',
                    display: 'grid',
                    gap: 3,
                  }}
                >
                  <div className="row wrap gap6">
                    <span className="sm bold" style={{ color: 'var(--fail-fg)' }}>
                      {b.label}
                    </span>
                    <code className="tiny font-mono">{b.code}</code>
                  </div>
                  <div className="tiny" style={{ color: 'var(--text-secondary)' }}>
                    {b.detail}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {design && design.gaps.length > 0 ? (
            <div className="stack gap6">
              <div className="tiny bold muted">设计标注的开放缺失项 (gaps)</div>
              <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)' }}>
                {design.gaps.map((g, idx) => (
                  <li key={idx} className="sm" style={{ marginBottom: 4 }}>
                    {g}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Coverage & Similar Tests */}
      <section style={sectionCardStyle}>
        <div className="between wrap" style={{ gap: 8 }}>
          <div className="stack gap4">
            <h3 className="row gap6">
              <StudioIcon name="search" size={16} />
              已有覆盖与相似用例（{ev.matches.length}）
            </h3>
            <div className="hint">{ev.confidence_reason}</div>
          </div>
          <span className={coverageMeta.cls}>{coverageMeta.label}</span>
        </div>

        {ev.duplicate_sid ? (
          <Alert
            type="info"
            showIcon
            message="已关联重复用例"
            description={
              <span className="font-mono sm">
                {ev.duplicate_sid}
              </span>
            }
          />
        ) : null}

        {ev.matches.length === 0 ? (
          <div style={{ ...insetStyle, textAlign: 'center', color: 'var(--text-muted)' }} className="sm">
            当前快照的同作用域内未检索到相似测试用例。
          </div>
        ) : (
          <div className="stack gap8">
            {ev.matches.map((m) => {
              const safeUrl = safeGithubUrl(m.source_url);
              const isDupTarget = ev.duplicate_sid === m.sid;
              return (
                <div
                  key={m.sid}
                  style={{
                    ...insetStyle,
                    borderColor: isDupTarget
                      ? 'var(--accent-indigo-border)'
                      : m.matched.length === 4
                        ? 'var(--heal-border)'
                        : 'var(--border-subtle)',
                    display: 'grid',
                    gap: 8,
                  }}
                >
                  <div className="between wrap" style={{ gap: 8 }}>
                    <div className="row wrap gap6 min">
                      <span className="sm bold font-mono" style={{ wordBreak: 'break-all' }}>
                        {m.name}
                      </span>
                      <span
                        className={
                          m.matched.length === 4
                            ? 'pill warn tiny font-mono'
                            : m.matched.length >= 2
                              ? 'pill tiny font-mono'
                              : 'pill tiny font-mono'
                        }
                      >
                        命中 {m.matched.length}/4 维度
                      </span>
                      {isDupTarget ? <span className="pill ok tiny">已标记重复目标</span> : null}
                    </div>
                    <div className="row wrap gap6">
                      <button
                        type="button"
                        className="quiet sm"
                        onClick={() => onInspectSymbol(scenario.repository_id, m.sid)}
                      >
                        <StudioIcon name="eye" size={13} />
                        查看符号
                      </button>
                      {m.note_id !== null ? (
                        <button
                          type="button"
                          className="quiet sm"
                          onClick={() => jumpToRef(`note:${m.note_id}`)}
                        >
                          <StudioIcon name="doc" size={13} />
                          查看备注
                        </button>
                      ) : null}
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="quiet sm"
                        >
                          <StudioIcon name="out" size={13} />
                          查看源码
                        </a>
                      ) : null}
                      {canMarkDuplicate && !isDupTarget ? (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => openDuplicateModal(m.sid)}
                        >
                          标记为此用例重复
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="row wrap gap6">
                    {ALL_DIMENSIONS.map((dim) => {
                      const hit = m.matched.includes(dim);
                      return (
                        <span key={dim} className={hit ? 'pill ok tiny' : 'pill tiny'} style={{ opacity: hit ? 1 : 0.65 }}>
                          {hit ? '✓ ' : '· '}
                          {DIMENSION_LABEL[dim]}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Structured Design & Expectation Traceability */}
      <section style={sectionCardStyle}>
        <div className="between wrap" style={{ gap: 8 }}>
          <h3 className="row gap6">
            <StudioIcon name="doc" size={16} />
            场景意图与期望依据溯源
          </h3>
          {canEdit ? (
            <button type="button" className="btn sm" onClick={() => setEditorOpen(true)}>
              <StudioIcon name="edit" size={13} />
              {design ? '修订设计' : '手工补充设计'}
            </button>
          ) : null}
        </div>

        {!design ? (
          <div style={{ ...insetStyle, textAlign: 'center' }} className="stack gap8">
            <div className="sm muted">当前版本暂无结构化场景设计（例如模型不可用时降级保留证据）。</div>
            {canEdit ? (
              <div>
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() => setEditorOpen(true)}
                >
                  手工补充场景设计
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="stack gap12">
            <div style={insetStyle}>
              <div className="tiny muted bold" style={{ marginBottom: 4 }}>
                测试目标 (goal)
              </div>
              <div className="sm bold">{design.goal}</div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 10,
              }}
            >
              <div style={insetStyle}>
                <div className="tiny muted">操作 (operation)</div>
                <div className="sm" style={{ marginTop: 4 }}>{design.operation || '—'}</div>
              </div>
              <div style={insetStyle}>
                <div className="tiny muted">业务条件 (condition)</div>
                <div className="sm" style={{ marginTop: 4 }}>{design.condition || '—'}</div>
              </div>
              <div style={insetStyle}>
                <div className="tiny muted">输入分区 (partition)</div>
                <div className="sm" style={{ marginTop: 4 }}>{design.partition || '—'}</div>
              </div>
              <div
                style={{
                  ...insetStyle,
                  borderColor: ev.blockers.includes('missing_cleanup')
                    ? 'var(--heal-border)'
                    : 'var(--border-subtle)',
                }}
              >
                <div className="tiny muted">清理方案 (cleanup)</div>
                <div className="sm" style={{ marginTop: 4 }}>{design.cleanup || '—'}</div>
              </div>
            </div>

            {design.preconditions.length > 0 ? (
              <div style={insetStyle}>
                <div className="tiny muted bold" style={{ marginBottom: 6 }}>
                  数据准备 / 前置条件 (preconditions)
                </div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {design.preconditions.map((p, idx) => (
                    <li key={idx} className="sm" style={{ marginBottom: 2 }}>
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="stack gap8">
              <div className="between">
                <span className="sm bold">独立期望与依据溯源（{design.expectations.length}）</span>
                <span className="tiny muted">点击「追溯原文」高亮对应引用</span>
              </div>
              {design.expectations.length === 0 ? (
                <div className="pill bad tiny">缺少独立期望</div>
              ) : (
                <div className="stack gap6">
                  {design.expectations.map((exp, idx) => {
                    const sourceBlocker = getSourceBlocker(ev.blockers, exp.source);
                    const ref = refMap.get(exp.source);
                    const invalid = Boolean(sourceBlocker) || !ref;
                    return (
                      <div
                        key={idx}
                        style={{
                          ...insetStyle,
                          borderColor: invalid ? 'var(--fail-border)' : 'var(--border-subtle)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 10,
                        }}
                      >
                        <div className="stack gap4 min grow">
                          <div className="row wrap gap6">
                            <span className="sm bold">{exp.expected}</span>
                            <code className="pill tiny font-mono">{exp.source}</code>
                            {invalid ? (
                              <span className="pill bad tiny">依据无效</span>
                            ) : (
                              <span className="pill ok tiny">已关联依据</span>
                            )}
                          </div>
                          {ref ? (
                            <div className="tiny muted truncate">
                              {ref.origin}：{ref.text.slice(0, 90)}
                            </div>
                          ) : (
                            <div className="tiny bad">
                              {sourceBlocker?.detail || '当前引用列表中未找到该来源'}
                            </div>
                          )}
                        </div>
                        {ref ? (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => jumpToRef(ref.ref, exp.expected)}
                          >
                            <StudioIcon name="search" size={13} />
                            追溯原文
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Reusable Symbols & Cleanup Chain */}
      <section style={sectionCardStyle}>
        <div className="between wrap" style={{ gap: 8 }}>
          <h3 className="row gap6">
            <StudioIcon name="code" size={16} />
            建议复用的工程封装与清理链（{ev.symbols.length}）
          </h3>
          <span className="tiny muted">已选用 {design?.symbol_ids.length ?? 0} 个</span>
        </div>

        {invalidSelectedSids.length > 0 ? (
          <Alert
            type="error"
            showIcon
            message={`存在 ${invalidSelectedSids.length} 个无效或越界符号引用`}
            description={invalidSelectedSids.join('、')}
          />
        ) : null}

        {ev.symbols.length === 0 ? (
          <div style={{ ...insetStyle, textAlign: 'center', color: 'var(--text-muted)' }} className="sm">
            当前作用域内未匹配到可用的 Fixture、Client 或 Page Object。
          </div>
        ) : (
          <div className="stack gap8">
            {ev.symbols.map((sym) => {
              const isSelected = selectedSymbolSet.has(sym.sid);
              const cleanupMeta =
                CLEANUP_STATUS_META[
                  (sym.cleanup_status as keyof typeof CLEANUP_STATUS_META) || 'unknown'
                ] ?? CLEANUP_STATUS_META.unknown;
              const symBlockers = getSymbolBlockerCodes(ev.blockers, sym.sid);
              const safeUrl = safeGithubUrl(sym.source_url);
              return (
                <div
                  key={sym.sid}
                  style={{
                    ...insetStyle,
                    borderColor:
                      symBlockers.length > 0
                        ? 'var(--fail-border)'
                        : isSelected
                          ? 'var(--accent-indigo-border)'
                          : 'var(--border-subtle)',
                    display: 'grid',
                    gap: 8,
                  }}
                >
                  <div className="between wrap" style={{ gap: 8 }}>
                    <div className="row wrap gap6 min">
                      <span className="sm bold font-mono">{sym.name}</span>
                      <span className="pill tiny">
                        {SYMBOL_KIND_LABEL[sym.kind as keyof typeof SYMBOL_KIND_LABEL] ?? sym.kind}
                      </span>
                      <span className={`${cleanupMeta.cls} tiny`}>{cleanupMeta.label}</span>
                      {isSelected ? <span className="pill ok tiny">设计已选用</span> : null}
                      {symBlockers.map((b) => (
                        <span key={b.code} className="pill bad tiny">
                          {b.label}
                        </span>
                      ))}
                    </div>
                    <div className="row wrap gap6">
                      <button
                        type="button"
                        className="quiet sm"
                        onClick={() => onInspectSymbol(scenario.repository_id, sym.sid)}
                      >
                        <StudioIcon name="eye" size={13} />
                        详情
                      </button>
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="quiet sm"
                        >
                          <StudioIcon name="out" size={13} />
                          源码
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <div className="row wrap gap12 tiny muted font-mono">
                    <span>签名：{sym.signature || '未知'}</span>
                    <span>路径：{sym.path}</span>
                    <span>作用域：{sym.scope}</span>
                    <span>依赖：{sym.dependency_ids.length}</span>
                  </div>
                  {sym.cleanup.length > 0 ? (
                    <div className="tiny" style={{ color: 'var(--text-secondary)' }}>
                      清理链：{sym.cleanup.join(' → ')}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* References & Source Evidence */}
      <section style={sectionCardStyle}>
        <h3 className="row gap6">
          <StudioIcon name="book" size={16} />
          引用原文与知识依据（{ev.references.length}）
        </h3>
        {ev.references.length === 0 ? (
          <div style={{ ...insetStyle, color: 'var(--text-muted)' }} className="sm">
            暂无关联引用。
          </div>
        ) : (
          <div className="stack gap8">
            {ev.references.map((ref) => {
              const active = highlightedRef === ref.ref;
              const safeUrl = safeGithubUrl(ref.source_url);
              return (
                <div
                  key={ref.ref}
                  ref={(el) => {
                    refElementsRef.current[ref.ref] = el;
                  }}
                  style={{
                    ...insetStyle,
                    borderColor: active ? 'var(--accent-indigo)' : 'var(--border-subtle)',
                    background: active ? 'var(--accent-indigo-soft)' : 'var(--bg-inset)',
                    display: 'grid',
                    gap: 6,
                    transition: 'border-color 0.2s, background 0.2s',
                  }}
                >
                  <div className="between wrap" style={{ gap: 8 }}>
                    <div className="row wrap gap6">
                      <code className="pill font-mono tiny">{ref.ref}</code>
                      <span className="tiny muted">{ref.origin}</span>
                      {active ? <span className="pill ok tiny">当前溯源高亮</span> : null}
                    </div>
                    <div className="row wrap gap6">
                      {ref.sid ? (
                        <button
                          type="button"
                          className="quiet sm"
                          onClick={() => onInspectSymbol(scenario.repository_id, ref.sid!)}
                        >
                          查看关联符号
                        </button>
                      ) : null}
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="quiet sm"
                        >
                          <StudioIcon name="out" size={13} />
                          源码位置
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <div className="sm" style={{ color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                    <HighlightedSnippet text={ref.text} keyword={active ? highlightTerm : undefined} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Revision History */}
      <section style={sectionCardStyle}>
        <div className="between wrap" style={{ gap: 8 }}>
          <h3 className="row gap6">
            <StudioIcon name="clock" size={16} />
            审核修订历史（共 {allRevisions.length} 个版本）
          </h3>
          <span className="tiny muted">每次编辑均产生新版本，旧审批不会沿用</span>
        </div>
        <div className="stack gap8">
          {allRevisions.map((rev: ScenarioRevision) => {
            const revStatus = STATUS_META[rev.status];
            const revCoverage = COVERAGE_META[rev.evidence.coverage];
            const isCurrent = rev.version === current.version;
            const expanded = expandedRev === rev.version;
            return (
              <div key={rev.version} style={insetStyle}>
                <div className="between wrap" style={{ gap: 8 }}>
                  <div className="row wrap gap6">
                    <span className="pill font-mono tiny">v{rev.version}</span>
                    {isCurrent ? <span className="pill ok tiny">当前版本</span> : null}
                    <span className={revStatus.cls}>{revStatus.label}</span>
                    <span className="tiny bold">{ACTION_LABEL[rev.action]}</span>
                    <span className={`${revCoverage.cls} tiny`}>{revCoverage.label}</span>
                    {rev.evidence.blockers.length > 0 ? (
                      <span className="pill bad tiny">
                        {rev.evidence.blockers.length} 个阻塞
                      </span>
                    ) : null}
                  </div>
                  <div className="row wrap gap6">
                    <time className="tiny muted">{formatDateTime(rev.created_at)}</time>
                    <button
                      type="button"
                      className="quiet sm"
                      onClick={() => setExpandedRev(expanded ? null : rev.version)}
                    >
                      {expanded ? '收起摘要' : '查看摘要'}
                    </button>
                  </div>
                </div>
                {expanded ? (
                  <div
                    className="stack gap6 tiny"
                    style={{
                      marginTop: 10,
                      paddingTop: 10,
                      borderTop: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div>模型状态：{MODEL_STATUS_META[rev.evidence.model_status].label}</div>
                    <div>覆盖结论：{rev.evidence.confidence_reason}</div>
                    {rev.evidence.design ? (
                      <>
                        <div>目标：{rev.evidence.design.goal}</div>
                        <div>
                          维度：操作={rev.evidence.design.operation} · 条件=
                          {rev.evidence.design.condition} · 分区=
                          {rev.evidence.design.partition}
                        </div>
                        <div>清理：{rev.evidence.design.cleanup}</div>
                      </>
                    ) : (
                      <div>暂无结构化设计内容</div>
                    )}
                    {rev.evidence.blockers.length > 0 ? (
                      <div>阻塞码：{rev.evidence.blockers.join('、')}</div>
                    ) : null}
                    {rev.evidence.duplicate_sid ? (
                      <div className="font-mono">重复目标：{rev.evidence.duplicate_sid}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Editor Drawer */}
      <ScenarioEditorDrawer
        open={editorOpen}
        scenario={scenario}
        onClose={() => setEditorOpen(false)}
        onUpdated={onUpdated}
        onVersionConflictReload={onRefresh}
      />

      {/* Native Intent Authorization Modal */}
      {request.framework === 'pytest' || request.framework === 'playwright' ? (
        <NativeIntentModal
          open={nativeModalOpen}
          scenario={scenario}
          activeRoot={activeRoot}
          onClose={() => setNativeModalOpen(false)}
          onConfirmed={onUpdated}
          onVersionConflictReload={onRefresh}
          onInspectSymbol={onInspectSymbol}
        />
      ) : null}

      {/* Mark Duplicate Modal */}
      <Modal
        title="标记为已有用例的重复场景"
        open={dupModalOpen}
        onCancel={() => setDupModalOpen(false)}
        okText="确认标记重复"
        cancelText="取消"
        confirmLoading={actionLoading === 'duplicate'}
        okButtonProps={{ disabled: !selectedDupSid }}
        onOk={() => void executeReviewAction('duplicate', selectedDupSid)}
      >
        <div className="stack gap12">
          <div className="hint">
            请选择与当前场景意图等价的已有 Git 用例。标记后该场景将记录为「已标记重复」，不发起新增生成。
          </div>
          <Radio.Group
            style={{ width: '100%' }}
            value={selectedDupSid}
            onChange={(e) => setSelectedDupSid(e.target.value)}
          >
            <div className="stack gap8">
              {ev.matches.map((m) => {
                const safeUrl = safeGithubUrl(m.source_url);
                return (
                  <div
                    key={m.sid}
                    style={{
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 8,
                      padding: '8px 10px',
                      background: 'var(--bg-inset)',
                    }}
                  >
                    <Radio value={m.sid}>
                      <span className="font-mono sm bold">{m.name}</span>
                    </Radio>
                    <div className="row wrap gap6 tiny muted" style={{ marginTop: 4, paddingLeft: 24 }}>
                      <span>命中 {m.matched.length}/4 维度</span>
                      {safeUrl ? (
                        <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                          查看源码
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </Radio.Group>
        </div>
      </Modal>
    </div>
  );
}
