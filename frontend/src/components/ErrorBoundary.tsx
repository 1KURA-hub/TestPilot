import { BugOutlined, HomeOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Collapse, Space, Typography } from 'antd';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { HOME_PATH } from '../config/routes';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep console error for debugging without leaking to end users directly
    console.error('[AITP ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    window.location.assign(HOME_PATH);
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message = this.state.error?.message || '页面渲染遇到未预期的异常。';
    const stack = this.state.error?.stack;

    return (
      <div className="aitp-error-boundary">
        <div className="aitp-error-boundary-card">
          <div className="aitp-error-boundary-icon">
            <BugOutlined />
          </div>
          <Typography.Title
            level={4}
            style={{ margin: '14px 0 8px', color: 'var(--text-primary)' }}
          >
            页面暂时出了点问题
          </Typography.Title>
          <Typography.Paragraph
            style={{
              margin: '0 auto 18px',
              maxWidth: 460,
              color: 'var(--text-secondary)',
              fontSize: 13.5,
              lineHeight: 1.65,
            }}
          >
            应用捕获到运行时错误，已自动阻止白屏扩散。你可以刷新当前页面或返回平台总览继续体验。
          </Typography.Paragraph>

          <Space size={10} wrap style={{ justifyContent: 'center' }}>
            <Button type="primary" icon={<ReloadOutlined />} onClick={this.handleReload}>
              重新加载页面
            </Button>
            <Button icon={<HomeOutlined />} onClick={this.handleGoHome}>
              返回平台总览
            </Button>
          </Space>

          <div style={{ marginTop: 20, textAlign: 'left' }}>
            <Collapse
              size="small"
              items={[
                {
                  key: 'details',
                  label: (
                    <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      查看错误摘要
                    </span>
                  ),
                  children: (
                    <div>
                      <div
                        className="font-mono"
                        style={{
                          fontSize: 12,
                          color: 'var(--fail-fg)',
                          wordBreak: 'break-word',
                        }}
                      >
                        {message}
                      </div>
                      {stack ? (
                        <pre className="aitp-code-block" style={{ maxHeight: 180 }}>
                          {stack}
                        </pre>
                      ) : null}
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </div>
      </div>
    );
  }
}
