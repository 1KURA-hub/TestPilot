import type { Page, Route } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, key, setupMocks, SHA_NEW, sid } from './knowledgeMocks';

/** UX-6 自动修复记录与不稳定用例的模拟接口 */

type Schemas = components['schemas'];
export type Attempt = Schemas['AttemptInfo'];
export type Publication = Schemas['RepairPublication'];
export type Result = Schemas['Result-Output'];
export type FlakyItem = Schemas['Item'];
type RunReport = Schemas['RunReport'];
type PullEvent = Schemas['PullEvent'];

export const SHA_MERGE = '5'.repeat(40);
const SHA_HEAD = '4'.repeat(40);
export const LOCATOR_SID = sid(7, 18);
export const CALLERS = [key(301), key(302)];
export const INSTANCES = [key(901), key(902)];
export const CLEANUP_HASH = key(777);

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export function result(id: number, over: Partial<Result> = {}): Result {
  return {
    id,
    case_id: null,
    title: `用例 ${id}`,
    case_type: 'ui',
    category: null,
    cluster_id: null,
    data_row: null,
    duration_ms: 4200,
    error_message: 'locator button[name=提交订单] not found',
    error_type: null,
    quarantined: false,
    retry_count: 0,
    screenshot: null,
    status: 'failed',
    test_key: `ext:${id}`,
    triage: { category: 'script_outdated', repairable: true },
    ...over,
  };
}

/** 一次还没有任何进展的修复 */
export function attempt(id: number, over: Partial<Attempt> = {}): Attempt {
  return {
    id,
    result_id: 1001,
    layer: 'L1',
    parent_id: null,
    status: 'proposed',
    ops: [],
    evidence: { reason: '', trace: [], scope: null },
    usage: { prompt_tokens: 0, completion_tokens: 0, duration_ms: 0, tool_steps: 0 },
    verify: {},
    pr_url: null,
    diff: '',
    created_at: '2026-12-20T08:00:00Z',
    ...over,
  };
}

export const SCOPE = {
  repository_id: 101,
  root: 'tests/e2e',
  workdir: 'tests/e2e',
  cleanup: 'tracked',
  test_path: 'tests/e2e/specs/checkout.spec.ts',
  name: '下单成功流程',
  test_id: CALLERS[0],
  symbol: LOCATOR_SID,
  path: 'tests/e2e/pages/OrderPage.ts',
  line: 18,
  fingerprint: key(18),
  method: 'OrderPage.buy',
  callers: CALLERS,
  files: ['tests/e2e/specs/checkout.spec.ts', 'tests/e2e/specs/coupon.spec.ts'],
  instances: INSTANCES,
};

export const SCOPED_OP: Schemas['ScopedOp'] = {
  op: 'replace_locator',
  file: SCOPE.path,
  line: SCOPE.line,
  fingerprint: SCOPE.fingerprint,
  strategy: 'button',
  value: '确认下单',
  within: null,
  symbol: LOCATOR_SID,
};

function pullEvent(over: Partial<PullEvent>): PullEvent {
  return {
    action: 'publish',
    attempt: 1,
    branch: 'main',
    candidate_sha256: key(1),
    commit_sha: SHA_NEW,
    event: 'workflow_dispatch',
    full_regression: false,
    github_id: '1',
    head_branch: 'aitp/repair/7701',
    head_sha: SHA_HEAD,
    number: 108,
    run_id: 8801,
    run_number: 10,
    state: 'draft',
    workflow: '.github/workflows/quality.yml',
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
    repair_id: 302,
    baseline: SHA_NEW,
    candidate_sha256: key(1),
    artifact_sha256: key(2),
    approval_digest: key(3),
    evidence_digest: key(4),
    head_branch: 'aitp/repair/7701',
    root: SCOPE.root,
    workdir: SCOPE.workdir,
    path: SCOPE.path,
    test_path: SCOPE.test_path,
    test_id: SCOPE.test_id,
    name: SCOPE.name,
    callers: CALLERS,
    status: 'admitted',
    pr_url: 'https://github.com/devflow/app/pull/108',
    merge_sha: SHA_MERGE,
    sid: null,
    source_url: `https://github.com/devflow/app/blob/${SHA_MERGE}/${SCOPE.test_path}#L9`,
    events: [
      pullEvent({}),
      pullEvent({
        action: 'observe',
        event: 'push',
        commit_sha: SHA_MERGE,
        merge_sha: SHA_MERGE,
        run_id: 8802,
        run_number: 11,
        state: 'merged',
        group_id: 77,
        ancestry: 'identical',
        full_regression: true,
      }),
    ],
    regressions: [
      { group_id: 76, commit_sha: SHA_MERGE, outcome: 'uncollected', run_id: null, result_id: null },
      { group_id: 77, commit_sha: SHA_MERGE, outcome: 'passed', run_id: 905, result_id: 1 },
    ],
    ...over,
  };
}

/** 第二轮修复：限定在页面对象的一个方法内，验证通过并已合并 */
export function scopedAttempt(over: Partial<Attempt> = {}): Attempt {
  return attempt(302, {
    layer: 'L2',
    parent_id: 301,
    status: 'pr_opened',
    ops: [SCOPED_OP],
    evidence: {
      reason: '提交按钮的文案已经变更',
      trace: ['browser_navigate ok', 'browser_snapshot ok'],
      scope: SCOPE,
      publication: publication(),
    },
    usage: { prompt_tokens: 1200, completion_tokens: 180, duration_ms: 4200, tool_steps: 2 },
    verify: {
      passed: 3,
      file_passed: true,
      invariant: true,
      covered: INSTANCES,
      clean: true,
      cleanup_sha256: CLEANUP_HASH,
      candidate_sha256: key(1),
    },
    pr_url: 'https://github.com/devflow/app/pull/108',
    diff: [
      `--- a/${SCOPE.path}`,
      `+++ b/${SCOPE.path}`,
      '@@ -18 +18 @@',
      "-  return page.getByRole('button', { name: '提交订单' });",
      "+  return page.getByRole('button', { name: '确认下单' });",
      '',
    ].join('\n'),
    created_at: '2026-12-20T08:05:00Z',
    ...over,
  });
}

function runReport(repairs: Attempt[], results: Result[]): RunReport {
  const failed = results.filter((item) => item.status === 'failed').length;
  return {
    run: {
      id: 901,
      trigger: 'ci',
      status: 'failed',
      started_at: '2026-12-20T08:00:00Z',
      finished_at: '2026-12-20T08:01:00Z',
      duration_ms: 60_000,
      env_snapshot: { faults: {} as Schemas['Faults'], spec_version: 'external' },
    },
    ci: {
      build_id: 7701,
      repo: 'devflow/app',
      branch: 'main',
      commit_sha: SHA_NEW,
      pr_number: null,
      gate: { should_fail: failed > 0 },
      files: {},
    },
    overview: {
      total: results.length,
      passed: results.length - failed,
      failed,
      healed: 0,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      pass_rate: 0,
      pass_rate_after_heal: 0,
      p95_case_ms: 4200,
      by_type: {},
      by_category: {},
    },
    selection: null,
    analysis: { status: 'skipped', clusters: [], summary: null },
    heals: [],
    repairs,
    results,
    ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
    share_url: '/r/00000000-0000-4000-8000-000000000901',
  };
}

export interface ReportState {
  /** 可在用例中修改，刷新后生效 */
  repairs: Attempt[];
  /** 截图编号对应的状态码，没有列出的返回图片 */
  artifacts: Record<string, number>;
  requests: string[];
}

export async function setupReport(
  page: Page,
  options: {
    repairs?: Attempt[];
    results?: Result[];
    artifacts?: Record<string, number>;
    session?: 'user' | 'readonly';
  } = {},
): Promise<ReportState> {
  const results = options.results ?? [result(1001, { title: '下单成功流程' })];
  const state: ReportState = {
    repairs: options.repairs ?? [],
    artifacts: options.artifacts ?? {},
    requests: [],
  };
  const mocks = await setupMocks(page, {
    session: options.session,
    override: async (route, path) => {
      if (path === '/api/v1/runs/901/report') {
        await json(route, runReport(state.repairs, results));
        return true;
      }
      const artifact = /^\/api\/v1\/runs\/901\/artifacts\/([^/]+)$/.exec(path)?.[1];
      if (!artifact) return false;
      const status = state.artifacts[artifact] ?? 200;
      await (status === 200
        ? route.fulfill({ status, contentType: 'image/png', body: PNG })
        : apiError(route, status, 'Unavailable'));
      return true;
    },
  });
  state.requests = mocks.requests;
  return state;
}

export function flakyItem(test_key: string, over: Partial<FlakyItem> = {}): FlakyItem {
  return {
    test_key,
    title: test_key,
    sample_size: 12,
    flip_rate: 0,
    retry_pass_rate: 0,
    score: 0,
    quarantined: false,
    source: null,
    consecutive_passes: 0,
    recent: [],
    ...over,
  };
}

export const FLAKY_ITEMS: FlakyItem[] = [
  flakyItem(`ext:${key(1)}`, {
    title: '优惠券弹窗',
    quarantined: true,
    source: 'auto',
    flip_rate: 0.33,
    retry_pass_rate: 0.75,
    score: 0.58,
    consecutive_passes: 4,
    // 接口按从新到旧返回
    recent: [
      { status: 'passed', retry_count: 0, created_at: '2026-12-20T08:00:00Z' },
      { status: 'passed', retry_count: 1, created_at: '2026-12-19T08:00:00Z' },
      { status: 'failed', retry_count: 2, created_at: '2026-12-18T08:00:00Z' },
    ],
  }),
  flakyItem(`ext:${key(2)}`, {
    title: '订单导出',
    quarantined: true,
    source: 'manual',
    consecutive_passes: 2,
  }),
  flakyItem(`ext:${key(3)}`, {
    title: '支付状态刷新',
    sample_size: 4,
    retry_pass_rate: 0.7,
    score: 0.42,
  }),
  flakyItem(`ext:${key(4)}`, { title: '收货地址校验', sample_size: 0 }),
];

export async function setupFlaky(
  page: Page,
  options: {
    /** 项目编号 → 用例 */
    items?: Record<number, FlakyItem[]>;
    session?: 'user' | 'readonly';
    override?: (route: Route, path: string, method: string) => Promise<boolean> | boolean;
  } = {},
) {
  const items = structuredClone(options.items ?? { 1: FLAKY_ITEMS });
  const actions: string[] = [];
  const mocks = await setupMocks(page, {
    session: options.session,
    override: async (route, path, method) => {
      if (options.override && (await options.override(route, path, method))) return true;
      const match = /^\/api\/v1\/projects\/(\d+)\/flaky(?:\/(quarantine|release))?$/.exec(path);
      if (!match) return false;
      const list = items[Number(match[1])] ?? [];
      if (!match[2]) {
        await json(route, list);
        return true;
      }
      const testKey = (route.request().postDataJSON() as Schemas['Key']).test_key;
      actions.push(`${match[2]} ${testKey}`);
      const item = list.find((entry) => entry.test_key === testKey);
      if (!item) {
        await apiError(route, 404, 'Unknown test identity');
        return true;
      }
      // 与后端一致：释放后清空统计；返回内容不含近期执行
      item.quarantined = match[2] === 'quarantine';
      item.source = item.quarantined ? 'manual' : null;
      item.consecutive_passes = 0;
      if (!item.quarantined) {
        Object.assign(item, { sample_size: 0, flip_rate: 0, retry_pass_rate: 0, score: 0 });
      }
      await json(route, { ...item, recent: [] });
      return true;
    },
  });
  return { actions, requests: mocks.requests };
}
