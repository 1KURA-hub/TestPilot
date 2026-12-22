import { ExportOutlined } from '@ant-design/icons';
import { Button, Image } from 'antd';
import { PrivateAttachmentItem } from '../buildGroups/PrivateAttachmentItem';
import { TechDetails } from '../ui';
import {
  collectSceneAttachments,
  describeFailure,
  getExternalMeta,
  parseExpectation,
  type ResultDetail,
} from './resultDetailUtils';

export function FailureReasonSection({
  detail,
  title = '失败原因',
}: {
  detail: ResultDetail;
  title?: string;
}) {
  const reason = describeFailure(detail);
  const expectation = parseExpectation(detail);
  return (
    <>
      <section className="rd-section" data-testid="result-failure-reason">
        <h4 className="rd-section-title">{title}</h4>
        <div className="rd-reason">
          <p className="rd-reason-title">{reason.title}</p>
          {reason.description ? <p className="rd-reason-desc">{reason.description}</p> : null}
          {reason.triageLabel ? (
            <p className="rd-reason-desc">初步判断：{reason.triageLabel}</p>
          ) : null}
          {reason.excerpt ? <pre className="rd-code">{reason.excerpt}</pre> : null}
        </div>
      </section>
      {expectation ? (
        <section className="rd-section" data-testid="result-expectation">
          <h4 className="rd-section-title">
            预期与实际
            {detail.failed_step !== null ? `（第 ${detail.failed_step} 步）` : ''}
          </h4>
          <dl className="rd-compare">
            <dt>检查内容</dt>
            <dd>{expectation.subject}</dd>
            <dt>预期</dt>
            <dd className="rd-code">{expectation.expected}</dd>
            {expectation.actual ? (
              <>
                <dt>实际</dt>
                <dd className="rd-code">{expectation.actual}</dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}
    </>
  );
}

/** 失败现场：只列出平台真实保存的截图、快照与附件，没有则整块不渲染。 */
export function FailureSceneSection({
  detail,
  runId,
  ciFiles,
}: {
  detail: ResultDetail;
  runId: number;
  ciFiles?: Record<string, string>;
}) {
  const { screenshot, dom_snapshot: domSnapshot } = detail.artifacts;
  const meta = getExternalMeta(detail);
  const attemptCount = meta?.attempts?.length ?? 0;
  const { items: attachments, hasEarlier, ambiguous } = collectSceneAttachments(meta, ciFiles);
  if (!screenshot && !domSnapshot && attachments.length === 0 && ambiguous.length === 0) {
    return null;
  }
  return (
    <section className="rd-section" data-testid="result-failure-scene">
      <h4 className="rd-section-title">失败现场</h4>
      {screenshot ? (
        <div className="aitp-artifact-preview" style={{ alignSelf: 'flex-start' }}>
          <Image
            src={screenshot}
            alt={`${detail.title} 失败截图`}
            style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 6 }}
            preview={{ mask: '点击放大查看截图' }}
          />
        </div>
      ) : null}
      {screenshot || domSnapshot ? (
        <div className="rd-row">
          {screenshot ? (
            <Button
              size="small"
              icon={<ExportOutlined />}
              href={screenshot}
              target="_blank"
              rel="noreferrer"
            >
              查看截图原图
            </Button>
          ) : null}
          {domSnapshot ? (
            <Button
              size="small"
              icon={<ExportOutlined />}
              href={domSnapshot}
              target="_blank"
              rel="noreferrer"
            >
              查看 DOM 快照
            </Button>
          ) : null}
        </div>
      ) : null}
      {attachments.map((item) => (
        <div key={item.artifactId} className="rd-scene-item">
          {attemptCount > 1 ? <span className="rd-muted">第 {item.attempt} 次执行</span> : null}
          <PrivateAttachmentItem
            runId={runId}
            artifactId={item.artifactId}
            fileName={item.fileName}
            compact
          />
        </div>
      ))}
      {hasEarlier ? (
        <p className="rd-note">每个附件只列出最近一次保存的文件，更早的见「执行详情」。</p>
      ) : null}
      {ambiguous.length > 0 ? (
        <p className="rd-note">
          无法确定以下附件是否属于该用例：{ambiguous.join('、')}
          。其他用例有同名文件，该用例的文件也可能因超出大小上限没有保存，请在测试报告的「私有附件」中按路径核对。
        </p>
      ) : null}
    </section>
  );
}

/** 错误堆栈与完整日志，默认收起。 */
export function FailureLogs({ detail }: { detail: ResultDetail }) {
  const { fullLog } = describeFailure(detail);
  return (
    <>
      {detail.stack ? (
        <TechDetails key={`stack-${detail.id}`} title="错误堆栈" defaultOpen={false}>
          <pre className="aitp-code-block" style={{ margin: 0 }}>
            {detail.stack}
          </pre>
        </TechDetails>
      ) : null}
      {fullLog ? (
        <TechDetails key={`log-${detail.id}`} title="完整日志" defaultOpen={false}>
          <pre className="aitp-code-block" style={{ margin: 0 }}>
            {fullLog}
          </pre>
        </TechDetails>
      ) : null}
    </>
  );
}
