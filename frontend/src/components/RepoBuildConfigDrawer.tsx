import { Alert, App as AntdApp, Drawer, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { unwrap } from '../api/requestErrors';
import { useRequest } from '../api/useRequest';
import { FRAMEWORK_TERMS, translateTerm } from '../i18n/terms';
import { expectedJobKey, type ExpectedJob } from './buildGroups/buildGroupUtils';
import './knowledge/knowledge.css';
import { Field, FormActions, useOpenKey } from './settings/FormParts';
import type { RepositoryView } from './settings/repoConfig';
import './settings/settings.css';
import { REPOSITORY_ERRORS, send, settingsClient } from './settings/settingsApi';
import { ActionButton, EmptyState, FocusSlot, HelpTip, LoadError, TechDetails } from './ui';
import { useLast } from './useLast';

type ReportFormat = ExpectedJob['format'];

const LABEL_RE = /^[\w.+-]{1,80}$/;

const FORMAT_OPTIONS: Array<{ label: string; value: ReportFormat }> = [
  { label: 'Allure（pytest）', value: 'allure' },
  { label: 'JSON（Playwright）', value: 'playwright-json' },
];

interface JobRow {
  key: string;
  job: string;
  root: string;
  format: ReportFormat;
  shard: number;
  matrix: string;
}

let nextRowKey = 1;

const formatMatrix = (matrix: Record<string, string> = {}) =>
  Object.keys(matrix)
    .sort()
    .map((name) => `${name}=${matrix[name]}`)
    .join(', ');

function parseMatrix(raw: string): { matrix: Record<string, string> } | { error: string } {
  const parts = raw
    .split(/[,，\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > 12) return { error: '矩阵参数最多 12 项' };
  const matrix = new Map<string, string>();
  for (const part of parts) {
    const at = part.indexOf('=');
    const name = part.slice(0, Math.max(at, 0)).trim();
    const value = part.slice(at + 1).trim();
    if (!LABEL_RE.test(name) || !LABEL_RE.test(value)) {
      return {
        error: `矩阵参数「${part}」格式不正确，应为 名称=值，只能使用字母、数字和 _ . + -`,
      };
    }
    if (matrix.has(name)) return { error: `矩阵参数「${name}」重复` };
    matrix.set(name, value);
  }
  return { matrix: Object.fromEntries(matrix) };
}

/** 检查填写的内容并转换为接口格式；有问题时返回第一个问题的说明 */
function parseJobs(
  rows: readonly JobRow[],
  roots: RepositoryView['roots'],
): { jobs: ExpectedJob[] } | { error: string } {
  const seen = new Set<string>();
  const jobs: ExpectedJob[] = [];
  for (const [index, row] of rows.entries()) {
    const fail = (reason: string) => ({ error: `第 ${index + 1} 个 Job：${reason}。` });
    const name = row.job.trim();
    if (!LABEL_RE.test(name)) {
      return fail('名称不能为空，只能使用字母、数字和 _ . + -，最多 80 个字符');
    }
    if (!roots.some((item) => item.root === row.root)) {
      return fail(row.root ? `测试根「${row.root}」已不在当前仓库中` : '请选择测试根');
    }
    if (!Number.isInteger(row.shard) || row.shard < 1 || row.shard > 256) {
      return fail('分片号应为 1–256 的整数');
    }
    const result = parseMatrix(row.matrix);
    if ('error' in result) return fail(result.error);
    const job: ExpectedJob = {
      job: name,
      root: row.root,
      format: row.format,
      matrix: result.matrix,
      shard: row.shard,
    };
    const key = expectedJobKey(job);
    if (seen.has(key)) {
      return { error: '同一 (job, matrix, shard) 只能配置一个主报告来源，请避免重复计数' };
    }
    seen.add(key);
    jobs.push(job);
  }
  return { jobs };
}

const suggestFormat = (roots: RepositoryView['roots'], root: string): ReportFormat =>
  roots.find((item) => item.root === root)?.framework === 'playwright'
    ? 'playwright-json'
    : 'allure';

interface JobsFormProps {
  repo: RepositoryView;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onClose: () => void;
}

function JobsForm({
  repo,
  roots,
  jobs,
  saving,
  onSaving,
  onClose,
}: JobsFormProps & { roots: RepositoryView['roots']; jobs: ExpectedJob[] }) {
  const { message } = AntdApp.useApp();
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<JobRow[]>(() =>
    jobs.map((item) => ({
      key: `job-${nextRowKey++}`,
      job: item.job,
      root: item.root,
      format: item.format,
      shard: item.shard ?? 1,
      matrix: formatMatrix(item.matrix),
    })),
  );

  const update = (next: JobRow[]) => {
    setError(null);
    setRows(next);
  };
  const patch = (key: string, change: Partial<JobRow>) =>
    update(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const addRow = () => {
    const root = roots[0]?.root ?? '';
    update([
      ...rows,
      {
        key: `job-${nextRowKey++}`,
        job: '',
        root,
        format: suggestFormat(roots, root),
        shard: 1,
        matrix: '',
      },
    ]);
  };

  const save = async () => {
    setError(null);
    const parsed = parseJobs(rows, roots);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    onSaving(true);
    const result = await send(
      settingsClient.PUT('/api/v1/repositories/{rid}/build-config', {
        params: { path: { rid: repo.id } },
        body: { jobs: parsed.jobs },
      }),
      '保存失败，请检查填写的内容。',
      REPOSITORY_ERRORS,
    );
    onSaving(false);
    if (result.ok) {
      void message.success(`已保存 ${repo.full_name} 的构建 Job 配置`);
      onClose();
    } else {
      setError(result.error);
    }
  };

  return (
    <>
      <div className="ds-between">
        <div className="ds-row">
          <h3 className="ds-heading">预期 Job（{rows.length} 个）</h3>
          <HelpTip>
            列出每次构建应该上报结果的 CI Job。每个 Job 只读取一份主报告：接口测试使用 Allure，UI
            测试使用 Playwright 的 JSON 报告，其他报告只作为附件，不会重复计数。
          </HelpTip>
        </div>
        <FocusSlot>
          <div className="ds-row">
            {rows.length > 0 ? (
              <ActionButton size="small" disabled={saving} onClick={() => update([])}>
                清空全部
              </ActionButton>
            ) : null}
            <ActionButton size="small" disabled={saving || roots.length === 0} onClick={addRow}>
              + 添加预期 Job
            </ActionButton>
          </div>
        </FocusSlot>
      </div>
      {roots.length === 0 ? (
        <Alert
          type="warning"
          showIcon
          message="仓库还没有测试根，暂时不能添加 Job"
          description="请先按「CI 指引」完成识别，或在「编辑 / 校正」中添加测试根。"
        />
      ) : null}
      <FocusSlot>
        {rows.length === 0 ? (
          <EmptyState
            compact
            title="还没有配置预期 Job"
            reason="平台按这里的列表检查测试结果是否到齐。至少配置 1 个 Job 后，CI 才能登记测试任务。"
          />
        ) : (
          <ul className="set-rows" aria-label="预期 Job">
            {rows.map((row, index) => (
              <li key={row.key}>
                <div className="ds-label">
                  Job {index + 1}
                  <ActionButton
                    size="small"
                    disabled={saving}
                    aria-label={`移除 Job ${index + 1}`}
                    onClick={() => update(rows.filter((item) => item.key !== row.key))}
                  >
                    移除
                  </ActionButton>
                </div>
                <div className="ds-grid">
                  <Field label="Job 名称">
                    {(id) => (
                      <Input
                        id={id}
                        className="font-mono"
                        placeholder="如 api-tests 或 e2e"
                        value={row.job}
                        onChange={(event) => patch(row.key, { job: event.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="测试根">
                    {(id) => (
                      <Select<string>
                        id={id}
                        placeholder="选择测试根"
                        value={row.root || undefined}
                        options={roots.map((item) => ({
                          label: `${item.root}（${translateTerm(FRAMEWORK_TERMS, item.framework, '未识别框架')}）`,
                          value: item.root,
                        }))}
                        onChange={(root) =>
                          patch(row.key, { root, format: suggestFormat(roots, root) })
                        }
                      />
                    )}
                  </Field>
                  <Field label="主报告格式">
                    {(id) => (
                      <Select<ReportFormat>
                        id={id}
                        value={row.format}
                        options={FORMAT_OPTIONS}
                        onChange={(format) => patch(row.key, { format })}
                      />
                    )}
                  </Field>
                </div>
                <TechDetails
                  title="分片与矩阵"
                  summary={[row.shard > 1 ? `分片 ${row.shard}` : '', row.matrix.trim()]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  <div className="ds-grid">
                    <Field label="分片号">
                      {(id) => (
                        <InputNumber
                          id={id}
                          min={1}
                          max={256}
                          precision={0}
                          style={{ width: '100%' }}
                          value={row.shard}
                          onChange={(shard) => patch(row.key, { shard: shard ?? 1 })}
                        />
                      )}
                    </Field>
                    <Field label="矩阵参数（可选，用逗号分隔）">
                      {(id) => (
                        <Input
                          id={id}
                          className="font-mono"
                          placeholder="如 os=ubuntu, browser=chromium"
                          value={row.matrix}
                          onChange={(event) => patch(row.key, { matrix: event.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                </TechDetails>
              </li>
            ))}
          </ul>
        )}
      </FocusSlot>
      {error ? <Alert type="error" showIcon message={error} /> : null}
      <FormActions
        submitLabel="保存配置"
        saving={saving}
        onCancel={onClose}
        onSubmit={() => void save()}
      />
    </>
  );
}

function JobsContent(props: JobsFormProps) {
  const { id, roots } = props.repo;
  const config = useRequest(`build-config-${id}`, async (signal) => {
    const params = { path: { rid: id } };
    // 列表中的仓库可能是保存测试根之前的内容，可选的测试根以最新配置为准
    const [{ jobs }, latest] = await Promise.all([
      unwrap(
        settingsClient.GET('/api/v1/repositories/{rid}/build-config', { params, signal }),
        '构建 Job 配置加载失败，请稍后重试。',
        REPOSITORY_ERRORS,
      ),
      settingsClient.GET('/api/v1/repositories/{rid}', { params, signal }),
    ]);
    return { jobs, roots: latest.data?.roots ?? roots };
  });
  if (config.data) return <JobsForm {...props} {...config.data} />;
  return (
    <>
      <LoadError message={config.error} onRetry={config.reload} />
      {config.error ? null : (
        <p className="ds-hint" role="status">
          正在加载构建 Job 配置…
        </p>
      )}
    </>
  );
}

/** 每次构建应该上报结果的 CI Job */
export function RepoBuildConfigDrawer({
  repo: selected,
  onClose,
}: {
  repo: RepositoryView | null;
  onClose: () => void;
}) {
  const repo = useLast(selected);
  const openKey = useOpenKey(selected !== null);
  const [saving, setSaving] = useState(false);
  return (
    <Drawer
      title={repo ? `构建 Job 配置 · ${repo.full_name}` : '构建 Job 配置'}
      width={720}
      open={selected !== null}
      destroyOnHidden
      onClose={saving ? undefined : onClose}
    >
      <div className="cx-app ds-portal">
        {repo ? (
          <JobsContent
            key={openKey}
            repo={repo}
            saving={saving}
            onSaving={setSaving}
            onClose={onClose}
          />
        ) : null}
      </div>
    </Drawer>
  );
}
