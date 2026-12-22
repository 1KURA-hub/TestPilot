import { expect, test, type Page, type Route } from '@playwright/test';
import type { components } from '../src/api/schema';
import { extractGenerationApiError, getVerifyState } from '../src/components/generations/generationUtils';
import {
  canSendToModel,
  describeApiError,
  describeBlocker,
  describeSource,
  explainInvalidSource,
  extractScenarioApiError,
  formatSnapshotLabel,
  pickDefaultRepo,
  recommendTargetPath,
  toSingleLine,
  validatePlainLanguageIntent,
  validateTargetPath,
} from '../src/components/scenarios/scenarioUtils';

/**
 * UX-3：AI 用例设计三步流程（描述需求 → 审核场景 → 验证与提交）与只读模式。
 * 全部使用 page.route() 模拟接口，运行时使用 pnpm dev（不要开启 VITE_USE_MSW）。
 */

type Schemas = components['schemas'];
type Repository = Schemas['RepositoryView'];
type Root = Repository['roots'][number];
type Progress = Schemas['Progress'];
type Scenario = Schemas['ScenarioDetail'];
type Assessment = Schemas['ScenarioAssessment'];
type Create = Schemas['ScenarioCreate'];
type Entry = Schemas['Entry'];

const SHA = 'b2'.repeat(20);
const SHA_OLD = 'a1'.repeat(20);
const sid = (n: number) => `7-${String(n).repeat(64).slice(0, 64)}`;

/* ---------- 数据构造 ---------- */

function root(overrides: Partial<Root> = {}): Root {
  return {
    root: 'tests/api',
    framework: 'pytest',
    workdir: 'tests/api',
    case_paths: ['tests/api/tests'],
    helper_paths: ['tests/api/conftest.py'],
    discovery: ['test_*.py'],
    reports: [],
    preview_environment: null,
    cleanup: 'fixture',
    source: 'detected',
    issues: [],
    ...overrides,
  } as Root;
}

function repo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: 101,
    project_id: 1,
    github_id: '1',
    full_name: 'devflow/app',
    default_branch: 'main',
    workflow: '.github/workflows/quality.yml',
    status: 'ready',
    commit_sha: SHA,
    synced_at: '2026-12-20T08:00:00Z',
    workflows: [],
    issues: [],
    roots: [root(), root({ root: 'tests/e2e', framework: 'playwright', case_paths: ['tests/e2e/specs'], discovery: ['*.spec.ts'], cleanup: 'tracked' })],
    ...overrides,
  } as Repository;
}

function sync(overrides: Partial<Progress> = {}): Progress {
  return {
    id: 7,
    root: 'tests/api',
    framework: 'pytest',
    commit_sha: SHA,
    status: 'published',
    run_number: 12,
    attempt: 1,
    pr_number: 0,
    received: 1,
    total: 1,
    // 按本地时间构造，任何时区都显示为 12-20
    created_at: new Date(2026, 11, 20, 12).toISOString(),
    issues: [],
    ...overrides,
  };
}

function entry(n: number, overrides: Partial<Entry> = {}): Entry {
  return {
    sid: sid(n),
    root: 'tests/api',
    framework: 'pytest',
    commit_sha: SHA,
    pr_number: 0,
    path: 'tests/api/conftest.py',
    line: 5,
    kind: 'fixture',
    name: 'auth_client',
    signature: '()',
    scope: 'tests/api',
    content_hash: '1'.repeat(64),
    dependencies: [],
    dependency_ids: [],
    unresolved: [],
    setup: [],
    resources: [],
    cleanup: [],
    cleanup_check: null,
    parameterized: false,
    fixture_scope: null,
    instances: [],
    collected: false,
    evidence: 'static',
    cleanup_status: 'verified',
    needs_review: false,
    test_id: null,
    source_url: 'https://github.com/devflow/app/blob/main/tests/api/conftest.py#L5',
    ...overrides,
  } as Entry;
}

const NOTE = { id: 9, sid: sid(1), content: '发帖前必须登录，否则返回 401', author_id: 1, created_at: '2026-12-18T00:00:00Z', source: 'human' as const };
const MATERIALS = [
  { chunk_id: 12, doc_type: 'requirement', title: '发帖需求说明', snippet: '未登录用户发帖返回 401，不产生帖子。' },
  { chunk_id: 34, doc_type: 'openapi', title: '发帖接口文档', snippet: 'POST /posts 需要登录。' },
];

function scenario(
  id: number,
  options: {
    status?: Scenario['current']['status'];
    stale?: boolean;
    evidence?: Partial<Assessment>;
    request?: Partial<Scenario['request']>;
  } = {},
): Scenario {
  const evidence: Assessment = {
    native: null,
    design: {
      goal: '未登录用户不能发帖',
      preconditions: ['存在一个普通用户'],
      operation: '发帖',
      condition: '未登录',
      partition: '普通标题',
      expectations: [{ expected: '401', source: 'chunk:12' }],
      symbol_ids: [sid(1)],
      cleanup: '只读操作，不产生数据',
      gaps: [],
    },
    coverage: 'candidate',
    confidence_reason: '未发现同条件的完整覆盖',
    matches: [],
    references: [
      { ref: 'request', text: '未登录用户发帖应返回 401', origin: 'requirement', sid: null, source_url: null },
      { ref: 'chunk:12', text: '未登录用户发帖返回 401，不产生帖子。', origin: 'requirement / 发帖需求说明', sid: null, source_url: null },
    ],
    symbols: [
      {
        sid: sid(1),
        name: 'auth_client',
        kind: 'fixture',
        path: 'tests/api/conftest.py',
        signature: '()',
        scope: 'tests/api',
        source_url: 'https://github.com/devflow/app/blob/main/tests/api/conftest.py#L5',
        dependency_ids: [],
        cleanup: [],
        cleanup_status: 'verified',
      },
    ],
    blockers: [],
    knowledge_digest: 'd'.repeat(64),
    duplicate_sid: null,
    model_status: 'generated',
    ai: { cache_hit: false, latency_ms: 900, tokens: 500 },
    ...options.evidence,
  };
  return {
    id,
    repository_id: 101,
    snapshot_id: 7,
    stale: options.stale ?? false,
    request: {
      root: 'tests/api',
      framework: 'pytest',
      commit_sha: SHA,
      target_path: 'tests/api/tests/test_new_scenario.py',
      kind: 'requirement',
      requirement: '未登录用户发帖应返回 401',
      approved_refs: ['chunk:12'],
      ...options.request,
    },
    current: {
      version: 1,
      author_id: 1,
      created_at: '2026-12-20T08:00:00Z',
      action: 'create',
      status: options.status ?? 'pending',
      evidence,
    },
    history: [],
  };
}

function check(passed = 1) {
  return { exit_code: passed ? 0 : 1, collected: 1, passed, skipped: 0, retries: 0, failure: passed ? null : 'assertion' };
}

function generation(id: number, status: Schemas['Attempt']['status']) {
  const verified = status === 'verified';
  const done = verified || status === 'assertion_failed';
  const item = scenario(70, { status: 'confirmed' });
  return {
    id,
    scenario_id: 70,
    repository_id: 101,
    snapshot_id: 7,
    request: item.request,
    approval: item.current,
    expected_collection: 1,
    stale: false,
    retryable: status === 'expired' || status === 'failed',
    publish_blockers: verified ? [] : ['verification_required'],
    publication: null,
    attempts: [
      {
        number: 1,
        status,
        created_at: '2026-12-20T09:00:00Z',
        expires_at: '2026-12-20T09:10:00Z',
        report_url: 'https://github.com/devflow/app/actions/runs/9',
        evidence: done
          ? {
              candidate_sha256: 'c'.repeat(64),
              artifact_sha256: 'e'.repeat(64),
              added_lines: 12,
              diff: null,
              collection: { ...check(0), exit_code: 0, failure: null },
              project_exit_code: 0,
              targets: [check(), check(), check(verified ? 1 : 0)],
              regression: check(),
              counterexample: check(0),
              cleanup: [{ kind: 'environment', resource_hash: 'f'.repeat(64), removed: true, residue: 'absent' }],
              registered_count: 1,
              interruption: null,
              ui: [],
              ui_blocker: null,
            }
          : null,
      },
    ],
  };
}

/* ---------- 接口模拟 ---------- */

interface MockOptions {
  readonly?: boolean;
  repos?: Repository[];
  syncs?: Progress[] | (() => Progress[]);
  symbols?: Entry[];
  notes?: Schemas['Annotation'][] | ((framework: string) => Schemas['Annotation'][]);
  documents?: Schemas['Material'][];
  scenarios?: Scenario[];
  /** 各接口的响应延迟（毫秒），用于复现竞态 */
  delay?: { knowledge?: number; scenario?: number; review?: number };
  /** 创建接口的失败响应 */
  createError?: { status: number; message: string; times?: number };
  availability?: { enabled: boolean; reasons: string[]; generation_id: number | null };
  generationStatus?: Schemas['Attempt']['status'];
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
const apiError = (route: Route, status: number, message: string) =>
  json(route, { error: { code: `http_${status}`, message, request_id: 'r' } }, status);

async function setupMocks(page: Page, options: MockOptions = {}) {
  const store = new Map((options.scenarios ?? []).map((item) => [item.id, item]));
  const created: Create[] = [];
  const writes: string[] = [];
  let loggedIn = false;
  let createFailures = 0;
  const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() !== 'GET') writes.push(`${request.method()} ${path}`);
    if (path === '/api/v1/me') {
      const visitor = Boolean(options.readonly) && !loggedIn;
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
    if (path === '/api/v1/auth/login') {
      loggedIn = true;
      return json(route, {});
    }
    if (path === '/api/v1/projects') return json(route, [{ id: 1, name: 'DevFlow', sandbox_id: 'devflow-a001' }]);
    if (path === '/api/v1/projects/1/repositories') return json(route, options.repos ?? [repo()]);
    if (/\/repositories\/\d+\/syncs$/.test(path)) {
      const framework = url.searchParams.get('framework');
      const syncs = typeof options.syncs === 'function' ? options.syncs() : options.syncs;
      return json(route, syncs ?? [sync({ framework: framework ?? 'pytest', root: url.searchParams.get('root') ?? 'tests/api' })]);
    }
    if (/\/repositories\/\d+\/knowledge$/.test(path)) {
      const q = url.searchParams.get('q') ?? '';
      const kind = url.searchParams.get('kind');
      const symbols = (options.symbols ?? [entry(1)]).filter(
        (item) => (!kind || item.kind === kind) && (!q || `${item.name} ${item.path}`.includes(q)),
      );
      const framework = url.searchParams.get('framework') ?? 'pytest';
      const notes = typeof options.notes === 'function' ? options.notes(framework) : (options.notes ?? [NOTE]);
      const documents = options.documents ?? MATERIALS;
      await wait(options.delay?.knowledge);
      return json(route, {
        symbols,
        notes: notes.filter((item) => item.content.includes(q)),
        documents: q ? documents.filter((item) => item.snippet.includes(q)) : [],
      });
    }
    if (/\/repositories\/\d+\/scenarios$/.test(path) && request.method() === 'POST') {
      created.push(request.postDataJSON() as Create);
      if (options.createError && createFailures < (options.createError.times ?? Infinity)) {
        createFailures += 1;
        return apiError(route, options.createError.status, options.createError.message);
      }
      const next = scenario(50, { request: request.postDataJSON() as Create });
      store.set(50, next);
      return json(route, next, 201);
    }
    const review = path.match(/^\/api\/v1\/scenarios\/(\d+)\/review$/);
    if (review) {
      const item = store.get(Number(review[1]))!;
      const body = request.postDataJSON() as Schemas['ScenarioReview'];
      const status = ({ confirm: 'confirmed', reject: 'rejected', duplicate: 'duplicate', edit: 'pending' } as const)[body.action];
      const next: Scenario = {
        ...item,
        current: { ...item.current, version: item.current.version + 1, action: body.action, status, evidence: { ...item.current.evidence, duplicate_sid: body.duplicate_sid ?? null } },
        history: [...item.history, item.current],
      };
      store.set(item.id, next);
      await wait(options.delay?.review);
      return json(route, next);
    }
    if (/^\/api\/v1\/scenarios\/\d+\/generations$/.test(path)) {
      if (request.method() === 'POST') return json(route, generation(90, 'waiting'));
      return json(route, options.availability ?? { enabled: true, reasons: [], generation_id: options.generationStatus ? 90 : null });
    }
    const one = path.match(/^\/api\/v1\/scenarios\/(\d+)$/);
    if (one) {
      const item = store.get(Number(one[1]));
      await wait(options.delay?.scenario);
      return item ? json(route, item) : apiError(route, 404, 'Unknown scenario');
    }
    if (path === '/api/v1/generations/90') return json(route, generation(90, options.generationStatus ?? 'waiting'));
    return json(route, []);
  });
  return { created, writes };
}

const requirementBox = (page: Page) => page.getByRole('textbox', { name: '你想测试什么？' });
const consentBox = (page: Page) => page.getByRole('checkbox', { name: '同意将以下内容发送给 AI 模型' });
const submitButton = (page: Page) => page.getByRole('button', { name: '生成测试场景' });

/** 主界面不得出现的内部编号与技术词；展开「技术信息」后才允许 */
const INTERNAL_TERMS = /chunk:|note:\d|commit|sha|snapshot|快照|租约|Runner|symbol_ids|expectations|已冻结|\b[a-f0-9]{7,}\b/i;

/* ---------- 纯函数 ---------- */

test.describe('UX-3 数据推导', () => {
  test('推荐路径符合命名规则，并避开已有文件', () => {
    expect(recommendTargetPath(root(), 'pytest')).toBe('tests/api/tests/test_new_scenario.py');
    expect(recommendTargetPath(root(), 'pytest', new Set(['tests/api/tests/test_new_scenario.py']))).toBe(
      'tests/api/tests/test_new_scenario_2.py',
    );
    expect(recommendTargetPath(root({ discovery: ['*_test.py'] }), 'pytest')).toBe('tests/api/tests/new_scenario_test.py');
    expect(
      recommendTargetPath(root({ framework: 'playwright', case_paths: ['e2e/'], discovery: ['*.check.ts'] }), 'playwright'),
    ).toBe('e2e/new_scenario.check.ts');
  });

  test('用例目录为仓库根目录时，推荐的路径可以通过校验', () => {
    const atRoot = root({ case_paths: ['.'], discovery: ['test_*.py'] });
    expect(recommendTargetPath(atRoot, 'pytest')).toBe('test_new_scenario.py');
    for (const path of ['test_new_scenario.py', 'tests/test_x.py']) {
      expect(validateTargetPath(path, 'pytest', atRoot)).toBeNull();
    }
  });

  test('路径校验与后端规则一致，不能用的文件名在提交前拦下', () => {
    const api = root();
    expect(validateTargetPath('tests/api/tests/test_a.py', 'pytest', api)).toBeNull();
    for (const [path, reason] of [
      ['', '请填写'],
      ['./tests/api/tests/test_a.py', '相对路径'],
      ['tests/api/tests/../test_a.py', '相对路径'],
      ['tests/api/tests/test a.py', '相对路径'],
      ['tests/other/test_a.py', '用例目录内'],
      ['tests/api/tests/login_check.py', '命名规则'],
      ['tests/api/tests/test-a.py', '字母、数字和下划线'],
      ['tests/api/tests/conftest.py', '特殊用途'],
      ['tests/api/tests/test_a.ts', '.py'],
    ]) {
      expect(validateTargetPath(path, 'pytest', api), path).toContain(reason);
    }
    const ui = { case_paths: ['e2e'], discovery: ['*.spec.ts', '[a-c]*.check.ts'] };
    expect(validateTargetPath('e2e/b.check.ts', 'playwright', ui)).toBeNull();
    expect(validateTargetPath('e2e/z.check.ts', 'playwright', ui)).toContain('命名规则');
    expect(validateTargetPath('e2e/a.spec.mts', 'playwright', ui)).toContain('.ts');
  });

  test('描述与资料的检查和后端一致', () => {
    expect(validatePlainLanguageIntent('标题(必填)为空时应返回 422')).toContain('全角括号');
    expect(validatePlainLanguageIntent('标题（必填）为空时应返回 422')).toBeNull();
    expect(validatePlainLanguageIntent(toSingleLine('第一步登录\n第二步发帖'))).toBeNull();
    expect(toSingleLine('标题为空\t发帖应返回 422')).toBe('标题为空 发帖应返回 422');
    expect(canSendToModel('未登录用户发帖返回 401')).toBe(true);
    expect(canSendToModel('POST /posts 发帖\n{"post":{}}')).toBe(false);
    // 只检查会发送的前 500 字
    expect(canSendToModel(`${'字'.repeat(500)}{}`)).toBe(true);
  });

  test('同一依据下有多条预期时，只指出原文中没有的那条', () => {
    const { evidence } = scenario(1).current;
    const explain = (expected: string, source: string) => explainInvalidSource({ expected, source }, evidence);
    expect(explain('401', 'request')).toBeNull();
    expect(explain('40', 'request')?.short).toContain('没有找到');
    expect(explain('不会产生新帖子', 'request')?.detail).toContain('「不会产生新帖子」');
    // 资料没有进入后端选取的范围，不等于资料已被删除
    expect(explain('401', 'chunk:404')?.detail).toContain('关联不够');
  });

  test('默认仓库：先看最近使用，再看最近同步，跳过没有测试目录的仓库', () => {
    const empty = repo({ id: 1, roots: [], synced_at: '2026-12-22T00:00:00Z' });
    const older = repo({ id: 2, synced_at: '2026-12-10T00:00:00Z' });
    const newer = repo({ id: 3, synced_at: '2026-12-20T00:00:00Z' });
    expect(pickDefaultRepo([empty, older, newer])?.id).toBe(3);
    const recent = [{ repository_id: 2 }] as unknown as Parameters<typeof pickDefaultRepo>[1];
    expect(pickDefaultRepo([empty, older, newer], recent)?.id).toBe(2);
    expect(pickDefaultRepo([])).toBeNull();
  });

  test('知识版本、依据来源与问题说明都使用可读文案', () => {
    expect(formatSnapshotLabel(sync(), true)).toMatch(/^最新 · 12-20$/);
    expect(formatSnapshotLabel(sync(), false)).toMatch(/^12-20 \d\d:\d\d$/);
    const references = scenario(1).current.evidence.references;
    expect(describeSource('request', references)).toBe('需求描述');
    expect(describeSource('chunk:12', references)).toBe('发帖需求说明（需求）');
    expect(describeSource('note:9', references)).toBe('团队约定');
    expect(describeSource('chunk:404', references)).toBe('参考资料');
    expect(describeBlocker(`cleanup_unverified:${sid(1)}`, () => 'auth_client').label).toBe('「auth_client」的数据清理未验证');
    // 未收录的问题码不直接显示原值
    expect(describeBlocker('brand_new_code').label).not.toContain('brand_new_code');
  });

  test('接口错误转换为可操作的提示，未收录的英文原因不直接显示', () => {
    expect(describeApiError('Unknown or out of scope summary', '兜底')).toContain('关联不够');
    expect(describeApiError('Only sanitized summaries may be shared', '兜底')).toContain('不能发送给 AI 模型');
    expect(describeApiError('配额已用完', '兜底')).toBe('配额已用完');
    expect(describeApiError('Unknown scenario', '兜底')).toBe('兜底');
    expect(extractScenarioApiError({ detail: [{ msg: 'Field required' }] }, '兜底')).toBe('兜底');
    const reject = (message: string) => ({ error: { code: 'http_409', message, request_id: 'r' } });
    expect(extractGenerationApiError(reject('stale, approval_required'), '兜底')).toMatch(/；场景还没有确认$/);
    expect(extractGenerationApiError(reject('Attempt cannot be retried'), '兜底')).toContain('不能重试');
    expect(extractGenerationApiError(undefined, '兜底')).toBe('兜底');
  });

  test('内部阶段归并为四种验证状态', () => {
    expect(getVerifyState('waiting')).toBe('waiting');
    for (const status of ['generating', 'collecting', 'validating', 'cleanup'] as const) {
      expect(getVerifyState(status)).toBe('running');
    }
    expect(getVerifyState('verified')).toBe('passed');
    for (const status of ['expired', 'failed', 'assertion_failed', 'cleanup_blocked', 'blocked'] as const) {
      expect(getVerifyState(status)).toBe('failed');
    }
  });
});

/* ---------- 第一步 ---------- */

test.describe('UX-3 ① 描述需求', () => {
  test('主界面只有来源、描述、类型和参考资料，技术设置默认收起', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/design');
    await expect(page.getByRole('list', { name: '设计步骤' }).locator('[aria-current="step"]')).toContainText('描述需求');
    for (const name of ['设计来源', '测试类型']) await expect(page.getByRole('group', { name })).toBeVisible();
    await expect(page.getByRole('group', { name: '设计来源' }).getByRole('button')).toHaveText(['产品需求', '接口文档', '代码变更']);
    await expect(page.getByRole('group', { name: '测试类型' }).getByRole('button')).toHaveText(['接口测试', 'UI 自动化测试']);
    await expect(requirementBox(page)).toBeVisible();
    await expect(page.getByRole('button', { name: '添加参考资料' })).toBeEnabled();
    for (const name of ['目标仓库', '测试目录', '知识版本']) await expect(page.getByRole('combobox', { name })).toHaveCount(0);
    await expect(page.getByText('跳过 AI')).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveText(INTERNAL_TERMS);
    await expect(page.locator('main .btn.primary')).toHaveCount(1);

    const advanced = page.getByRole('button', { name: '高级设置' });
    await expect(advanced).toContainText(/devflow\/app · tests\/api · 最新 · 12-20/);
    await advanced.click();
    await expect(page.getByLabel('目标文件路径')).toHaveValue('tests/api/tests/test_new_scenario.py');
    await expect(page.getByText(/由测试夹具清理/)).toBeVisible();
    await expect(page.getByRole('button', { name: '跳过 AI，手工填写场景' })).toBeVisible();
    // 提交号只在技术信息中出现
    await expect(page.getByText(SHA)).toHaveCount(0);
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText(SHA)).toBeVisible();
  });

  test('未填写或未授权时不能提交并说明原因；授权后提交正确内容', async ({ page }) => {
    const { created } = await setupMocks(page);
    await page.goto('/design');
    await expect(submitButton(page)).toBeDisabled();
    await expect(page.getByText('请先填写想测试的内容')).toBeVisible();
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await expect(page.getByText('请先同意将内容发送给 AI 模型')).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();

    await page.getByRole('button', { name: '预览将发送的内容' }).click();
    await expect(page.getByTestId('model-consent').getByText('未登录用户发帖应返回 401')).toBeVisible();
    await consentBox(page).check();
    await expect(submitButton(page)).toBeEnabled();
    await submitButton(page).click();

    await expect(page).toHaveURL(/\/design\/50$/);
    await expect(page.getByRole('list', { name: '设计步骤' }).locator('[aria-current="step"]')).toContainText('审核场景');
    expect(created).toEqual([
      {
        root: 'tests/api',
        framework: 'pytest',
        commit_sha: SHA,
        target_path: 'tests/api/tests/test_new_scenario.py',
        kind: 'requirement',
        requirement: '未登录用户发帖应返回 401',
        approved_refs: [],
      },
    ]);
  });

  test('参考资料可搜索，默认按来源筛选；增减资料后需要重新授权', async ({ page }) => {
    const { created } = await setupMocks(page);
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await consentBox(page).check();

    await page.getByRole('button', { name: '添加参考资料' }).click();
    const picker = page.getByRole('dialog');
    await expect(picker.getByRole('radio', { name: '需求', exact: true })).toBeChecked();
    await expect(picker.getByText('发帖前必须登录，否则返回 401').first()).toBeVisible();
    await picker.getByLabel('搜索参考资料').fill('登录');
    await picker.getByRole('button', { name: '搜索' }).click();
    await expect(picker.getByText('发帖需求说明')).toBeVisible();
    await expect(picker.getByText('发帖接口文档')).toHaveCount(0);
    await expect(picker).not.toHaveText(/chunk:|note:/);
    await picker.getByRole('checkbox', { name: /发帖需求说明/ }).check();
    await picker.getByRole('button', { name: '完成' }).click();

    await expect(page.getByRole('list', { name: '已选参考资料' })).toContainText('发帖需求说明');
    await expect(consentBox(page)).not.toBeChecked();
    await expect(submitButton(page)).toBeDisabled();
    await expect(page.getByText('已选的 1 条参考资料（每条最多 500 字）')).toBeVisible();
    await expect(page.getByText('chunk:12')).toHaveCount(0);
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText('chunk:12')).toBeVisible();

    await consentBox(page).check();
    await submitButton(page).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created[0].approved_refs).toEqual(['chunk:12']);
  });

  test('资料不被后端接受时给出中文说明，已填内容保留', async ({ page }) => {
    await setupMocks(page, { createError: { status: 422, message: 'Unknown or out of scope summary' } });
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await consentBox(page).check();
    await submitButton(page).click();
    await expect(page.getByText(/所选参考资料与需求描述的关联不够/)).toBeVisible();
    await expect(page.getByText('Unknown or out of scope summary')).toHaveCount(0);
    await expect(requirementBox(page)).toHaveValue('未登录用户发帖应返回 401');
  });

  test('手工填写不需要模型授权，提交内容带有场景', async ({ page }) => {
    const { created } = await setupMocks(page);
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await page.getByRole('button', { name: '高级设置' }).click();
    await page.getByRole('button', { name: '跳过 AI，手工填写场景' }).click();
    await expect(page.getByTestId('model-consent')).toHaveCount(0);
    const manual = page.getByTestId('manual-design');
    await expect(manual.getByLabel('测试目标')).toHaveValue('未登录用户发帖应返回 401');
    await manual.getByLabel('操作', { exact: true }).fill('发帖');
    await manual.getByLabel('条件', { exact: true }).fill('未登录');
    await manual.getByLabel('输入', { exact: true }).fill('普通标题');
    await manual.getByLabel('预期结果 1', { exact: true }).fill('401');
    await page.getByRole('button', { name: '保存并检查' }).click();
    await expect(page.getByText('「清理方式」内容不能为空')).toBeVisible();
    expect(created).toHaveLength(0);
    await manual.getByLabel('清理方式').fill('只读操作，不产生数据');
    await page.getByRole('button', { name: '保存并检查' }).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created[0].design).toMatchObject({ operation: '发帖', expectations: [{ expected: '401', source: 'request' }] });
  });

  test('推荐文件已存在时自动换名；手动填写已有文件会被拦下', async ({ page }) => {
    const taken = 'tests/api/tests/test_new_scenario.py';
    await setupMocks(page, { symbols: [entry(1), entry(2, { kind: 'test', name: 'test_x', path: taken })] });
    await page.goto('/design');
    await page.getByRole('button', { name: '高级设置' }).click();
    const path = page.getByLabel('目标文件路径');
    await expect(path).toHaveValue('tests/api/tests/test_new_scenario_2.py');
    await path.fill(taken);
    await expect(page.getByText(/该文件已存在/)).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
    await page.getByRole('button', { name: '恢复推荐路径' }).click();
    await expect(path).toHaveValue('tests/api/tests/test_new_scenario_2.py');
  });

  test('检查完已有文件之前不能提交，避免写入已存在的文件', async ({ page }) => {
    const taken = 'tests/api/tests/test_new_scenario.py';
    const { created } = await setupMocks(page, {
      symbols: [entry(1), entry(2, { kind: 'test', name: 'test_x', path: taken })],
      delay: { knowledge: 900 },
    });
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await consentBox(page).check();
    await expect(page.getByText('正在检查已有的测试文件…')).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
    await submitButton(page).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created[0].target_path).toBe('tests/api/tests/test_new_scenario_2.py');
  });

  test('提交时知识版本已更新：自动换成新版本，填写的内容保留', async ({ page }) => {
    let latest = SHA_OLD;
    const { created } = await setupMocks(page, {
      syncs: () => [sync({ commit_sha: latest })],
      createError: { status: 409, message: 'Stale knowledge snapshot', times: 1 },
    });
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await consentBox(page).check();
    await expect(submitButton(page)).toBeEnabled();
    latest = SHA;
    await submitButton(page).click();
    await expect(page.getByText(/已换成最新版本/)).toBeVisible();
    await expect(requirementBox(page)).toHaveValue('未登录用户发帖应返回 401');
    await submitButton(page).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created.map((item) => item.commit_sha)).toEqual([SHA_OLD, SHA]);
  });

  test('含代码或多行内容的资料不能发送给 AI；手工填写时可以作为依据', async ({ page }) => {
    await setupMocks(page, {
      documents: [{ chunk_id: 34, doc_type: 'openapi', title: '发帖接口', snippet: 'POST /posts 登录后发帖\n{"responses":{}}' }],
    });
    await page.goto('/design');
    await page.getByRole('button', { name: '接口文档' }).click();
    const search = async () => {
      await page.getByRole('button', { name: '添加参考资料' }).click();
      const picker = page.getByRole('dialog');
      await expect(picker.getByRole('radio', { name: '接口', exact: true })).toBeChecked();
      await picker.getByLabel('搜索参考资料').fill('登录');
      await picker.getByRole('button', { name: '搜索' }).click();
      return picker;
    };
    let picker = await search();
    await expect(picker.getByRole('checkbox', { name: /发帖接口/ })).toBeDisabled();
    await expect(picker.getByText('含代码、结构化或多行内容，不能发送给 AI')).toBeVisible();
    await expect(picker.getByText(/改为手工填写/)).toBeVisible();
    await picker.getByRole('button', { name: '完成' }).click();

    await page.getByRole('button', { name: '高级设置' }).click();
    await page.getByRole('button', { name: '跳过 AI，手工填写场景' }).click();
    picker = await search();
    await picker.getByRole('checkbox', { name: /发帖接口/ }).check();
    await picker.getByRole('button', { name: '完成' }).click();
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await expect(page.getByRole('button', { name: '保存并检查' })).toBeEnabled();
    // 改回 AI 后，这条资料需要先移除
    await page.getByRole('button', { name: '改用 AI 生成' }).first().click();
    await expect(page.getByText('有参考资料不能使用，请先移除')).toBeVisible();
    await page.getByRole('button', { name: '移除 发帖接口' }).click();
    await expect(page.getByText('请先同意将内容发送给 AI 模型')).toBeVisible();
  });

  test('切换测试类型后，不属于新目录的团队约定会标出并阻止提交', async ({ page }) => {
    await setupMocks(page, { notes: (framework) => (framework === 'pytest' ? [NOTE] : []) });
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await page.getByRole('button', { name: '添加参考资料' }).click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('checkbox', { name: /发帖前必须登录/ }).check();
    await picker.getByRole('button', { name: '完成' }).click();
    const problem = page.getByText('不适用于当前的测试目录或知识版本，请移除');
    await expect(problem).toHaveCount(0);
    await page.getByRole('button', { name: 'UI 自动化测试' }).click();
    await expect(problem).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
    await page.getByRole('button', { name: /^移除 发帖前必须登录/ }).click();
    await consentBox(page).check();
    await expect(submitButton(page)).toBeEnabled();
  });

  test('重复点击当前测试类型时，保留用户选择的目录', async ({ page }) => {
    await setupMocks(page, {
      repos: [repo({ roots: [root(), root({ root: 'tests/admin', case_paths: ['tests/admin'] })] })],
    });
    await page.goto('/design');
    const hint = page.getByTestId('ambiguous-root-hint');
    await expect(hint).toContainText('当前使用 tests/api');
    await hint.getByRole('button', { name: '选择其他目录' }).click();
    await page.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: '测试目录' }) }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'tests/admin' }).click();
    await expect(hint).toContainText('当前使用 tests/admin');
    await page.getByRole('button', { name: '接口测试' }).click();
    await expect(hint).toContainText('当前使用 tests/admin');
  });

  test('清除搜索关键词后回到未搜索状态，不会再次发出查询', async ({ page }) => {
    await setupMocks(page);
    await page.goto('/design');
    await page.getByRole('button', { name: '添加参考资料' }).click();
    const picker = page.getByRole('dialog');
    await picker.getByLabel('搜索参考资料').fill('登录');
    await picker.getByRole('button', { name: '搜索' }).click();
    await expect(picker.getByText('发帖需求说明')).toBeVisible();
    await picker.locator('.ant-input-clear-icon').click();
    await expect(picker.getByText('输入关键词后，从知识库中查找相关片段。')).toBeVisible();
    await expect(picker.getByText('发帖需求说明')).toHaveCount(0);
  });

  test('没有知识版本时说明原因与下一步；PR 版本不可选', async ({ page }) => {
    await setupMocks(page, { syncs: [sync({ pr_number: 8 }), sync({ status: 'archived', commit_sha: SHA_OLD })] });
    await page.goto('/design');
    await expect(page.getByText('还没有可用的知识版本')).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
    // 同步记录在 UX-5 中移到了项目设置
    await page.getByRole('button', { name: '查看同步状态' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=repositories&syncs=\d+$/);
    await expect(page.locator('.ant-drawer-open').getByText(/^同步记录 · /)).toBeVisible();
  });

  test('多行描述可以提交，转为手工填写后也能保存', async ({ page }) => {
    const { created } = await setupMocks(page);
    await page.goto('/design');
    await requirementBox(page).fill('第一步登录\n第二步发帖应返回 401');
    await page.getByRole('button', { name: '高级设置' }).click();
    await page.getByRole('button', { name: '跳过 AI，手工填写场景' }).click();
    const manual = page.getByTestId('manual-design');
    await manual.getByLabel('操作', { exact: true }).fill('发帖');
    await manual.getByLabel('条件', { exact: true }).fill('未登录');
    await manual.getByLabel('输入', { exact: true }).fill('普通标题');
    await manual.getByLabel('预期结果 1', { exact: true }).fill('401');
    await manual.getByLabel('清理方式').fill('只读操作，不产生数据');
    await page.getByRole('button', { name: '保存并检查' }).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created[0].requirement).toBe('第一步登录 第二步发帖应返回 401');
    expect(created[0].design?.goal).toBe('第一步登录 第二步发帖应返回 401');
  });

  test('手工填写时换了知识版本，旧版本的封装需要重新选择', async ({ page }) => {
    let latest = SHA_OLD;
    const symbols = [entry(1)];
    const { created } = await setupMocks(page, {
      syncs: () => [sync({ commit_sha: latest })],
      symbols,
      createError: { status: 409, message: 'Stale knowledge snapshot', times: 1 },
    });
    await page.goto('/design');
    await requirementBox(page).fill('未登录用户发帖应返回 401');
    await page.getByRole('button', { name: '高级设置' }).click();
    await page.getByRole('button', { name: '跳过 AI，手工填写场景' }).click();
    const manual = page.getByTestId('manual-design');
    for (const [label, value] of [['操作', '发帖'], ['条件', '未登录'], ['输入', '普通标题'], ['预期结果 1', '401'], ['清理方式', '只读操作']]) {
      await manual.getByLabel(label, { exact: true }).fill(value);
    }
    await manual.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: '复用的测试封装' }) }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'auth_client' }).click();
    await page.keyboard.press('Escape');
    // 新版本中同一封装的编号不同
    latest = SHA;
    symbols.splice(0, 1, entry(3));
    await page.getByRole('button', { name: '保存并检查' }).click();
    await expect(page.getByText(/已换成最新版本/)).toBeVisible();
    await expect(page.getByText('有测试封装或依据不适用于当前版本，请重新选择')).toBeVisible();
    await expect(page.getByRole('button', { name: '保存并检查' })).toBeDisabled();
    await manual.getByRole('button', { name: '移除' }).click();
    await page.getByRole('button', { name: '保存并检查' }).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created.map((item) => [item.commit_sha, item.design?.symbol_ids])).toEqual([
      [SHA_OLD, [sid(1)]],
      [SHA, []],
    ]);
  });

  test('只含辅助函数的已有文件也不能作为目标文件', async ({ page }) => {
    const path = 'tests/api/tests/test_helpers.py';
    await setupMocks(page, { symbols: [entry(1), entry(2, { kind: 'function', name: 'make_post', path })] });
    await page.goto('/design');
    await page.getByRole('button', { name: '高级设置' }).click();
    await page.getByLabel('目标文件路径').fill(path);
    await expect(page.getByText(/该文件已存在/)).toBeVisible();
  });

  test('从智能回归的「建议补测」进入时，来源与描述已填好', async ({ page }) => {
    await setupMocks(page);
    await page.goto(`/scenarios?repoId=101&root=tests%2Fe2e&commitSha=${SHA}&change=src%2Fpost.ts`);
    await expect(page).toHaveURL(/\/design\?repoId=101/);
    await expect(page.getByRole('button', { name: '代码变更' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'UI 自动化测试' })).toHaveAttribute('aria-pressed', 'true');
    await expect(requirementBox(page)).toHaveValue('为变更文件 src/post.ts 补充覆盖测试');
  });
});

/* ---------- 第二步 ---------- */

test.describe('UX-3 ② 审核场景', () => {
  test('场景卡展示目标、前置、操作、预期与依据、清理方式，主界面没有内部编号', async ({ page }) => {
    await setupMocks(page, { scenarios: [scenario(60)] });
    await page.goto('/design/60');
    const card = page.getByTestId('scenario-card');
    await expect(card.locator('dt')).toHaveText(['测试目标', '前置条件', '操作', '预期结果', '清理方式']);
    await expect(card.locator('dd')).toHaveText([
      '未登录用户不能发帖',
      '存在一个普通用户',
      '发帖条件：未登录 · 输入：普通标题',
      '401依据：发帖需求说明（需求）查看依据',
      '只读操作，不产生数据',
    ]);
    await expect(page.locator('main')).not.toHaveText(INTERNAL_TERMS);
    await expect(page.locator('main .btn.primary')).toHaveText(['确认并授权生成']);

    await card.getByRole('button', { name: '查看依据' }).click();
    const active = page.locator('.ds-reference--active');
    await expect(active).toContainText('未登录用户发帖返回 401，不产生帖子。');
    await expect(active.locator('mark')).toHaveText('401');

    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText(SHA)).toBeVisible();
  });

  test('问题用可读文案说明，原始问题码只在技术信息中', async ({ page }) => {
    await setupMocks(page, {
      scenarios: [
        scenario(61, {
          status: 'draft',
          evidence: {
            coverage: 'insufficient',
            blockers: [`cleanup_unverified:${sid(1)}`, 'invalid_source:chunk:12', 'open_gaps'],
            design: { ...scenario(1).current.evidence.design!, gaps: ['缺少登录夹具，需先补充'] },
          },
        }),
      ],
    });
    await page.goto('/design/61');
    const issues = page.getByTestId('scenario-issues');
    await expect(issues.getByRole('heading')).toHaveText('确认前需要处理（3）');
    await expect(issues.getByText('「auth_client」的数据清理未验证')).toBeVisible();
    await expect(issues.getByText('在「发帖需求说明（需求）」中没有找到对应的原文，请修改预期或更换依据。')).toBeVisible();
    await expect(issues.getByText('缺少登录夹具，需先补充')).toBeVisible();
    await expect(page.locator('main')).not.toHaveText(/cleanup_unverified|invalid_source|open_gaps/);
    await expect(page.getByRole('button', { name: '确认并授权生成' })).toBeDisabled();
    await expect(page.getByText('处理完上面的问题后才能确认')).toBeVisible();
    await page.getByRole('button', { name: '技术信息', exact: true }).click();
    await expect(page.getByText(`cleanup_unverified:${sid(1)}`)).toBeVisible();
  });

  test('退回后可以看到状态与审核记录', async ({ page }) => {
    await setupMocks(page, { scenarios: [scenario(62)] });
    await page.goto('/design/62');
    await page.getByRole('button', { name: '退回' }).click();
    await page.getByRole('button', { name: '确认退回' }).click();
    await expect(page.getByText('已退回', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/编辑后可以重新提交审核/)).toBeVisible();
    await page.getByRole('button', { name: '审核记录（共 2 个版本）' }).click();
    await expect(page.getByRole('list', { name: '审核记录' }).getByRole('listitem')).toHaveCount(2);
  });

  test('基于同一需求再设计：带入需求与资料并换新文件；同需求场景互相列出', async ({ page }) => {
    // 原场景的目标文件还没有合入仓库，知识库中查不到，也需要避开
    const { created } = await setupMocks(page, { scenarios: [scenario(63)] });
    await page.goto('/design/63');
    await expect(page.getByText('同一需求下的其他场景')).toHaveCount(0);
    await page.getByRole('button', { name: '基于此需求再设计一个场景' }).click();
    await expect(page).toHaveURL(/\/design$/);
    await expect(requirementBox(page)).toHaveValue('未登录用户发帖应返回 401');
    await expect(page.getByRole('list', { name: '已选参考资料' })).toContainText('发帖需求说明（需求）');
    await expect(consentBox(page)).not.toBeChecked();
    await consentBox(page).check();
    await submitButton(page).click();
    await expect(page).toHaveURL(/\/design\/50$/);
    expect(created[0]).toMatchObject({
      approved_refs: ['chunk:12'],
      target_path: 'tests/api/tests/test_new_scenario_2.py',
    });
    const siblings = page.getByRole('list', { name: '同一需求下的其他场景' });
    await expect(siblings.getByRole('listitem')).toHaveCount(1);
    await siblings.getByRole('button', { name: '未登录用户不能发帖', exact: true }).click();
    await expect(page).toHaveURL(/\/design\/63$/);
  });
});

test.describe('UX-3 ② 审核中的并发与历史', () => {
  test('同一版本重新加载时，不清空正在编辑的内容', async ({ page }) => {
    await setupMocks(page, { scenarios: [scenario(64)] });
    await page.goto('/design/64');
    await page.getByRole('button', { name: '编辑设计' }).click();
    const goal = page.locator('.ant-drawer').getByLabel('测试目标');
    await goal.fill('我改写的目标');
    const reloaded = page.waitForResponse('**/api/v1/scenarios/64');
    // 抽屉遮住了页面按钮，直接触发页面的刷新
    await page.getByRole('button', { name: '刷新', includeHidden: true }).first().dispatchEvent('click');
    await reloaded;
    await expect(page.getByRole('button', { name: '刷新', includeHidden: true }).first()).toBeEnabled();
    await expect(goal).toHaveValue('我改写的目标');
  });

  test('审核结果返回前打开其他场景，不会被带回原场景', async ({ page }) => {
    const other = scenario(66);
    other.current.evidence.design!.goal = '登录用户可以发帖';
    await setupMocks(page, { scenarios: [scenario(65), other], delay: { review: 700 } });
    await page.goto('/design/66');
    await expect(page.getByRole('heading', { name: /场景 #66/ })).toBeVisible();
    await page.goto('/design/65');
    await page.getByRole('button', { name: '仅确认场景' }).click();
    await page.getByRole('button', { name: '登录用户可以发帖', exact: true }).click();
    await expect(page.getByRole('heading', { name: /场景 #66/ })).toBeVisible();
    // 等到审核接口本应返回之后再检查
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL(/\/design\/66$/);
    await expect(page.getByRole('heading', { name: /场景 #66/ })).toBeVisible();
  });

  test('历史版本可以查看当时的内容与问题', async ({ page }) => {
    const item = scenario(67);
    const old = scenario(67, {
      status: 'draft',
      evidence: { blockers: ['missing_expectation'], design: { ...item.current.evidence.design!, operation: '旧的操作' } },
    });
    item.history = [old.current];
    item.current = { ...item.current, version: 2, action: 'edit' };
    await setupMocks(page, { readonly: true, scenarios: [item] });
    await page.goto('/design/67');
    await expect(page.getByText('旧的操作')).toHaveCount(0);
    await page.getByRole('button', { name: '查看第 1 版内容' }).click();
    await expect(page.getByText('旧的操作')).toBeVisible();
    await expect(page.getByText('缺少预期结果')).toBeVisible();
    await expect(page.getByText('missing_expectation')).toHaveCount(0);
    await page.getByRole('button', { name: '第 1 版技术信息' }).click();
    await expect(page.getByText('missing_expectation')).toBeVisible();
  });

  test('约定不属于所选封装时，说明真实原因', async ({ page }) => {
    const item = scenario(68, { status: 'draft', evidence: { blockers: ['invalid_source:note:9'] } });
    const { evidence } = item.current;
    evidence.references.push({ ref: 'note:9', text: '操作=发帖；预期=401', origin: 'human', sid: sid(8), source_url: null });
    evidence.design!.expectations = [{ expected: '401', source: 'note:9' }];
    await setupMocks(page, { scenarios: [item] });
    await page.goto('/design/68');
    await expect(page.getByTestId('scenario-issues')).toContainText('没有被本场景选用');
    await expect(page.getByTestId('scenario-card')).toContainText('依据：团队约定，不能作为这个场景的依据');
    await expect(page.getByText('没有找到对应的原文')).toHaveCount(0);
  });
});

/* ---------- 第三步 ---------- */

test.describe('UX-3 ③ 验证与提交', () => {
  test('仅确认场景后进入第三步，说明为什么还不能生成', async ({ page }) => {
    await setupMocks(page, {
      scenarios: [scenario(70)],
      availability: { enabled: false, reasons: ['native_generation_not_authorized'], generation_id: null },
    });
    await page.goto('/design/70');
    await page.getByRole('button', { name: '仅确认场景' }).click();
    await expect(page.getByRole('list', { name: '设计步骤' }).locator('[aria-current="step"]')).toContainText('验证与提交');
    await expect(page.getByText('确认时没有授权生成测试代码')).toBeVisible();
    await expect(page.locator('main .btn.primary')).toHaveText(['编辑场景']);
    // 步骤记录在地址中，刷新与返回都能保持
    await page.getByRole('button', { name: '审核场景' }).click();
    await expect(page).toHaveURL(/step=review/);
    await page.reload();
    await expect(page.getByTestId('scenario-card')).toBeVisible();
    await page.getByRole('button', { name: '前往验证与提交' }).click();
    await expect(page.getByText('确认时没有授权生成测试代码')).toBeVisible();
  });

  for (const [status, label] of [
    ['waiting', '等待 CI'],
    ['validating', '验证中'],
    ['verified', '通过'],
    ['assertion_failed', '失败'],
  ] as const) {
    test(`验证状态：${status} 显示为「${label}」`, async ({ page }) => {
      await setupMocks(page, { scenarios: [scenario(70, { status: 'confirmed' })], generationStatus: status });
      await page.goto('/design/70');
      await expect(page.getByTestId('verify-state')).toHaveText(label);
      // 技术字段默认不出现；失败时直接展开执行详情
      await expect(page.getByText('Runner 租约至')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '执行详情' })).toHaveAttribute(
        'aria-expanded',
        String(status === 'assertion_failed'),
      );
      if (status === 'verified') {
        await expect(page.getByTestId('verify-summary')).toContainText('3/3 次通过');
        await expect(page.getByTestId('publish-ready-pill')).toHaveText('可以提交');
        await expect(page.locator('main .btn.primary')).toHaveText(['申请创建 Draft PR']);
      } else {
        await expect(page.getByTestId('request-draft-pr-btn')).toBeDisabled();
      }
      await page.getByRole('button', { name: '生成任务技术信息' }).click();
      await expect(page.getByText('Runner 租约至')).toBeVisible();
    });
  }
});

test.describe('UX-3 ③ 异常状态与窄屏', () => {
  test('检查项未通过时用可读文案说明，原始字段只在执行详情中', async ({ page }) => {
    await setupMocks(page, { scenarios: [scenario(70, { status: 'confirmed' })] });
    const blocked = generation(90, 'verified');
    blocked.attempts[0].status = 'blocked';
    blocked.attempts[0].evidence!.project_exit_code = null as unknown as number;
    await page.route('**/api/v1/scenarios/70/generations', (route) =>
      json(route, { enabled: true, reasons: [], generation_id: 90 }),
    );
    await page.route('**/api/v1/generations/90', (route) => json(route, blocked));
    await page.goto('/design/70');
    const card = page.getByTestId('generation-view').locator('.ds-card').first();
    await expect(card).toContainText('代码检查没有通过，或没有结果');
    await expect(card).not.toContainText(/exit|project_/);
    await expect(page.getByRole('region', { name: '未通过的检查项' })).toContainText('project_exit_code');
  });

  test('场景过期时只给出重新设计这一个主操作', async ({ page }) => {
    await setupMocks(page, {
      scenarios: [scenario(71, { stale: true })],
      availability: {
        enabled: false,
        reasons: ['approval_required', 'native_generation_not_authorized', 'stale'],
        generation_id: null,
      },
    });
    await page.goto('/design/71?step=verify');
    await expect(page.getByText('知识版本已更新，这个场景需要重新设计')).toBeVisible();
    await page.getByRole('button', { name: '生成条件' }).click();
    // 原始条件码仍可在折叠区查看，说明条件已经加载完成
    await expect(page.getByText('approval_required、native_generation_not_authorized、stale')).toBeVisible();
    await expect(page.locator('main .btn.primary')).toHaveText(['用最新版本重新设计']);
    await expect(page.getByText('场景还没有确认')).toHaveCount(0);
  });

  test('390px 宽时页面不横向滚动，预期结果可以正常填写', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupMocks(page, {
      scenarios: [scenario(70, { status: 'confirmed' }), scenario(72)],
      generationStatus: 'assertion_failed',
    });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.goto('/design/70');
    await expect(page.getByTestId('verify-state')).toHaveText('失败');
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.goto('/design/72');
    await page.getByRole('button', { name: '编辑设计' }).click();
    const body = page.locator('.ant-drawer-body');
    const box = await body.getByLabel('预期结果 1', { exact: true }).boundingBox();
    expect(box!.width).toBeGreaterThan(180);
    expect(await body.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  });
});

/* ---------- 只读模式 ---------- */

test.describe('UX-3 只读模式', () => {
  test('第一步显示已有设计案例，不渲染任何表单', async ({ page }) => {
    const { writes } = await setupMocks(page, { readonly: true, scenarios: [scenario(80, { status: 'confirmed' })] });
    await page.goto('/design');
    await expect(page.getByRole('heading', { name: '已有设计案例' })).toBeVisible();
    await expect(page.getByText('还没有可以展示的案例')).toBeVisible();
    await expect(requirementBox(page)).toHaveCount(0);
    await expect(page.getByTestId('model-consent')).toHaveCount(0);
    await expect(submitButton(page)).toHaveCount(0);
    await page.locator('main').getByRole('button', { name: '登录' }).click();
    const login = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await expect(login).toBeVisible();
    await login.locator('.ant-modal-close').click();
    await expect(login).toBeHidden();

    // 打开真实记录后出现在案例列表中
    await page.getByLabel('按编号打开场景').fill('80');
    await page.getByRole('button', { name: '打开', exact: true }).click();
    await expect(page.getByRole('heading', { name: /场景 #80/ })).toBeVisible();
    await page.goto('/design');
    await expect(page.getByRole('list', { name: '已有设计案例' })).toContainText('未登录用户不能发帖');
    expect(writes).toEqual([]);
  });

  test('从「建议补测」进入后登录，带入的变更信息仍在', async ({ page }) => {
    await setupMocks(page, { readonly: true });
    await page.goto('/design?repoId=101&root=tests%2Fapi&change=src%2Fpost.ts');
    await page.locator('main').getByRole('button', { name: '登录' }).click();
    const login = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await login.getByPlaceholder('输入正式账号用户名').fill('tester');
    await login.getByPlaceholder('输入密码').fill('not-a-real-password');
    await login.getByRole('button', { name: /登\s*录/ }).click();
    await expect(requirementBox(page)).toHaveValue('为变更文件 src/post.ts 补充覆盖测试');
    await expect(page.getByRole('button', { name: '代码变更' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('可以查看完整审核过程，但没有任何修改、生成或发布按钮', async ({ page }) => {
    const item = scenario(81);
    item.history = [{ ...item.current, version: 1, status: 'draft' }];
    item.current = { ...item.current, version: 2, action: 'edit' };
    await setupMocks(page, { readonly: true, scenarios: [item], generationStatus: 'expired' });
    await page.goto('/design/81');
    await expect(page.getByTestId('scenario-card')).toBeVisible();
    await expect(page.getByRole('list', { name: '审核记录' }).getByRole('listitem')).toHaveCount(2);
    const forbidden = /编辑|退回|确认|标记|再设计|新建设计|生成并验证|重试|重新提交|申请创建/;
    await expect(page.locator('main').getByRole('button', { name: forbidden })).toHaveCount(0);
    await page.getByRole('button', { name: '验证与提交' }).click();
    await expect(page.getByTestId('verify-state')).toHaveText('失败');
    await page.getByRole('button', { name: '生成条件' }).click();
    await expect(page.locator('main').getByRole('button', { name: forbidden })).toHaveCount(0);
  });
});
