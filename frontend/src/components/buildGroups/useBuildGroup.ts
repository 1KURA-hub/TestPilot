import { useCallback, useEffect, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../../api/client';
import { isAbortError, RequestError, unwrap, type ErrorMessages } from '../../api/requestErrors';
import type { GroupView } from './buildGroupUtils';

type RunReport = ApiSchemas['RunReport'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404] });
/** 自动刷新失败时保留当前内容，等待下一次更新，不弹出提示 */
const pollingClient = createApiClient({
  silentStatuses: [401, 403, 404, 429, 500, 502, 503, 504],
  silentNetwork: true,
});
const POLL_INTERVAL = 5000;

const ERRORS: ErrorMessages = [
  [/Unknown build group/i, '任务不存在，或者不属于当前项目。'],
  [/Unknown report/i, '运行记录不存在。'],
  [/Run access denied/i, '当前账号没有权限查看这个 Job 的结果。'],
];

/** 一个 Job 的用例结果。重新加载失败时保留已有内容。 */
export interface JobReport {
  data: RunReport | null;
  error: string | null;
  loading: boolean;
}

const EMPTY_REPORT: JobReport = { data: null, error: null, loading: false };

export type JobReports = Readonly<Record<number, JobReport | undefined>>;

function toRequestError(err: unknown): RequestError {
  return err instanceof RequestError ? err : new RequestError('网络异常，请稍后重试。', 0);
}

/** 加载测试任务和其中每个 Job 的结果；任务收集中时定时更新，新到达的 Job 会自动加载结果。 */
export function useBuildGroup(groupId: number) {
  const [group, setGroup] = useState<GroupView | null>(null);
  const [failure, setFailure] = useState<RequestError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reports, setReports] = useState<Record<number, JobReport>>({});
  const groupRequest = useRef<AbortController | null>(null);
  const reportRequests = useRef(new Map<number, AbortController>());

  useEffect(() => {
    const requests = reportRequests.current;
    return () => {
      groupRequest.current?.abort();
      requests.forEach((controller) => controller.abort());
      requests.clear();
    };
  }, []);

  /** silent：保留当前内容，失败时等待下一次更新 */
  const loadGroup = useCallback(
    async (silent: boolean, client = scopedClient) => {
      groupRequest.current?.abort();
      const controller = new AbortController();
      groupRequest.current = controller;
      if (!silent) setFailure(null);
      try {
        const data = await unwrap(
          client.GET('/api/v1/build-groups/{id}', {
            params: { path: { id: groupId } },
            signal: controller.signal,
          }),
          '服务暂时没有响应，请稍后重试。',
          ERRORS,
        );
        if (controller.signal.aborted) return;
        setGroup(data);
        setFailure(null);
      } catch (err) {
        if (controller.signal.aborted || silent) return;
        setGroup(null);
        setFailure(toRequestError(err));
      }
    },
    [groupId],
  );

  const loadReport = useCallback(async (runId: number) => {
    reportRequests.current.get(runId)?.abort();
    const controller = new AbortController();
    reportRequests.current.set(runId, controller);
    const update = (change: Partial<JobReport>) =>
      setReports((prev) => ({
        ...prev,
        [runId]: { ...(prev[runId] ?? EMPTY_REPORT), ...change },
      }));
    update({ loading: true, error: null });
    try {
      const data = await unwrap(
        scopedClient.GET('/api/v1/runs/{id}/report', {
          params: { path: { id: runId } },
          signal: controller.signal,
        }),
        '请稍后重试。',
        ERRORS,
      );
      if (!controller.signal.aborted) update({ data, loading: false });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      update({ error: toRequestError(err).message, loading: false });
    }
  }, []);

  useEffect(() => {
    void loadGroup(false);
  }, [loadGroup]);

  const collecting = group?.status === 'collecting';
  useEffect(() => {
    if (!collecting) return undefined;
    const timer = window.setInterval(() => void loadGroup(true, pollingClient), POLL_INTERVAL);
    return () => window.clearInterval(timer);
  }, [collecting, loadGroup]);

  const runIds = group?.jobs.map((job) => job.run_id).join(',') ?? '';
  useEffect(() => {
    for (const runId of runIds.split(',').filter(Boolean).map(Number)) {
      if (!reportRequests.current.has(runId)) void loadReport(runId);
    }
  }, [runIds, loadReport]);

  return {
    group,
    failure,
    reports: reports as JobReports,
    refreshing,
    retry: () => void loadGroup(false),
    refresh: () => {
      setRefreshing(true);
      void loadGroup(true).finally(() => setRefreshing(false));
      for (const job of group?.jobs ?? []) void loadReport(job.run_id);
    },
    reloadReport: (runId: number) => void loadReport(runId),
  };
}
