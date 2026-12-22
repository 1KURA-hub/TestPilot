import { Alert } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DESIGN_PATH } from '../config/routes';
import { createApiClient, type ApiSchemas } from '../api/client';
import { GenerationView } from '../components/generations/GenerationView';
import {
  extractScenarioApiError,
  isAbortError,
  type GenerationDetail,
} from '../components/generations/generationUtils';
import { DesignSteps } from '../components/scenarios/DesignSteps';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { PageHeader } from '../components/ui';
import { useSession } from '../contexts/SessionContext';

type RepositoryView = ApiSchemas['RepositoryView'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

export function GenerationDetailPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const {
    session,
    needsProject,
    projectEpoch,
    loading: sessionLoading,
  } = useSession();

  const pid = session?.project_id ?? null;

  const routeGenId = useMemo(() => {
    if (!id) return 'invalid' as const;
    const num = Number(id);
    return Number.isInteger(num) && num > 0 ? num : ('invalid' as const);
  }, [id]);

  const [detail, setDetail] = useState<GenerationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ status?: number | 'invalid'; message: string } | null>(
    null,
  );
  const [repos, setRepos] = useState<RepositoryView[]>([]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerRepoId, setDrawerRepoId] = useState<number | null>(null);
  const [drawerSid, setDrawerSid] = useState<string | null>(null);

  const detailSeqRef = useRef(0);
  const reposSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const reposAbortRef = useRef<AbortController | null>(null);
  const prevPidRef = useRef<number | null>(null);
  const prevEpochRef = useRef<number>(projectEpoch);

  const cancelAll = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    reposAbortRef.current?.abort();
    reposAbortRef.current = null;
  }, []);

  const loadRepos = useCallback(async (projectId: number) => {
    const seq = ++reposSeqRef.current;
    reposAbortRef.current?.abort();
    const controller = new AbortController();
    reposAbortRef.current = controller;
    try {
      const { data, response } = await scopedClient.GET(
        '/api/v1/projects/{pid}/repositories',
        {
          params: { path: { pid: projectId } },
          signal: controller.signal,
        },
      );
      if (seq !== reposSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos(data);
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      // Non-fatal repository name lookup
    }
  }, []);

  const loadDetail = useCallback(async (genId: number) => {
    const seq = ++detailSeqRef.current;
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const { data, error: apiError, response } = await scopedClient.GET('/api/v1/generations/{id}', {
        params: { path: { id: genId } },
        signal: controller.signal,
      });
      if (seq !== detailSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setDetail(data);
        setError(null);
      } else {
        setDetail(null);
        setError({
          status: response.status,
          message: extractScenarioApiError(
            apiError,
            response.status === 404
              ? `未找到生成任务 #${genId}`
              : response.status === 403
                ? '无权限查看该生成任务，请确认使用正式账号且具备项目权限。'
                : response.status === 401
                  ? '会话已过期，请重新登录后查看。'
                  : '加载生成任务详情失败，请稍后重试。',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (seq === detailSeqRef.current) {
        setDetail(null);
        setError({ message: '网络异常，无法加载生成任务详情' });
      }
    } finally {
      if (seq === detailSeqRef.current) setLoading(false);
    }
  }, []);

  // Reset state & abort in-flight requests whenever project/session changes
  useEffect(() => {
    const prevPid = prevPidRef.current;
    const prevEpoch = prevEpochRef.current;
    const didSwitchProject =
      (prevPid !== null && pid !== null && prevPid !== pid) ||
      (prevPid !== null && projectEpoch !== prevEpoch);
    if (pid !== null) {
      prevPidRef.current = pid;
    }
    prevEpochRef.current = projectEpoch;

    detailSeqRef.current += 1;
    reposSeqRef.current += 1;
    cancelAll();
    setDetail(null);
    setError(null);
    setRepos([]);
    setDrawerOpen(false);
    setDrawerRepoId(null);
    setDrawerSid(null);

    if (didSwitchProject) {
      navigate(DESIGN_PATH, { replace: true });
      return () => cancelAll();
    }

    if (pid === null) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, projectEpoch, loadRepos, cancelAll]);

  useEffect(() => {
    detailSeqRef.current += 1;
    detailAbortRef.current?.abort();
    if (pid === null) return;
    if (routeGenId === 'invalid') {
      setDetail(null);
      setError({ status: 'invalid', message: '无效的生成任务 ID 参数' });
      return;
    }
    void loadDetail(routeGenId);
  }, [routeGenId, pid, projectEpoch, loadDetail]);

  const repoNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of repos) map.set(r.id, r.full_name);
    return map;
  }, [repos]);

  const handleInspectSymbol = (repoId: number, sid: string) => {
    setDrawerRepoId(repoId);
    setDrawerSid(sid);
    setDrawerOpen(true);
  };

  const header = (
    <PageHeader title="AI 用例设计" description="查看测试生成、验证结果和 Draft PR 状态。" />
  );

  if (sessionLoading) {
    return (
      <>
        {header}
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (needsProject || pid === null) {
    return (
      <>
        {header}
        <div className="empty">请先创建或选择一个项目</div>
      </>
    );
  }

  return (
    <>
      {header}
      <DesignSteps
        current="verify"
        onSelect={
          detail
            ? { review: () => navigate(`${DESIGN_PATH}/${detail.scenario_id}?step=review`) }
            : undefined
        }
      />

      {loading && !detail ? (
        <div className="empty">正在加载生成任务...</div>
      ) : error ? (
        <Alert
          type="error"
          showIcon
          message={
            error.status === 403
              ? '无权限查看该生成任务'
              : error.status === 404
                ? '生成任务不存在或不属于当前项目'
                : error.status === 'invalid'
                  ? '无效的任务参数'
                  : '加载生成任务失败'
          }
          description={error.message}
          action={
            <div className="row gap6">
              {typeof routeGenId === 'number' ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => void loadDetail(routeGenId)}
                >
                  重试
                </button>
              ) : null}
              <button
                type="button"
                className="btn primary sm"
                onClick={() => navigate(DESIGN_PATH)}
              >
                返回 AI 用例设计
              </button>
            </div>
          }
        />
      ) : detail ? (
        <GenerationView
          detail={detail}
          repoName={repoNameMap.get(detail.repository_id)}
          refreshing={loading}
          onRefresh={() => {
            if (typeof routeGenId === 'number') {
              void loadDetail(routeGenId);
            }
          }}
          onUpdated={(next) => setDetail(next)}
          onInspectSymbol={handleInspectSymbol}
          onNavigateScenario={(sid) => navigate(`${DESIGN_PATH}/${sid}`)}
        />
      ) : null}

      <SymbolDetailDrawer
        repoId={drawerRepoId}
        sid={drawerSid}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
