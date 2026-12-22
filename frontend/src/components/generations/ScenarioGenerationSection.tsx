import { Alert } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { StudioIcon } from '../StudioIcon';
import type { ScenarioDetail } from '../scenarios/scenarioUtils';
import { GenerationView } from './GenerationView';
import {
  analyzePlaywrightSymbols,
  describeAvailabilityReason,
  extractScenarioApiError,
  formatShortSha,
  isAbortError,
  type GenerationAvailability,
  type GenerationDetail,
} from './generationUtils';
import type { RepositoryView } from '../scenarios/scenarioUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioGenerationSectionProps {
  scenario: ScenarioDetail;
  repoName?: string;
  activeRoot?: RepositoryView['roots'][number] | null;
  canConfirm: boolean;
  onOpenNativeConfirm: () => void;
  onInspectSymbol: (repoId: number, sid: string) => void;
}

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

export function ScenarioGenerationSection({
  scenario,
  repoName,
  activeRoot,
  canConfirm,
  onOpenNativeConfirm,
  onInspectSymbol,
}: ScenarioGenerationSectionProps) {
  const navigate = useNavigate();
  const { id: scenarioId, current, request, stale } = scenario;
  const design = current.evidence.design;
  const isPlaywright = request.framework === 'playwright';
  const frameworkLabel = isPlaywright ? 'Playwright' : 'pytest';

  const [availability, setAvailability] = useState<GenerationAvailability | null>(null);
  const [loadingAvail, setLoadingAvail] = useState(false);
  const [availError, setAvailError] = useState<{ status?: number; message: string } | null>(null);

  const [genDetail, setGenDetail] = useState<GenerationDetail | null>(null);
  const [loadingGen, setLoadingGen] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<{ status?: number; message: string } | null>(null);
  const [replayedMsg, setReplayedMsg] = useState<string | null>(null);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);

  const loadGeneration = useCallback(async (genId: number, seq: number, signal: AbortSignal) => {
    setLoadingGen(true);
    setGenError(null);
    try {
      const { data, response } = await scopedClient.GET('/api/v1/generations/{id}', {
        params: { path: { id: genId } },
        signal,
      });
      if (seq !== seqRef.current || signal.aborted) return;
      if (response.ok && data) {
        setGenDetail(data);
        setGenError(null);
      } else {
        setGenDetail(null);
        setGenError(
          await extractScenarioApiError(response, `加载生成任务 #${genId} 详情失败`),
        );
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) return;
      if (seq === seqRef.current) {
        setGenDetail(null);
        setGenError('网络异常，无法加载生成任务详情');
      }
    } finally {
      if (seq === seqRef.current && !signal.aborted) {
        setLoadingGen(false);
      }
    }
  }, []);

  const loadAvailability = useCallback(async () => {
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingAvail(true);
    setAvailError(null);
    setGenError(null);
    setReplayedMsg(null);
    setStartError(null);
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/scenarios/{id}/generations',
        {
          params: { path: { id: scenarioId } },
          signal: controller.signal,
        },
      );
      if (seq !== seqRef.current || controller.signal.aborted) return;
      if (response.ok && data && typeof data.enabled === 'boolean') {
        const normalized: GenerationAvailability = {
          enabled: data.enabled,
          reasons: Array.isArray(data.reasons) ? data.reasons : [],
          generation_id: data.generation_id ?? null,
        };
        setAvailability(normalized);
        setAvailError(null);
        if (normalized.generation_id !== null) {
          await loadGeneration(normalized.generation_id, seq, controller.signal);
        } else {
          setGenDetail(null);
        }
      } else {
        setAvailability(null);
        setGenDetail(null);
        setAvailError({
          status: response.status,
          message: await extractScenarioApiError(
            response,
            response.status === 403
              ? '无权限查询原生测试生成状态'
              : '加载原生测试生成可用性失败',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === seqRef.current) {
        setAvailability(null);
        setGenDetail(null);
        setAvailError({ message: '网络异常，无法查询原生测试生成状态' });
      }
    } finally {
      if (seq === seqRef.current && !controller.signal.aborted) {
        setLoadingAvail(false);
      }
    }
  }, [scenarioId, loadGeneration]);

  useEffect(() => {
    void loadAvailability();
    return () => {
      seqRef.current += 1;
      abortRef.current?.abort();
      startAbortRef.current?.abort();
    };
  }, [loadAvailability, current.version, stale]);

  const handleStartOrReplay = async () => {
    if (starting || !availability?.enabled) return;
    const isReplay = availability.generation_id !== null;
    setStartError(null);
    setReplayedMsg(null);
    startAbortRef.current?.abort();
    const controller = new AbortController();
    startAbortRef.current = controller;
    setStarting(true);
    try {
      const { data, response } = await scopedClient.POST(
        '/api/v1/scenarios/{id}/generations',
        {
          params: { path: { id: scenarioId } },
          body: { version: current.version },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setGenDetail(data);
        setAvailability((prev) =>
          prev
            ? { ...prev, generation_id: data.id }
            : { enabled: true, reasons: [], generation_id: data.id },
        );
        if (isReplay) {
          setReplayedMsg(
            `已幂等重放现有生成任务 #${data.id}（同确认版本 v${current.version} 不会创建重复任务）。`,
          );
        } else {
          setReplayedMsg(
            `已创建生成任务 #${data.id}，当前等候受信 CI Runner 领取。`,
          );
        }
      } else {
        setStartError({
          status: response.status,
          message: await extractScenarioApiError(
            response,
            response.status === 403
              ? '当前场景未获原生生成授权，禁止发起生成'
              : response.status === 409
                ? '审批版本已变更、框架不支持或知识快照已过期，请刷新后核查'
                : `发起 ${frameworkLabel} 原生生成失败`,
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setStartError({ message: '网络异常，无法发起生成任务' });
    } finally {
      if (!controller.signal.aborted) setStarting(false);
    }
  };

  const selectedDeps = useMemo(() => {
    const ids = new Set(design?.symbol_ids ?? []);
    return current.evidence.symbols.filter((s) => ids.has(s.sid));
  }, [design?.symbol_ids, current.evidence.symbols]);

  const playwrightCapability = useMemo(() => {
    if (!isPlaywright) return null;
    return analyzePlaywrightSymbols(
      current.evidence.symbols,
      design?.symbol_ids,
      activeRoot?.cleanup,
    );
  }, [isPlaywright, current.evidence.symbols, design?.symbol_ids, activeRoot?.cleanup]);

  const reasonItems = useMemo(
    () =>
      (Array.isArray(availability?.reasons) ? availability.reasons : []).map((code) =>
        describeAvailabilityReason(code, request.framework),
      ),
    [availability?.reasons, request.framework],
  );

  const hasAuthReason = Boolean(
    Array.isArray(availability?.reasons) &&
      availability.reasons.includes('native_generation_not_authorized'),
  );

  const handleRefreshGeneration = useCallback(() => {
    const genId = genDetail?.id ?? availability?.generation_id;
    if (genId) {
      const seq = ++seqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      void loadGeneration(genId, seq, controller.signal);
    } else {
      void loadAvailability();
    }
  }, [genDetail?.id, availability?.generation_id, loadGeneration, loadAvailability]);

  return (
    <section style={sectionCardStyle} data-testid="scenario-generation-section">
      <div className="between wrap" style={{ gap: 10, alignItems: 'flex-start' }}>
        <div className="stack gap4 min grow">
          <div className="row wrap gap6">
            <h3 className="row gap6">
              <StudioIcon name="terminal" size={16} />
              {frameworkLabel} 原生测试生成与隔离验证
            </h3>
            {isPlaywright ? (
              <span className="pill tiny font-mono">新增 UI 测试（独立文件）</span>
            ) : null}
            {availability ? (
              availability.enabled ? (
                <span className="pill ok tiny">已就绪</span>
              ) : (
                <span className="pill warn tiny">功能关闭</span>
              )
            ) : loadingAvail ? (
              <span className="pill tiny">检查中...</span>
            ) : null}
          </div>
          <div className="hint">
            {isPlaywright
              ? '仅新增独立 Playwright 测试文件并复用现有自定义 test、Fixture、Page Object 与组件，不修改已有 PO/配置/定位器。已有失败脚本修复请前往测试任务的 CI 自动修复。'
              : '仅在场景经审核确认并冻结原生生成意图后，才允许向受信 CI Runner 下发任务。平台不执行仓库脚本，也不保留第二份测试源码。'}
          </div>
        </div>

        <div className="row wrap gap6">
          {isPlaywright ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => navigate(TASKS_PATH)}
            >
              <StudioIcon name="heal" size={13} />
              已有脚本修复
            </button>
          ) : null}
          <button
            type="button"
            className="btn sm"
            disabled={loadingAvail}
            onClick={() => void loadAvailability()}
          >
            <StudioIcon name="refresh" size={13} />
            刷新条件
          </button>
          {availability?.generation_id ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => navigate(`/generations/${availability.generation_id}`)}
            >
              <StudioIcon name="out" size={13} />
              查看任务 #{availability.generation_id}
            </button>
          ) : null}
          <button
            type="button"
            className="btn primary sm"
            disabled={!availability?.enabled || starting || loadingAvail}
            onClick={() => void handleStartOrReplay()}
          >
            <StudioIcon name="play" size={13} />
            {starting
              ? '提交中...'
              : availability?.generation_id
                ? '重放生成任务（幂等）'
                : `发起 ${frameworkLabel} 原生生成`}
          </button>
        </div>
      </div>

      {/* Engineering version, target directory and existing dependencies summary */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 10,
        }}
      >
        <div style={insetStyle}>
          <div className="tiny muted">工程版本</div>
          <div className="sm font-mono bold" style={{ marginTop: 4 }}>
            {repoName ?? `Repo #${scenario.repository_id}`} · 快照 #{scenario.snapshot_id}
          </div>
          <div className="tiny muted font-mono" style={{ marginTop: 2 }}>
            {request.framework} · {formatShortSha(request.commit_sha)}
          </div>
        </div>
        <div style={insetStyle}>
          <div className="tiny muted">目标目录与文件</div>
          <div className="sm font-mono bold" style={{ marginTop: 4, wordBreak: 'break-all' }}>
            {request.target_path}
          </div>
          <div className="tiny muted font-mono" style={{ marginTop: 2 }}>
            测试根：{request.root}
          </div>
        </div>
        <div style={insetStyle}>
          <div className="tiny muted">现有依赖封装</div>
          <div className="row wrap gap4" style={{ marginTop: 6 }}>
            {selectedDeps.length === 0 ? (
              <span className="tiny muted">暂未选用符号依赖</span>
            ) : (
              selectedDeps.slice(0, 6).map((s) => (
                <button
                  key={s.sid}
                  type="button"
                  className="pill tiny font-mono"
                  style={{ cursor: 'pointer', background: 'var(--bg-card)' }}
                  onClick={() => onInspectSymbol(scenario.repository_id, s.sid)}
                >
                  {s.name}
                </button>
              ))
            )}
            {selectedDeps.length > 6 ? (
              <span className="tiny muted">+{selectedDeps.length - 6}</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Playwright Reusable Entry / PO / Component / Data Helper Capability Check */}
      {isPlaywright && playwrightCapability ? (
        <div
          data-testid="playwright-section-capabilities"
          style={{
            background: 'var(--bg-inset)',
            border: `1px solid ${playwrightCapability.gaps.length > 0 ? 'var(--heal-border)' : 'var(--border-subtle)'}`,
            borderRadius: 10,
            padding: 12,
            display: 'grid',
            gap: 10,
          }}
        >
          <div className="between wrap" style={{ gap: 8 }}>
            <span className="sm bold">Playwright 复用封装与能力核查</span>
            <span className="tiny muted font-mono">
              清理策略：{activeRoot?.cleanup ?? '未知'} · 快照 #{scenario.snapshot_id}
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 8,
            }}
          >
            {(
              [
                ['测试入口 (custom_test)', playwrightCapability.entries],
                ['自定义 Fixture', playwrightCapability.fixtures],
                ['页面对象 PO & 组件', [...playwrightCapability.pages, ...playwrightCapability.components]],
                ['页面动作与数据助手', [...playwrightCapability.methods, ...playwrightCapability.trackMethods]],
              ] as const
            ).map(([label, items]) => (
              <div
                key={label}
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <span className="tiny muted bold">{label}</span>
                {items.length === 0 ? (
                  <span className="tiny warn">未识别 / 未选用</span>
                ) : (
                  <div className="row wrap gap4">
                    {Array.from(new Map(items.map((x) => [x.sid, x])).values())
                      .slice(0, 6)
                      .map((sym) => (
                        <button
                          key={sym.sid}
                          type="button"
                          className="pill tiny font-mono"
                          style={{ cursor: 'pointer', background: 'var(--bg-inset)' }}
                          onClick={() => onInspectSymbol(scenario.repository_id, sym.sid)}
                        >
                          {sym.name}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {playwrightCapability.gaps.length > 0 ? (
            <div className="stack gap6" data-testid="playwright-capability-gaps">
              <div className="tiny bold" style={{ color: 'var(--heal-fg)' }}>
                能力缺口与来源（不绕过 PO 手写定位器，不自动新增公共 PO）：
              </div>
              {playwrightCapability.gaps.map((gap, idx) => (
                <div
                  key={`${gap.code}-${idx}`}
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--heal-border)',
                    borderRadius: 8,
                    padding: '8px 10px',
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div className="between wrap" style={{ gap: 6 }}>
                    <div className="row wrap gap6">
                      <span className="tiny bold">{gap.title}</span>
                      {gap.sourcePath ? (
                        <code className="tiny muted font-mono">{gap.sourcePath}</code>
                      ) : null}
                    </div>
                    {gap.sid ? (
                      <button
                        type="button"
                        className="quiet tiny"
                        onClick={() => onInspectSymbol(scenario.repository_id, gap.sid!)}
                      >
                        查看来源符号
                      </button>
                    ) : null}
                  </div>
                  <div className="tiny muted">{gap.detail}</div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {availError ? (
        <Alert
          type="error"
          showIcon
          message={availError.status === 403 ? '无权限检查生成条件' : '加载生成条件失败'}
          description={availError.message}
          action={
            <button type="button" className="btn sm" onClick={() => void loadAvailability()}>
              重试
            </button>
          }
        />
      ) : null}

      {availability && !availability.enabled && reasonItems.length > 0 ? (
        <div
          style={{
            background: 'var(--bg-inset)',
            border: '1px solid var(--heal-border)',
            borderRadius: 10,
            padding: '10px 12px',
            display: 'grid',
            gap: 8,
          }}
        >
          <div className="between wrap" style={{ gap: 8 }}>
            <span className="sm bold" style={{ color: 'var(--heal-fg)' }}>
              当前无法发起 {frameworkLabel} 原生生成，原因如下：
            </span>
            {hasAuthReason &&
            canConfirm &&
            (request.framework === 'pytest' || request.framework === 'playwright') ? (
              <button
                type="button"
                className="btn primary sm"
                onClick={onOpenNativeConfirm}
              >
                <StudioIcon name="check" size={13} />
                确认并授权生成
              </button>
            ) : null}
          </div>
          <div className="stack gap6">
            {reasonItems.map((r) => (
              <div key={r.code} className="stack gap2">
                <div className="row wrap gap6">
                  <span className="sm bold">{r.label}</span>
                  <code className="tiny font-mono">{r.code}</code>
                </div>
                <div className="tiny muted">{r.detail}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {replayedMsg ? <Alert type="success" showIcon message={replayedMsg} /> : null}

      {startError ? (
        <Alert
          type="error"
          showIcon
          message={startError.status === 403 ? '未获原生生成授权' : '发起生成失败'}
          description={startError.message}
          action={
            <button type="button" className="btn sm" onClick={() => void loadAvailability()}>
              刷新状态
            </button>
          }
        />
      ) : null}

      {genError ? (
        <Alert
          type="error"
          showIcon
          message="加载生成任务详情失败"
          description={genError}
          action={
            <button type="button" className="btn sm" onClick={handleRefreshGeneration}>
              重试
            </button>
          }
        />
      ) : null}

      {loadingGen && !genDetail ? (
        <div className="empty">正在加载生成任务 #{availability?.generation_id}...</div>
      ) : genDetail ? (
        <GenerationView
          detail={genDetail}
          repoName={repoName}
          refreshing={loadingGen}
          embedded
          onRefresh={handleRefreshGeneration}
          onUpdated={(next) => setGenDetail(next)}
          onInspectSymbol={onInspectSymbol}
        />
      ) : null}
    </section>
  );
}
