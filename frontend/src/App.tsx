import { GitTestsPanel } from './components/GitTestsPanel';
import { GitRegressionPanel } from './components/regression/GitRegressionPanel';

import { App as AntdApp, ConfigProvider, Space } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { registerApiNotifier, type RateLimitInfo } from './api/notifier';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PreferencesProvider } from './contexts/PreferencesContext';
import { SessionProvider, useSession } from './contexts/SessionContext';
import { ThemeProvider, useThemeMode } from './contexts/ThemeContext';
import { PageHeader } from './components/ui';
import { UiKitPreview } from './components/ui/UiKitPreview';
import { DESIGN_PATH, TASKS_PATH } from './config/routes';
import { AppLayout } from './layouts/AppLayout';
import { BuildGroupDetailPage } from './pages/BuildGroupDetailPage';
import { BuildGroupsPage } from './pages/BuildGroupsPage';
import { GenerationDetailPage } from './pages/GenerationDetailPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { ReportPage } from './pages/ReportPage';
import { ScenariosPage } from './pages/ScenariosPage';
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

/** 旧路由重定向到新路由，保留 ID、查询参数与锚点，已发出的链接不失效。 */
function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  const { id } = useParams<{ id?: string }>();
  const pathname = id === undefined ? to : `${to}/${encodeURIComponent(id)}`;
  return <Navigate to={{ pathname, search, hash }} replace />;
}

function ProjectPage({ page }: { page: 'home' | 'cases' | 'regression' }) {
  const { loading, projectEpoch } = useSession();
  const [params] = useSearchParams();
  if (loading) return null;
  if (page === 'home') {
    return <BuildGroupsPage title="工作台" description="最近的测试任务与执行结果。" />;
  }
  if (page === 'cases') {
    return (
      <>
        <PageHeader title="测试用例" description="查看仓库中的测试用例，勾选后提交 CI 执行。" />
        <GitTestsPanel key={projectEpoch} />
      </>
    );
  }
  const repo = Number(params.get('repoId'));
  return (
    <>
      <PageHeader
        title="智能回归"
        description="分析代码变更，推荐本次需要执行的测试用例。"
        helpTip="平台根据代码变更和依赖关系推荐用例，不直接执行仓库代码。提交后由仓库的 CI 领取执行，并把结果传回这里。"
      />
      <GitRegressionPanel
        key={projectEpoch}
        initialRepoId={Number.isSafeInteger(repo) && repo > 0 ? repo : null}
      />
    </>
  );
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
                  <Route path="/knowledge" element={<KnowledgePage />} />
                  <Route path="/cases" element={<ProjectPage page="cases" />} />
                  <Route path={DESIGN_PATH} element={<ScenariosPage />} />
                  <Route path={`${DESIGN_PATH}/:id`} element={<ScenariosPage />} />
                  <Route path="/generations/:id" element={<GenerationDetailPage />} />
                  <Route path="/regression" element={<ProjectPage page="regression" />} />
                  <Route path="/settings" element={<ProjectSettingsPage />} />
                  <Route path={TASKS_PATH} element={<BuildGroupsPage />} />
                  <Route path={`${TASKS_PATH}/:id`} element={<BuildGroupDetailPage />} />
                  <Route path="/runs/:id/report" element={<ReportPage />} />
                  <Route path="/scenarios" element={<LegacyRedirect to={DESIGN_PATH} />} />
                  <Route path="/scenarios/:id" element={<LegacyRedirect to={DESIGN_PATH} />} />
                  <Route path="/build-groups" element={<LegacyRedirect to={TASKS_PATH} />} />
                  <Route path="/build-groups/:id" element={<LegacyRedirect to={TASKS_PATH} />} />
                  <Route path="/runs" element={<Navigate to={TASKS_PATH} replace />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
                <Route path="/r/:token" element={<ReportPage readonly />} />
                {import.meta.env.DEV ? (
                  <Route path="/__ui-kit" element={<UiKitPreview />} />
                ) : null}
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
      <PreferencesProvider>
        <ThemedApp />
      </PreferencesProvider>
    </ThemeProvider>
  );
}
