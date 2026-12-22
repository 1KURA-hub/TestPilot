import { App as AntdApp, ConfigProvider } from 'antd';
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
import { translateApiError, type ErrorMessages } from './api/requestErrors';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GitTestsPanel } from './components/GitTestsPanel';
import { KNOWLEDGE_ERRORS } from './components/knowledge/knowledgeUtils';
import { GitRegressionPanel } from './components/regression/GitRegressionPanel';
import { PreferencesProvider } from './contexts/PreferencesContext';
import { SessionProvider, useSession } from './contexts/SessionContext';
import { ThemeProvider, useThemeMode } from './contexts/ThemeContext';
import { PageHeader } from './components/ui';
import { UiKitPreview } from './components/ui/UiKitPreview';
import {
  CASES_PATH,
  DESIGN_PATH,
  KNOWLEDGE_PATH,
  REGRESSION_PATH,
  TASKS_PATH,
} from './config/routes';
import { AppLayout } from './layouts/AppLayout';
import { BuildGroupDetailPage } from './pages/BuildGroupDetailPage';
import { BuildGroupsPage } from './pages/BuildGroupsPage';
import { GenerationDetailPage } from './pages/GenerationDetailPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { ReportPage } from './pages/ReportPage';
import { ScenariosPage } from './pages/ScenariosPage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { getAitpTheme } from './theme/themes';

const RATE_LIMIT_ERRORS: ErrorMessages = [
  [/Request rate exceeded|Please retry later|限流/i, '短时间内的操作太多，请稍等片刻再试。'],
  ...KNOWLEDGE_ERRORS,
];

/** AI 额度到第二天才恢复，等待时间较长时不按秒显示 */
function describeWait(seconds: number): string {
  if (seconds <= 0) return '现在可以重试。';
  if (seconds < 60) return `${seconds} 秒后可以重试。`;
  if (seconds < 3600) return `约 ${Math.ceil(seconds / 60)} 分钟后可以重试。`;
  return `约 ${Math.ceil(seconds / 3600)} 小时后可以重试。`;
}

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

  // 通知本身会被读屏播报，倒计时每秒变化，不再重复播报
  return (
    <p className="ds-hint tabular-nums" aria-live="off">
      {describeWait(left)}
    </p>
  );
}

function ApiNotifierBridge() {
  const { message, notification } = AntdApp.useApp();

  useEffect(() => {
    registerApiNotifier({
      error: (content) => {
        // 断网时多个请求会同时失败，相同的原因只显示一条
        void message.error({ key: content, content });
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
          // AI 额度用完时同样返回 429
          message: /cache_only|AI quota/i.test(info.message ?? '') ? 'AI 额度已用完' : '请求过于频繁',
          description: (
            <div className="ds-field">
              <p className="ds-hint">
                {translateApiError(
                  info.message,
                  '暂时不能继续操作，请稍后再试。',
                  RATE_LIMIT_ERRORS,
                  429,
                )}
              </p>
              {info.retryAfterSeconds !== null ? (
                <RateLimitCountdown seconds={info.retryAfterSeconds} />
              ) : null}
              {info.requestId ? (
                <span
                  className="font-mono"
                  style={{ color: 'var(--text-muted)', fontSize: 12, overflowWrap: 'anywhere' }}
                >
                  请求编号 {info.requestId}
                </span>
              ) : null}
            </div>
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
  const { loading, isReadOnly, projectEpoch } = useSession();
  const [params] = useSearchParams();
  if (loading) return null;
  if (page === 'home') {
    return <WorkbenchPage key={projectEpoch} />;
  }
  if (page === 'cases') {
    return (
      <>
        <PageHeader
          title="测试用例"
          description={
            isReadOnly
              ? '查看仓库中的测试用例、源码位置和依赖关系。'
              : '查看仓库中的测试用例，勾选后提交 CI 执行。'
          }
          helpTip="用例来自仓库代码，由仓库 CI 同步，平台不直接执行。CI 上传过收集清单的用例才能执行。提交时每个测试目录生成一个任务；参数化用例会执行全部实例；历史版本只能查看，不能执行。"
        />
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
                  <Route path={KNOWLEDGE_PATH} element={<KnowledgePage />} />
                  <Route path={CASES_PATH} element={<ProjectPage page="cases" />} />
                  <Route path={DESIGN_PATH} element={<ScenariosPage />} />
                  <Route path={`${DESIGN_PATH}/:id`} element={<ScenariosPage />} />
                  <Route path="/generations/:id" element={<GenerationDetailPage />} />
                  <Route path={REGRESSION_PATH} element={<ProjectPage page="regression" />} />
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
