import { Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';

interface PageShellProps {
  title: string;
  milestone: string;
  description: string;
  extra?: ReactNode;
  children: ReactNode;
}

export function PageShell({
  title,
  milestone,
  description,
  extra,
  children,
}: PageShellProps) {
  return (
    <div style={{ maxWidth: 1320, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16,
          marginBottom: 20,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Space align="center" size={10}>
            <Typography.Title level={4} style={{ margin: 0 }}>
              {title}
            </Typography.Title>
            <Tag color="blue">{milestone}</Tag>
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ marginTop: 6, marginBottom: 0 }}
          >
            {description}
          </Typography.Paragraph>
        </div>
        {extra ? <div>{extra}</div> : null}
      </div>
      {children}
    </div>
  );
}
