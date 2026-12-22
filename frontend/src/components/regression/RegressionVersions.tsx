import { Input } from 'antd';
import { useId, type ReactNode, type RefObject } from 'react';
import { formatSnapshotLabel, isSupportedFramework, TEST_TYPE_LABEL } from '../scenarios/scenarioUtils';
import { StudioIcon } from '../StudioIcon';
import { ActionButton } from '../ui';
import { isSelectableSync, type Regression } from './useRegression';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="rg-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function describeRoot(root: string, framework: string): string {
  return isSupportedFramework(framework) ? `${root}（${TEST_TYPE_LABEL[framework]}）` : root;
}

/** 对比版本：基线 → 目标。版本来自同步记录，同步列表里没有的从历史回归任务补充。 */
export function RegressionVersions({
  regression,
  baselineRef,
}: {
  regression: Regression;
  baselineRef: RefObject<HTMLSelectElement>;
}) {
  const { repos, repo, root, syncs, tasks, target, baselineMode, analysis, analyzing } = regression;
  const errorId = useId();
  const roots = repo?.roots ?? [];
  const rootRemoved = root !== '' && !roots.some((item) => item.root === root);
  const baselineIncomplete = regression.customBaseline.trim() !== '' && !regression.baselineValid;

  const labels = new Map<string, string>();
  for (const sync of syncs ?? []) {
    if (isSelectableSync(sync) && !labels.has(sync.commit_sha)) {
      labels.set(sync.commit_sha, formatSnapshotLabel(sync, sync.status === 'published'));
    }
  }
  const history = (tasks ?? []).filter((task) => task.selection.root === root);
  for (const task of history) {
    const { commit_sha: sha, baseline } = task.selection;
    if (!labels.has(sha)) labels.set(sha, `回归任务 #${task.id} 的版本`);
    if (baseline && !labels.has(baseline)) labels.set(baseline, `回归任务 #${task.id} 的基线`);
  }
  const versions = [...labels];
  // 自动选择的结果由服务端决定，分析完成后才知道是哪个版本
  const resolved =
    analysis && analysis.baseline === null && analysis.target === target && analysis.impact.baseline
      ? labels.get(analysis.impact.baseline)
      : undefined;

  return (
    <section className="ds-field" aria-label="对比版本">
      <div className="rg-versions">
        {(repos?.length ?? 0) > 1 ? (
          <Field label="仓库">
            <select
              className="cx-select"
              aria-label="仓库"
              value={repo?.id ?? ''}
              onChange={(event) => regression.selectRepo(Number(event.target.value))}
            >
              {repos?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.full_name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {roots.length > 1 || rootRemoved ? (
          <Field label="测试目录">
            <select
              className="cx-select"
              aria-label="测试目录"
              value={root}
              disabled={!root}
              onChange={(event) => regression.selectRoot(event.target.value)}
            >
              {rootRemoved ? <option value={root}>{root}（已从仓库配置中移除）</option> : null}
              {roots.map((item) => (
                <option key={item.root} value={item.root}>
                  {describeRoot(item.root, item.framework)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label="基线">
          <select
            ref={baselineRef}
            className="cx-select"
            aria-label="基线"
            value={baselineMode}
            disabled={!target}
            onChange={(event) => regression.selectBaseline(event.target.value)}
          >
            <option value="auto">自动选择{resolved ? `（${resolved}）` : ''}</option>
            {versions
              .filter(([sha]) => sha !== target)
              .map(([sha, label]) => (
                <option key={sha} value={sha}>
                  {label}
                </option>
              ))}
            <option value="custom">输入提交号…</option>
          </select>
        </Field>
        <span className="rg-arrow" aria-hidden="true">
          →
        </span>
        <Field label="目标">
          <select
            className="cx-select"
            aria-label="目标"
            value={target}
            disabled={syncs === null || versions.length === 0}
            onChange={(event) => regression.selectTarget(event.target.value)}
          >
            {target === '' ? (
              <option value="">
                {syncs === null
                  ? '正在加载…'
                  : versions.length > 0
                    ? '请选择版本'
                    : regression.syncsError
                      ? '版本列表加载失败'
                      : '没有可用版本'}
              </option>
            ) : null}
            {versions.map(([sha, label]) => (
              <option key={sha} value={sha}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <ActionButton
          icon={<StudioIcon name="refresh" size={14} />}
          loading={analyzing}
          disabled={!target || !regression.baselineValid}
          onClick={regression.reanalyze}
        >
          重新分析
        </ActionButton>
      </div>
      {baselineMode === 'custom' ? (
        <div className="ds-field">
          <Input
            aria-label="基线提交号"
            aria-invalid={baselineIncomplete}
            aria-describedby={errorId}
            placeholder="输入完整的 40 位提交号"
            className="font-mono"
            style={{ maxWidth: 380 }}
            value={regression.customBaseline}
            status={baselineIncomplete ? 'error' : undefined}
            onChange={(event) => regression.setCustomBaseline(event.target.value)}
            onPressEnter={regression.reanalyze}
          />
          <p id={errorId} className="ds-error" hidden={!baselineIncomplete}>
            请输入完整的 40 位提交号，只包含数字和字母 a 到 f。
          </p>
        </div>
      ) : null}
      {regression.syncsError && target ? (
        <p className="ds-error">
          加载版本列表失败，目前只列出历史回归任务中的版本。{' '}
          <button type="button" className="ds-text-button" onClick={regression.reloadSyncs}>
            重新加载
          </button>
        </p>
      ) : null}
      {baselineMode !== 'auto' && analysis?.taskId == null ? (
        <p className="ds-hint">
          只有自动选择的基线带有代码变更清单。选择其他基线时，通常会建议执行全部用例。
        </p>
      ) : null}
    </section>
  );
}
