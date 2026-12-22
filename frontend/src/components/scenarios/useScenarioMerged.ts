import { useEffect, useState } from 'react';
import { createApiClient } from '../../api/client';
import { isMerged } from '../generations/publicationUtils';
import type { ScenarioDetail } from './scenarioUtils';

// 查询失败时由调用处说明，不弹出提示
const scopedClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 500, 502, 503, 504],
  silentNetwork: true,
});

/** loading：还在查询；unknown：查询失败，不能当作没有合并 */
export type MergeState = 'loading' | 'merged' | 'unmerged' | 'unknown';

/**
 * 已过期的场景，生成的测试是否已经合并。
 * 代码合并并重新同步后场景一定会过期，这时不需要重新设计。场景接口不返回发布状态，需要另外查询。
 */
export function useScenarioMerged(scenario: ScenarioDetail): MergeState {
  const needed = scenario.stale && scenario.current.status === 'confirmed';
  const [state, setState] = useState<MergeState>('loading');

  useEffect(() => {
    if (!needed) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async (): Promise<MergeState> => {
      const { data } = await scopedClient.GET('/api/v1/scenarios/{id}/generations', {
        params: { path: { id: scenario.id } },
        signal,
      });
      if (!data) return 'unknown';
      if (!data.generation_id) return 'unmerged';
      const { data: generation } = await scopedClient.GET('/api/v1/generations/{id}', {
        params: { path: { id: data.generation_id } },
        signal,
      });
      if (!generation) return 'unknown';
      return isMerged(generation.publication) ? 'merged' : 'unmerged';
    };
    load()
      .catch((): MergeState => 'unknown')
      .then((result) => {
        if (!signal.aborted) setState(result);
      });
    return () => controller.abort();
  }, [needed, scenario]);

  return needed ? state : 'unmerged';
}
