import type { Page } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, repository, sync, SHA_NEW, SHA_OLD, type Publication, type Sync } from './knowledgeMocks';

/** UX-6 AI 用例设计与 Draft PR 提交用例的模拟接口 */

type Schemas = components['schemas'];
export type Scenario = Schemas['ScenarioDetail'];
export type Generation = Schemas['app__api__v1__generations__Detail'];
export type PullEvent = Schemas['PullEvent'];
export type Regression = Schemas['Regression'];
type Check = Schemas['Check'];

export const SHA_MERGE = 'd4'.repeat(20);
const SYMBOL = `7-${'1'.repeat(64)}`;

export function scenario(
  id: number,
  over: {
    status?: Scenario['current']['status'];
    stale?: boolean;
    request?: Partial<Scenario['request']>;
    evidence?: Partial<Schemas['ScenarioAssessment']>;
  } = {},
): Scenario {
  return {
    id,
    repository_id: 101,
    snapshot_id: 7,
    stale: over.stale ?? false,
    request: {
      root: 'tests/api',
      framework: 'pytest',
      commit_sha: SHA_NEW,
      target_path: 'tests/api/test_new_scenario.py',
      kind: 'requirement',
      requirement: `需求 ${id}：未登录用户发帖应返回 401`,
      approved_refs: [],
      ...over.request,
    },
    current: {
      version: 1,
      author_id: 1,
      created_at: '2026-12-20T08:00:00Z',
      action: 'create',
      status: over.status ?? 'pending',
      evidence: {
        native: null,
        design: {
          goal: `场景目标 ${id}`,
          preconditions: [],
          operation: '发帖',
          condition: '未登录',
          partition: '普通标题',
          expectations: [{ expected: '401', source: 'request' }],
          symbol_ids: [SYMBOL],
          cleanup: '只读操作，不产生数据',
          gaps: [],
        },
        coverage: 'candidate',
        confidence_reason: '未发现同条件的完整覆盖',
        matches: [],
        references: [
          { ref: 'request', text: '未登录用户发帖应返回 401', origin: 'requirement', sid: null, source_url: null },
        ],
        symbols: [
          {
            sid: SYMBOL,
            name: 'auth_client',
            kind: 'fixture',
            path: 'tests/api/conftest.py',
            signature: '()',
            scope: 'tests/api',
            source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/api/conftest.py#L5`,
            dependency_ids: [],
            cleanup: [],
            cleanup_status: 'verified',
          },
        ],
        blockers: [],
        knowledge_digest: 'd'.repeat(64),
        duplicate_sid: null,
        model_status: 'generated',
        ai: { cache_hit: false, latency_ms: 900, tokens: 512 },
        ...over.evidence,
      },
    },
    history: [],
  };
}

const check = (passed = 1): Check => ({
  exit_code: passed ? 0 : 1,
  collected: 1,
  passed,
  skipped: 0,
  retries: 0,
  failure: passed ? null : 'assertion',
});

/** 默认是已通过验证、可以提交的生成任务 */
export function generation(over: Partial<Generation> = {}, status: Schemas['Attempt']['status'] = 'verified'): Generation {
  const item = scenario(70, { status: 'confirmed' });
  return {
    id: 701,
    scenario_id: item.id,
    repository_id: 101,
    snapshot_id: 7,
    request: item.request,
    approval: item.current,
    expected_collection: 1,
    stale: false,
    retryable: false,
    publish_blockers: [],
    publication: null,
    attempts: [
      {
        number: 1,
        status,
        created_at: '2026-12-20T09:00:00Z',
        expires_at: null,
        report_url: null,
        evidence:
          status === 'verified'
            ? {
                candidate_sha256: 'c'.repeat(64),
                artifact_sha256: 'e'.repeat(64),
                added_lines: 12,
                diff: null,
                collection: { ...check(0), exit_code: 0, failure: null },
                project_exit_code: 0,
                targets: [check(), check(), check()],
                regression: check(),
                counterexample: check(0),
                cleanup: [
                  { kind: 'environment', resource_hash: 'f'.repeat(64), removed: true, residue: 'absent' },
                ],
                registered_count: 1,
                interruption: null,
                ui: [],
                ui_blocker: null,
              }
            : null,
      },
    ],
    ...over,
  };
}

export function publication(over: Partial<Publication> = {}): Publication {
  return {
    project_id: 1,
    repository_id: 101,
    github_id: '1',
    repo: 'devflow/app',
    workflow: '.github/workflows/quality.yml',
    branch: 'main',
    generation_id: 701,
    scenario_id: 70,
    version: 1,
    attempt: 1,
    baseline: SHA_OLD,
    candidate_sha256: 'c'.repeat(64),
    artifact_sha256: 'e'.repeat(64),
    approval_digest: 'a'.repeat(64),
    evidence_digest: 'b'.repeat(64),
    head_branch: 'aitp/101-701',
    root: 'tests/api',
    workdir: 'tests/api',
    path: 'tests/api/test_new_scenario.py',
    name: 'test_unauthenticated_post',
    status: 'requested',
    pr_url: null,
    merge_sha: null,
    sid: null,
    test_id: null,
    source_url: null,
    events: [],
    regressions: [],
    ...over,
  };
}

export function pullEvent(over: Partial<PullEvent> = {}): PullEvent {
  return {
    github_id: '1',
    workflow: '.github/workflows/quality.yml',
    branch: 'main',
    event: 'workflow_dispatch',
    commit_sha: SHA_OLD,
    run_id: 601,
    run_number: 1,
    attempt: 1,
    action: 'publish',
    number: 71,
    head_branch: 'aitp/101-701',
    head_sha: SHA_NEW,
    candidate_sha256: 'c'.repeat(64),
    state: 'draft',
    merge_sha: null,
    group_id: null,
    ancestry: null,
    full_regression: false,
    ...over,
  };
}

export const regression = (outcome: Regression['outcome'], over: Partial<Regression> = {}): Regression => ({
  group_id: 94,
  commit_sha: SHA_MERGE,
  outcome,
  run_id: null,
  result_id: null,
  ...over,
});

export interface DesignOptions {
  session?: 'user' | 'readonly';
  /** 打开「显示技术细节」偏好 */
  showTechDetails?: boolean;
  repos?: ReturnType<typeof repository>[];
  syncs?: Sync[];
  scenarios?: Scenario[];
  /** 场景 70 已有的生成任务；不提供时表示还没有生成 */
  generation?: Generation | null;
  /** 创建场景时等待放行后返回的结果 */
  onCreate?: () => Promise<{ status: number; message: string }>;
  /** 申请创建 Draft PR 时返回的错误 */
  publishError?: { status: number; message: string };
}

export interface DesignState {
  writes: string[];
  /** 可在用例中替换，下次读取时生效 */
  generation: Generation | null;
}

export async function setupDesign(page: Page, options: DesignOptions = {}): Promise<DesignState> {
  const state: DesignState = { writes: [], generation: options.generation ?? null };
  const visitor = options.session === 'readonly';
  if (options.showTechDetails) {
    await page.addInitScript(() => window.localStorage.setItem('aitp-pref-tech-details', 'true'));
  }
  await page.route('**/api/v1/**', async (route) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname;
    if (method !== 'GET') state.writes.push(`${method} ${path}`);
    if (path === '/api/v1/me') {
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: 1,
        sandbox_id: visitor ? null : 'devflow-a001',
        expires_at: null,
        settings: null,
        quota: { ai_remaining: 5, runs_remaining: 5 },
        llm_mode: 'live',
      });
    }
    if (path === '/api/v1/projects') {
      return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' }]);
    }
    // 只读访客只能读取
    if (visitor && method !== 'GET') return apiError(route, 401, 'Login required');
    if (path === '/api/v1/projects/1/repositories') return json(route, options.repos ?? [repository()]);
    if (/\/repositories\/\d+\/syncs$/.test(path)) return json(route, options.syncs ?? [sync(7)]);
    if (/\/repositories\/\d+\/knowledge$/.test(path)) {
      return json(route, { symbols: [], notes: [], documents: [] });
    }
    if (/\/repositories\/\d+\/scenarios$/.test(path) && method === 'POST' && options.onCreate) {
      const { status, message } = await options.onCreate();
      return apiError(route, status, message);
    }
    if (/^\/api\/v1\/scenarios\/\d+\/generations$/.test(path)) {
      if (method === 'POST') {
        state.generation = generation({ publish_blockers: ['verification_required'] }, 'waiting');
        return json(route, state.generation);
      }
      return json(route, { enabled: true, reasons: [], generation_id: state.generation?.id ?? null });
    }
    if (path === '/api/v1/generations/701/publish' && options.publishError) {
      return apiError(route, options.publishError.status, options.publishError.message);
    }
    const one = /^\/api\/v1\/scenarios\/(\d+)$/.exec(path);
    if (one) {
      const item = options.scenarios?.find((row) => row.id === Number(one[1]));
      return item ? json(route, item) : apiError(route, 404, 'Unknown scenario');
    }
    if (path === '/api/v1/generations/701' && state.generation) return json(route, state.generation);
    return json(route, []);
  });
  return state;
}
