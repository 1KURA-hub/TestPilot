import { Alert, Drawer, Input, Select } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import {
  buildEmptyDesign,
  CLEANUP_STATUS_META,
  extractScenarioApiError,
  isAbortError,
  SYMBOL_KIND_LABEL,
  validatePlainLanguageIntent,
  type ScenarioDesign,
  type ScenarioDetail,
  type ScenarioExpectation,
} from './scenarioUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioEditorDrawerProps {
  open: boolean;
  scenario: ScenarioDetail | null;
  onClose: () => void;
  onUpdated: (detail: ScenarioDetail) => void;
  onVersionConflictReload: () => void;
}

export function ScenarioEditorDrawer({
  open,
  scenario,
  onClose,
  onUpdated,
  onVersionConflictReload,
}: ScenarioEditorDrawerProps) {
  const { projectEpoch } = useSession();

  const [goal, setGoal] = useState('');
  const [operation, setOperation] = useState('');
  const [condition, setCondition] = useState('');
  const [partition, setPartition] = useState('');
  const [preconditions, setPreconditions] = useState<string[]>([]);
  const [expectations, setExpectations] = useState<ScenarioExpectation[]>([]);
  const [symbolIds, setSymbolIds] = useState<string[]>([]);
  const [cleanup, setCleanup] = useState('');
  const [gaps, setGaps] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (open) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectEpoch]);

  useEffect(() => {
    if (!open || !scenario) return;
    const base: ScenarioDesign =
      scenario.current.evidence.design ?? buildEmptyDesign(scenario.request.requirement);
    setGoal(base.goal);
    setOperation(base.operation);
    setCondition(base.condition);
    setPartition(base.partition);
    setPreconditions([...base.preconditions]);
    setExpectations(base.expectations.map((item) => ({ ...item })));
    setSymbolIds([...base.symbol_ids]);
    setCleanup(base.cleanup);
    setGaps([...base.gaps]);
    setError(null);
    setConflict(false);
  }, [open, scenario]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const availableSymbols = useMemo(
    () => scenario?.current.evidence.symbols ?? [],
    [scenario],
  );
  const availableSymbolSet = useMemo(
    () => new Set(availableSymbols.map((s) => s.sid)),
    [availableSymbols],
  );
  const invalidSelectedSids = useMemo(
    () => symbolIds.filter((sid) => !availableSymbolSet.has(sid)),
    [symbolIds, availableSymbolSet],
  );

  const referenceOptions = useMemo(() => {
    const refs = scenario?.current.evidence.references ?? [];
    return refs.map((r) => ({
      value: r.ref,
      label: `${r.ref} · ${r.origin} — ${r.text.slice(0, 36)}`,
    }));
  }, [scenario]);

  const handleSave = async () => {
    if (!scenario || saving) return;
    setError(null);
    setConflict(false);

    const scalarChecks: Array<[string, string]> = [
      ['测试目标', goal],
      ['操作', operation],
      ['业务条件', condition],
      ['输入分区', partition],
      ['清理方案', cleanup],
    ];
    for (const [label, value] of scalarChecks) {
      const err = validatePlainLanguageIntent(value);
      if (err) {
        setError(`「${label}」：${err}`);
        return;
      }
    }

    const cleanPre = preconditions.map((s) => s.trim()).filter(Boolean);
    for (const item of cleanPre) {
      const err = validatePlainLanguageIntent(item);
      if (err) {
        setError(`前置数据校验未通过：${err}`);
        return;
      }
    }

    const cleanGaps = gaps.map((s) => s.trim()).filter(Boolean);
    for (const item of cleanGaps) {
      const err = validatePlainLanguageIntent(item);
      if (err) {
        setError(`缺失项校验未通过：${err}`);
        return;
      }
    }

    const cleanExp = expectations
      .map((item) => ({ expected: item.expected.trim(), source: item.source.trim() }))
      .filter((item) => item.expected.length > 0);
    for (const item of cleanExp) {
      const err = validatePlainLanguageIntent(item.expected);
      if (err) {
        setError(`期望内容校验未通过：${err}`);
        return;
      }
      if (!/^(request|chunk:[0-9]+|note:[0-9]+)$/.test(item.source)) {
        setError(`期望来源格式无效：${item.source}（需为 request、chunk:<id> 或 note:<id>）`);
        return;
      }
    }

    const design: ScenarioDesign = {
      goal: goal.trim(),
      preconditions: cleanPre,
      operation: operation.trim(),
      condition: condition.trim(),
      partition: partition.trim(),
      expectations: cleanExp,
      symbol_ids: symbolIds,
      cleanup: cleanup.trim(),
      gaps: cleanGaps,
    };

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSaving(true);
    try {
      const { data, response } = await scopedClient.POST(
        '/api/v1/scenarios/{id}/review',
        {
          params: { path: { id: scenario.id } },
          body: {
            version: scenario.current.version,
            action: 'edit',
            design,
          },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onUpdated(data);
        onClose();
      } else {
        const isConflict = response.status === 409;
        setConflict(isConflict);
        setError(
          await extractScenarioApiError(
            response,
            isConflict
              ? '当前版本已变化或知识快照已过期，请刷新后重新编辑'
              : '保存修订失败，请检查输入内容后重试',
          ),
        );
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError('网络异常，无法保存修订');
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  return (
    <Drawer
      title={
        scenario
          ? `编辑场景设计 · Scenario #${scenario.id}（基于 v${scenario.current.version}）`
          : '编辑场景设计'
      }
      width={680}
      open={open}
      onClose={onClose}
      destroyOnClose
      extra={
        <div className="row gap6">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={saving || !scenario || scenario.stale}
            onClick={() => void handleSave()}
          >
            <StudioIcon name="check" size={14} />
            {saving ? '重新校验中...' : '保存为新版本并校验'}
          </button>
        </div>
      }
    >
      {scenario ? (
        <div className="stack gap16">
          {scenario.current.status === 'confirmed' ? (
            <Alert
              type="warning"
              showIcon
              message={`编辑将产生新版本（v${scenario.current.version + 1}）`}
              description="变更会重新触发服务端覆盖、引用与清理校验，原「已确认」审批记录仅留存在历史中，不会自动沿用。"
            />
          ) : null}

          {scenario.stale ? (
            <Alert
              type="warning"
              showIcon
              message="知识快照已过期"
              description="请关闭抽屉并基于最新快照重新发起设计。"
            />
          ) : null}

          {error ? (
            <Alert
              type="error"
              showIcon
              message={conflict ? '版本或快照冲突' : '保存失败'}
              description={error}
              action={
                conflict ? (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      onVersionConflictReload();
                      onClose();
                    }}
                  >
                    刷新最新版本
                  </button>
                ) : undefined
              }
            />
          ) : null}

          <label className="stack gap6">
            <span className="sm bold">测试目标 (goal)</span>
            <Input
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="简述本次要验证的业务行为"
              aria-label="测试目标"
            />
          </label>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 12,
            }}
          >
            <label className="stack gap6">
              <span className="sm bold">操作 (operation)</span>
              <Input
                value={operation}
                onChange={(e) => setOperation(e.target.value)}
                placeholder="如：发帖"
                aria-label="操作"
              />
            </label>
            <label className="stack gap6">
              <span className="sm bold">业务条件 (condition)</span>
              <Input
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                placeholder="如：未登录"
                aria-label="业务条件"
              />
            </label>
            <label className="stack gap6">
              <span className="sm bold">输入分区 (partition)</span>
              <Input
                value={partition}
                onChange={(e) => setPartition(e.target.value)}
                placeholder="如：普通标题"
                aria-label="输入分区"
              />
            </label>
          </div>

          <div className="stack gap6">
            <div className="between">
              <span className="sm bold">独立期望与依据来源 (expectations)</span>
              <button
                type="button"
                className="btn sm"
                disabled={expectations.length >= 12}
                onClick={() =>
                  setExpectations((prev) => [...prev, { expected: '', source: 'request' }])
                }
              >
                <StudioIcon name="plus" size={13} />
                添加期望
              </button>
            </div>
            {expectations.length === 0 ? (
              <div className="hint">至少需要一条带来源依据的独立期望。</div>
            ) : (
              expectations.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 220px auto',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <Input
                    value={item.expected}
                    placeholder="期望结果（必须可在引用原文中逐字追溯）"
                    onChange={(e) =>
                      setExpectations((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, expected: e.target.value } : row,
                        ),
                      )
                    }
                  />
                  <Select
                    showSearch
                    value={item.source}
                    placeholder="选择依据来源"
                    options={
                      referenceOptions.some((o) => o.value === item.source)
                        ? referenceOptions
                        : [
                            { value: item.source, label: `${item.source}（当前列表外）` },
                            ...referenceOptions,
                          ]
                    }
                    onChange={(val) =>
                      setExpectations((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, source: val } : row)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label="删除期望"
                    onClick={() =>
                      setExpectations((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <StudioIcon name="trash" size={14} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="stack gap6">
            <span className="sm bold">复用工程封装 (symbol_ids)</span>
            <Select
              mode="multiple"
              allowClear
              value={symbolIds}
              onChange={(vals) => setSymbolIds(vals)}
              placeholder="选择当前作用域内可见的 Fixture / Client / PO"
              aria-label="复用工程封装"
              options={availableSymbols.map((s) => ({
                value: s.sid,
                label: `${s.name} · ${SYMBOL_KIND_LABEL[s.kind as keyof typeof SYMBOL_KIND_LABEL] ?? s.kind} · ${
                  CLEANUP_STATUS_META[(s.cleanup_status as keyof typeof CLEANUP_STATUS_META) || 'unknown']?.label ?? s.cleanup_status
                }`,
              }))}
            />
            {invalidSelectedSids.length > 0 ? (
              <div
                className="stack gap6"
                style={{
                  background: 'var(--fail-bg)',
                  border: '1px solid var(--fail-border)',
                  borderRadius: 8,
                  padding: '8px 10px',
                }}
              >
                <span className="tiny bad bold">
                  以下已选符号不在当前作用域可用列表中（可能越界或误引用了测试用例）：
                </span>
                <div className="row wrap gap6">
                  {invalidSelectedSids.map((sid) => (
                    <button
                      key={sid}
                      type="button"
                      className="pill bad font-mono tiny"
                      onClick={() => setSymbolIds((prev) => prev.filter((item) => item !== sid))}
                      title="点击移除无效符号"
                    >
                      {sid.slice(0, 18)}… ×
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <label className="stack gap6">
            <span className="sm bold">清理方案 (cleanup)</span>
            <Input.TextArea
              rows={2}
              value={cleanup}
              onChange={(e) => setCleanup(e.target.value)}
              placeholder="说明如何回收创建的测试资源（注意：关闭连接不等于删除业务数据）"
              aria-label="清理方案"
            />
          </label>

          <div className="stack gap6">
            <div className="between">
              <span className="sm bold">数据准备 / 前置条件 (preconditions)</span>
              <button
                type="button"
                className="btn sm"
                disabled={preconditions.length >= 12}
                onClick={() => setPreconditions((prev) => [...prev, ''])}
              >
                <StudioIcon name="plus" size={13} />
                添加前置
              </button>
            </div>
            {preconditions.map((item, idx) => (
              <div key={idx} className="row gap6">
                <Input
                  value={item}
                  placeholder="前置数据或状态准备意图"
                  onChange={(e) =>
                    setPreconditions((prev) =>
                      prev.map((row, i) => (i === idx ? e.target.value : row)),
                    )
                  }
                />
                <button
                  type="button"
                  className="icon"
                  aria-label="删除前置"
                  onClick={() =>
                    setPreconditions((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  <StudioIcon name="trash" size={14} />
                </button>
              </div>
            ))}
          </div>

          <div className="stack gap6">
            <div className="between">
              <span className="sm bold">未解决缺失项 (gaps)</span>
              <button
                type="button"
                className="btn sm"
                disabled={gaps.length >= 16}
                onClick={() => setGaps((prev) => [...prev, ''])}
              >
                <StudioIcon name="plus" size={13} />
                添加缺失项
              </button>
            </div>
            {gaps.length === 0 ? (
              <div className="hint">如已澄清所有依据与清理缺口，保持为空即可。</div>
            ) : (
              gaps.map((item, idx) => (
                <div key={idx} className="row gap6">
                  <Input
                    value={item}
                    placeholder="待确认的规则、符号或清理缺口"
                    onChange={(e) =>
                      setGaps((prev) =>
                        prev.map((row, i) => (i === idx ? e.target.value : row)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label="删除缺失项"
                    onClick={() => setGaps((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <StudioIcon name="trash" size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
