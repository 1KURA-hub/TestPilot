import type { JobResult } from '../buildGroups/buildGroupUtils';
import { formatDuration } from '../resultDetail/resultDetailUtils';
import { MetaList, TechDetails, type MetaItem } from '../ui';
import { describeFaults, formatRate, type RunReport } from './reportUtils';

/** 接口在没有版本信息时返回的占位值 */
const NO_SPEC_VERSION: ReadonlySet<string> = new Set(['external', '—']);

/** L3：版本、退出码、耗时分布与 AI 用量 */
export function ReportTechDetails({ report, job }: { report: RunReport; job: JobResult | null }) {
  const { run, ci, overview, ai_usage: usage } = report;
  const { spec_version: specVersion, faults, environment } = run.env_snapshot;
  const called = usage.calls > 0;
  const items: MetaItem[] = [
    { label: '提交 SHA', value: ci?.commit_sha, mono: true },
    { label: '构建记录 ID', value: ci ? `#${ci.build_id}` : null, mono: true },
    { label: '进程退出码', value: job?.exit_code, mono: true },
    {
      label: '接口定义版本',
      value: NO_SPEC_VERSION.has(specVersion) ? null : specVersion,
      mono: true,
    },
    { label: '测试环境', value: environment },
    { label: '模拟故障', value: describeFaults(faults).join('、') },
    {
      label: 'P95 用例耗时',
      value: overview.total > 0 ? formatDuration(overview.p95_case_ms) : null,
    },
    { label: 'AI 调用次数', value: usage.calls },
    {
      label: 'Token 用量',
      value: called ? `输入 ${usage.prompt_tokens} / 输出 ${usage.completion_tokens}` : null,
      mono: true,
    },
    { label: '缓存命中率', value: called ? formatRate(usage.cache_hit_rate) : null },
  ];
  return (
    <div data-testid="report-tech">
      <TechDetails>
        <MetaList dense columns={3} items={items} />
      </TechDetails>
    </div>
  );
}
