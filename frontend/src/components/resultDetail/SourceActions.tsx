import { Button } from 'antd';
import { StudioIcon } from '../StudioIcon';
import { safeGithubUrl } from '../SymbolDetailDrawer';
import type { ExternalGitTest } from './resultDetailUtils';

export function canOpenSymbol(
  gitTest: ExternalGitTest | null | undefined,
): gitTest is ExternalGitTest & { repository_id: number; sid: string } {
  return typeof gitTest?.repository_id === 'number' && typeof gitTest.sid === 'string';
}

export function SourceActions({
  gitTest,
  onOpenSymbol,
}: {
  gitTest: ExternalGitTest | null;
  onOpenSymbol: () => void;
}) {
  if (!canOpenSymbol(gitTest)) return null;
  const sourceUrl = safeGithubUrl(gitTest.source_url);
  return (
    <div className="rd-row">
      {sourceUrl ? (
        <a className="rd-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">
          查看源码
          <StudioIcon name="share" size={12} />
        </a>
      ) : null}
      <Button size="small" onClick={onOpenSymbol}>
        查看符号详情
      </Button>
    </div>
  );
}
