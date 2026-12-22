import { HelpTip, MetaList, type MetaItem } from '../../ui';
import {
  isPlaywrightDiff,
  isPytestDiffSummary,
  SELECTION_LABEL,
  type GenerationDetail,
  type GenerationEvidence,
} from '../generationUtils';
import { SymbolLink, type InspectSymbol } from './SymbolLink';

/** 新增测试代码的脱敏摘要；完整校验值在「生成任务技术信息」中 */
export function CodeSummary({
  detail,
  evidence,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  evidence: GenerationEvidence;
  onInspectSymbol?: InspectSymbol;
}) {
  const { diff } = evidence;
  const items: MetaItem[] = [
    { label: '目标文件', value: detail.request.target_path, mono: true },
    { label: '新增代码', value: `${evidence.added_lines} 行` },
  ];
  if (isPlaywrightDiff(diff)) {
    items.push(
      {
        label: '页面操作',
        value: <SymbolLink detail={detail} sid={diff.method} onInspect={onInspectSymbol} />,
      },
      { label: '清理跟踪', value: diff.tracked ? '已启用 (tracked)' : '只读，不需要清理 (read_only)' },
    );
  } else if (isPytestDiffSummary(diff)) {
    items.push(
      { label: '测试夹具', value: diff.fixture, mono: true },
      { label: '调用方法', value: diff.method, mono: true },
      { label: '参数名', value: diff.parameters.join('、') || '无', mono: true },
      { label: '预期状态码', value: `HTTP ${diff.expected_status}` },
      { label: '内容选择方式', value: SELECTION_LABEL[diff.selection] },
    );
  }
  return (
    <section className="gv-section" aria-label="新增代码摘要">
      <div className="gv-head">
        <h3>新增代码摘要</h3>
        <HelpTip label="查看代码摘要说明">平台不保存测试源码，这里只显示脱敏后的摘要。</HelpTip>
      </div>
      <MetaList dense items={items} />
      {diff ? null : <p className="ds-hint">CI 还没有上报代码摘要。</p>}
    </section>
  );
}
