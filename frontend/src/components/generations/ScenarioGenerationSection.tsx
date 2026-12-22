import { Alert } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../config/routes';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import type { ScenarioDetail } from '../scenarios/scenarioUtils';
import { ActionButton, EmptyState, MetaList, TechDetails } from '../ui';
import { GenerationView } from './GenerationView';
import { isMerged } from './publicationUtils';
import {
  describeAvailabilityReason,
  extractGenerationApiError,
  extractScenarioApiError,
  isAbortError,
  type GenerationAvailability,
  type GenerationDetail,
} from './generationUtils';

// 失败都在页面内说明；自动刷新时不重复弹出提示
const scopedClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 500, 502, 503, 504],
  silentNetwork: true,
});

/** 没有权限或任务不存在时，不能继续显示之前的内容 */
const ACCESS_ERRORS = [401, 403, 404];

export interface ScenarioGenerationSectionProps {
  scenario: ScenarioDetail;
  repoName?: string;
  onBackToReview: () => void;
  /** 只读或场景已过期时不提供 */
  onEdit?: () => void;
  onInspectSymbol: (repoId: number, sid: string) => void;
  /** 生成的测试已经合并 */
  onMerged?: () => void;
}

export function ScenarioGenerationSection({
  scenario,
  repoName,
  onBackToReview,
  onEdit,
  onInspectSymbol,
  onMerged,
}: ScenarioGenerationSectionProps) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();
  const { id: scenarioId, current, request, stale } = scenario;
  const design = current.evidence.design;

  const [availability, setAvailability] = useState<GenerationAvailability | null>(null);
  const [loadingAvail, setLoadingAvail] = useState(false);
  const [availError, setAvailError] = useState<{ status?: number; message: string } | null>(null);

  const [genDetail, setGenDetail] = useState<GenerationDetail | null>(null);
  const [loadingGen, setLoadingGen] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [replayedMsg, setReplayedMsg] = useState<string | null>(null);

  const onMergedRef = useRef(onMerged);
  onMergedRef.current = onMerged;
  const merged = isMerged(genDetail?.publication);
  useEffect(() => {
    if (merged) onMergedRef.current?.();
  }, [merged]);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);

  const loadGeneration = useCallback(async (genId: number, seq: number, signal: AbortSignal) => {
    setLoadingGen(true);
    // 刷新同一个任务失败时保留上次的内容，自动刷新会继续
    const keepCurrent = (prev: GenerationDetail | null) => (prev?.id === genId ? prev : null);
    try {
      const { data, error: apiError, response } = await scopedClient.GET('/api/v1/generations/{id}', {
        params: { path: { id: genId } },
        signal,
      });
      if (seq !== seqRef.current || signal.aborted) return;
      if (response.ok && data) {
        setGenDetail(data);
        setGenError(null);
      } else {
        setGenDetail(ACCESS_ERRORS.includes(response.status) ? null : keepCurrent);
        setGenError(
          extractScenarioApiError(apiError, `加载生成任务 #${genId} 失败，请稍后重试。`),
        );
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) return;
      if (seq === seqRef.current) {
        setGenDetail(keepCurrent);
        setGenError('网络异常，请稍后重试。');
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
    // 可能中止了正在进行的结果加载，被中止的请求不会复位自己的状态
    setLoadingGen(false);
    setAvailError(null);
    setGenError(null);
    setReplayedMsg(null);
    setStartError(null);
    try {
      const { data, error: apiError, response } = await scopedClient.GET(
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
          message: extractScenarioApiError(
            apiError,
            response.status === 403
              ? '当前账号没有权限查看验证状态'
              : '加载验证状态失败，请稍后重试',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === seqRef.current) {
        setAvailability(null);
        setGenDetail(null);
        setAvailError({ message: '网络异常，无法加载验证状态' });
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
      setStarting(false);
    };
  }, [loadAvailability, current.version, stale]);

  const handleUpdated = (next: GenerationDetail) => {
    setGenDetail(next);
    setGenError(null);
  };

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
      const { data, error: apiError, response } = await scopedClient.POST(
        '/api/v1/scenarios/{id}/generations',
        {
          params: { path: { id: scenarioId } },
          body: { version: current.version },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        handleUpdated(data);
        setAvailability((prev) =>
          prev
            ? { ...prev, generation_id: data.id }
            : { enabled: true, reasons: [], generation_id: data.id },
        );
        if (isReplay) {
          setReplayedMsg(
            `已返回现有的生成任务 #${data.id}，同一版本不会重复创建。`,
          );
        } else {
          setReplayedMsg(
            `已创建生成任务 #${data.id}，等待仓库 CI 开始。`,
          );
        }
      } else {
        setStartError(
          extractGenerationApiError(
            apiError,
            response.status === 403
              ? '该场景没有授权生成测试代码'
              : response.status === 409
                ? '场景或知识版本已更新，请刷新后再试'
                : '生成请求提交失败，请稍后重试',
          ),
        );
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setStartError('网络异常，无法发起生成任务');
    } finally {
      if (!controller.signal.aborted) setStarting(false);
    }
  };

  // 场景过期后其他条件无从处理，只说明需要重新设计
  const isStale = stale || (availability?.reasons.includes('stale') ?? false);
  const reasons = (isStale ? ['stale'] : (availability?.reasons ?? [])).map(describeAvailabilityReason);
  const selectedSymbols = current.evidence.symbols.filter((item) =>
    design?.symbol_ids.includes(item.sid),
  );
  const canReplay = !isReadOnly && Boolean(availability?.enabled && availability.generation_id);

  const handleRefreshGeneration = useCallback(() => {
    const genId = genDetail?.id ?? availability?.generation_id;
    if (genId) {
      const seq = ++seqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      // 可能中止了正在进行的条件检查
      setLoadingAvail(false);
      void loadGeneration(genId, seq, controller.signal);
    } else {
      void loadAvailability();
    }
  }, [genDetail?.id, availability?.generation_id, loadGeneration, loadAvailability]);

  const renderStart = () => {
    if (loadingAvail && !availability) return <div className="empty">正在检查是否可以生成…</div>;
    // 页面上方已经说明场景过期并给出操作
    if (!availability || stale) return null;
    if (!availability.enabled) {
      return (
        <section className="ds-issues" aria-label="暂时不能生成测试">
          <h3 className="ds-heading" style={{ fontSize: 15 }}>
            暂时不能生成测试
          </h3>
          {reasons.map((reason) => (
            <div key={reason.code}>
              <div className="ds-issue-title">{reason.label}</div>
              {isReadOnly ? null : <div className="ds-list-sub">{reason.detail}</div>}
            </div>
          ))}
          {isReadOnly || isStale ? null : availability.reasons.includes('approval_required') ? (
            <div>
              <ActionButton variant="primary" onClick={onBackToReview}>
                返回审核场景
              </ActionButton>
            </div>
          ) : onEdit && availability.reasons.includes('native_generation_not_authorized') ? (
            <div>
              <ActionButton variant="primary" onClick={onEdit}>
                编辑场景
              </ActionButton>
            </div>
          ) : null}
        </section>
      );
    }
    if (isReadOnly) return <EmptyState compact title="场景已确认，还没有生成测试" />;
    return (
      <section className="ds-card" aria-label="生成并验证">
        <div>
          <h3 className="ds-heading" style={{ fontSize: 15 }}>
            可以生成测试了
          </h3>
          <p className="ds-hint" style={{ marginTop: 6 }}>
            仓库 CI 会新增一个测试文件并反复验证，不会修改已有文件。通过后可以提交 Draft PR。
          </p>
        </div>
        <div className="ds-actions">
          <ActionButton variant="primary" loading={starting} onClick={() => void handleStartOrReplay()}>
            生成并验证
          </ActionButton>
        </div>
      </section>
    );
  };

  return (
    <div className="ds-page" style={{ gap: 16 }} data-testid="scenario-generation-section">
      {current.status === 'confirmed' && !stale && !isReadOnly ? (
        <p className="ds-hint">
          场景内容已确认。确认只代表内容审核完成，测试代码还需要经过 CI 生成和验证。
        </p>
      ) : null}

      {availError ? (
        <Alert
          type="error"
          showIcon
          message={availError.status === 403 ? '没有权限查看验证状态' : '加载验证状态失败'}
          description={availError.message}
          action={<ActionButton onClick={() => void loadAvailability()}>重试</ActionButton>}
        />
      ) : null}
      {startError ? (
        <Alert
          type="error"
          showIcon
          message="生成失败"
          description={startError}
          action={<ActionButton onClick={() => void loadAvailability()}>刷新状态</ActionButton>}
        />
      ) : null}
      {genError && genDetail ? (
        <Alert
          type="warning"
          showIcon
          message="刷新失败，显示的是上次结果"
          description={genError}
        />
      ) : genError && !loadingGen ? (
        <Alert
          type="error"
          showIcon
          message="加载验证结果失败"
          description={genError}
          action={<ActionButton onClick={handleRefreshGeneration}>重试</ActionButton>}
        />
      ) : null}
      {replayedMsg ? (
        <p className="ds-hint" role="status">
          {replayedMsg}
        </p>
      ) : null}

      {genDetail ? (
        <GenerationView
          detail={genDetail}
          repoName={repoName}
          refreshing={loadingGen}
          embedded
          onRefresh={handleRefreshGeneration}
          onUpdated={handleUpdated}
          onInspectSymbol={onInspectSymbol}
        />
      ) : loadingGen ? (
        <div className="empty">正在加载验证结果…</div>
      ) : genError ? null : (
        renderStart()
      )}

      <div className="ds-folds">
        <TechDetails title="生成条件">
          <div className="ds-field" style={{ gap: 12 }}>
            <MetaList
              dense
              columns={2}
              items={[
                {
                  label: '仓库与知识版本',
                  value: `${repoName ?? `#${scenario.repository_id}`} · 快照 #${scenario.snapshot_id}`,
                  mono: true,
                },
                { label: '测试框架', value: request.framework, mono: true },
                { label: '目标文件', value: request.target_path, mono: true },
                {
                  label: '不满足的条件',
                  value: (availability?.reasons ?? []).join('、'),
                  mono: true,
                },
              ]}
            />
            {selectedSymbols.length > 0 ? (
              <div className="ds-row">
                <span className="ds-list-sub">使用的测试封装</span>
                {selectedSymbols.map((item) => (
                  <button
                    key={item.sid}
                    type="button"
                    className="ds-text-button"
                    onClick={() => onInspectSymbol(scenario.repository_id, item.sid)}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="ds-row">
              <ActionButton size="small" loading={loadingAvail} onClick={() => void loadAvailability()}>
                重新检查条件
              </ActionButton>
              {canReplay ? (
                <ActionButton size="small" loading={starting} onClick={() => void handleStartOrReplay()}>
                  重新提交生成请求
                </ActionButton>
              ) : null}
              {request.framework === 'playwright' && !isReadOnly ? (
                <ActionButton size="small" onClick={() => navigate(TASKS_PATH)}>
                  修复已有脚本
                </ActionButton>
              ) : null}
            </div>
          </div>
        </TechDetails>
      </div>
    </div>
  );
}
