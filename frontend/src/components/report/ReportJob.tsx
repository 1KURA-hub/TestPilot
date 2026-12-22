import {
  FORMAT_META,
  formatMatrixEntries,
  safeExternalHttpsUrl,
  type JobResult,
} from '../buildGroups/buildGroupUtils';
import { MetaList } from '../ui';

/** 报告所属的 CI Job，以及在 CI 中查看原始记录的入口 */
export function ReportJob({
  job,
  showOriginalReport,
}: {
  job: JobResult;
  /** 原始报告需要仓库权限，只读访客打不开 */
  showOriginalReport: boolean;
}) {
  const originalUrl = showOriginalReport ? safeExternalHttpsUrl(job.original_report_url) : null;
  const executionUrl = safeExternalHttpsUrl(job.execution_url);
  return (
    <div className="rp-job" data-testid="report-job">
      <MetaList
        dense
        columns={3}
        items={[
          { label: 'Job', value: job.job, mono: true },
          { label: '测试目录', value: job.root, mono: true },
          { label: '结果格式', value: FORMAT_META[job.format]?.label ?? job.format },
          { label: '运行矩阵', value: formatMatrixEntries(job.matrix).join('、'), mono: true },
          { label: '分片', value: job.shard > 1 ? `第 ${job.shard} 片` : null },
        ]}
      />
      {originalUrl || executionUrl ? (
        <div className="ds-row">
          {executionUrl ? (
            <a href={executionUrl} target="_blank" rel="noopener noreferrer">
              CI 执行记录
            </a>
          ) : null}
          {originalUrl ? (
            <a
              href={originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="需要有对应仓库的访问权限"
            >
              原始报告入口
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
