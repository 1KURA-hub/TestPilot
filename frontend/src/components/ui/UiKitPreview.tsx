import { Button, Switch } from 'antd';
import { usePreferences } from '../../contexts/PreferencesContext';
import { useThemeMode } from '../../contexts/ThemeContext';
import {
  CLEANUP_STRATEGY_TERMS,
  EXPANSION_REASON_TERMS,
  PROVENANCE_TERMS,
  formatTechTerm,
  translateTerm,
} from '../../i18n/terms';
import {
  ConclusionBanner,
  EmptyState,
  MetaList,
  PageHeader,
  StatusBadge,
  TechDetails,
  type StatusKind,
} from './index';

const ALL_STATUSES: StatusKind[] = [
  'passed',
  'failed',
  'running',
  'pending_review',
  'healed',
  'skipped',
  'flaky_passed',
  'neutral',
];

export function UiKitPreview() {
  const { mode, isDark, toggleTheme } = useThemeMode();
  const { showTechDetails, setShowTechDetails } = usePreferences();

  return (
    <main className="ui-preview-page" data-testid="ui-kit-preview">
      <PageHeader
        title="基础组件预览"
        description="UX-0 组件规范演示页（仅开发环境可见），用于核对双主题一致性、信息层级与键盘焦点。"
        helpTip="该页面通过 import.meta.env.DEV 挂载，生产构建会自动剔除。"
        secondaryActions={
          <Button onClick={toggleTheme}>
            {isDark ? '切换浅色主题' : '切换深色主题'}
          </Button>
        }
        primaryAction={<Button type="primary">主操作按钮</Button>}
      />

      <section className="ui-preview-section">
        <h2 className="ui-preview-section-title">StatusBadge（状态点 + 文字）</h2>
        <div className="ui-preview-card">
          <div className="ui-preview-row">
            {ALL_STATUSES.map((status) => (
              <StatusBadge key={status} status={status} />
            ))}
          </div>
          <div className="ui-preview-row" style={{ marginTop: 12 }}>
            {ALL_STATUSES.map((status) => (
              <StatusBadge key={`${status}-compact`} status={status} compact />
            ))}
          </div>
        </div>
      </section>

      <section className="ui-preview-section">
        <h2 className="ui-preview-section-title">ConclusionBanner（结论前置）</h2>
        <ConclusionBanner
          tone="positive"
          headline="本次建议执行 12 条测试用例"
          reason="共 39 条用例，按变更范围缩小后预计减少 69% 的执行量。"
          metrics={[
            { label: '变更文件', value: 5 },
            { label: '受影响用例', value: 12 },
            { label: '建议补测', value: 2 },
          ]}
          primaryAction={<Button type="primary">提交回归任务</Button>}
          secondaryAction={<Button>重新分析</Button>}
          detailContent={<span>示例说明：实际页面由真实接口返回的变更与依赖数据驱动。</span>}
        />
        <ConclusionBanner
          tone="warning"
          headline="本次建议执行全部 39 条用例"
          reason="暂时无法准确判断代码变更范围，为避免漏测建议执行全量。"
          metrics={[
            { label: '变更文件', value: '—', hint: '缺少变更记录' },
            { label: '待执行用例', value: 39 },
            { label: '建议补测', value: '—', hint: '无法判断' },
          ]}
          primaryAction={<Button type="primary">提交回归任务</Button>}
          secondaryAction={<Button>选择对比版本</Button>}
          defaultDetailOpen
          detailContent={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>{translateTerm(EXPANSION_REASON_TERMS, 'missing_baseline')}</li>
              <li>{translateTerm(EXPANSION_REASON_TERMS, 'missing_diff')}</li>
              <li>{translateTerm(EXPANSION_REASON_TERMS, 'dynamic_dependency')}</li>
            </ul>
          }
        />
      </section>

      <section className="ui-preview-section">
        <h2 className="ui-preview-section-title">MetaList 与 TechDetails（联动偏好）</h2>
        <div className="ui-preview-card">
          <div className="ui-preview-row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              当前主题：{mode === 'dark' ? 'Dark' : 'Light'}
            </span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' }}>
              <span>默认显示技术细节</span>
              <Switch checked={showTechDetails} onChange={setShowTechDetails} size="small" />
            </label>
          </div>
          <MetaList
            columns={3}
            items={[
              { label: '耗时', value: '2.03 秒', mono: true },
              { label: '测试类型', value: 'UI 自动化' },
              { label: '执行环境', value: 'Chromium' },
              { label: '清理策略', value: translateTerm(CLEANUP_STRATEGY_TERMS, 'disposable') },
              { label: '证据来源', value: translateTerm(PROVENANCE_TERMS, 'static') },
              { label: '隐藏空项', value: '' },
            ]}
          />
          <div style={{ marginTop: 14 }}>
            <TechDetails summary="Commit / 枚举原值">
              <MetaList
                dense
                columns={2}
                items={[
                  { label: '扩大原因', value: formatTechTerm(EXPANSION_REASON_TERMS, 'missing_baseline'), mono: true },
                  { label: '清理策略', value: formatTechTerm(CLEANUP_STRATEGY_TERMS, 'disposable'), mono: true },
                  { label: '证据来源', value: formatTechTerm(PROVENANCE_TERMS, 'static'), mono: true },
                  { label: 'Commit SHA', value: '3d7b94c12f8a', mono: true },
                ]}
              />
            </TechDetails>
          </div>
        </div>
      </section>

      <section className="ui-preview-section">
        <h2 className="ui-preview-section-title">EmptyState（正常态 vs 只读态）</h2>
        <div className="ui-preview-grid-2">
          <EmptyState
            title="暂无符合条件的测试用例"
            reason="可以放宽筛选条件，或使用 AI 用例设计补充新场景。"
            action={<Button type="primary">AI 用例设计</Button>}
            compact
          />
          <EmptyState
            title="暂无符合条件的测试用例"
            reason="当前项目尚未录入该分类下的测试资料。"
            readOnly
            compact
          />
        </div>
      </section>
    </main>
  );
}
