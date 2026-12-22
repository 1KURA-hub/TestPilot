import { createApiClient, type ApiSchemas } from '../../api/client';
import { mapWithLimit } from '../../api/mapWithLimit';
import { createPacer } from '../../api/pacer';
import { RequestError, unwrap } from '../../api/requestErrors';
import { useRequest } from '../../api/useRequest';
import { loadRecentScenarios, type ScenarioDetail } from '../scenarios/scenarioUtils';

type Run = ApiSchemas['Run'];

/** 各部分在页面内说明失败原因，不再弹出全局提示 */
const scopedClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 429, 500, 502, 503, 504],
});

/** 用来计算指标和查找失败任务的范围 */
export const GROUP_LIMIT = 20;
const TEST_PAGE_SIZE = 200;
const CONCURRENCY = 3;
/** 网关允许每个地址每秒 10 个请求、突发 20 个；逐个读取仓库时留出余量给页面的其他请求 */
const pace = createPacer(10, 6);
/** 最多重新读取的待审核场景数 */
const SCENARIO_LIMIT = 5;

/** 仓库中正式用例的总数。接口没有总数字段，需要逐页读取。 */
async function countTests(repositoryId: number, signal: AbortSignal): Promise<number> {
  let count = 0;
  for (;;) {
    await pace(signal);
    const page = await unwrap(
      scopedClient.GET('/api/v1/repositories/{rid}/tests', {
        params: {
          path: { rid: repositoryId },
          query: { limit: TEST_PAGE_SIZE, ...(count > 0 ? { offset: count } : {}) },
        },
        signal,
      }),
      '用例总数加载失败，请稍后重试。',
    );
    count += page.length;
    if (page.length < TEST_PAGE_SIZE) return count;
  }
}

/** 工作台各部分分别加载，一处失败不影响其他内容 */
export function useWorkbench(pid: number, isReadOnly: boolean) {
  const repos = useRequest(`repositories-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/repositories', { params: { path: { pid } }, signal }),
      '仓库加载失败，请稍后重试。',
    ),
  );
  const groups = useRequest(`groups-${pid}`, (signal) =>
    unwrap(
      scopedClient.GET('/api/v1/projects/{pid}/build-groups', {
        params: { path: { pid }, query: { limit: GROUP_LIMIT } },
        signal,
      }),
      '测试任务加载失败，请稍后重试。',
    ),
  );

  const repoIds = repos.data?.map((item) => item.id) ?? [];
  const reposKey = repoIds.length > 0 ? repoIds.join(',') : null;
  /** 每个仓库的用例数 */
  const testCounts = useRequest(reposKey && `tests-${reposKey}`, (signal) =>
    mapWithLimit(repoIds, CONCURRENCY, (id) => countTests(id, signal)),
  );
  const regressions = useRequest(reposKey && `regressions-${reposKey}`, (signal) =>
    mapWithLimit(repoIds, CONCURRENCY, async (repositoryId) => {
      await pace(signal);
      const tasks = await unwrap(
        scopedClient.GET('/api/v1/repositories/{rid}/regressions', {
          params: { path: { rid: repositoryId } },
          signal,
        }),
        '智能回归记录加载失败，请稍后重试。',
      );
      return { repositoryId, tasks };
    }),
  );

  // 接口没有待审核场景的列表，只能检查这个浏览器打开过的场景；状态可能已经变化，需要重新读取
  const recentIds = isReadOnly
    ? []
    : loadRecentScenarios(pid)
        .filter((item) => item.status === 'pending')
        .slice(0, SCENARIO_LIMIT)
        .map((item) => item.id);
  const pendingScenario = useRequest<ScenarioDetail | false>(
    recentIds.length > 0 ? `scenarios-${pid}-${recentIds.join(',')}` : null,
    async (signal) => {
      for (const id of recentIds) {
        try {
          const detail = await unwrap(
            scopedClient.GET('/api/v1/scenarios/{id}', { params: { path: { id } }, signal }),
            '待审核场景加载失败，请稍后重试。',
          );
          if (detail.current.status === 'pending') return detail;
        } catch (err) {
          // 场景已删除或不属于当前项目，继续检查下一个
          if (!(err instanceof RequestError) || ![403, 404].includes(err.status)) throw err;
        }
      }
      return false;
    },
  );

  // 任务本身没有耗时，需要从运行记录中汇总。这个接口不分页，放在最后加载，失败时只是不显示耗时
  const runs = useRequest<ReadonlyMap<number, Run>>(
    groups.data && groups.data.length > 0 ? `runs-${pid}` : null,
    async (signal) => {
      const list = await unwrap(
        scopedClient.GET('/api/v1/projects/{pid}/runs', { params: { path: { pid } }, signal }),
        '运行记录加载失败。',
      );
      return new Map(list.map((run) => [run.id, run]));
    },
  );

  return {
    repos,
    groups,
    testCounts,
    regressions,
    pendingScenario,
    runs,
    refreshing: groups.loading || repos.loading,
    refresh: () => {
      for (const request of [repos, groups, testCounts, regressions, pendingScenario, runs]) {
        request.reload();
      }
    },
  };
}

export type Workbench = ReturnType<typeof useWorkbench>;
