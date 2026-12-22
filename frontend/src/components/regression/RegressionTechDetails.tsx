import {
  CLEANUP_STRATEGY_TERMS,
  EXPANSION_REASON_TERMS,
  formatTechTerm,
} from '../../i18n/terms';
import { MetaList, TechDetails } from '../ui';
import type { GitImpact, RepositoryView } from './gitRegressionUtils';

export function RegressionTechDetails({
  impact,
  repo,
}: {
  impact: GitImpact;
  repo: RepositoryView | null;
}) {
  const cleanup = repo?.roots.find((item) => item.root === impact.root)?.cleanup;
  return (
    <TechDetails>
      <div className="ds-field" style={{ gap: 12 }}>
        <MetaList
          dense
          columns={2}
          items={[
            {
              label: '回归范围模式',
              value: impact.full ? '保守全量（full = true）' : '按变更选择（full = false）',
              mono: true,
            },
            {
              label: '扩大原因',
              value: impact.reasons
                .map((code) => formatTechTerm(EXPANSION_REASON_TERMS, code))
                .join('、'),
              mono: true,
            },
            { label: '对比版本 SHA', value: impact.baseline ?? '无', mono: true },
            { label: '目标版本 SHA', value: impact.commit_sha, mono: true },
            { label: '仓库', value: repo?.full_name, mono: true },
            { label: '测试目录', value: impact.root, mono: true },
            { label: '测试框架', value: impact.framework, mono: true },
            {
              label: '数据清理策略',
              value:
                cleanup === 'unknown'
                  ? '未指定（unknown），自动修复 PR 会被阻断'
                  : formatTechTerm(CLEANUP_STRATEGY_TERMS, cleanup),
              mono: true,
            },
          ]}
        />
        <p className="ds-hint">
          执行机制：平台根据同步版本之间的代码变更和反向依赖关系选出用例，不直接执行仓库代码。提交后只登记本次选定的用例，由仓库的受信
          CI 工作流使用 ci:sync 凭证领取，执行后回传原始结果。
        </p>
      </div>
    </TechDetails>
  );
}
