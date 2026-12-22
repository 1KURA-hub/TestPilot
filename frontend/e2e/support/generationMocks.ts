import type { Page } from '@playwright/test';
import type { components } from '../../src/api/schema';
import {
  apiError,
  entry,
  json,
  setupMocks,
  sid,
  SHA_NEW,
  type Entry,
  type Publication,
} from './knowledgeMocks';

/** UX-6 生成任务与授权弹窗用例的模拟接口：生成任务 #90，来自场景 #70 */

type Schemas = components['schemas'];
export type Generation = Schemas['app__api__v1__generations__Detail'];
export type Attempt = Schemas['Attempt'];
export type Evidence = Schemas['Evidence'];
export type Scenario = Schemas['ScenarioDetail'];
export type UIResult = Schemas['UIResult'];
type Framework = Scenario['request']['framework'];
type Check = Schemas['Check'];
type Reuse = Schemas['ScenarioReuse'];

export const REPORT_URL = 'https://github.com/devflow/app/actions/runs/9';

/** 编号（即 sid 序号）、名称、类型、路径、签名、依赖的编号 */
type SymbolRow = [number, string, string, string, string, number[]];

/** 两种框架各一组可以完成授权的测试封装 */
const SYMBOLS: Record<Framework, SymbolRow[]> = {
  pytest: [
    [1, 'auth_client', 'fixture', 'tests/api/conftest.py', '()', []],
    [2, 'OrderClient', 'client', 'tests/api/clients/order.py', '()', []],
    [3, 'OrderClient.get', 'method', 'tests/api/clients/order.py', '(order_id)', []],
  ],
  playwright: [
    [11, 'appTest', 'custom_test', 'tests/e2e/fixtures.ts', '()', [12, 14]],
    [12, 'feedPage', 'fixture', 'tests/e2e/fixtures.ts', '(page)', [13]],
    [13, 'FeedPage', 'page', 'tests/e2e/pages/FeedPage.ts', '(page)', [15]],
    [14, 'data', 'fixture', 'tests/e2e/fixtures.ts', '()', [16]],
    [15, 'FeedPage.submit', 'method', 'tests/e2e/pages/FeedPage.ts', '(title)', []],
    [16, 'DataHelper', 'class', 'tests/e2e/pages/DataHelper.ts', '()', [17]],
    [17, 'DataHelper.track', 'method', 'tests/e2e/pages/DataHelper.ts', '(id)', []],
  ],
};

export const reuse = ([n, name, kind, path, signature, dependencies]: SymbolRow): Reuse => ({
  sid: sid(7, n),
  name,
  kind,
  path,
  signature,
  scope: path,
  source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/${path}#L${n}`,
  dependency_ids: dependencies.map((item) => sid(7, item)),
  cleanup: [],
  cleanup_status: 'verified',
});

/** 知识库中的同一批封装，加上每种框架一条可用于回归的已有测试 */
const ENTRIES: Entry[] = [
  ...(['pytest', 'playwright'] as const).flatMap((framework) =>
    SYMBOLS[framework].map(([n, name, kind, path, signature]) =>
      entry(n, {
        name,
        kind: kind as Entry['kind'],
        path,
        signature,
        framework,
        root: framework === 'pytest' ? 'tests/api' : 'tests/e2e',
      }),
    ),
  ),
  entry(4, {
    name: 'test_get_order',
    kind: 'test',
    path: 'tests/api/test_order.py',
    dependency_ids: [sid(7, 1)],
  }),
  entry(18, {
    name: 'existing feed flow',
    kind: 'test',
    path: 'tests/e2e/feed.spec.ts',
    framework: 'playwright',
    root: 'tests/e2e',
    dependency_ids: [sid(7, 11), sid(7, 12)],
  }),
];

const NATIVE: Record<Framework, Schemas['ApprovedNative']> = {
  pytest: {
    intent: {
      fixture: sid(7, 1),
      client: sid(7, 2),
      method: sid(7, 3),
      regression: sid(7, 4),
      assertion: null,
      receiver: 'fixture',
      arguments: { order_id: 'A-1001' },
      expected_status: 404,
    },
    hashes: { [sid(7, 1)]: '1'.repeat(64), [sid(7, 2)]: '2'.repeat(64) },
  },
  playwright: {
    intent: {
      framework: 'playwright',
      entry: sid(7, 11),
      fixture: sid(7, 12),
      page: sid(7, 13),
      component: null,
      field: null,
      method: sid(7, 15),
      arguments: ['草稿标题'],
      expected: '已发布',
      data_fixture: sid(7, 14),
      track: sid(7, 17),
      regression: sid(7, 18),
    },
    hashes: { [sid(7, 11)]: '1'.repeat(64) },
  },
};

export function scenario(
  framework: Framework,
  over: { status?: Scenario['current']['status']; expected?: string; symbolIds?: string[] } = {},
): Scenario {
  const symbols = SYMBOLS[framework].map(reuse);
  const status = over.status ?? 'pending';
  return {
    id: 70,
    repository_id: 101,
    snapshot_id: 7,
    stale: false,
    request: {
      root: framework === 'pytest' ? 'tests/api' : 'tests/e2e',
      framework,
      commit_sha: SHA_NEW,
      target_path: framework === 'pytest' ? 'tests/api/test_missing_order.py' : 'tests/e2e/draft.spec.ts',
      kind: 'requirement',
      requirement: '补充一条异常场景',
      approved_refs: [],
    },
    current: {
      version: 1,
      author_id: 1,
      created_at: '2026-12-20T08:00:00Z',
      action: 'create',
      status,
      evidence: {
        native: status === 'confirmed' ? NATIVE[framework] : null,
        design: {
          goal: '补充一条异常场景',
          preconditions: [],
          operation: framework === 'pytest' ? '查询订单' : '提交草稿',
          condition: '已登录',
          partition: '普通输入',
          expectations: [
            { expected: over.expected ?? (framework === 'pytest' ? '404' : '已发布'), source: 'request' },
          ],
          symbol_ids: over.symbolIds ?? symbols.map((item) => item.sid),
          cleanup: '结束后删除创建的数据',
          gaps: [],
        },
        coverage: 'candidate',
        confidence_reason: '未发现同条件的完整覆盖',
        matches: [],
        references: [
          { ref: 'request', text: '补充一条异常场景', origin: 'requirement', sid: null, source_url: null },
        ],
        symbols,
        blockers: [],
        knowledge_digest: 'd'.repeat(64),
        duplicate_sid: null,
        model_status: 'manual',
        ai: null,
      },
    },
    history: [],
  };
}

export function check(over: Partial<Check> = {}): Check {
  return { exit_code: 0, collected: 1, passed: 1, skipped: 0, retries: 0, failure: null, ...over };
}

export function uiResult(phase: UIResult['phase'], over: Partial<UIResult> = {}): UIResult {
  return {
    phase,
    report_sha256: 'b'.repeat(64),
    screenshot_sha256: null,
    failure_step: null,
    residue: phase === 'collecting' ? null : 'absent',
    ...over,
  };
}

/** 默认是全部通过的证据 */
export function evidence(framework: Framework, over: Partial<Evidence> = {}): Evidence {
  const isUi = framework === 'playwright';
  return {
    candidate_sha256: 'c'.repeat(64),
    artifact_sha256: 'e'.repeat(64),
    added_lines: 12,
    diff: isUi
      ? { intent_sha256: 'a'.repeat(64), method: sid(7, 15), tracked: true }
      : {
          fixture: 'auth_client',
          method: 'get',
          parameters: ['order_id'],
          expected_status: 404,
          selection: 'reviewed',
        },
    collection: check({ passed: 0 }),
    project_exit_code: 0,
    targets: [check(), check(), check()],
    regression: check(),
    counterexample: check({ exit_code: 1, passed: 0, failure: 'assertion' }),
    registered_count: 2,
    cleanup: [
      { kind: 'order', resource_hash: '3'.repeat(64), removed: true, residue: 'absent' },
      { kind: 'environment', resource_hash: '4'.repeat(64), removed: true, residue: 'absent' },
    ],
    interruption: null,
    ui: isUi
      ? [
          uiResult('collecting'),
          uiResult('validating'),
          uiResult('validating'),
          uiResult('validating'),
          uiResult('regression'),
          uiResult('counterexample', { failure_step: 'assertion', screenshot_sha256: 'f'.repeat(64) }),
        ]
      : [],
    ui_blocker: null,
    ...over,
  };
}

export function attempt(
  status: Attempt['status'],
  proof: Evidence | null = null,
  over: Partial<Attempt> = {},
): Attempt {
  return {
    number: 1,
    status,
    // 截图是否过期按当前时间计算
    created_at: new Date().toISOString(),
    expires_at: null,
    report_url: REPORT_URL,
    evidence: proof,
    ...over,
  };
}

export function generation(
  framework: Framework,
  attempts: Attempt[],
  over: Partial<Generation> = {},
): Generation {
  const source = scenario(framework, { status: 'confirmed' });
  const verified = attempts[attempts.length - 1]?.status === 'verified';
  return {
    id: 90,
    scenario_id: source.id,
    repository_id: source.repository_id,
    snapshot_id: source.snapshot_id,
    request: source.request,
    approval: source.current,
    expected_collection: 1,
    stale: false,
    retryable: false,
    publish_blockers: verified ? [] : ['verification_required'],
    publication: null,
    attempts,
    ...over,
  };
}

export interface GenerationState {
  /** 可在用例中替换，下次读取时生效 */
  generation: Generation | null;
  /** 读取生成任务时返回的错误状态码 */
  failStatus: number | null;
  retries: number;
  reviews: Array<Schemas['ScenarioReview']>;
}

export async function setupGeneration(
  page: Page,
  options: {
    session?: 'user' | 'readonly';
    generation?: Generation;
    scenario?: Scenario;
    /** 关联测试详情中显示的来源记录 */
    publications?: Publication[];
    /** 打开「显示技术细节」偏好 */
    showTechDetails?: boolean;
    /** 返回新的生成任务表示重试成功，返回 null 表示冲突（409） */
    onRetry?: (count: number) => Promise<Generation | null>;
  } = {},
): Promise<GenerationState> {
  const state: GenerationState = {
    generation: options.generation ?? null,
    failStatus: null,
    retries: 0,
    reviews: [],
  };
  let current = options.scenario;
  if (options.showTechDetails) {
    await page.addInitScript(() => window.localStorage.setItem('aitp-pref-tech-details', 'true'));
  }
  await setupMocks(page, {
    session: options.session,
    entries: ENTRIES,
    publications: options.publications,
    override: async (route, path, method) => {
      if (/^\/api\/v1\/generations\/\d+$/.test(path) && state.failStatus) {
        await apiError(route, state.failStatus, 'Upstream error');
        return true;
      }
      if (path === '/api/v1/generations/90' && state.generation) {
        await json(route, state.generation);
        return true;
      }
      if (path === '/api/v1/generations/90/retry' && options.onRetry) {
        state.retries += 1;
        const next = await options.onRetry(state.retries);
        if (next) state.generation = next;
        await (next ? json(route, next) : apiError(route, 409, 'Attempt cannot be retried'));
        return true;
      }
      if (path === '/api/v1/scenarios/70' && current) {
        await json(route, current);
        return true;
      }
      if (path === '/api/v1/scenarios/70/generations' && method === 'GET') {
        await json(route, { enabled: true, reasons: [], generation_id: state.generation?.id ?? null });
        return true;
      }
      if (path === '/api/v1/scenarios/70/review' && method === 'POST' && current) {
        const body = route.request().postDataJSON() as Schemas['ScenarioReview'];
        state.reviews.push(body);
        current = { ...scenario(current.request.framework, { status: 'confirmed' }), history: [current.current] };
        await json(route, current);
        return true;
      }
      if (path === '/api/v1/repositories/101/tests') {
        const framework = new URL(route.request().url()).searchParams.get('framework');
        await json(route, ENTRIES.filter((item) => item.kind === 'test' && item.framework === framework));
        return true;
      }
      return false;
    },
  });
  return state;
}
