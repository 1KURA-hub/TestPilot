import { Input, Select } from 'antd';
import { useNavigate } from 'react-router-dom';
import { repoSyncsPath } from '../../config/routes';
import { CLEANUP_STRATEGY_TERMS, describeTerm, translateTerm } from '../../i18n/terms';
import { analyzePlaywrightSymbols } from '../generations/generationUtils';
import { MetaList, TechDetails } from '../ui';
import { formatSnapshotLabel, TEST_TYPE_LABEL, type RepositoryView } from './scenarioUtils';
import { rootKeyOf, type DesignTarget } from './useDesignTarget';

/** 高级设置：全部有默认值，只有需要指定仓库、目录、版本或文件时才用到。 */
export function AdvancedSettings({
  repos,
  target,
  manualMode,
  onManualModeChange,
}: {
  repos: RepositoryView[];
  target: DesignTarget;
  manualMode: boolean;
  onManualModeChange: (next: boolean) => void;
}) {
  const navigate = useNavigate();
  const { root, framework } = target;
  const cleanupHint = describeTerm(CLEANUP_STRATEGY_TERMS, root?.cleanup);
  const capability =
    framework === 'playwright' && target.commitSha && !target.loadingKnowledge
      ? analyzePlaywrightSymbols(
          target.symbols
            .filter((item) => item.kind !== 'test')
            .map((item) => ({
              ...item,
              dependency_ids: item.dependency_ids ?? [],
              cleanup: item.cleanup ?? [],
              unresolved: item.unresolved ?? [],
            })),
          undefined,
          root?.cleanup,
        )
      : null;

  return (
    <div className="ds-field" style={{ gap: 18 }}>
      <div className="ds-grid">
        <label className="ds-field">
          <span className="ds-label">目标仓库</span>
          <Select
            aria-label="目标仓库"
            value={target.repo?.id}
            onChange={target.setRepoId}
            options={repos.map((item) => ({ value: item.id, label: item.full_name }))}
          />
        </label>

        <label className="ds-field">
          <span className="ds-label">测试目录</span>
          <Select
            aria-label="测试目录"
            value={root ? rootKeyOf(root) : undefined}
            disabled={target.roots.length === 0}
            onChange={(key: string) => {
              const next = target.roots.find((item) => rootKeyOf(item) === key);
              if (next) target.selectRoot(next);
            }}
            options={target.roots.map((item) => ({
              value: rootKeyOf(item),
              label: `${item.root}（${TEST_TYPE_LABEL[item.framework as keyof typeof TEST_TYPE_LABEL]}）`,
            }))}
          />
          {target.roots.length > 1 ? (
            <span className="ds-hint">该仓库共有 {target.roots.length} 个测试目录</span>
          ) : null}
        </label>

        <label className="ds-field">
          <span className="ds-label">知识版本</span>
          <Select
            aria-label="知识版本"
            value={target.commitSha || undefined}
            loading={target.loadingSyncs}
            disabled={target.loadingSyncs || target.syncs.length === 0}
            placeholder={target.loadingSyncs ? '加载中…' : '没有可用版本'}
            onChange={target.setCommitSha}
            options={target.syncs.map((item, index) => ({
              value: item.commit_sha,
              label: formatSnapshotLabel(item, index === 0),
            }))}
          />
        </label>
      </div>

      <div className="ds-field">
        <div className="ds-label">
          <label htmlFor="design-target-path">目标文件路径</label>
          {target.pathIsCustom ? (
            <button type="button" className="ds-text-button" onClick={target.resetPath}>
              恢复推荐路径
            </button>
          ) : null}
        </div>
        <Input
          id="design-target-path"
          aria-describedby="design-target-path-note"
          aria-invalid={Boolean(target.pathError || target.pathExists)}
          className="font-mono"
          value={target.path}
          status={target.pathError ? 'error' : undefined}
          onChange={(event) => target.setPath(event.target.value)}
        />
        {target.pathError ? (
          <p id="design-target-path-note" className="ds-error">{target.pathError}</p>
        ) : target.pathExists ? (
          <p id="design-target-path-note" className="ds-warn">
            该文件已存在。生成的测试只能写入新文件，请换一个文件名。
          </p>
        ) : (
          <p id="design-target-path-note" className="ds-hint">
            生成的测试会写入这个新文件，不会修改已有文件。
          </p>
        )}
      </div>

      {root ? (
        <div className="ds-field">
          <span className="ds-label">清理策略</span>
          <p className="ds-hint">
            {translateTerm(CLEANUP_STRATEGY_TERMS, root.cleanup, '未指定清理方式')}
            {cleanupHint ? `：${cleanupHint}` : ''}{' '}
            <button type="button" className="ds-text-button" onClick={() => navigate(repoSyncsPath(null))}>
              在项目设置中修改
            </button>
          </p>
        </div>
      ) : null}

      {capability ? (
        <div className="ds-field" data-testid="playwright-capability-preview">
          <span className="ds-label">可复用的页面封装</span>
          <p className="ds-hint">
            页面对象 {capability.pages.length} 个 · 组件 {capability.components.length} 个 · 页面动作{' '}
            {capability.methods.length} 个 · 测试夹具 {capability.fixtures.length} 个
          </p>
          {capability.gaps.length > 0 ? (
            <ul className="ds-list">
              {capability.gaps.map((gap, index) => (
                <li key={`${gap.code}-${index}`} className="ds-list-item">
                  <div className="ds-list-main">
                    <div className="ds-list-title">{gap.title}</div>
                    <div className="ds-list-sub">{gap.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <TechDetails>
        <MetaList
          dense
          columns={2}
          items={[
            { label: '默认分支', value: target.repo?.default_branch, mono: true },
            { label: '同步工作流', value: target.repo?.workflow, mono: true },
            { label: '测试框架', value: framework, mono: true },
            { label: '文件命名规则', value: root?.discovery.join('、'), mono: true },
            { label: '允许的目录', value: root?.case_paths.join('、'), mono: true },
            { label: '清理策略代码', value: root?.cleanup, mono: true },
            { label: '知识版本提交', value: target.commitSha, mono: true },
            {
              label: '同步批次',
              value: target.sync
                ? `run #${target.sync.run_number} · ${target.sync.received}/${target.sync.total}`
                : null,
              mono: true,
            },
            { label: '解析问题', value: target.sync?.issues.join('、'), mono: true },
          ]}
        />
      </TechDetails>

      <div>
        <button
          type="button"
          className="ds-text-button"
          onClick={() => onManualModeChange(!manualMode)}
        >
          {manualMode ? '改用 AI 生成' : '跳过 AI，手工填写场景'}
        </button>
      </div>
    </div>
  );
}
