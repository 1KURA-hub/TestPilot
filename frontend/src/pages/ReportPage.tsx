import {
  ArrowLeftOutlined,
  MoonOutlined,
  RocketOutlined,
  SunOutlined,
} from '@ant-design/icons';
import {
  App as AntdApp,
  Button,
  Card,
  Empty,
  Result as AntdResult,
  Skeleton,
  Space,
  Tooltip,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  apiClient,
  createApiClient,
  publicApiClient,
  silentApiClient,
  type ApiSchemas,
} from '../api/client';
import { ReportView } from '../components/ReportView';
import { ResultDetailDrawer } from '../components/ResultDetailDrawer';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { useSession } from '../contexts/SessionContext';
import { HOME_PATH } from '../config/routes';
import { useThemeMode } from '../contexts/ThemeContext';

type RunReport = ApiSchemas['RunReport'];
type Analysis = ApiSchemas['Analysis'];
type Heal = ApiSchemas['Heal'];
type JobResult = ApiSchemas['JobResult'];

interface ReportPageProps {
  readonly?: boolean;
}

const privateReportClient = createApiClient({
  silentStatuses: [401, 403, 404],
});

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
  const { message } = AntdApp.useApp();
  const { isDark, tone, setTone, toggleTheme } = useThemeMode();
  const {
    session,
    projectEpoch,
    loading: sessionLoading,
    creating,
    createGuestSession,
  } = useSession();

  const [report, setReport] = useState<RunReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | 'invalid' | 'empty' | null>(
    null,
  );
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
  const prevEpochRef = useRef(projectEpoch);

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

  // Cancel stale request & close detail drawer when switching projects
  useEffect(() => {
    if (readonly) return;
    if (prevEpochRef.current !== projectEpoch) {
      prevEpochRef.current = projectEpoch;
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
      setErrorStatus(null);
      if (id && id !== 'latest') {
        navigate('/runs/latest/report', { replace: true });
      }
    }
  }, [readonly, projectEpoch, id, navigate, cancelPendingRequest]);

  const fetchPrivateReport = useCallback(
    async (runId: number, options?: { silent?: boolean }) => {
      const seq = ++reqSeqRef.current;
      cancelPendingRequest();
      const controller = new AbortController();
      abortRef.current = controller;
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setErrorStatus(null);
      }
      try {
        const { data, response } = await privateReportClient.GET(
          '/api/v1/runs/{id}/report',
          { params: { path: { id: runId } }, signal: controller.signal },
        );
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setReport(data);
          setErrorStatus(null);
        } else if (!options?.silent) {
          setReport(null);
          setErrorStatus(response.status || 500);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === reqSeqRef.current && !options?.silent) {
          setReport(null);
          setErrorStatus(500);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [cancelPendingRequest],
  );

  const fetchPublicReport = useCallback(
    async (reportToken: string) => {
      const seq = ++reqSeqRef.current;
      cancelPendingRequest();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setErrorStatus(null);
      if (!UUID_PATTERN.test(reportToken)) {
        setReport(null);
        setErrorStatus('invalid');
        setLoading(false);
        return;
      }
      try {
        const { data, response } = await publicApiClient.GET(
          '/api/v1/public/reports/{token}',
          { params: { path: { token: reportToken } }, signal: controller.signal },
        );
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setReport(data);
          setErrorStatus(null);
        } else {
          setReport(null);
          setErrorStatus(response.status || 404);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (seq === reqSeqRef.current) {
          setReport(null);
          setErrorStatus(404);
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
      setErrorStatus('invalid');
      setLoading(false);
      return;
    }
    void fetchPublicReport(token);
  }, [readonly, token, fetchPublicReport]);

  // Resolve /runs/latest/report or load /runs/:id/report
  useEffect(() => {
    if (readonly) return;
    if (sessionLoading) return;

    if (!session || pid === null) {
      setReport(null);
      setErrorStatus(401);
      setLoading(false);
      return;
    }

    if (id === 'latest') {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorStatus(null);
      void (async () => {
        try {
          const { data, response } = await silentApiClient.GET(
            '/api/v1/projects/{pid}/runs',
            { params: { path: { pid } } },
          );
          if (seq !== reqSeqRef.current) return;
          if (!response.ok || !data || data.length === 0) {
            setReport(null);
            setErrorStatus('empty');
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
            setErrorStatus('empty');
            setLoading(false);
          }
        }
      })();
      return;
    }

    if (parsedRunId === null) {
      setReport(null);
      setErrorStatus('invalid');
      setLoading(false);
      return;
    }

    void fetchPrivateReport(parsedRunId);
  }, [readonly, sessionLoading, session, pid, id, parsedRunId, navigate, fetchPrivateReport]);

  // Optionally load parent build-group job metadata (private view only, never called in readonly mode)
  useEffect(() => {
    if (readonly || parsedGroupId === null || !report || session?.user.is_guest) {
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
  }, [readonly, parsedGroupId, report?.run.id, session?.user.is_guest]);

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
    if (readonly) {
      if (!token) return null;
      const { data, response } = await publicApiClient.GET(
        '/api/v1/public/reports/{token}.md',
        {
          params: { path: { token } },
          parseAs: 'text',
        },
      );
      if (response.ok && typeof data === 'string') {
        return data;
      }
      void message.error('获取 Markdown 报告失败，请稍后重试');
      return null;
    }

    if (parsedRunId === null) return null;
    const { data, response } = await apiClient.GET(
      '/api/v1/runs/{id}/report.md',
      {
        params: { path: { id: parsedRunId } },
        parseAs: 'text',
      },
    );
    if (response.ok && typeof data === 'string') {
      return data;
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

  const handleHealDecision = useCallback((updatedHeal: Heal) => {
    setReport((prev) =>
      prev
        ? {
            ...prev,
            heals: prev.heals.map((h) =>
              h.id === updatedHeal.id
                ? { ...h, decision: updatedHeal.decision }
                : h,
            ),
          }
        : prev,
    );
  }, []);

  const handleSelectResult = useCallback((resultId: number) => {
    setSelectedResultId(resultId);
    setDrawerOpen(true);
  }, []);

  const handleInspectSymbol = useCallback((repoId: number, sid: string) => {
    setSymbolDrawerRepoId(repoId);
    setSymbolDrawerSid(sid);
    setSymbolDrawerOpen(true);
  }, []);

  const renderBody = () => {
    if (loading) {
      return (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card>
            <Skeleton active paragraph={{ rows: 3 }} />
          </Card>
          <Card>
            <Skeleton active paragraph={{ rows: 6 }} />
          </Card>
        </Space>
      );
    }

    if (errorStatus === 401 && !readonly) {
      return (
        <Card>
          <Empty
            description="正在初始化示例项目数据以查看测试报告"
            style={{ padding: '40px 0' }}
          >
            <Button
              type="primary"
              size="large"
              icon={<RocketOutlined />}
              loading={creating}
              onClick={() => void createGuestSession()}
            >
              一键开始体验
            </Button>
          </Empty>
        </Card>
      );
    }

    if (errorStatus === 'empty' && !readonly) {
      return (
        <Card>
          <Empty
            description="当前项目还没有任何测试运行记录，前往执行中心发起第一次运行吧"
            style={{ padding: '40px 0' }}
          >
            <Button type="primary" onClick={() => navigate('/runs')}>
              前往执行中心
            </Button>
          </Empty>
        </Card>
      );
    }

    if (errorStatus !== null || !report) {
      return (
        <Card>
          <AntdResult
            status={errorStatus === 403 ? '403' : '404'}
            title={
              errorStatus === 403
                ? '无权访问该测试报告'
                : errorStatus === 'invalid'
                  ? '报告链接格式无效'
                  : '未找到对应的测试报告'
            }
            subTitle={
              readonly
                ? '该只读分享链接可能已过期、不存在或格式不正确。'
                : errorStatus === 403
                  ? '该运行记录不属于当前体验沙箱，请查看本沙箱的最新运行报告。'
                  : '请确认运行 ID 是否正确，或前往执行中心查看历史运行列表。'
            }
            extra={
              readonly ? (
                <Button type="primary" onClick={() => navigate(HOME_PATH)}>
                  返回平台首页
                </Button>
              ) : (
                <Space>
                  <Button type="primary" onClick={() => navigate('/runs/latest/report')}>
                    查看最新报告
                  </Button>
                  <Button onClick={() => navigate('/runs')}>前往执行中心</Button>
                </Space>
              )
            }
          />
        </Card>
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
            ? () => navigate(`/build-groups/${parsedGroupId}`)
            : undefined
        }
        exportingMd={exportingMd}
        copyingMd={copyingMd}
        refreshing={refreshing}
        onRefresh={
          !readonly && parsedRunId !== null
            ? () => void fetchPrivateReport(parsedRunId, { silent: true })
            : undefined
        }
        onExportMarkdown={() => void handleExportMarkdown()}
        onCopyMarkdown={() => void handleCopyMarkdown()}
        onCopyShareLink={readonly ? undefined : () => void handleCopyShareLink()}
        onOpenSharePage={readonly ? undefined : handleOpenSharePage}
        onAnalysisUpdated={readonly ? undefined : handleAnalysisUpdated}
        onHealDecision={readonly ? undefined : handleHealDecision}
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
              <span className="sep">/</span>
              <b>只读报告</b>
              {report ? (
                <>
                  <span className="sep aitp-hide-sm">/</span>
                  <span className="mono aitp-hide-sm">Run #{report.run.id}</span>
                </>
              ) : null}
            </div>
            <div className="tool">
              <span className="pill">只读</span>
              <div className="tones" role="group" aria-label="重点色">
                {(
                  [
                    { key: 'sea', label: '海蓝', cssVar: 'var(--sea)' },
                    { key: 'petrol', label: '深青', cssVar: 'var(--petrol)' },
                    { key: 'graphite', label: '石墨灰', cssVar: 'var(--graphite)' },
                  ] as const
                ).map((item) => (
                  <Tooltip key={item.key} title={item.label}>
                    <button
                      type="button"
                      aria-label={item.label}
                      aria-pressed={tone === item.key}
                      style={{ color: item.cssVar }}
                      onClick={() => setTone(item.key)}
                    />
                  </Tooltip>
                ))}
              </div>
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
              <button
                type="button"
                className="btn"
                onClick={() => navigate(HOME_PATH)}
              >
                <ArrowLeftOutlined />
                返回工作区
              </button>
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
