import type { Page, Route } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, key, repository, SHA_NEW, SHA_OLD, sid, type Repo } from './knowledgeMocks';

/** UX-6 工作台用例的模拟接口 */

type Schemas = components['schemas'];
export type Group = Schemas['GroupView'];
export type Task = Schemas['Task'];
export type Run = Schemas['Run'];
export type Scenario = Schemas['ScenarioDetail'];

export function job(runId: number, name = 'api-tests'): Group['jobs'][number] {
  return {
    run_id: runId,
    job: name,
    root: 'tests/api',
    format: 'allure',
    matrix: {},
    shard: 1,
    exit_code: 0,
    status: 'passed',
    summary: {},
    reasons: [],
    execution_url: null,
    original_report_url: null,
  } as unknown as Group['jobs'][number];
}

export function group(id: number, over: Partial<Group> = {}): Group {
  return {
    id,
    project_id: 1,
    repository_id: 101,
    repo: 'devflow/app',
    branch: 'main',
    commit_sha: SHA_NEW,
    external_run_id: `9${id}`,
    attempt: 1,
    pr_number: null,
    created_at: '2026-12-20T08:00:00Z',
    finalized_at: '2026-12-20T08:10:00Z',
    status: 'passed',
    jobs: [job(id * 10)],
    missing: [],
    reasons: [],
    summary: { total: 20, passed: 20, failed: 0, error: 0, skipped: 0 },
    conclusion: null,
    ...over,
  };
}

export const failedGroup = (id: number, over: Partial<Group> = {}) =>
  group(id, {
    status: 'failed',
    reasons: ['test_failed'],
    summary: { total: 20, passed: 16, failed: 3, error: 1, skipped: 0 },
    ...over,
  });

/** 变更分析选出的用例；编号相同表示同一条用例 */
const selected = (n: number): Task['selection']['tests'][number] => ({
  test_id: key(300 + n),
  sid: sid(7, n),
  path: `tests/api/test_${n}.py`,
  name: `test_${n}`,
  line: n,
  instances: [key(900 + n)],
  reasons: ['git:src/orders.ts'],
});

export function regressionTask(
  id: number,
  over: Partial<Omit<Task, 'selection'>> = {},
  selection: Partial<Task['selection']> = {},
  tests: number[] = [1, 2, 3],
): Task {
  return {
    id,
    status: 'waiting',
    group_id: null,
    expires_at: null,
    ...over,
    selection: {
      root: 'tests/api',
      framework: 'pytest',
      baseline: SHA_OLD,
      commit_sha: SHA_NEW,
      full: false,
      reasons: [],
      changes: ['src/orders.ts'],
      candidates: [],
      tests: tests.map(selected),
      ...selection,
    },
  };
}

/** 有文件没有关联测试时，后端一定会转为全量 */
export const uncovered = (files: string[]): Partial<Task['selection']> => ({
  full: true,
  reasons: ['unmapped_change'],
  candidates: files,
});

export const run = (id: number, duration: number | null): Run =>
  ({ id, project_id: 1, status: 'passed', duration_ms: duration, trigger: 'ci' }) as unknown as Run;

export interface WorkbenchOptions {
  session?: 'user' | 'readonly';
  repos?: Repo[];
  groups?: Group[];
  /** 第二个项目的任务，用于切换项目的用例 */
  otherGroups?: Group[];
  /** 每个仓库的用例数 */
  tests?: Record<number, number>;
  regressions?: Record<number, Task[]>;
  runs?: Run[];
  /** 可以读取的场景，按编号查找 */
  scenarios?: Scenario[];
  /** 返回 true 表示已处理 */
  override?: (route: Route, path: string) => Promise<boolean> | boolean;
}

export async function setupWorkbench(page: Page, options: WorkbenchOptions = {}) {
  const requests: string[] = [];
  const visitor = options.session === 'readonly';
  let projectId = 1;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    requests.push(`${route.request().method()} ${path}${url.search}`);
    if (options.override && (await options.override(route, path))) return undefined;
    if (path === '/api/v1/me') {
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: projectId,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 20, runs_remaining: 5 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [
        { id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' },
        { id: 2, name: 'Minimal', sandbox_id: 'minimal-a002' },
      ]);
    }
    const select = /\/projects\/(\d+)\/select$/.exec(path);
    if (select) {
      projectId = Number(select[1]);
      return json(route, {});
    }
    if (/\/projects\/2\/repositories$/.test(path)) {
      return json(route, [repository({ id: 201, project_id: 2, full_name: 'other/repo' })]);
    }
    if (/\/projects\/2\/build-groups$/.test(path)) return json(route, options.otherGroups ?? []);
    if (/\/projects\/1\/repositories$/.test(path)) return json(route, options.repos ?? [repository()]);
    if (/\/projects\/1\/build-groups$/.test(path)) return json(route, options.groups ?? []);
    if (/\/projects\/1\/runs$/.test(path)) return json(route, options.runs ?? []);
    const repo = /\/repositories\/(\d+)\/(tests|regressions)$/.exec(path);
    if (repo?.[2] === 'tests') {
      const total = options.tests?.[Number(repo[1])] ?? 0;
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const size = Math.min(Number(url.searchParams.get('limit') ?? 50), Math.max(0, total - offset));
      return json(route, Array.from({ length: size }, (_, i) => ({ sid: `7-${offset + i}` })));
    }
    if (repo) return json(route, options.regressions?.[Number(repo[1])] ?? []);
    const scenario = /\/scenarios\/(\d+)$/.exec(path);
    if (scenario) {
      const found = options.scenarios?.find((item) => item.id === Number(scenario[1]));
      return found ? json(route, found) : apiError(route, 404, 'Unknown scenario');
    }
    return json(route, []);
  });
  return requests;
}
