import type { ReactNode } from 'react';

interface PageShellProps {
  title: string;
  milestone?: string;
  description?: string;
  extra?: ReactNode;
  children: ReactNode;
}

export function PageShell({
  title,
  description,
  extra,
  children,
}: PageShellProps) {
  return (
    <>
      <div className="intro">
        <div>
          <div className="row wrap">
            <h1>{title}</h1>
          </div>
          {description ? <div className="lead row wrap">{description}</div> : null}
        </div>
        {extra ? <div className="group">{extra}</div> : null}
      </div>
      {children}
    </>
  );
}
