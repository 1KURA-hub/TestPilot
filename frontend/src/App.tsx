import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { registerApiNotifier } from './api/notifier';
import { SessionProvider } from './contexts/SessionContext';
import { AppLayout } from './layouts/AppLayout';
import { CasesPage } from './pages/CasesPage';
import { HomePage } from './pages/HomePage';
import { KnowledgePage } from './pages/KnowledgePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RegressionPage } from './pages/RegressionPage';
import { ReportPage } from './pages/ReportPage';
import { RunsPage } from './pages/RunsPage';
import { TargetPage } from './pages/TargetPage';

function ApiNotifierBridge() {
  const { message } = AntdApp.useApp();

  useEffect(() => {
    registerApiNotifier({
      error: (content) => {
        void message.error(content);
      },
      warning: (content) => {
        void message.warning(content);
      },
    });
    return () => {
      registerApiNotifier(null);
    };
  }, [message]);

  return null;
}

export function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <AntdApp>
        <ApiNotifierBridge />
        <SessionProvider>
          <BrowserRouter>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/target" element={<TargetPage />} />
                <Route path="/knowledge" element={<KnowledgePage />} />
                <Route path="/cases" element={<CasesPage />} />
                <Route path="/regression" element={<RegressionPage />} />
                <Route path="/runs" element={<RunsPage />} />
                <Route path="/runs/:id/report" element={<ReportPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
              <Route path="/r/:token" element={<ReportPage readonly />} />
            </Routes>
          </BrowserRouter>
        </SessionProvider>
      </AntdApp>
    </ConfigProvider>
  );
}
