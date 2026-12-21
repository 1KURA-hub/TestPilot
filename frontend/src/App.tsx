import { GitTestsPanel } from './components/GitTestsPanel';
import { GitRegressionPanel } from './components/regression/GitRegressionPanel';

import { App as AntdApp, ConfigProvider, Space } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, Navigate, useSearchParams } from 'react-router-dom';
import { registerApiNotifier, type RateLimitInfo } from './api/notifier';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SessionProvider, useSession } from './contexts/SessionContext';
import { ThemeProvider, useThemeMode } from './contexts/ThemeContext';
import { AppLayout } from './layouts/AppLayout';
import { BuildGroupDetailPage } from './pages/BuildGroupDetailPage';
import { BuildGroupsPage } from './pages/BuildGroupsPage';
import { CasesPage } from './pages/CasesPage';
import { GenerationDetailPage } from './pages/GenerationDetailPage';
import { HomePage } from './pages/HomePage';
import { KnowledgePage } from './pages/KnowledgePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { RegressionPage } from './pages/RegressionPage';
import { ReportPage } from './pages/ReportPage';
import { RunsPage } from './pages/RunsPage';
import { ScenariosPage } from './pages/ScenariosPage';
import { TargetPage } from './pages/TargetPage';
import { getAitpTheme } from './theme/themes';

function RateLimitCountdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);

  useEffect(() => {
    setLeft(seconds);
    if (seconds <= 0) return undefined;
    const timer = window.setInterval(() => {
      setLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [seconds]);

  return left > 0 ? (
    <span className="pill-heal font-mono tabular-nums">{left}s 后可重试</span>
  ) : (
    <span className="pill-pass">现在可以重试</span>
  );
}

function ApiNotifierBridge() {
  const { message, notification } = AntdApp.useApp();

  useEffect(() => {
    registerApiNotifier({
      error: (content) => {
        void message.error(content);
      },
      warning: (content) => {
        void message.warning(content);
      },
      rateLimit: (info: RateLimitInfo) => {
        const displaySecs =
          info.retryAfterSeconds !== null && info.retryAfterSeconds > 0
            ? info.retryAfterSeconds
            : 0;
        notification.warning({
          key: 'aitp-rate-limit',
          placement: 'topRight',
          duration: Math.max(6, Math.min(displaySecs + 2, 20)),
          message: '触发限流保护（HTTP 429）',
          description: (
            <Space direction="vertical" size={6} style={{ width: '100%' }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                {info.message}
              </div>
              <Space size={[6, 6]} wrap>
                {info.retryAfterSeconds !== null ? (
                  <RateLimitCountdown seconds={info.retryAfterSeconds} />
                ) : null}
                {info.remaining !== null ? (
                  <span className="pill-info font-mono tabular-nums">
                    剩余配额：{info.remaining}
                  </span>
                ) : null}
                {info.requestId ? (
                  <span className="pill-info font-mono" style={{ fontSize: 11 }}>
                    ID: {info.requestId.slice(0, 12)}
                  </span>
                ) : null}
              </Space>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                提示：命中缓存的演示请求不消耗每日 AI 调用配额。
              </div>
            </Space>
          ),
        });
      },
    });
    return () => {
      registerApiNotifier(null);
    };
  }, [message, notification]);

  return null;
}

function ProjectPage({ page }: { page: 'home' | 'cases' | 'regression' | 'runs' | 'target' }) {
  const { session, loading, projectEpoch } = useSession();
  const [params] = useSearchParams();
  if (loading) return null;
  if (page === 'home') return session && !session.user.is_guest ? <BuildGroupsPage /> : <HomePage />;
  if (!session || session.user.is_guest) {
    switch (page) {
      case 'target': return <TargetPage />;
      case 'cases': return <CasesPage />;
      case 'regression': return <RegressionPage />;
      case 'runs': return <RunsPage />;
    }
  }
  if (page === 'target') return <Navigate to="/cases" replace />;
  if (page === 'cases') return <GitTestsPanel key={projectEpoch} />;
  const repo = Number(params.get('repoId'));
  return <GitRegressionPanel key={projectEpoch} initialRepoId={Number.isSafeInteger(repo) && repo > 0 ? repo : null} />;
}

function ThemedApp() {
  const { mode, tone } = useThemeMode();

  return (
    <ConfigProvider locale={zhCN} theme={getAitpTheme(mode, tone)}>
      <AntdApp>
        <ApiNotifierBridge />
        <ErrorBoundary>
          <SessionProvider>
            <BrowserRouter>
              <Routes>
                <Route element={<AppLayout />}>
                  <Route path="/" element={<ProjectPage page="home" />} />
                  <Route path="/aitp" element={<ProjectPage page="home" />} />
                  <Route path="/target" element={<ProjectPage page="target" />} />
                  <Route path="/knowledge" element={<KnowledgePage />} />
                  <Route path="/cases" element={<ProjectPage page="cases" />} />
                  <Route path="/scenarios" element={<ScenariosPage />} />
                  <Route path="/scenarios/:id" element={<ScenariosPage />} />
                  <Route path="/generations/:id" element={<GenerationDetailPage />} />
                  <Route path="/regression" element={<ProjectPage page="regression" />} />
                  <Route path="/settings" element={<ProjectSettingsPage />} />
                  <Route path="/runs" element={<ProjectPage page="runs" />} />
                  <Route path="/build-groups" element={<BuildGroupsPage />} />
                  <Route path="/build-groups/:id" element={<BuildGroupDetailPage />} />
                  <Route path="/runs/:id/report" element={<ReportPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
                <Route path="/r/:token" element={<ReportPage readonly />} />
              </Routes>
            </BrowserRouter>
          </SessionProvider>
        </ErrorBoundary>
      </AntdApp>
    </ConfigProvider>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ThemedApp />
    </ThemeProvider>
  );
}
