import { Alert } from 'antd';
import { describePublication, type Publication } from '../publicationUtils';

/** 发布状态说明。需要用户注意或处理时用提示框，其他进展用普通文字。 */
export function PublicationStatusNote({
  publication,
  readOnly,
}: {
  publication: Publication;
  readOnly: boolean;
}) {
  const { tone, title, reason, action } = describePublication(publication);
  const description = readOnly ? reason : `${reason}${action ?? ''}`;
  // info 只用于「等待用户去运行工作流」，访客不需要处理
  if (tone === 'hint' || (readOnly && tone === 'info')) {
    return (
      <div data-testid="publication-banner">
        <div className="ds-issue-title">{title}</div>
        <p className="ds-hint">{description}</p>
      </div>
    );
  }
  return (
    <Alert
      type={tone}
      showIcon
      data-testid="publication-banner"
      message={title}
      description={description}
    />
  );
}
