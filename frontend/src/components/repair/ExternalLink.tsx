import type { ReactNode } from 'react';
import { StudioIcon } from '../StudioIcon';

/** 在新标签页打开的外部链接，href 需要先经过校验 */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <StudioIcon name="share" size={12} />
    </a>
  );
}
