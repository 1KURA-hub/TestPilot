import {
  ERROR_TYPE_TERMS,
  CASE_CATEGORY_TERMS,
  RESULT_STATUS_TERMS,
  TRIAGE_CATEGORY_TERMS,
  formatTechTerm,
} from '../../i18n/terms';
import { FORMAT_META, getFailurePhaseMeta } from '../buildGroups/buildGroupUtils';
import { MetaList, TechDetails, type MetaItem } from '../ui';
import { canOpenSymbol } from './SourceActions';
import { getExternalMeta, type ResultDetail } from './resultDetailUtils';

/**
 * L3「技术信息」：内部编号与原始枚举。
 * 通过 / 跳过的结果不包含失败诊断字段（外部 CI 的通过结果也会带 fingerprint，不展示）。
 */
export function ResultTechDetails({
  detail,
  diagnostics,
}: {
  detail: ResultDetail;
  diagnostics: boolean;
}) {
  const meta = getExternalMeta(detail);
  const isExternal = detail.case_id === null;
  const gitTest = meta?.git_test ?? null;
  const formatLabel =
    meta?.format === 'allure' || meta?.format === 'playwright-json'
      ? FORMAT_META[meta.format].label
      : meta?.format;
  const phase = getFailurePhaseMeta(meta?.failure_phase);
  const file = meta?.file ?? null;

  const items: MetaItem[] = [
    { label: '结果 ID', value: `#${detail.id}`, mono: true },
    {
      label: '用例 ID / 版本',
      value: isExternal
        ? null
        : `#${detail.case_id}${detail.case_version !== null ? ` · v${detail.case_version}` : ''}`,
      mono: true,
    },
    {
      label: '用例关联',
      value: isExternal
        ? canOpenSymbol(gitTest)
          ? '已定位到 Git 测试用例'
          : '未映射到 Git 用例'
        : null,
    },
    { label: '原始状态', value: formatTechTerm(RESULT_STATUS_TERMS, detail.status), mono: true },
    {
      label: '用例分类',
      value: detail.category ? formatTechTerm(CASE_CATEGORY_TERMS, detail.category) : null,
      mono: true,
    },
    { label: 'test_id', value: gitTest?.test_id, mono: true },
    { label: 'sid', value: gitTest?.sid, mono: true },
    { label: 'test_key', value: detail.test_key, mono: true },
    { label: '结果格式', value: formatLabel },
    { label: '测试目录', value: meta?.root, mono: true },
    { label: '完整限定名（full_name）', value: meta?.full_name, mono: true },
    {
      label: '源码位置',
      value: file ? `${file}${meta?.line !== undefined ? `:${meta.line}` : ''}` : null,
      mono: true,
    },
    {
      label: 'Project / 期望',
      value:
        meta?.project || meta?.expected
          ? `${meta.project || '未命名'} / ${meta.expected || '未提供'}`
          : null,
      mono: true,
    },
    {
      label: '执行记录',
      value:
        meta?.attempts && meta.attempts.length > 0
          ? meta.attempts
              .map(
                (attempt, index) =>
                  `Attempt #${index + 1}: ${attempt.status ?? 'unknown'}${
                    attempt.duration !== undefined ? ` (${attempt.duration} ms)` : ''
                  }`,
              )
              .join('；')
          : null,
      mono: true,
    },
    { label: '隔离状态', value: detail.quarantined ? '已隔离（quarantined）' : null, mono: true },
  ];

  if (diagnostics) {
    items.push(
      {
        label: '错误类型',
        value: detail.error_type ? formatTechTerm(ERROR_TYPE_TERMS, detail.error_type) : null,
        mono: true,
      },
      { label: '失败阶段', value: phase ? `${phase.label}（${meta?.failure_phase}）` : null },
      {
        label: '失败分诊',
        value: detail.triage
          ? `${formatTechTerm(TRIAGE_CATEGORY_TERMS, detail.triage.category)} · repairable = ${detail.triage.repairable}`
          : null,
        mono: true,
      },
      { label: '失败指纹', value: detail.fingerprint, mono: true },
      { label: '失败聚类', value: detail.cluster_id, mono: true },
      { label: '失败步骤', value: detail.failed_step, mono: true },
    );
  }

  return (
    <TechDetails key={detail.id}>
      <MetaList dense columns={2} items={items} />
      {isExternal ? (
        <p className="rd-muted" style={{ margin: '12px 0 0' }}>
          该结果由 CI 流水线上报，不关联平台用例，不能在平台内编辑或回写。
        </p>
      ) : null}
    </TechDetails>
  );
}
