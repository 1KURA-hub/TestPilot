import type { Page, Route } from '@playwright/test';
import type { components } from '../../src/api/schema';

/** UX-5 知识库用例共用的模拟接口。查询参数的筛选、搜索与分页规则与后端保持一致。 */

type Schemas = components['schemas'];
export type Entry = Schemas['Entry'];
export type Sync = Schemas['Progress'];
export type Note = Schemas['Annotation'];
export type Doc = Schemas['Document'];
export type Spec = Schemas['Spec'];
export type Hit = Schemas['SearchHit'];
export type Material = Schemas['Material'];
export type Repo = Schemas['RepositoryView'];
export type Publication = Schemas['Publication'];

export const SHA_NEW = 'b2'.repeat(20);
export const SHA_OLD = 'a1'.repeat(20);
export const SHA_FAILED = 'c3'.repeat(20);

export const key = (n: number) => n.toString(16).padStart(64, '0');
export const sid = (snapshot: number, n: number) => `${snapshot}-${key(n)}`;

export function document(id: number, over: Partial<Doc> = {}): Doc {
  return {
    id,
    doc_type: 'requirement',
    title: `需求说明 ${id}`,
    source_name: `需求说明 ${id}.md`,
    status: 'ready',
    created_at: `2026-12-${String(id).padStart(2, '0')}T08:00:00Z`,
    meta: { chunks: 6, embedding: 'bge-m3' },
    ...over,
  };
}

export function entry(n: number, over: Partial<Entry> = {}, snapshot = 7): Entry {
  return {
    sid: sid(snapshot, n),
    root: 'tests/api',
    framework: 'pytest',
    commit_sha: SHA_NEW,
    pr_number: 0,
    path: 'tests/api/conftest.py',
    line: n,
    kind: 'fixture',
    name: `resource_${n}`,
    signature: '()',
    scope: 'tests/api',
    content_hash: key(n),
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
    cleanup_status: 'inferred',
    needs_review: false,
    test_id: null,
    source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/api/conftest.py#L${n}`,
    ...over,
  } as Entry;
}

export function sync(id: number, over: Partial<Sync> = {}): Sync {
  return {
    id,
    root: 'tests/api',
    framework: 'pytest',
    commit_sha: SHA_NEW,
    pr_number: 0,
    status: 'published',
    received: 2,
    total: 2,
    issues: [],
    created_at: '2026-12-20T08:00:00Z',
    run_number: id,
    attempt: 1,
    ...over,
  };
}

export function repository(over: Partial<Repo> = {}): Repo {
  const root = (name: string, framework: 'pytest' | 'playwright') => ({
    root: name,
    framework,
    workdir: name,
    case_paths: [name],
    helper_paths: [],
    discovery: [],
    reports: [],
    preview_environment: null,
    cleanup: 'tracked' as const,
    source: 'detected' as const,
    issues: [],
  });
  return {
    id: 101,
    project_id: 1,
    github_id: '1',
    full_name: 'devflow/app',
    default_branch: 'main',
    workflow: '.github/workflows/quality.yml',
    status: 'ready',
    commit_sha: SHA_NEW,
    synced_at: '2026-12-20T08:00:00Z',
    workflows: [],
    issues: [],
    roots: [root('tests/api', 'pytest'), root('tests/e2e', 'playwright')],
    ...over,
  } as Repo;
}

export const DOCUMENTS: Doc[] = [
  document(11, { title: '下单流程需求', source_name: '下单流程需求.md' }),
  document(12, { doc_type: 'rule', title: '业务规则', source_name: '业务规则.md' }),
  document(13, { doc_type: 'insight', title: '回归失败经验', source_name: '回归失败经验.md' }),
  document(14, { doc_type: 'openapi', title: 'OpenAPI-v1', source_name: 'OpenAPI-v1.yaml' }),
  document(15, { doc_type: 'defect', title: '历史缺陷', source_name: '历史缺陷.md' }),
];

export const SPECS: Spec[] = [
  {
    id: 3,
    version: '1.2.0',
    source: 'target_live',
    content_hash: 'e'.repeat(64),
    created_at: '2026-12-16T08:00:00Z',
  },
];

export const HITS: Hit[] = [
  {
    chunk_id: 501,
    doc_type: 'rule',
    title: '业务规则',
    content: '# 订单数量上限与金额\n单个订单最多购买 99 件，超过时返回 422。',
    score: 0.873,
  },
  {
    chunk_id: 502,
    doc_type: 'defect',
    title: '历史缺陷',
    content: '## BUG-0312 订单数量上限少算一件\n曾将 quantity ≤ 99 写成小于 99。',
    score: 0.812,
  },
];

export const NOTES: Note[] = [
  {
    id: 9,
    sid: sid(7, 1),
    content: '只能在测试环境使用，跑完确认订单已删除',
    author_id: 1,
    created_at: '2026-12-20T09:00:00Z',
    source: 'human',
  },
];

export const ENTRIES: Entry[] = [
  entry(1, {
    name: 'auth_client',
    signature: 'def auth_client(order_token: str, retries: int) OrderClient',
    fixture_scope: 'session',
    setup: ['register_user'],
    resources: ['user_account'],
    cleanup_status: 'unknown',
    dependency_ids: [sid(7, 2)],
  }),
  entry(2, {
    name: 'OrderClient',
    kind: 'client',
    path: 'tests/api/clients/order.py',
    source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/api/clients/order.py#L2`,
  }),
  entry(3, {
    name: 'test_create_order',
    kind: 'test',
    signature: '(auth_client)',
    path: 'tests/api/orders/test_create.py',
    scope: 'tests/api/orders/test_create.py',
    dependency_ids: [sid(7, 1)],
    unresolved: ['dynamic_header'],
    needs_review: true,
    parameterized: true,
    instances: [key(901), key(902)],
    collected: true,
    evidence: 'collection',
    cleanup: ['delete_order'],
    cleanup_status: 'verified',
    cleanup_check: {
      commit_sha: SHA_NEW,
      content_hash: key(3),
      run_number: 12,
      attempt: 1,
      artifact_sha256: 'f'.repeat(64),
      result: 'verified',
    },
    test_id: key(303),
  }),
  entry(4, {
    name: 'OrderPage',
    kind: 'page',
    root: 'tests/e2e',
    framework: 'playwright',
    path: 'tests/e2e/pages/OrderPage.ts',
    source_url: `https://github.com/devflow/app/blob/${SHA_NEW}/tests/e2e/pages/OrderPage.ts#L4`,
  }),
];

export const SYNCS: Sync[] = [
  sync(8, { root: 'tests/e2e', framework: 'playwright' }),
  sync(7),
  sync(5, { commit_sha: SHA_OLD, status: 'archived', created_at: '2026-12-10T08:00:00Z' }),
];

export interface MockOptions {
  session?: 'user' | 'readonly';
  documents?: Doc[];
  specs?: Spec[];
  hits?: Hit[];
  repos?: Repo[];
  syncs?: Sync[];
  entries?: Entry[];
  notes?: Note[];
  /** 知识接口按原文匹配到的文档片段 */
  materials?: Material[];
  publications?: Publication[];
  /** 返回 true 表示已处理，用于覆盖个别接口 */
  override?: (route: Route, path: string, method: string) => Promise<boolean> | boolean;
}

export interface MockState {
  requests: string[];
  searches: Array<{ query: string; doc_types: string[] | null; top_k: number }>;
  notes: Array<{ sid: string; content: string; allow_embedding: boolean }>;
  uploads: string[];
  documents: Doc[];
  /** 当前登录状态，可在用例中修改后触发重新读取 */
  session: 'user' | 'readonly';
  projectId: number;
}

export function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

export function apiError(route: Route, status: number, message: string) {
  return json(route, { error: { code: `http_${status}`, message, request_id: 'r' } }, status);
}

export async function setupMocks(page: Page, options: MockOptions = {}): Promise<MockState> {
  const state: MockState = {
    requests: [],
    searches: [],
    notes: [],
    uploads: [],
    documents: [...(options.documents ?? DOCUMENTS)],
    session: options.session ?? 'user',
    projectId: 1,
  };
  const entries = options.entries ?? ENTRIES;
  const syncs = options.syncs ?? SYNCS;
  const notes = [...(options.notes ?? NOTES)];

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const query = url.searchParams;
    state.requests.push(`${method} ${path}${url.search}`);
    if (options.override && (await options.override(route, path, method))) return undefined;

    if (path === '/api/v1/me') {
      const visitor = state.session === 'readonly';
      return json(route, {
        user: { id: visitor ? 0 : 1, username: visitor ? '' : 'tester', is_guest: false },
        readonly: visitor,
        project_id: state.projectId,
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
    const select = /^\/api\/v1\/projects\/(\d+)\/select$/.exec(path);
    if (select) {
      state.projectId = Number(select[1]);
      return json(route, {});
    }
    if (path === '/api/v1/auth/login') {
      state.session = 'user';
      return json(route, {});
    }
    // 只读访客只能读取
    if (state.session === 'readonly' && method !== 'GET') return apiError(route, 401, 'Login required');

    if (/^\/api\/v1\/projects\/\d+\/kb\/documents$/.test(path)) {
      if (method === 'POST') {
        const body = request.postDataBuffer()?.toString('utf8') ?? '';
        state.uploads.push(body);
        const type = /name="doc_type"\r\n\r\n(\w+)/.exec(body)?.[1] as Doc['doc_type'];
        const name = /filename="([^"]+)"/.exec(body)?.[1] ?? 'upload.md';
        state.documents.push(
          document(20, { doc_type: type, title: name.replace(/\.\w+$/, ''), source_name: name }),
        );
        return json(route, { doc_id: 20, chunks: 4 });
      }
      return json(route, state.projectId === 1 ? state.documents : []);
    }
    const remove = /^\/api\/v1\/kb\/documents\/(\d+)$/.exec(path);
    if (remove && method === 'DELETE') {
      state.documents = state.documents.filter((item) => item.id !== Number(remove[1]));
      return route.fulfill({ status: 204 });
    }
    if (/\/kb\/search$/.test(path)) {
      state.searches.push(request.postDataJSON());
      return json(route, options.hits ?? HITS);
    }
    if (/^\/api\/v1\/projects\/\d+\/specs$/.test(path)) {
      return json(route, state.projectId === 1 ? (options.specs ?? SPECS) : []);
    }
    if (/^\/api\/v1\/projects\/\d+\/repositories$/.test(path)) {
      return json(route, state.projectId === 1 ? (options.repos ?? [repository()]) : []);
    }
    if (/\/repositories\/\d+\/syncs$/.test(path)) {
      const offset = Number(query.get('offset') ?? 0);
      return json(route, syncs.slice(offset, offset + Number(query.get('limit') ?? 50)));
    }
    if (/\/repositories\/\d+\/knowledge$/.test(path)) {
      const sha = query.get('commit_sha');
      const q = (query.get('q') ?? '').toLowerCase();
      const offset = Number(query.get('offset') ?? 0);
      const limit = Number(query.get('limit') ?? 50);
      const matchedNotes = notes.filter((item) => !q || item.content.toLowerCase().includes(q));
      const matched = entries.filter(
        (item) =>
          (sha ? item.commit_sha === sha : item.commit_sha === SHA_NEW) &&
          (!query.get('root') || item.root === query.get('root')) &&
          (!query.get('framework') || item.framework === query.get('framework')) &&
          (!query.get('kind') || item.kind === query.get('kind')) &&
          (!q ||
            `${item.name} ${item.signature} ${item.path}`.toLowerCase().includes(q) ||
            matchedNotes.some((note) => note.sid === item.sid)),
      );
      return json(route, {
        symbols: matched.slice(offset, offset + limit),
        notes: matchedNotes.slice(0, limit),
        documents: q ? (options.materials ?? []) : [],
      });
    }
    if (/\/knowledge\/notes$/.test(path) && method === 'POST') {
      const body = request.postDataJSON();
      if (/password|secret|token/i.test(body.content)) {
        return apiError(route, 422, 'Remove sensitive material');
      }
      state.notes.push(body);
      const note: Note = {
        id: 100 + state.notes.length,
        sid: body.sid,
        content: body.content,
        author_id: 1,
        created_at: '2026-12-21T08:00:00Z',
        source: 'human',
      };
      notes.unshift(note);
      return json(route, note, 201);
    }
    const detail = /\/symbols\/([^/]+)$/.exec(path);
    if (detail) {
      const symbol = entries.find((item) => item.sid === detail[1]);
      if (!symbol) return apiError(route, 404, 'Unknown symbol');
      return json(route, {
        symbol,
        notes: notes.filter((item) => item.sid === symbol.sid),
        publications: symbol.kind === 'test' ? (options.publications ?? []) : [],
      });
    }
    return json(route, []);
  });
  return state;
}
