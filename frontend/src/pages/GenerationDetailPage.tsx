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
import { StudioIcon } from '../components/StudioIcon';
import { SymbolDetailDrawer } from '../components/SymbolDetailDrawer';
import { useSession } from '../contexts/SessionContext';

type RepositoryView = ApiSchemas['RepositoryView'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });

export function GenerationDetailPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const {
    session,
    isGuest,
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
      const { data, response } = await scopedClient.GET('/api/v1/generations/{id}', {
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
          message: await extractScenarioApiError(
            response,
            response.status === 404
              ? `未找到 Generation #${genId}（可能不存在或不属于当前项目）`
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

    if (pid === null || isGuest) return undefined;
    void loadRepos(pid);
    return () => cancelAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, isGuest, projectEpoch, loadRepos, cancelAll]);

  useEffect(() => {
    detailSeqRef.current += 1;
    detailAbortRef.current?.abort();
    if (pid === null || isGuest) return;
    if (routeGenId === 'invalid') {
      setDetail(null);
      setError({ status: 'invalid', message: '无效的生成任务 ID 参数' });
      return;
    }
    void loadDetail(routeGenId);
  }, [routeGenId, pid, isGuest, projectEpoch, loadDetail]);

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

  if (sessionLoading) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>原生测试生成与隔离验证</h1>
          </div>
        </div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>原生测试生成与隔离验证</h1>
            <div className="lead">追踪受信 CI Runner 的生成、收集、验证、回归、反例与清理证据</div>
          </div>
        </div>
        <div className="empty">请先登录正式账号以查看原生测试生成任务</div>
      </>
    );
  }

  if (isGuest) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>原生测试生成与隔离验证</h1>
            <div className="lead">追踪受信 CI Runner 的生成、收集、验证、回归、反例与清理证据</div>
          </div>
        </div>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="免登录演示模式不支持外部仓库的原生测试生成与隔离验证"
          description="请使用正式账号登录并接入 GitHub 仓库后，在 AI 用例设计中完成审核授权并下发生成任务。"
        />
        <div className="row wrap gap8">
          <button type="button" className="btn primary" onClick={() => navigate('/settings')}>
            <StudioIcon name="user" size={15} />
            前往项目设置登录
          </button>
          <button type="button" className="btn" onClick={() => navigate(DESIGN_PATH)}>
            返回 AI 用例设计
          </button>
        </div>
      </>
    );
  }

  if (needsProject || pid === null) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>原生测试生成与隔离验证</h1>
          </div>
        </div>
        <div className="empty">请先创建或选择一个项目</div>
      </>
    );
  }

  return (
    <>
      <div className="intro">
        <div>
          <h1>原生测试生成与隔离验证</h1>
          <div className="lead">
            查看受信 CI Runner 的类型检查、收集、验证、清理证据，以及 Draft PR 发布与默认分支常规回归入库状态。
          </div>
        </div>
        <div className="row wrap gap6">
          {detail ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => navigate(`${DESIGN_PATH}/${detail.scenario_id}`)}
            >
              <StudioIcon name="back" size={14} />
              返回 Scenario #{detail.scenario_id}
            </button>
          ) : (
            <button type="button" className="btn sm" onClick={() => navigate(DESIGN_PATH)}>
              <StudioIcon name="back" size={14} />
              返回 AI 用例设计
            </button>
          )}
        </div>
      </div>

      {loading && !detail ? (
        <div className="empty">正在加载 Generation #{String(routeGenId)}...</div>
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
