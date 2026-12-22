import {
  ArrowLeftOutlined,
  MoonOutlined,
  SunOutlined,
} from '@ant-design/icons';
import { App as AntdApp, Skeleton, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { createApiClient, type ApiSchemas } from '../api/client';
import { readApiErrorMessage, translateApiError } from '../api/requestErrors';
import { LoginPrompt } from '../components/LoginPrompt';
import { ReportView } from '../components/ReportView';
import { ResultDetailDrawer } from '../components/ResultDetailDrawer';
import { pickResultHeals } from '../components/resultDetail/resultDetailUtils';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { ActionButton, EmptyState, PageHeader, StatusBadge } from '../components/ui';
import { useSession } from '../contexts/SessionContext';
import { HOME_PATH, TASKS_PATH } from '../config/routes';
import { useThemeMode } from '../contexts/ThemeContext';

type RunReport = ApiSchemas['RunReport'];
type Analysis = ApiSchemas['Analysis'];
type JobResult = ApiSchemas['JobResult'];

interface ReportPageProps {
  readonly?: boolean;
}

/** `invalid`：地址不正确；`empty`：项目还没有任何运行记录；数字为接口状态码，0 表示网络错误 */
type LoadError = number | 'invalid' | 'empty';

// 加载失败由页面说明原因，不弹出接口原文；限流（429）由全局提示统一处理
const privateReportClient = createApiClient({
  silentStatuses: [401, 403, 404, 500, 502, 503],
});
const publicReportClient = createApiClient({
  credentials: 'omit',
  silentStatuses: [401, 403, 404, 422, 500, 502, 503],
});

function describeLoadError(
  error: Exclude<LoadError, 'empty'>,
  { shared, visitor }: { shared: boolean; visitor: boolean },
): { title: string; reason: string; retry: boolean } {
  if (error === 'invalid') {
    return {
      title: '报告链接不正确',
      reason: shared
        ? '请检查链接是否复制完整，或向分享人重新获取。'
        : '请检查地址中的报告编号，或从测试任务中打开报告。',
      retry: false,
    };
  }
  if (error === 403) {
    return {
      title: '无法查看这份报告',
      reason: visitor
        ? '这份报告不属于当前项目。'
        : '这份报告不属于当前项目，请切换到对应的项目后再打开。',
      retry: false,
    };
  }
  if (error === 404 || error === 422) {
    return {
      title: '未找到对应的测试报告',
      reason: shared
        ? '分享链接不存在或已失效，请向分享人重新获取。'
        : '请检查报告编号是否正确，或从测试任务中打开报告。',
      retry: false,
    };
  }
  return {
    title: '报告加载失败',
    reason: error === 0 ? '网络连接失败，请检查网络后重试。' : '服务暂时不可用，请稍后重试。',
    retry: true,
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for non-HTTPS contexts
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function PublicPulseIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M3 12H7L10 4.5L14 19.5L17 12H21"
        stroke="var(--text-primary)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ReportPage({ readonly = false }: ReportPageProps) {
  const { id, token } = useParams<{ id?: string; token?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const { message } = AntdApp.useApp();
  const { isDark, toggleTheme } = useThemeMode();
  const {
    session,
    isReadOnly,
    projectEpoch,
    loading: sessionLoading,
  } = useSession();

  const [report, setReport] = useState<RunReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  /** 点击「重试」后递增，重新执行加载 */
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [exportingMd, setExportingMd] = useState(false);
  const [copyingMd, setCopyingMd] = useState(false);
  const [selectedResultId, setSelectedResultId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [symbolDrawerOpen, setSymbolDrawerOpen] = useState(false);
  const [symbolDrawerRepoId, setSymbolDrawerRepoId] = useState<number | null>(null);
  const [symbolDrawerSid, setSymbolDrawerSid] = useState<string | null>(null);
  const [jobContext, setJobContext] = useState<JobResult | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const groupAbortRef = useRef<AbortController | null>(null);
  const groupSeqRef = useRef(0);

  const parsedGroupId = useMemo(() => {
    if (readonly) return null;
    const raw = searchParams.get('groupId');
    if (!raw) return null;
    const num = Number(raw);
    return Number.isInteger(num) && num > 0 ? num : null;
  }, [readonly, searchParams]);

  const parsedRunId = useMemo(() => {
    if (readonly || !id || id === 'latest') return null;
    const num = Number(id);
    return Number.isInteger(num) && num > 0 ? num : null;
  }, [readonly, id]);

  const pid = session?.project_id ?? null;
  const signedIn = session !== null;
  const scopeRef = useRef({ epoch: projectEpoch, pid });

  const cancelPendingRequest = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (groupAbortRef.current) {
      groupAbortRef.current.abort();
      groupAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingRequest();
    };
  }, [cancelPendingRequest]);

  // 切换项目或重新登录后，取消旧请求并关闭抽屉
  useEffect(() => {
    if (readonly) return;
    const previous = scopeRef.current;
    scopeRef.current = { epoch: projectEpoch, pid };
    if (previous.epoch === projectEpoch) return;
    reqSeqRef.current += 1;
    groupSeqRef.current += 1;
    cancelPendingRequest();
    setDrawerOpen(false);
    setSelectedResultId(null);
    setSymbolDrawerOpen(false);
    setSymbolDrawerRepoId(null);
    setSymbolDrawerSid(null);
    setReport(null);
    setJobContext(null);
    setLoadError(null);
    // 仍是同一个项目（例如登录过期后重新登录）时，留在当前报告
    if (previous.pid !== pid && id && id !== 'latest') {
      navigate('/runs/latest/report', { replace: true });
    }
  }, [readonly, projectEpoch, pid, id, navigate, cancelPendingRequest]);

  const fetchPrivateReport = useCallback(
    async (runId: number, options?: { silent?: boolean; notify?: boolean }) => {
      const seq = ++reqSeqRef.current;
      // 只取消上一次报告请求；任务信息由单独的 effect 加载，取消后不会重新请求
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const { data, response } = await privateReportClient.GET(
          '/api/v1/runs/{id}/report',
          { params: { path: { id: runId } }, signal: controller.signal },
        );
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setReport(data);
          setLoadError(null);
        } else if (!options?.silent) {
          setReport(null);
          setLoadError(response.status);
        } else if (options.notify && response.status !== 429) {
          void message.error('刷新失败，请稍后重试');
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === reqSeqRef.current && !options?.silent) {
          setReport(null);
          setLoadError(0);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [message],
  );

  const fetchPublicReport = useCallback(
    async (reportToken: string) => {
      const seq = ++reqSeqRef.current;
      cancelPendingRequest();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setLoadError(null);
      if (!UUID_PATTERN.test(reportToken)) {
        setReport(null);
        setLoadError('invalid');
        setLoading(false);
        return;
      }
      try {
        const { data, response } = await publicReportClient.GET(
          '/api/v1/public/reports/{token}',
          { params: { path: { token: reportToken } }, signal: controller.signal },
        );
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setReport(data);
          setLoadError(null);
        } else {
          setReport(null);
          setLoadError(response.status);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === reqSeqRef.current) {
          setReport(null);
          setLoadError(0);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [cancelPendingRequest],
  );

  // Load public report (never depends on session/cookie)
  useEffect(() => {
    if (!readonly) return;
    if (!token) {
      setReport(null);
      setLoadError('invalid');
      setLoading(false);
      return;
    }
    void fetchPublicReport(token);
  }, [readonly, token, loadAttempt, fetchPublicReport]);

  // Resolve /runs/latest/report or load /runs/:id/report
  useEffect(() => {
    if (readonly) return;
    // 未登录或没有项目时，由 AppLayout 显示引导，不会渲染到这里
    if (sessionLoading || !signedIn || pid === null) return;

    if (id === 'latest') {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setLoadError(null);
      void (async () => {
        try {
          const { data, response } = await privateReportClient.GET(
            '/api/v1/projects/{pid}/runs',
            { params: { path: { pid } } },
          );
          if (seq !== reqSeqRef.current) return;
          if (!response.ok || !data || data.length === 0) {
            setReport(null);
            setLoadError(response.ok ? 'empty' : response.status);
            setLoading(false);
            return;
          }
          const completed = data.find(
            (r) => r.status === 'failed' || r.status === 'passed' || r.status === 'error',
          );
          const target = completed ?? data[0];
          navigate(`/runs/${target.id}/report`, { replace: true });
        } catch {
          if (seq === reqSeqRef.current) {
            setReport(null);
            setLoadError(0);
            setLoading(false);
          }
        }
      })();
      return;
    }

    if (parsedRunId === null) {
      setReport(null);
      setLoadError('invalid');
      setLoading(false);
      return;
    }

    void fetchPrivateReport(parsedRunId);
  }, [
    readonly,
    sessionLoading,
    // 不依赖 session 对象：刷新 AI 配额也会替换它，不应重新加载整份报告
    signedIn,
    projectEpoch,
    pid,
    id,
    parsedRunId,
    loadAttempt,
    navigate,
    fetchPrivateReport,
  ]);

  // Optionally load parent build-group job metadata (private view only, never called in readonly mode)
  useEffect(() => {
    if (readonly || parsedGroupId === null || !report) {
      setJobContext(null);
      return undefined;
    }
    const seq = ++groupSeqRef.current;
    groupAbortRef.current?.abort();
    const controller = new AbortController();
    groupAbortRef.current = controller;
    void (async () => {
      try {
        const { data, response } = await privateReportClient.GET(
          '/api/v1/build-groups/{id}',
          { params: { path: { id: parsedGroupId } }, signal: controller.signal },
        );
        if (seq !== groupSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          const matched = data.jobs.find((j) => j.run_id === report.run.id) ?? null;
          setJobContext(matched);
        } else {
          setJobContext(null);
        }
      } catch {
        if (seq === groupSeqRef.current && !controller.signal.aborted) {
          setJobContext(null);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [readonly, parsedGroupId, report?.run.id]);

  // Poll silently while run or analysis is still running (private view only)
  useEffect(() => {
    if (readonly || parsedRunId === null || !report) return undefined;
    const isBusy =
      report.run.status === 'queued' ||
      report.run.status === 'running' ||
      report.analysis.status === 'running';
    if (!isBusy) return undefined;

    const timer = window.setInterval(() => {
      void fetchPrivateReport(parsedRunId, { silent: true });
    }, 3000);

    return () => {
      window.clearInterval(timer);
    };
  }, [readonly, parsedRunId, report, fetchPrivateReport]);

  const fetchMarkdownText = useCallback(async (): Promise<string | null> => {
    const request = readonly
      ? token
        ? publicReportClient.GET('/api/v1/public/reports/{token}.md', {
            params: { path: { token } },
            parseAs: 'text',
          })
        : null
      : parsedRunId !== null
        ? privateReportClient.GET('/api/v1/runs/{id}/report.md', {
            params: { path: { id: parsedRunId } },
            parseAs: 'text',
          })
        : null;
    if (!request) return null;
    try {
      const { data, error, response } = await request;
      if (response.ok && typeof data === 'string') return data;
      if (response.status !== 429) {
        void message.error(
          translateApiError(
            readApiErrorMessage(error),
            '获取 Markdown 报告失败，请稍后重试',
            [],
            response.status,
          ),
        );
      }
    } catch {
      // 网络错误已由请求客户端统一提示
    }
    return null;
  }, [readonly, token, parsedRunId, message]);

  const handleExportMarkdown = useCallback(async () => {
    setExportingMd(true);
    try {
      const content = await fetchMarkdownText();
      if (content !== null) {
        const filename = `testpilot-report-run-${report?.run.id ?? parsedRunId ?? 'share'}.md`;
        downloadMarkdownFile(filename, content);
        void message.success(`已导出 ${filename}`);
      }
    } finally {
      setExportingMd(false);
    }
  }, [fetchMarkdownText, report?.run.id, parsedRunId, message]);

  const handleCopyMarkdown = useCallback(async () => {
    setCopyingMd(true);
    try {
      const content = await fetchMarkdownText();
      if (content !== null) {
        const ok = await copyText(content);
        if (ok) {
          void message.success('已复制 Markdown 报告摘要到剪贴板');
        } else {
          void message.warning('浏览器限制剪贴板写入，请使用「导出 Markdown」下载');
        }
      }
    } finally {
      setCopyingMd(false);
    }
  }, [fetchMarkdownText, message]);

  const handleCopyShareLink = useCallback(async () => {
    if (!report) return;
    const shareUrl = `${window.location.origin}${report.share_url}`;
    const ok = await copyText(shareUrl);
    if (ok) {
      void message.success('已复制只读分享链接，无需登录即可打开');
    } else {
      void message.info(`分享链接：${shareUrl}`);
    }
  }, [report, message]);

  const handleOpenSharePage = useCallback(() => {
    if (!report) return;
    window.open(report.share_url, '_blank', 'noopener,noreferrer');
  }, [report]);

  const handleAnalysisUpdated = useCallback(
    (nextAnalysis: Analysis) => {
      setReport((prev) => (prev ? { ...prev, analysis: nextAnalysis } : prev));
      if (!readonly && parsedRunId !== null) {
        void fetchPrivateReport(parsedRunId, { silent: true });
      }
    },
    [readonly, parsedRunId, fetchPrivateReport],
  );

  const handleSelectResult = useCallback((resultId: number) => {
    setSelectedResultId(resultId);
    setDrawerOpen(true);
  }, []);

  const scrollToRepairs = useCallback(() => {
    document.getElementById('ci-repair')?.scrollIntoView({ block: 'start' });
  }, []);

  const handleViewRepairs = useCallback(() => {
    setDrawerOpen(false);
    scrollToRepairs();
  }, [scrollToRepairs]);

  // 从测试任务跳转到「修复记录」时，内容异步加载完成后再定位。
  const loadedRunId = report?.run.id ?? null;
  useEffect(() => {
    if (loadedRunId !== null && !loading && hash === '#ci-repair') scrollToRepairs();
  }, [loadedRunId, loading, hash, scrollToRepairs]);

  const handleInspectSymbol = useCallback((repoId: number, sid: string) => {
    setSymbolDrawerRepoId(repoId);
    setSymbolDrawerSid(sid);
    setSymbolDrawerOpen(true);
  }, []);

  const renderPlaceholder = () => {
    if (loading || loadError === null) {
      return (
        <div role="status" aria-label="正在加载测试报告">
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      );
    }

    if (loadError === 'empty') {
      return (
        <EmptyState
          title="还没有测试报告"
          reason="测试任务执行后，可以在这里查看结果。"
          readOnly={isReadOnly}
          action={
            <ActionButton variant="primary" onClick={() => navigate('/regression')}>
              前往智能回归
            </ActionButton>
          }
        />
      );
    }

    if (loadError === 401 && !readonly) {
      return <LoginPrompt>登录已过期，请重新登录后查看报告。</LoginPrompt>;
    }

    const { title, reason, retry } = describeLoadError(loadError, {
      shared: readonly,
      visitor: isReadOnly,
    });
    return (
      <EmptyState
        title={title}
        reason={reason}
        action={
          retry ? (
            <ActionButton variant="primary" onClick={() => setLoadAttempt((value) => value + 1)}>
              重试
            </ActionButton>
          ) : readonly ? (
            <ActionButton onClick={() => navigate(HOME_PATH)}>返回平台首页</ActionButton>
          ) : (
            <ActionButton onClick={() => navigate(TASKS_PATH)}>查看测试任务</ActionButton>
          )
        }
      />
    );
  };

  const renderBody = () => {
    if (!report || loading || loadError !== null) {
      return (
        <>
          <PageHeader title="测试报告" />
          {renderPlaceholder()}
        </>
      );
    }

    return (
      <ReportView
        report={report}
        readOnly={readonly}
        buildGroupId={readonly ? null : parsedGroupId}
        jobContext={readonly ? null : jobContext}
        onBackToGroup={
          !readonly && parsedGroupId !== null
            ? () => navigate(`${TASKS_PATH}/${parsedGroupId}`)
            : undefined
        }
        exportingMd={exportingMd}
        copyingMd={copyingMd}
        refreshing={refreshing}
        onRefresh={
          !readonly && parsedRunId !== null
            ? () => void fetchPrivateReport(parsedRunId, { silent: true, notify: true })
            : undefined
        }
        onExportMarkdown={() => void handleExportMarkdown()}
        onCopyMarkdown={() => void handleCopyMarkdown()}
        onCopyShareLink={readonly ? undefined : () => void handleCopyShareLink()}
        // 只读访客看到的内容与分享页基本一致，不需要预览入口
        onOpenSharePage={readonly || isReadOnly ? undefined : handleOpenSharePage}
        onAnalysisUpdated={readonly ? undefined : handleAnalysisUpdated}
        onSelectResult={readonly ? undefined : handleSelectResult}
        onInspectSymbol={readonly ? undefined : handleInspectSymbol}
      />
    );
  };

  if (readonly) {
    return (
      <div className="cx-app shared">
        <div id="frame">
          <header className="top">
            <div className="row crumb">
              <button
                type="button"
                className="brandMark"
                aria-label="TestPilot AI 首页"
                onClick={() => navigate(HOME_PATH)}
              >
                <PublicPulseIcon />
                <span>TestPilot AI</span>
              </button>
              <span className="sep aitp-hide-sm">/</span>
              <b className="aitp-hide-sm">测试报告</b>
              {report ? (
                <>
                  <span className="sep aitp-hide-sm">/</span>
                  <span className="mono aitp-hide-sm">Run #{report.run.id}</span>
                </>
              ) : null}
            </div>
            <div className="tool">
              <StatusBadge compact status="neutral" label="只读模式" />
              <Tooltip title={isDark ? '切换浅色' : '切换深色'}>
                <button
                  type="button"
                  className="icon"
                  aria-label={isDark ? '切换浅色主题' : '切换深色主题'}
                  onClick={toggleTheme}
                >
                  {isDark ? <SunOutlined /> : <MoonOutlined />}
                </button>
              </Tooltip>
              <ActionButton
                icon={<ArrowLeftOutlined />}
                aria-label="返回工作区"
                onClick={() => navigate(HOME_PATH)}
              >
                <span className="aitp-hide-sm">返回工作区</span>
              </ActionButton>
            </div>
          </header>
          <main className="cx-main">{renderBody()}</main>
        </div>
      </div>
    );
  }

  return (
    <div>
      {renderBody()}
      <ResultDetailDrawer
        runId={report?.run.id ?? parsedRunId}
        resultId={selectedResultId}
        ciFiles={readonly ? undefined : report?.ci?.files}
        repairs={report?.repairs}
        heals={pickResultHeals(report, selectedResultId)}
        onViewRepairs={report?.ci ? handleViewRepairs : undefined}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
      {!readonly ? (
        <SymbolDetailDrawer
          repoId={symbolDrawerRepoId}
          sid={symbolDrawerSid}
          open={symbolDrawerOpen}
          onClose={() => setSymbolDrawerOpen(false)}
        />
      ) : null}
    </div>
  );
}
