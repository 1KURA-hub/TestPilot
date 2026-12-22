import { PrivateAttachmentItem } from '../buildGroups/PrivateAttachmentItem';

/** CI 上传的附件。分享页的接口不返回附件，不会渲染到这里。 */
export function ReportAttachments({
  runId,
  files,
  title,
}: {
  runId: number;
  files: ReadonlyArray<readonly [artifactId: string, path: string]>;
  title: string;
}) {
  return (
    <section className="ds-field" data-testid="report-attachments">
      <div className="ds-between rp-section-head">
        <h2 className="ds-heading">{title}</h2>
        <span className="ds-hint">
          {files.length} 个文件，已去除敏感信息，不会出现在公开分享链接中。
        </span>
      </div>
      <div>
        {files.map(([artifactId, path]) => (
          <PrivateAttachmentItem
            key={artifactId}
            runId={runId}
            artifactId={artifactId}
            fileName={path}
          />
        ))}
      </div>
    </section>
  );
}
