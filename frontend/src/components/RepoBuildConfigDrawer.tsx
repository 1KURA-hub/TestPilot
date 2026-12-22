import { Alert, App as AntdApp, Drawer, Input, InputNumber, Select, Skeleton } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import {
  expectedJobKey,
  extractApiError,
  type ExpectedJob,
} from './buildGroups/buildGroupUtils';

type RepositoryView = ApiSchemas['RepositoryView'];
type ReportFormat = ExpectedJob['format'];

const LABEL_RE = /^[\w.+-]+$/;

interface EditableJobRow {
  rowKey: string;
  job: string;
  root: string;
  format: ReportFormat;
  shard: number;
  matrixText: string;
}

let nextRowCounter = 1;

function formatMatrixText(matrix?: Record<string, string>): string {
  if (!matrix) return '';
  return Object.keys(matrix)
    .sort()
    .map((k) => `${k}=${matrix[k]}`)
    .join(', ');
}

function parseMatrixText(raw: string): { matrix?: Record<string, string>; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { matrix: {} };
  const parts = trimmed
    .split(/[,，\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 12) {
    return { error: 'matrix 键值对最多支持 12 项' };
  }
  const out: Record<string, string> = {};
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0 || eqIdx === part.length - 1) {
      return { error: `matrix 格式无效：「${part}」，请使用 key=value（逗号分隔）` };
    }
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (!k || k.length > 80 || !LABEL_RE.test(k) || !v || v.length > 80 || !LABEL_RE.test(v)) {
      return {
        error: `matrix 键值「${part}」含非法字符（仅允许字母、数字、_ . + -，长度 ≤ 80）`,
      };
    }
    if (Object.prototype.hasOwnProperty.call(out, k)) {
      return { error: `matrix 键「${k}」重复` };
    }
    out[k] = v;
  }
  return { matrix: out };
}

function suggestFormatForRoot(
  roots: RepositoryView['roots'],
  rootPath: string,
): ReportFormat {
  const found = roots.find((r) => r.root === rootPath);
  if (found?.framework === 'playwright') return 'playwright-json';
  return 'allure';
}

function toEditableRow(item: ExpectedJob): EditableJobRow {
  return {
    rowKey: `job-${nextRowCounter++}`,
    job: item.job,
    root: item.root,
    format: item.format,
    shard: item.shard ?? 1,
    matrixText: formatMatrixText(item.matrix),
  };
}

export interface RepoBuildConfigDrawerProps {
  repo: RepositoryView | null;
  open: boolean;
  onClose: () => void;
}

export function RepoBuildConfigDrawer({
  repo,
  open,
  onClose,
}: RepoBuildConfigDrawerProps) {
  const { message } = AntdApp.useApp();
  const { projectEpoch } = useSession();

  const [rows, setRows] = useState<EditableJobRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const prevEpochRef = useRef(projectEpoch);

  const cancelPending = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPending();
    };
  }, [cancelPending]);

  useEffect(() => {
    if (prevEpochRef.current !== projectEpoch) {
      prevEpochRef.current = projectEpoch;
      seqRef.current += 1;
      cancelPending();
      setRows([]);
      setLoadError(null);
      setSaveError(null);
      if (open) onClose();
    }
  }, [projectEpoch, open, onClose, cancelPending]);

  const loadConfig = useCallback(
    async (rid: number) => {
      const seq = ++seqRef.current;
      cancelPending();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setLoadError(null);
      setSaveError(null);
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/repositories/{rid}/build-config',
          {
            params: { path: { rid } },
            signal: controller.signal,
          },
        );
        if (seq !== seqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setRows((data.jobs ?? []).map(toEditableRow));
        } else {
          setLoadError(await extractApiError(response, '加载构建 Job 配置失败，请重试'));
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === seqRef.current) {
          setLoadError('网络异常，无法加载构建 Job 配置');
        }
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [cancelPending],
  );

  useEffect(() => {
    if (!open || !repo) {
      cancelPending();
      return;
    }
    void loadConfig(repo.id);
  }, [open, repo, loadConfig, cancelPending]);

  const rootOptions = (repo?.roots ?? []).map((r) => ({
    label: `${r.root} (${r.framework})`,
    value: r.root,
  }));
  const knownRoots = new Set((repo?.roots ?? []).map((r) => r.root));

  const handleAddRow = () => {
    const firstRoot = repo?.roots?.[0]?.root ?? '';
    setSaveError(null);
    setRows((prev) => [
      ...prev,
      {
        rowKey: `job-${nextRowCounter++}`,
        job: '',
        root: firstRoot,
        format: suggestFormatForRoot(repo?.roots ?? [], firstRoot),
        shard: 1,
        matrixText: '',
      },
    ]);
  };

  const handleSave = async () => {
    if (!repo || saving) return;
    setSaveError(null);

    const seenKeys = new Set<string>();
    const payloadJobs: ExpectedJob[] = [];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const idxLabel = `第 ${i + 1} 项`;
      const jobName = row.job.trim();
      if (!jobName || jobName.length > 80 || !LABEL_RE.test(jobName)) {
        setSaveError(`${idxLabel}的 Job 名称无效（必填，仅允许字母、数字、_ . + -，长度 ≤ 80）`);
        return;
      }
      if (!row.root || !knownRoots.has(row.root)) {
        setSaveError(`${idxLabel}的测试根「${row.root || '空'}」不在当前仓库已识别或校正的测试根中`);
        return;
      }
      if (!Number.isInteger(row.shard) || row.shard < 1 || row.shard > 256) {
        setSaveError(`${idxLabel}的分片号（shard）须为 1–256 的整数`);
        return;
      }
      const { matrix, error: matrixErr } = parseMatrixText(row.matrixText);
      if (matrixErr || !matrix) {
        setSaveError(`${idxLabel}：${matrixErr}`);
        return;
      }
      const candidate: ExpectedJob = {
        job: jobName,
        root: row.root,
        format: row.format,
        matrix,
        shard: row.shard,
      };
      const k = expectedJobKey(candidate);
      if (seenKeys.has(k)) {
        setSaveError('同一 (job, matrix, shard) 只能配置一个主报告来源，请避免重复计数');
        return;
      }
      seenKeys.add(k);
      payloadJobs.push(candidate);
    }

    setSaving(true);
    try {
      const { data, response } = await apiClient.PUT(
        '/api/v1/repositories/{rid}/build-config',
        {
          params: { path: { rid: repo.id } },
          body: { jobs: payloadJobs },
        },
      );
      if (response.ok && data) {
        setRows((data.jobs ?? []).map(toEditableRow));
        void message.success(`已保存 ${repo.full_name} 的预期构建 Job 配置（共 ${data.jobs.length} 项）`);
        onClose();
      } else {
        setSaveError(
          await extractApiError(response, '保存失败，请检查测试根、格式与唯一性约束'),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title={repo ? `构建 Job 配置 · ${repo.full_name}` : '构建 Job 配置'}
      width={720}
      open={open}
      onClose={() => {
        if (!saving) {
          setSaveError(null);
          onClose();
        }
      }}
      destroyOnClose={false}
    >
      {loading ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : loadError ? (
        <Alert
          type="error"
          showIcon
          message={loadError}
          action={
            repo ? (
              <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => void loadConfig(repo.id)}
                >
                  重试
                </button>
              </div>
            ) : undefined
          }
        />
      ) : repo ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Alert
            type="info"
            showIcon
            message="每个 (job, matrix, shard) 仅允许指定一个主报告来源"
            description="例如 pytest 接口任务配置 allure，Playwright UI 任务配置 playwright-json（若 UI 同时产出 Allure 仅作附件，不会重复计数）。支持单框架（1 个 Job）与多任务 / 矩阵 / 分片组合。"
          />

          {(repo.roots ?? []).length === 0 ? (
            <Alert
              type="warning"
              showIcon
              message="该仓库暂无已识别或校正的测试根"
              description="请先在受信 CI 运行首次同步，或在「编辑 / 校正」中补充测试根后再配置预期 Job。"
            />
          ) : null}

          {saveError ? (
            <Alert type="error" showIcon message={saveError} />
          ) : null}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
              预期 Job 列表（{rows.length} 项）
            </span>
            <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
              <div className="row" style={{ gap: 8 }}>
                {rows.length > 0 ? (
                  <button
                    type="button"
                    className="btn mini"
                    disabled={saving}
                    onClick={() => {
                      setSaveError(null);
                      setRows([]);
                    }}
                  >
                    清空全部
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn mini"
                  disabled={saving || (repo.roots ?? []).length === 0}
                  onClick={handleAddRow}
                >
                  + 添加预期 Job
                </button>
              </div>
            </div>
          </div>

          {rows.length === 0 ? (
            <div
              style={{
                border: '1px dashed var(--border-strong)',
                borderRadius: 8,
                padding: '28px 16px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontSize: 13,
              }}
            >
              当前未配置预期构建 Job（保存空列表可清除配置；登记测试任务前需至少配置 1 项）
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {rows.map((row, idx) => (
                <div
                  key={row.rowKey}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 8,
                    padding: 12,
                    background: 'var(--bg-inset)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                      }}
                    >
                      Job #{idx + 1}
                    </span>
                    <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
                      <button
                        type="button"
                        className="btn mini"
                        disabled={saving}
                        onClick={() => {
                          setSaveError(null);
                          setRows((prev) => prev.filter((item) => item.rowKey !== row.rowKey));
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                        Job 名称（job）
                      </div>
                      <Input
                        className="font-mono"
                        placeholder="如 api-tests 或 e2e"
                        value={row.job}
                        onChange={(e) => {
                          setSaveError(null);
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowKey === row.rowKey ? { ...item, job: val } : item,
                            ),
                          );
                        }}
                      />
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                        测试根（root）
                      </div>
                      <Select
                        style={{ width: '100%' }}
                        value={row.root || undefined}
                        placeholder="选择测试根"
                        options={rootOptions}
                        onChange={(val: string) => {
                          setSaveError(null);
                          const suggested = suggestFormatForRoot(repo.roots ?? [], val);
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowKey === row.rowKey
                                ? { ...item, root: val, format: suggested }
                                : item,
                            ),
                          );
                        }}
                      />
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                        主报告格式（format）
                      </div>
                      <Select<ReportFormat>
                        style={{ width: '100%' }}
                        value={row.format}
                        options={[
                          { label: 'allure（pytest 主来源）', value: 'allure' },
                          { label: 'playwright-json（Playwright 主来源）', value: 'playwright-json' },
                        ]}
                        onChange={(val) => {
                          setSaveError(null);
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowKey === row.rowKey ? { ...item, format: val } : item,
                            ),
                          );
                        }}
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '140px 1fr',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                        分片号（shard）
                      </div>
                      <InputNumber
                        min={1}
                        max={256}
                        precision={0}
                        style={{ width: '100%' }}
                        value={row.shard}
                        onChange={(val) => {
                          setSaveError(null);
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowKey === row.rowKey
                                ? { ...item, shard: typeof val === 'number' ? val : 1 }
                                : item,
                            ),
                          );
                        }}
                      />
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                        矩阵维度（matrix，可选，格式 k=v, k2=v2）
                      </div>
                      <Input
                        className="font-mono"
                        placeholder="如 os=ubuntu, browser=chromium"
                        value={row.matrixText}
                        onChange={(e) => {
                          setSaveError(null);
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowKey === row.rowKey ? { ...item, matrixText: val } : item,
                            ),
                          );
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            className="cx-app"
            style={{
              minHeight: 'auto',
              background: 'transparent',
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 14,
              marginTop: 4,
            }}
          >
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={saving}
                onClick={() => {
                  setSaveError(null);
                  onClose();
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {saving ? '保存中...' : '保存配置'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
