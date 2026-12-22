import { http, HttpResponse } from 'msw';
import type { components } from '../api/schema';
import {
  buildAutoDemoSession,
  createV3Handlers,
  isMockLoggedOut,
} from './v3Handlers';

type Health = components['schemas']['Health'];
type Stats = components['schemas']['Stats'];
type User = components['schemas']['User'];
type Guest = components['schemas']['Guest'];
type Me = components['schemas']['Me'];
type Faults = components['schemas']['Faults'];
type Case = components['schemas']['Case'];
type CaseUpdate = components['schemas']['CaseUpdate'];
type Revision = components['schemas']['Revision'];
type Document = components['schemas']['Document'];
type UploadResult = components['schemas']['UploadResult'];
type SearchHit = components['schemas']['SearchHit'];
type Spec = components['schemas']['Spec'];
type ImportedSpec = components['schemas']['ImportedSpec'];
type GeneratedCases = components['schemas']['GeneratedCases'];
type Dataset = components['schemas']['Dataset'];
type DataRow = components['schemas']['DataRow'];
type GeneratedDataset = components['schemas']['GeneratedDataset'];
type Selection = components['schemas']['Selection-Output'];
type SelectionItem = components['schemas']['SelectionItem'];
type ContractChange = components['schemas']['ContractChange'];
type ContractDiff = components['schemas']['ContractDiff'];
type Reason = components['schemas']['Reason'];
type Heal = components['schemas']['Heal'];
type Analysis = components['schemas']['Analysis'];
type Cluster = components['schemas']['Cluster'];
type Reanalysis = components['schemas']['Reanalysis'];
type Insight = components['schemas']['Insight'];
type Run = components['schemas']['Run'];
type RunReport = components['schemas']['RunReport'];
type ReportRun = components['schemas']['ReportRun'];
type Overview = components['schemas']['Overview'];
type Breakdown = components['schemas']['Breakdown'];
type ReportSelection = components['schemas']['ReportSelection'];
type ReportHeal = components['schemas']['ReportHeal'];
type TopReason = components['schemas']['TopReason'];
type AiUsage = components['schemas']['AiUsage'];
type RunStats = components['schemas']['RunStats'];
type Result = components['schemas']['Result-Output'];
type ResultDetail = components['schemas']['ResultDetail'];
type Trace = components['schemas']['Trace'];
type Accepted = components['schemas']['Accepted'];
type ErrorResponse = components['schemas']['ErrorResponse'];
type RunCases = components['schemas']['RunCases'];
type RunSelection = components['schemas']['RunSelection'];
type DocType = Document['doc_type'];
type Category = Case['category'];

const DEFAULT_PROJECT_ID = 1;
const SESSION_STORAGE_KEY = 'aitp_msw_session';
const CURSOR_PATTERN = /^([0-9]{1,19})-([0-9]{1,19})$/;
const MAX_DOC_BYTES = 1024 * 1024;
const MAX_DOCS_PER_PROJECT = 10;
const ALLOWED_DOC_EXTS = new Set(['.md', '.txt', '.json', '.yaml', '.yml']);
const REPAIR_PATH = '/__needs_revision__';

interface MockChunk {
  chunk_id: number;
  document_id: number;
  doc_type: DocType;
  title: string;
  content: string;
}

interface MockStreamEvent {
  id: string;
  event:
    | 'run_started'
    | 'case_started'
    | 'step_log'
    | 'heal_attempt'
    | 'heal_result'
    | 'case_finished'
    | 'analysis_ready'
    | 'run_finished';
  data: {
    run_id: number;
    case_id: number | null;
    step: number | null;
    level: 'info' | 'warn' | 'error';
    msg: string;
    ts: number;
    data_row: string | null;
    status?: string;
    heal_type?: 'locator' | 'field_drift';
    verify_status?: 'passed' | 'failed';
    duration_ms?: number;
    stats?: RunStats | null;
  };
}

function defaultFaults(): Faults {
  return {
    order_500: false,
    boundary_bug: false,
    latency_ms: 0,
    contract_v2: false,
    ui_v2: false,
  };
}

function makeSandboxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `msw-${Date.now()}`;
}

function errorJson(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
) {
  const requestId = makeRequestId();
  const body: ErrorResponse = {
    error: {
      code,
      message,
      request_id: requestId,
    },
  };
  const responseHeaders = new Headers(headers);
  responseHeaders.set('X-Request-ID', requestId);
  return HttpResponse.json(body, { status, headers: responseHeaders });
}

function parsePositiveInt(raw: string | readonly string[] | undefined): number | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidOptions(value: unknown): value is RunCases['options'] {
  return (
    isPlainObject(value) &&
    typeof value.heal_enabled === 'boolean' &&
    typeof value.use_datasets === 'boolean'
  );
}

function isRunCasesBody(value: unknown): value is RunCases {
  return (
    isPlainObject(value) &&
    Array.isArray(value.case_ids) &&
    value.case_ids.length > 0 &&
    value.case_ids.every((id) => typeof id === 'number' && Number.isInteger(id)) &&
    isValidOptions(value.options)
  );
}

function isRunSelectionBody(value: unknown): value is RunSelection {
  return (
    isPlainObject(value) &&
    typeof value.selection_id === 'number' &&
    Number.isInteger(value.selection_id) &&
    isValidOptions(value.options)
  );
}

function extractReferences(steps: Case['steps']): {
  endpoint_refs: string[];
  field_refs: string[];
} {
  const endpoints: string[] = [];
  const fields = new Set<string>();
  for (const step of steps) {
    if (step.kind !== 'http') {
      continue;
    }
    const cleanPath = step.request.path
      .replace(/^\{\{env\.target_base\}\}/, '')
      .replace(/\{\{[^}]+\}\}/g, '{id}');
    const ref = `${step.request.method} ${cleanPath}`;
    if (!endpoints.includes(ref)) {
      endpoints.push(ref);
    }
    if (isPlainObject(step.request.json)) {
      for (const key of Object.keys(step.request.json)) {
        fields.add(`$.${key}`);
      }
    }
    for (const ext of step.extract ?? []) {
      fields.add(ext.expr);
    }
    for (const ast of step.assert ?? []) {
      if ('expr' in ast && typeof ast.expr === 'string') {
        fields.add(ast.expr);
      }
    }
  }
  return { endpoint_refs: endpoints, field_refs: Array.from(fields).sort() };
}

function buildJsonPatch(
  before: Case['steps'],
  after: Case['steps'],
): Array<{ op: 'add' | 'remove' | 'replace'; path: string; value?: unknown }> {
  const patch: Array<{ op: 'add' | 'remove' | 'replace'; path: string; value?: unknown }> = [];
  const maxLen = Math.max(before.length, after.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i >= before.length) {
      patch.push({ op: 'add', path: `/${i}`, value: after[i] });
    } else if (i >= after.length) {
      patch.push({ op: 'remove', path: `/${i}` });
    } else if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) {
      patch.push({ op: 'replace', path: `/${i}`, value: after[i] });
    }
  }
  if (patch.length === 0) {
    patch.push({ op: 'replace', path: '/0', value: after[0] });
  }
  return patch;
}

function buildGuestSession(): Guest {
  const sandboxId = makeSandboxId();
  const user: User = {
    id: 1001,
    username: `guest_${sandboxId}`,
    is_guest: true,
  };
  return {
    user,
    project_id: DEFAULT_PROJECT_ID,
    sandbox_id: sandboxId,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    settings: {
      internal_target_base: `http://target:8001/s/${sandboxId}`,
      public_target_base: `/target/s/${sandboxId}`,
      allowed_hosts: ['target'],
      step_timeout_ms: 10000,
    },
    readonly: false,
  };
}

let memoryGuestSession: Guest | null = null;

function readStoredSession(): Guest | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      if (memoryGuestSession) return memoryGuestSession;
      if (!isMockLoggedOut()) {
        const auto = buildAutoDemoSession();
        saveStoredSession(auto);
        return auto;
      }
      return null;
    }
    const parsed = JSON.parse(raw) as Guest;
    if (parsed && parsed.user) {
      if (parsed.expires_at && new Date(parsed.expires_at).getTime() <= Date.now()) {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
        memoryGuestSession = null;
        return null;
      }
      memoryGuestSession = parsed;
      return parsed;
    }
  } catch {
    return memoryGuestSession;
  }
  return memoryGuestSession;
}

function saveStoredSession(session: Guest | null): void {
  memoryGuestSession = session;
  try {
    if (session) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

function requireGuestSession() {
  const session = readStoredSession();
  if (!session) {
    return {
      session: null,
      error: errorJson(401, 'http_401', 'Invalid or expired session'),
    };
  }
  return { session, error: null };
}

function makeMockScreenshotSvg(title: string, selector: string): string {
  const safeTitle = title.replace(/[<>&'"]/g, '');
  const safeSelector = selector.replace(/[<>&'"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
    <rect width="800" height="440" fill="#0f121b"/>
    <rect x="24" y="24" width="752" height="44" rx="8" fill="#161a29" stroke="#2d354f"/>
    <circle cx="48" cy="46" r="6" fill="#fb7185"/>
    <circle cx="68" cy="46" r="6" fill="#fbbf24"/>
    <circle cx="88" cy="46" r="6" fill="#34d399"/>
    <text x="116" y="51" fill="#94a3b8" font-family="monospace" font-size="13">/target/s/mock/checkout</text>
    <rect x="190" y="96" width="420" height="290" rx="12" fill="#121521" stroke="#1f2436"/>
    <text x="220" y="138" fill="#f1f5f9" font-family="sans-serif" font-size="18" font-weight="600">${safeTitle}</text>
    <rect x="220" y="162" width="360" height="36" rx="6" fill="#0c0f18" stroke="#2d354f"/>
    <text x="234" y="185" fill="#94a3b8" font-family="sans-serif" font-size="13">帆布包 · ¥100 × 1</text>
    <rect x="220" y="216" width="360" height="36" rx="6" fill="#0c0f18" stroke="#fbbf24"/>
    <text x="234" y="239" fill="#fbbf24" font-family="monospace" font-size="12">name="promo_code" (已变更为 v2)</text>
    <rect x="220" y="276" width="360" height="42" rx="8" fill="rgba(244,63,94,0.18)" stroke="#fb7185"/>
    <text x="260" y="302" fill="#fda4af" font-family="monospace" font-size="13">locator_not_found: ${safeSelector}</text>
    <text x="220" y="352" fill="#64748b" font-family="sans-serif" font-size="12">Mock UI 失败快照（开启自愈后可自动匹配 #btn-confirm-v2）</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createSeededDocs(projectId: number): {
  docs: Document[];
  chunks: MockChunk[];
} {
  const now = '2026-12-19T04:00:00Z';
  const docs: Document[] = [
    {
      id: 1,
      doc_type: 'requirement',
      title: '订单与结算需求',
      source_name: '订单与结算.md',
      status: 'ready',
      created_at: now,
      meta: { chunks: 2, embedding: 'mock-bge-m3' },
    },
    {
      id: 2,
      doc_type: 'rule',
      title: '业务规则',
      source_name: '业务规则.md',
      status: 'ready',
      created_at: now,
      meta: { chunks: 2, embedding: 'mock-bge-m3' },
    },
    {
      id: 3,
      doc_type: 'defect',
      title: '历史缺陷',
      source_name: '历史缺陷.md',
      status: 'ready',
      created_at: now,
      meta: { chunks: 2, embedding: 'mock-bge-m3' },
    },
    {
      id: 4,
      doc_type: 'openapi',
      title: 'OpenAPI-v1',
      source_name: 'OpenAPI-v1.md',
      status: 'ready',
      created_at: now,
      meta: { chunks: 1, embedding: 'mock-bge-m3' },
    },
  ];
  const base = projectId * 0;
  const chunks: MockChunk[] = [
    {
      chunk_id: 101 + base,
      document_id: 1,
      doc_type: 'requirement',
      title: '订单与结算需求',
      content:
        'POST /api/orders 创建订单需携带 Bearer token，支持 sku_id、quantity(1..99)、coupon_code(可选)，返回 201 与 data.order_id / data.total_amount。',
    },
    {
      chunk_id: 102 + base,
      document_id: 1,
      doc_type: 'requirement',
      title: '订单与结算需求',
      content:
        'POST /api/orders/{id}/pay 完成订单支付，重复支付必须返回 409 Order already paid，保证支付幂等性。',
    },
    {
      chunk_id: 201 + base,
      document_id: 2,
      doc_type: 'rule',
      title: '业务规则',
      content:
        '订单数量上限规则：单个订单商品购买数量 quantity 必须在 1..99 之间（含边界 1 与 99），超出范围返回 422；单笔订单原价总额不超过 50000 元。',
    },
    {
      chunk_id: 202 + base,
      document_id: 2,
      doc_type: 'rule',
      title: '业务规则',
      content:
        '优惠券规则：SAVE10 满 100 元享 9 折优惠，不可叠加使用；订单金额未满 100 元使用 SAVE10 返回 400。',
    },
    {
      chunk_id: 301 + base,
      document_id: 3,
      doc_type: 'defect',
      title: '历史缺陷',
      content:
        'BUG-0312：订单数量上限边界校验曾将 <= 99 误写为 < 99，导致 quantity=99 合法下单被错误拦截返回 422，回归测试务必覆盖 qty=98/99/100。',
    },
    {
      chunk_id: 302 + base,
      document_id: 3,
      doc_type: 'defect',
      title: '历史缺陷',
      content:
        'BUG-0298：创建订单优惠券计算在 coupon_code 为空时抛出 NoneType 异常（coupon.py:42），引发 500 错误及后续支付步骤连锁失败。',
    },
    {
      chunk_id: 401 + base,
      document_id: 4,
      doc_type: 'openapi',
      title: 'OpenAPI-v1',
      content:
        'POST /api/orders v1 响应体包含 data.order_id(string)、data.total_amount(number)、data.status(string)；v2 中 total_amount 重命名为 totalAmount 并新增必填字段 currency。',
    },
  ];
  return { docs, chunks };
}

function createSeededSpecs(): Spec[] {
  const now = '2026-12-19T04:00:00Z';
  return [
    {
      id: 1,
      version: '1.0',
      source: 'target_live',
      content_hash: 'a1b2c3d4e5f60001a1b2c3d4e5f60001a1b2c3d4e5f60001a1b2c3d4e5f60001',
      created_at: now,
    },
    {
      id: 2,
      version: '2.0',
      source: 'target_live',
      content_hash: 'b2c3d4e5f60002b2c3d4e5f60002b2c3d4e5f60002b2c3d4e5f60002b2c3d4e5',
      created_at: '2026-12-19T04:05:00Z',
    },
  ];
}

function createSeededCases(projectId: number): Case[] {
  const now = '2026-12-19T04:00:00Z';
  const loginStep = {
    kind: 'http' as const,
    id: 'login',
    name: '获取登录 token',
    request: {
      method: 'POST' as const,
      path: '/api/auth/token',
      json: { username: 'demo', password: 'demo123' },
    },
    extract: [{ var: 'token', from: 'body' as const, expr: '$.token' }],
    assert: [{ type: 'status' as const, eq: 200 }],
  };
  const createStep = {
    kind: 'http' as const,
    id: 'create',
    name: '创建订单',
    request: {
      method: 'POST' as const,
      path: '/api/orders',
      headers: { Authorization: 'Bearer {{token}}' },
      json: { sku_id: '{{data.sku_id}}', quantity: '{{data.quantity}}' },
    },
    extract: [{ var: 'order_id', from: 'body' as const, expr: '$.data.order_id' }],
    assert: [
      { type: 'status' as const, eq: '{{expect.status|201}}' },
      { type: 'jsonpath' as const, expr: '$.data.total_amount', op: 'gt' as const, value: 0 },
    ],
  };
  const simpleCreateStep = {
    kind: 'http' as const,
    id: 'create',
    name: '创建订单',
    request: {
      method: 'POST' as const,
      path: '/api/orders',
      headers: { Authorization: 'Bearer {{token}}' },
      json: { sku_id: 1, quantity: 1 },
    },
    extract: [{ var: 'order_id', from: 'body' as const, expr: '$.data.order_id' }],
    assert: [
      { type: 'status' as const, eq: 201 },
      { type: 'jsonpath' as const, expr: '$.data.total_amount', op: 'gt' as const, value: 0 },
    ],
  };

  return [
    {
      id: 1,
      project_id: projectId,
      title: '获取商品列表',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [
        {
          kind: 'http',
          id: 'products',
          name: '查询商品',
          request: { method: 'GET', path: '/api/products' },
          extract: [],
          assert: [{ type: 'status', eq: 200 }],
        },
      ],
      endpoint_refs: ['GET /api/products'],
      field_refs: [],
      tags: ['smoke'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 2,
      project_id: projectId,
      title: '登录并创建订单',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [loginStep, createStep],
      endpoint_refs: ['POST /api/auth/token', 'POST /api/orders'],
      field_refs: ['$.sku_id', '$.quantity', '$.data.order_id', '$.data.total_amount'],
      tags: ['smoke', 'order'],
      source: 'seed',
      citations: [
        {
          chunk_id: 201,
          doc_type: 'rule',
          title: '业务规则',
          snippet: '订单数量上限规则：单个订单商品购买数量 quantity 必须在 1..99 之间（含边界 1 与 99）。',
        },
      ],
      version: 2,
      created_at: now,
      updated_at: now,
    },
    {
      id: 3,
      project_id: projectId,
      title: '登录、创建并查询订单',
      case_type: 'api',
      category: 'positive',
      priority: 1,
      status: 'active',
      steps: [
        loginStep,
        simpleCreateStep,
        {
          kind: 'http',
          id: 'query',
          name: '查询订单详情',
          request: {
            method: 'GET',
            path: '/api/orders/{{order_id}}',
            headers: { Authorization: 'Bearer {{token}}' },
          },
          extract: [],
          assert: [
            { type: 'status', eq: 200 },
            { type: 'jsonpath', expr: '$.data.total_amount', op: 'gt', value: 0 },
          ],
        },
      ],
      endpoint_refs: ['POST /api/auth/token', 'POST /api/orders', 'GET /api/orders/{id}'],
      field_refs: ['$.data.order_id', '$.data.total_amount'],
      tags: ['order', 'query'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 4,
      project_id: projectId,
      title: '满百优惠券校验',
      case_type: 'api',
      category: 'positive',
      priority: 1,
      status: 'active',
      steps: [
        {
          kind: 'http',
          id: 'coupon',
          name: '校验优惠券 SAVE10',
          request: {
            method: 'POST',
            path: '/api/coupons/validate',
            json: { amount: 100, coupon_code: 'SAVE10' },
          },
          extract: [],
          assert: [{ type: 'status', eq: 200 }],
        },
      ],
      endpoint_refs: ['POST /api/coupons/validate'],
      field_refs: ['$.amount', '$.coupon_code'],
      tags: ['coupon'],
      source: 'seed',
      citations: [
        {
          chunk_id: 202,
          doc_type: 'rule',
          title: '业务规则',
          snippet: 'SAVE10 满 100 元享 9 折优惠，不可叠加使用。',
        },
      ],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 5,
      project_id: projectId,
      title: '结算页正常提交订单',
      case_type: 'ui',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [
        { kind: 'goto', url: '{{env.target_base}}/checkout' },
        {
          kind: 'fill',
          locator: { strategy: 'css', value: '#qty' },
          value: '1',
          intent: '购买数量输入框',
        },
        {
          kind: 'click',
          locator: { strategy: 'css', value: '#submit-order' },
          intent: '提交订单按钮',
        },
        {
          kind: 'expect_text',
          locator: { strategy: 'css', value: '.result-msg' },
          contains: '下单成功',
        },
      ],
      endpoint_refs: ['POST /api/orders'],
      field_refs: ['$.quantity'],
      tags: ['ui', 'smoke'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 6,
      project_id: projectId,
      title: '结算页使用优惠券提交',
      case_type: 'ui',
      category: 'positive',
      priority: 2,
      status: 'active',
      steps: [
        { kind: 'goto', url: '{{env.target_base}}/checkout' },
        {
          kind: 'fill',
          locator: { strategy: 'css', value: 'input[name=coupon]' },
          value: 'SAVE10',
          intent: '优惠券输入框',
        },
        {
          kind: 'click',
          locator: { strategy: 'css', value: '#submit-order' },
          intent: '提交订单按钮',
        },
        {
          kind: 'expect_visible',
          locator: { strategy: 'css', value: '.result-msg' },
        },
      ],
      endpoint_refs: ['POST /api/orders'],
      field_refs: ['$.coupon_code'],
      tags: ['ui', 'coupon'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 7,
      project_id: projectId,
      title: '订单数量上限 99 边界验证',
      case_type: 'api',
      category: 'boundary',
      priority: 1,
      status: 'draft',
      steps: [
        loginStep,
        {
          kind: 'http',
          id: 'order_qty_99',
          name: '数量 99 下单校验',
          request: {
            method: 'POST',
            path: '/api/orders',
            headers: { Authorization: 'Bearer {{token}}' },
            json: { sku_id: 1, quantity: 99 },
          },
          extract: [],
          assert: [{ type: 'status', eq: 201 }],
        },
      ],
      endpoint_refs: ['POST /api/auth/token', 'POST /api/orders'],
      field_refs: ['$.sku_id', '$.quantity'],
      tags: ['boundary', 'bug-0312'],
      source: 'ai',
      citations: [
        {
          chunk_id: 301,
          doc_type: 'defect',
          title: '历史缺陷',
          snippet: 'BUG-0312：订单数量上限边界校验曾将 <= 99 误写为 < 99，导致 quantity=99 合法下单被错误拦截返回 422。',
        },
        {
          chunk_id: 201,
          doc_type: 'rule',
          title: '业务规则',
          snippet: '订单数量上限规则：单个订单商品购买数量 quantity 必须在 1..99 之间（含边界 1 与 99）。',
        },
      ],
      version: 1,
      created_at: now,
      updated_at: now,
    },
  ];
}

function createOrderDatasetRows(): DataRow[] {
  return [
    { name: 'qty=0', category: 'boundary', values: { sku_id: 1, quantity: 0 }, expect: { status: 422 } },
    { name: 'qty=1', category: 'boundary', values: { sku_id: 1, quantity: 1 }, expect: { status: 201 } },
    { name: 'qty=98', category: 'boundary', values: { sku_id: 1, quantity: 98 }, expect: { status: 201 } },
    { name: 'qty=99', category: 'boundary', values: { sku_id: 1, quantity: 99 }, expect: { status: 201 } },
    { name: 'qty=100', category: 'boundary', values: { sku_id: 1, quantity: 100 }, expect: { status: 422 } },
    { name: '有效请求', category: 'equivalence', values: { sku_id: 1, quantity: 2 }, expect: { status: 201 } },
    { name: 'quantity 负值', category: 'invalid', values: { sku_id: 1, quantity: -1 }, expect: { status: 422 } },
    { name: 'quantity 类型错误', category: 'invalid', values: { sku_id: 1, quantity: 'abc' }, expect: { status: 422 } },
    { name: 'quantity 空值', category: 'invalid', values: { sku_id: 1, quantity: null }, expect: { status: 422 } },
  ];
}

function createSeededRun(projectId: number): Run {
  return {
    id: 1,
    project_id: projectId,
    trigger: 'manual',
    status: 'passed',
    case_ids: [1, 2, 3, 4],
    selection_id: null,
    options: {
      heal_enabled: true,
      use_datasets: true,
    },
    env_snapshot: {
      faults: defaultFaults(),
      spec_version: '1.0',
    },
    stats: {
      total: 4,
      passed: 4,
      failed: 0,
      healed: 0,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      p95_case_ms: 420,
      duration_ms: 1480,
    },
    report_token: '11111111-2222-4333-8444-555555555555',
    created_at: '2026-12-19T04:00:00Z',
    started_at: '2026-12-19T04:00:02Z',
    finished_at: '2026-12-19T04:00:04Z',
    duration_ms: 1480,
  };
}

const faultsByProject = new Map<number, Faults>();
const casesByProject = new Map<number, Case[]>();
const revisionsByCase = new Map<number, Revision[]>();
const docsByProject = new Map<number, Document[]>();
const chunksByProject = new Map<number, MockChunk[]>();
const specsByProject = new Map<number, Spec[]>();
const datasetsByCase = new Map<number, Dataset[]>();
const selectionsByProject = new Map<number, Selection[]>();
const healsByRun = new Map<number, Heal[]>();
const analysisByRun = new Map<number, Analysis>();
const runsByProject = new Map<number, Run[]>();
const eventsByRun = new Map<number, MockStreamEvent[]>();
const resultsByRun = new Map<number, ResultDetail[]>();

const quotaState: Me['quota'] = {
  ai_remaining: 20,
  runs_remaining: 10,
};

let nextRunId = 3;
let nextResultId = 200;
let nextCaseId = 8;
let nextRevisionId = 2;
let nextDocId = 10;
let nextChunkId = 500;
let nextSpecId = 3;
let nextDatasetId = 2;
let nextSelectionId = 2;
let nextHealId = 3;

function toResultSummary(detail: ResultDetail): Result {
  return {
    id: detail.id,
    case_id: detail.case_id,
    title: detail.title,
    case_type: detail.case_type,
    category: detail.category,
    data_row: detail.data_row,
    status: detail.status,
    duration_ms: detail.duration_ms,
    error_type: detail.error_type,
    error_message: detail.error_message,
    cluster_id: detail.cluster_id,
    screenshot: detail.screenshot,
    quarantined: detail.quarantined,
    retry_count: detail.retry_count,
  };
}

function buildSeededRunResults(run: Run, cases: Case[]): ResultDetail[] {
  return run.case_ids
    .map((caseId, index) => {
      const testCase = cases.find((item) => item.id === caseId);
      if (!testCase) {
        return null;
      }
      const httpSteps = testCase.steps.filter((s) => s.kind === 'http');
      const traces: Trace[] = httpSteps.map((step, idx) => {
        const isCreateOrder =
          step.request.method === 'POST' && step.request.path === '/api/orders';
        return {
          step: idx + 1,
          error_type: null,
          req: {
            method: step.request.method,
            url: `http://target:8001/s/sbx-demo${step.request.path}`,
            headers: step.request.headers ? { Authorization: '[redacted]' } : {},
            body: step.request.json ?? null,
          },
          resp: {
            status: isCreateOrder ? 201 : 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              isCreateOrder
                ? { data: { order_id: 'ord_seed_001', total_amount: 100, status: 'pending' } }
                : { ok: true },
            ),
            truncated: false,
          },
          elapsed_ms: 85 + idx * 45,
        };
      });
      const duration = traces.reduce((sum, t) => sum + t.elapsed_ms, 0);
      const detail: ResultDetail = {
        id: index + 1,
        case_id: testCase.id,
        case_version: testCase.version,
        title: testCase.title,
        case_type: testCase.case_type,
        category: testCase.category,
        data_row: null,
        status: 'passed',
        duration_ms: duration,
        error_type: null,
        error_message: null,
        cluster_id: null,
        screenshot: null,
        failed_step: null,
        steps: testCase.steps,
        http_trace: traces,
        stack: null,
        artifacts: { screenshot: null, dom_snapshot: null },
        fingerprint: null,
        quarantined: false,
        retry_count: 0,
      };
      return detail;
    })
    .filter((item): item is ResultDetail => item !== null);
}

function createSeededDemoReportData(projectId: number, cases: Case[]): {
  selection: Selection;
  run: Run;
  results: ResultDetail[];
  heals: Heal[];
  analysis: Analysis;
} {
  const selectionId = 1;
  const contractDiff = buildContractDiff('1.0', '2.0');
  const selectedIds = new Set([2, 3, 4, 5, 6, 7].filter((id) => cases.some((c) => c.id === id)));
  const items: SelectionItem[] = cases.map((c) => {
    const selected = selectedIds.has(c.id);
    const score =
      c.id === 2 ? 0.94 : c.id === 3 ? 0.89 : c.id === 4 ? 0.82 : c.id === 7 ? 0.78 : selected ? 0.64 : 0.18;
    const reasons: Reason[] = selected
      ? [
          { factor: 'impact', detail: '命中 POST /api/orders 接口字段变更', weight: 0.5 },
          ...(c.id === 3
            ? [{ factor: 'defect', detail: '引用命中历史缺陷 BUG-0312', weight: 0.25 }]
            : []),
          { factor: 'priority', detail: `P${c.priority} 核心回归用例`, weight: 0.1 },
        ]
      : [{ factor: 'decision', detail: '未命中变更接口，低优先级跳过', weight: 0 }];
    return { case_id: c.id, score, selected, reasons };
  });

  const selection: Selection = {
    id: selectionId,
    base_spec_id: 1,
    head_spec_id: 2,
    change_summary: '订单接口升级 v2：total_amount → totalAmount，新增必填 currency，结算页按钮改版',
    contract_diff: contractDiff,
    items,
    total_count: cases.length,
    selected_count: selectedIds.size,
    compression_ratio: Number((1 - selectedIds.size / Math.max(cases.length, 1)).toFixed(4)),
  };

  const runId = 2;
  const runCaseIds = Array.from(selectedIds);
  const sampleResults: ResultDetail[] = [
    {
      id: 101,
      case_id: 2,
      case_version: 1,
      title: cases.find((c) => c.id === 2)?.title ?? '登录并创建订单',
      case_type: 'api',
      category: 'positive',
      data_row: null,
      status: 'healed',
      duration_ms: 410,
      error_type: null,
      error_message: null,
      cluster_id: null,
      screenshot: null,
      failed_step: null,
      steps: cases.find((c) => c.id === 2)?.steps ?? [],
      http_trace: [],
      stack: null,
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: null,
    },
    {
      id: 102,
      case_id: 3,
      case_version: 1,
      title: cases.find((c) => c.id === 3)?.title ?? '订单数量边界校验',
      case_type: 'api',
      category: 'boundary',
      data_row: 'qty_max_99',
      status: 'failed',
      duration_ms: 280,
      error_type: 'assertion',
      error_message: '期望 status=201，实际收到 422（quantity=99 被错误拦截）',
      cluster_id: 'c1',
      screenshot: null,
      failed_step: 2,
      steps: cases.find((c) => c.id === 3)?.steps ?? [],
      http_trace: [],
      stack: null,
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: 'b312000000000099',
    },
    {
      id: 103,
      case_id: 4,
      case_version: 1,
      title: cases.find((c) => c.id === 4)?.title ?? '优惠券下单校验',
      case_type: 'api',
      category: 'negative',
      data_row: null,
      status: 'failed',
      duration_ms: 350,
      error_type: 'http_5xx',
      error_message: 'POST /api/orders -> 500 Internal Server Error',
      cluster_id: 'c2',
      screenshot: null,
      failed_step: 2,
      steps: cases.find((c) => c.id === 4)?.steps ?? [],
      http_trace: [],
      stack: 'RuntimeError: coupon calculation failed in order_total (app.py:127)',
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: 'a500000000000127',
    },
    {
      id: 104,
      case_id: 5,
      case_version: 1,
      title: cases.find((c) => c.id === 5)?.title ?? '查询订单详情',
      case_type: 'api',
      category: 'positive',
      data_row: null,
      status: 'failed',
      duration_ms: 190,
      error_type: 'upstream_failed',
      error_message: '上游步骤创建订单失败，缺少变量 order_id',
      cluster_id: 'c2',
      screenshot: null,
      failed_step: 1,
      steps: cases.find((c) => c.id === 5)?.steps ?? [],
      http_trace: [],
      stack: null,
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: 'a500000000000128',
    },
    {
      id: 105,
      case_id: 6,
      case_version: 1,
      title: cases.find((c) => c.id === 6)?.title ?? '订单支付鉴权校验',
      case_type: 'api',
      category: 'auth',
      data_row: null,
      status: 'passed',
      duration_ms: 165,
      error_type: null,
      error_message: null,
      cluster_id: null,
      screenshot: null,
      failed_step: null,
      steps: cases.find((c) => c.id === 6)?.steps ?? [],
      http_trace: [],
      stack: null,
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: null,
    },
    {
      id: 106,
      case_id: 7,
      case_version: 1,
      title: cases.find((c) => c.id === 7)?.title ?? '结算页下单流程',
      case_type: 'ui',
      category: 'positive',
      data_row: null,
      status: 'healed',
      duration_ms: 1860,
      error_type: null,
      error_message: null,
      cluster_id: null,
      screenshot: null,
      failed_step: null,
      steps: cases.find((c) => c.id === 7)?.steps ?? [],
      http_trace: [],
      stack: null,
      quarantined: false,
      retry_count: 0,
      artifacts: { screenshot: null, dom_snapshot: null },
      fingerprint: null,
    },
  ];

  const heals: Heal[] = [
    {
      id: 1,
      run_id: runId,
      run_result_id: 101,
      case_id: 2,
      case_title: sampleResults[0].title,
      step_index: 2,
      heal_type: 'field_drift',
      before: { expr: '$.data.total_amount', assertion_index: 1 },
      after: { expr: '$.data.totalAmount', assertion_index: 1 },
      candidates: [{ expr: '$.data.totalAmount', confidence: 0.93 }],
      confidence: 0.93,
      reasoning: '响应字段 total_amount 与 totalAmount 类型及数值一致，且已在接口文档 v2 中声明',
      verify_status: 'passed',
      decision: 'pending',
      decided_at: null,
    },
    {
      id: 2,
      run_id: runId,
      run_result_id: 106,
      case_id: 7,
      case_title: sampleResults[5].title,
      step_index: 3,
      heal_type: 'locator',
      before: { strategy: 'css', value: '#submit-order' },
      after: { strategy: 'css', value: '#btn-confirm-v2' },
      candidates: [
        { tag: 'button', id: 'btn-confirm-v2', text: '确认下单', unique_css: '#btn-confirm-v2' },
        { tag: 'button', id: 'btn-cancel', text: '取消', unique_css: '#btn-cancel' },
      ],
      confidence: 0.89,
      reasoning: 'DOM 剪枝后 rapidfuzz 匹配度最高，按钮文本与 intent「提交订单按钮」语义一致',
      verify_status: 'passed',
      decision: 'pending',
      decided_at: null,
    },
  ];

  const analysis: Analysis = {
    status: 'done',
    clusters: [
      {
        cluster_id: 'c1',
        category: 'code_bug',
        rule_category: 'code_bug',
        llm_override: false,
        fingerprint: 'b312000000000099',
        root_result_id: 102,
        result_ids: [102],
        downstream_result_ids: [],
        root_cause: '订单数量上限边界校验误将 <= 99 写为 < 99，导致 quantity=99 合法下单返回 422。',
        suggestion: '修正 quantity 上限比较条件为 <= 99，保留 qty=98/99/100 边界用例。',
        confidence: 0.91,
        related_chunks: [{ chunk_id: 301, title: '历史缺陷 · BUG-0312 订单数量上限边界错误' }],
        kb_doc_id: null,
      },
      {
        cluster_id: 'c2',
        category: 'code_bug',
        rule_category: 'code_bug',
        llm_override: false,
        fingerprint: 'a500000000000127',
        root_result_id: 103,
        result_ids: [103],
        downstream_result_ids: [104],
        root_cause: '创建订单接口触发 RuntimeError (order_total, app.py:127) 返回 500，导致后续查询订单连锁失败。',
        suggestion: '为 coupon_code 为空场景增加短路计算并补充异常分支单元测试。',
        confidence: 0.88,
        related_chunks: [{ chunk_id: 302, title: '历史缺陷 · BUG-0298 优惠券空指针' }],
        kb_doc_id: null,
      },
    ],
    summary: {
      by_category: { code_bug: 2 },
      failed_total: 3,
      cluster_count: 2,
      noise_reduction: 0.3333,
    },
  };

  const run: Run = {
    id: runId,
    project_id: projectId,
    trigger: 'regression',
    status: 'failed',
    case_ids: runCaseIds,
    selection_id: selectionId,
    options: { heal_enabled: true, use_datasets: false },
    env_snapshot: {
      faults: {
        order_500: true,
        boundary_bug: true,
        latency_ms: 0,
        contract_v2: true,
        ui_v2: true,
      },
      spec_version: '2.0',
    },
    stats: {
      total: sampleResults.length,
      passed: 1,
      failed: 3,
      healed: 2,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      p95_case_ms: 1860,
      duration_ms: 3255,
    },
    report_token: '22222222-3333-4444-8555-666666666666',
    created_at: '2026-12-19T05:12:00Z',
    started_at: '2026-12-19T05:12:02Z',
    finished_at: '2026-12-19T05:12:06Z',
    duration_ms: 3255,
  };

  return { selection, run, results: sampleResults, heals, analysis };
}

function resetProjectStore(projectId: number): void {
  const cases = createSeededCases(projectId);
  const { docs, chunks } = createSeededDocs(projectId);
  const run = createSeededRun(projectId);
  const demo = createSeededDemoReportData(projectId, cases);

  faultsByProject.set(projectId, defaultFaults());
  casesByProject.set(projectId, cases);
  revisionsByCase.clear();
  revisionsByCase.set(2, [
    {
      id: 1,
      case_id: 2,
      version: 1,
      steps: [
        {
          kind: 'http',
          id: 'login',
          name: '获取登录 token',
          request: {
            method: 'POST',
            path: '/api/auth/token',
            json: { username: 'demo', password: 'demo123' },
          },
          extract: [{ var: 'token', from: 'body', expr: '$.token' }],
          assert: [{ type: 'status', eq: 200 }],
        },
        {
          kind: 'http',
          id: 'create',
          name: '创建订单',
          request: {
            method: 'POST',
            path: '/api/orders',
            headers: { Authorization: 'Bearer {{token}}' },
            json: { sku_id: 1, quantity: 1 },
          },
          extract: [{ var: 'order_id', from: 'body', expr: '$.data.order_id' }],
          assert: [{ type: 'status', eq: 201 }],
        },
      ],
      change_source: 'human',
      diff: [
        {
          op: 'replace',
          path: '/1/request/json/quantity',
          value: '{{data.quantity}}',
        },
        {
          op: 'add',
          path: '/1/assert/1',
          value: { type: 'jsonpath', expr: '$.data.total_amount', op: 'gt', value: 0 },
        },
      ],
      note: '参数化 sku_id / quantity 并补充 total_amount 断言',
      created_at: '2026-12-19T04:02:00Z',
    },
  ]);
  docsByProject.set(projectId, docs);
  chunksByProject.set(projectId, chunks);
  specsByProject.set(projectId, createSeededSpecs());
  datasetsByCase.clear();
  datasetsByCase.set(2, [
    {
      id: 1,
      case_id: 2,
      name: '登录并创建订单 数据',
      rows: createOrderDatasetRows(),
      strategy: {
        strategies: ['boundary', 'equivalence', 'invalid', 'linked'],
        use_llm: true,
        mode: 'enhanced',
        constraints: { max_total: 50000, coupon_min: 100 },
      },
    },
  ]);
  selectionsByProject.set(projectId, [demo.selection]);
  healsByRun.clear();
  healsByRun.set(demo.run.id, demo.heals);
  analysisByRun.clear();
  analysisByRun.set(run.id, {
    status: 'skipped',
    clusters: [],
    summary: {
      by_category: {},
      failed_total: 0,
      cluster_count: 0,
      noise_reduction: 0,
    },
  });
  analysisByRun.set(demo.run.id, demo.analysis);
  runsByProject.set(projectId, [demo.run, run]);
  eventsByRun.clear();
  resultsByRun.clear();
  resultsByRun.set(run.id, buildSeededRunResults(run, cases));
  resultsByRun.set(demo.run.id, demo.results);
  quotaState.ai_remaining = 20;
  quotaState.runs_remaining = 10;
  nextRunId = 3;
  nextResultId = 200;
  nextCaseId = 8;
  nextRevisionId = 2;
  nextDocId = 10;
  nextChunkId = 500;
  nextSpecId = 3;
  nextDatasetId = 2;
  nextSelectionId = 2;
  nextHealId = 3;
}

resetProjectStore(DEFAULT_PROJECT_ID);
// Seed additional projects (2: 支付结算服务, 3: 用户中心 API) so switching projects shows distinct data
for (const [pid, label] of [[2, '支付结算'], [3, '用户中心']] as const) {
  const baseCases = createSeededCases(pid).slice(0, pid === 2 ? 5 : 4).map((c, idx) => ({
    ...c,
    id: pid * 100 + idx + 1,
    title: c.title.replace('订单', label === '支付结算' ? '支付单' : '账户会话').replace('商品', label === '支付结算' ? '账单' : '用户'),
  }));
  casesByProject.set(pid, baseCases);
  const { docs: pDocs, chunks: pChunks } = createSeededDocs(pid);
  docsByProject.set(pid, pDocs.map((d, i) => ({ ...d, id: pid * 100 + i + 1, title: d.title.replace('订单', label) })));
  chunksByProject.set(pid, pChunks.map((ch, i) => ({ ...ch, chunk_id: pid * 1000 + i + 1, document_id: pid * 100 + 1, title: ch.title.replace('订单', label) })));
  faultsByProject.set(pid, defaultFaults());
  specsByProject.set(pid, createSeededSpecs());
  const pRun: Run = {
    ...createSeededRun(pid),
    id: pid === 2 ? 201 : 301,
    case_ids: baseCases.map((c) => c.id),
    report_token: pid === 2 ? '44444444-2222-4333-8444-555555555555' : '55555555-2222-4333-8444-555555555555',
    stats: {
      total: baseCases.length,
      passed: 4,
      failed: pid === 2 ? 1 : 0,
      healed: 0,
      skipped: 0,
      flaky: 0,
      quarantined_failed: 0,
      p95_case_ms: pid === 2 ? 510 : 240,
      duration_ms: pid === 2 ? 1920 : 980,
    },
    status: pid === 2 ? 'failed' : 'passed',
  };
  runsByProject.set(pid, [pRun]);
  resultsByRun.set(pRun.id, buildSeededRunResults(pRun, baseCases).map((res, i) => ({
    ...res,
    id: pRun.id * 10 + i + 1,
    status: pid === 2 && i === 0 ? 'failed' : 'passed',
    error_type: pid === 2 && i === 0 ? 'assertion' : null,
    error_message: pid === 2 && i === 0 ? '期望结算金额 100.00，实际返回 99.99' : null,
  })));
  healsByRun.set(pRun.id, []);
  analysisByRun.set(pRun.id, {
    status: pid === 2 ? 'done' : 'skipped',
    clusters: pid === 2 ? [{
      cluster_id: 'c1',
      category: 'code_bug',
      rule_category: 'code_bug',
      llm_override: false,
      fingerprint: 'pay0000000000099',
      root_result_id: pRun.id * 10 + 1,
      result_ids: [pRun.id * 10 + 1],
      downstream_result_ids: [],
      root_cause: '支付结算四舍五入精度丢失，导致实付金额偏差 0.01 元。',
      suggestion: '改用 Decimal（分位整数）计算结算金额。',
      confidence: 0.93,
      related_chunks: [],
      kb_doc_id: null,
    }] : [],
    summary: { by_category: pid === 2 ? { code_bug: 1 } : {}, failed_total: pid === 2 ? 1 : 0, cluster_count: pid === 2 ? 1 : 0, noise_reduction: 0 },
  });
}

function getProjectCases(pid: number): Case[] {
  return casesByProject.get(pid) ?? [];
}

function findCaseById(caseId: number): Case | null {
  for (const list of casesByProject.values()) {
    const found = list.find((item) => item.id === caseId);
    if (found) {
      return found;
    }
  }
  return null;
}

function findDatasetById(datasetId: number): Dataset | null {
  for (const list of datasetsByCase.values()) {
    const found = list.find((item) => item.id === datasetId);
    if (found) {
      return found;
    }
  }
  return null;
}

function findSelectionById(selectionId: number): Selection | null {
  for (const list of selectionsByProject.values()) {
    const found = list.find((item) => item.id === selectionId);
    if (found) {
      return found;
    }
  }
  return null;
}

function findHealById(healId: number): Heal | null {
  for (const list of healsByRun.values()) {
    const found = list.find((item) => item.id === healId);
    if (found) {
      return found;
    }
  }
  return null;
}

function compareCursor(a: string, b: string): number {
  const ma = CURSOR_PATTERN.exec(a);
  const mb = CURSOR_PATTERN.exec(b);
  if (!ma || !mb) {
    return 0;
  }
  const tDiff = BigInt(ma[1]) - BigInt(mb[1]);
  if (tDiff !== 0n) {
    return tDiff < 0n ? -1 : 1;
  }
  const sDiff = BigInt(ma[2]) - BigInt(mb[2]);
  if (sDiff !== 0n) {
    return sDiff < 0n ? -1 : 1;
  }
  return 0;
}

function findRunByToken(token: string): Run | null {
  for (const runs of runsByProject.values()) {
    const found = runs.find((item) => item.report_token === token);
    if (found) {
      return found;
    }
  }
  return null;
}

function describeContractChange(change: ContractChange): string {
  const label =
    change.kind === 'added'
      ? change.required
        ? '新增必填'
        : '新增可选'
      : change.kind === 'removed'
        ? '移除'
        : change.kind === 'type_changed'
          ? '类型变更'
          : '重命名';
  const field = change.rename_of ? `${change.rename_of} → ${change.path}` : change.path;
  const location = change.loc === 'req' ? '请求' : '响应';
  return `${change.endpoint} ${location}字段${label} ${field}`;
}

function buildMockReport(run: Run): RunReport {
  const rawResults = resultsByRun.get(run.id) ?? [];
  const active = run.status === 'queued' || run.status === 'running';
  const analysis: Analysis =
    analysisByRun.get(run.id) ??
    (active
      ? { status: 'running', clusters: [], summary: null }
      : computeMockAnalysis(rawResults));

  const clusterByResultId = new Map<number, string>();
  for (const cluster of analysis.clusters) {
    for (const rid of cluster.result_ids) {
      clusterByResultId.set(rid, cluster.cluster_id);
    }
    for (const rid of cluster.downstream_result_ids) {
      clusterByResultId.set(rid, cluster.cluster_id);
    }
  }

  const results: Result[] = rawResults.map((item) => ({
    ...toResultSummary(item),
    cluster_id: clusterByResultId.get(item.id) ?? item.cluster_id,
  }));

  const total = results.length;
  let passed = 0;
  let healed = 0;
  let failed = 0;
  let skipped = 0;
  const byType: Record<Case['case_type'], Breakdown> = {
    api: { total: 0, failed: 0 },
    ui: { total: 0, failed: 0 },
  };
  const byCategory: Record<Category, Breakdown> = {
    positive: { total: 0, failed: 0 },
    boundary: { total: 0, failed: 0 },
    negative: { total: 0, failed: 0 },
    auth: { total: 0, failed: 0 },
  };

  for (const item of results) {
    const isFailed = item.status === 'failed' || item.status === 'error';
    if (item.status === 'passed') passed += 1;
    else if (item.status === 'healed') healed += 1;
    else if (isFailed) failed += 1;
    else if (item.status === 'skipped') skipped += 1;
    if (item.case_type) {
      byType[item.case_type].total += 1;
      byType[item.case_type].failed += isFailed ? 1 : 0;
    }
    if (item.category) {
      byCategory[item.category].total += 1;
      byCategory[item.category].failed += isFailed ? 1 : 0;
    }
  }

  const durations = results.map((item) => item.duration_ms).sort((a, b) => a - b);
  const p95Index = total > 0 ? Math.max(0, Math.ceil(0.95 * total) - 1) : 0;

  const overview: Overview = {
    total,
    passed,
    failed,
    healed,
    skipped,
    flaky: 0,
    quarantined_failed: 0,
    p95_case_ms: total > 0 ? durations[p95Index] : 0,
    pass_rate: total > 0 ? passed / total : 0,
    pass_rate_after_heal: total > 0 ? (passed + healed) / total : 0,
    by_type: byType,
    by_category: byCategory,
  };

  let selectionSummary: ReportSelection | null = null;
  if (run.selection_id !== null) {
    const foundSel = findSelectionById(run.selection_id);
    if (foundSel) {
      const projectCases = getProjectCases(run.project_id);
      const changes = foundSel.contract_diff.changes;
      const topReasons: TopReason[] = foundSel.items
        .filter((item) => item.selected)
        .slice()
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((item) => ({
          case_id: item.case_id,
          title: projectCases.find((c) => c.id === item.case_id)?.title ?? `#${item.case_id}`,
          score: item.score,
          reasons: item.reasons.map((reason) => reason.detail),
        }));
      selectionSummary = {
        selection_id: foundSel.id,
        total_count: foundSel.total_count,
        selected_count: foundSel.selected_count,
        compression_ratio:
          foundSel.total_count > 0 ? 1 - foundSel.selected_count / foundSel.total_count : 0,
        breaking_changes: changes.filter(
          (c) => c.kind !== 'added' || Boolean(c.required),
        ).length,
        top_changes: changes.slice(0, 5).map(describeContractChange),
        top_reasons: topReasons,
      };
    }
  }

  const heals: ReportHeal[] = (healsByRun.get(run.id) ?? []).map((h) => ({
    id: h.id,
    case_id: h.case_id,
    case_title: h.case_title,
    step_index: h.step_index,
    heal_type: h.heal_type,
    before: h.before,
    after: h.after,
    confidence: h.confidence,
    verify_status: h.verify_status,
    decision: h.decision,
  }));

  const calls = analysis.clusters.length + heals.filter((h) => h.heal_type === 'locator').length;
  const aiUsage: AiUsage = {
    calls,
    prompt_tokens: calls * 1450,
    completion_tokens: calls * 320,
    cache_hit_rate: calls > 0 ? 0.75 : 0,
  };

  const reportRun: ReportRun = {
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    started_at: run.started_at,
    finished_at: run.finished_at,
    duration_ms: run.stats?.duration_ms ?? run.duration_ms,
    env_snapshot: run.env_snapshot,
  };

  return {
    run: reportRun,
    overview,
    selection: selectionSummary,
    analysis,
    heals,
    repairs: [],
    ai_usage: aiUsage,
    results,
    share_url: `/r/${run.report_token}`,
  };
}

function renderMockReportMarkdown(report: RunReport): string {
  const categoryLabel: Record<Cluster['category'], string> = {
    code_bug: '🐞 代码 Bug',
    script_outdated: '🛠 脚本过时',
    env_timeout: '⏱ 环境超时',
    unknown: '❓ 未知',
  };
  const faults = Object.entries(report.run.env_snapshot.faults)
    .filter(([, value]) => Boolean(value))
    .map(([key]) => key);
  const o = report.overview;
  const lines: string[] = [
    `# 测试报告 · Run #${report.run.id}（${report.run.trigger}）`,
    `> ${report.run.started_at ?? '尚未开始'} · 耗时 ${report.run.duration_ms !== null ? `${(report.run.duration_ms / 1000).toFixed(2)}s` : '—'} · 接口 v${report.run.env_snapshot.spec_version} · 故障注入：${faults.join(', ') || '无'}`,
    '',
    '## 1. 概览',
    '',
    '| 总数 | 通过 | 自愈通过 | 失败 | 通过率 | 自愈后通过率 | P95 耗时 |',
    '|---|---|---|---|---|---|---|',
    `| ${o.total} | ${o.passed} | ${o.healed} | ${o.failed} | ${(o.pass_rate * 100).toFixed(1)}% | ${(o.pass_rate_after_heal * 100).toFixed(1)}% | ${o.p95_case_ms} ms |`,
    '',
    '## 2. 精准选集',
    '',
  ];

  if (report.selection) {
    lines.push(
      `选中 ${report.selection.selected_count} / ${report.selection.total_count}（压缩 ${(report.selection.compression_ratio * 100).toFixed(1)}%），Breaking 变更 ${report.selection.breaking_changes} 处`,
      '',
      ...report.selection.top_changes.map((c) => `- ${c}`),
    );
  } else {
    lines.push('本次运行未使用精准选集。');
  }

  lines.push('', '## 3. 失败根因聚类', '');
  if (report.analysis.summary) {
    lines.push(
      `${report.analysis.summary.failed_total} 条失败 → ${report.analysis.summary.cluster_count} 个根因，降噪 ${(report.analysis.summary.noise_reduction * 100).toFixed(1)}%`,
    );
  } else {
    lines.push(`分析状态：${report.analysis.status}`);
  }
  for (const c of report.analysis.clusters) {
    lines.push(
      '',
      `### ${categoryLabel[c.category]} · ${c.cluster_id} · 置信度 ${c.confidence.toFixed(2)} · 影响 ${c.result_ids.length + c.downstream_result_ids.length} 条（含下游 ${c.downstream_result_ids.length} 条）`,
      '',
      `- 根因：${c.root_cause}`,
      `- 建议：${c.suggestion}`,
      `- 关联缺陷：${c.related_chunks.map((r) => r.title).join('、') || '无'}`,
    );
  }

  lines.push('', '## 4. 自愈记录');
  if (report.heals.length === 0) {
    lines.push('', '暂无自愈记录。');
  } else {
    for (const h of report.heals) {
      const before =
        typeof h.before.expr === 'string'
          ? h.before.expr
          : `${String(h.before.strategy ?? '')}=${String(h.before.value ?? '')}`;
      const after =
        typeof h.after.expr === 'string'
          ? h.after.expr
          : `${String(h.after.strategy ?? '')}=${String(h.after.value ?? '')}`;
      lines.push(
        '',
        `### 用例 #${h.case_id} ${h.case_title} 第 ${h.step_index} 步（${h.heal_type}，${h.verify_status === 'passed' ? '已验证' : '验证失败'}）`,
        '',
        '```diff',
        `- ${before}`,
        `+ ${after}`,
        '```',
      );
    }
  }

  lines.push(
    '',
    '## 5. 失败用例明细',
    '',
    '| 用例 | 类型 | 数据行 | 错误类型 | 信息 | 截图 |',
    '|---|---|---|---|---|---|',
  );
  for (const x of report.results.filter((r) => r.status === 'failed' || r.status === 'error')) {
    lines.push(
      `| ${x.title} | ${x.case_type} | ${x.data_row ?? '—'} | ${x.error_type ?? '—'} | ${x.error_message ?? '—'} | ${x.screenshot ? `[查看截图](${x.screenshot})` : '—'} |`,
    );
  }

  lines.push(
    '',
    '## 6. AI 用量',
    '',
    `调用 ${report.ai_usage.calls} 次 · Token ${report.ai_usage.prompt_tokens + report.ai_usage.completion_tokens}（输入 ${report.ai_usage.prompt_tokens}，输出 ${report.ai_usage.completion_tokens}） · 缓存命中 ${(report.ai_usage.cache_hit_rate * 100).toFixed(1)}%`,
    '',
    '---',
    `在线报告：[${report.share_url}](${report.share_url})`,
    '',
  );
  return lines.join('\n');
}

function findRun(runId: number): Run | null {
  for (const runs of runsByProject.values()) {
    const found = runs.find((item) => item.id === runId);
    if (found) {
      return found;
    }
  }
  return null;
}

function scoreChunk(chunk: MockChunk, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) {
    return 0.1;
  }
  const text = `${chunk.title} ${chunk.content}`.toLowerCase();
  if (q.includes('订单数量') || q.includes('上限') || q.includes('99') || q.includes('bug-0312')) {
    if (chunk.content.includes('BUG-0312')) return 0.9421;
    if (chunk.content.includes('订单数量上限规则')) return 0.8964;
  }
  if (q.includes('优惠券') || q.includes('save10')) {
    if (chunk.content.includes('优惠券规则')) return 0.9312;
    if (chunk.content.includes('BUG-0298')) return 0.8645;
  }
  if (q.includes('重复支付') || q.includes('pay')) {
    if (chunk.content.includes('重复支付')) return 0.9518;
  }
  if (text.includes(q)) {
    return 0.8732;
  }
  let matched = 0;
  const tokens = new Set<string>();
  for (let i = 0; i < q.length; i += 1) {
    if (q[i].trim()) tokens.add(q[i]);
    if (i < q.length - 1) {
      const bi = q.slice(i, i + 2).trim();
      if (bi.length === 2) tokens.add(bi);
    }
  }
  tokens.forEach((tok) => {
    if (text.includes(tok)) matched += 1;
  });
  const ratio = tokens.size > 0 ? matched / tokens.size : 0;
  return Number((0.18 + ratio * 0.72).toFixed(4));
}

function buildContractDiff(baseVersion: string, headVersion: string): ContractDiff {
  if (baseVersion === headVersion) {
    return {
      base: baseVersion,
      head: headVersion,
      breaking: false,
      changes: [],
    };
  }
  const changes: ContractChange[] = [
    {
      endpoint: 'POST /api/orders',
      loc: 'req',
      path: '$.currency',
      kind: 'added',
      required: true,
    },
    {
      endpoint: 'POST /api/orders',
      loc: 'resp',
      path: '$.data.totalAmount',
      kind: 'rename',
      required: true,
      rename_of: '$.data.total_amount',
      rename_confidence: 0.93,
    },
    {
      endpoint: 'GET /api/orders/{id}',
      loc: 'resp',
      path: '$.data.totalAmount',
      kind: 'rename',
      required: true,
      rename_of: '$.data.total_amount',
      rename_confidence: 0.91,
    },
    {
      endpoint: 'POST /api/orders',
      loc: 'req',
      path: '$.client_note',
      kind: 'added',
      required: false,
    },
  ];
  return {
    base: baseVersion,
    head: headVersion,
    breaking: true,
    changes,
  };
}

function computeMockAnalysis(
  results: ResultDetail[],
  previous?: Analysis,
): Analysis {
  const failed = results.filter(
    (item) => item.status === 'failed' || item.status === 'error',
  );
  if (failed.length === 0) {
    return {
      status: 'skipped',
      clusters: [],
      summary: {
        by_category: {},
        failed_total: 0,
        cluster_count: 0,
        noise_reduction: 0,
      },
    };
  }

  const prevDocByRoot = new Map<number, number | null>();
  for (const prevCluster of previous?.clusters ?? []) {
    prevDocByRoot.set(prevCluster.root_result_id, prevCluster.kb_doc_id);
  }

  const clusters: Cluster[] = [];
  const byKey = new Map<string, Cluster>();
  const downstreamPending: ResultDetail[] = [];

  for (const row of failed) {
    if (row.error_type === 'upstream_failed') {
      downstreamPending.push(row);
      continue;
    }

    const msg = row.error_message ?? '';
    let category: Cluster['category'] = 'unknown';
    let rootCause = `失败原因待确认：${msg || row.error_type || 'unknown'}`;
    let suggestion = '对照步骤日志、请求响应及截图复现问题。';
    let relatedChunks: Cluster['related_chunks'] = [];
    let confidence = 0.55;
    let llmOverride = false;
    let ruleCategory: Cluster['rule_category'] = 'unknown';

    if (row.error_type === 'timeout' || row.error_type === 'conn_error') {
      category = 'env_timeout';
      ruleCategory = 'env_timeout';
      confidence = 0.88;
      rootCause = `依赖服务响应超时或连接异常（${msg}），建议排查环境负载与网关超时配置。`;
      suggestion = '检查示例被测应用的延迟模拟开关（latency_ms）与下游连接池健康状态。';
    } else if (row.error_type === 'locator_not_found' || row.error_type === 'path_not_found') {
      category = 'script_outdated';
      ruleCategory = 'script_outdated';
      confidence = 0.91;
      rootCause = `前端元素定位器或响应字段路径已过期（${msg}），属于脚本随界面/接口文档变化而失效。`;
      suggestion = '开启自愈执行或对照最新页面 DOM / OpenAPI 接口文档更新步骤定位器。';
    } else if (row.error_type === 'http_5xx') {
      category = 'code_bug';
      ruleCategory = 'code_bug';
      confidence = 0.92;
      rootCause = '创建订单时服务端抛出 RuntimeError (order_total, app.py:127)，触发 HTTP 500 及后续查询/支付连锁失败。';
      suggestion = '修复 order_total 计算异常分支，补充空值与异常场景单测。';
      relatedChunks = [{ chunk_id: 302, title: '历史缺陷 · BUG-0298 优惠券空指针' }];
    } else if (row.error_type === 'assertion') {
      category = 'code_bug';
      ruleCategory = 'code_bug';
      confidence = 0.89;
      if (msg.includes('99')) {
        rootCause = '订单数量上限边界校验误将 <= 99 写为 < 99，导致 quantity=99 合法下单被错误拦截返回 422。';
        suggestion = '修正 quantity 上限比较条件为 <= 99，并保留 qty=98/99/100 边界回归用例。';
        relatedChunks = [{ chunk_id: 301, title: '历史缺陷 · BUG-0312 订单数量上限边界错误' }];
      } else {
        rootCause = `接口返回结果与预期断言不符（${msg}）。`;
        suggestion = '核对业务规则与服务端响应体字段取值逻辑。';
      }
    }

    const key = `${category}:${row.error_type ?? 'unknown'}:${msg.slice(0, 24)}`;
    let cluster = byKey.get(key);
    if (!cluster) {
      cluster = {
        cluster_id: `c${clusters.length + 1}`,
        category,
        rule_category: ruleCategory,
        llm_override: llmOverride,
        fingerprint: row.fingerprint ?? `fp${String(row.id).padStart(14, '0')}`,
        root_result_id: row.id,
        result_ids: [],
        downstream_result_ids: [],
        root_cause: rootCause,
        suggestion,
        confidence,
        related_chunks: relatedChunks,
        kb_doc_id: prevDocByRoot.get(row.id) ?? null,
      };
      clusters.push(cluster);
      byKey.set(key, cluster);
    }
    cluster.result_ids.push(row.id);
    row.cluster_id = cluster.cluster_id;
  }

  for (const row of downstreamPending) {
    const parent =
      clusters.find((c) => c.category === 'code_bug') ?? clusters[0];
    if (parent) {
      parent.downstream_result_ids.push(row.id);
      row.cluster_id = parent.cluster_id;
    }
  }

  const byCategory: Record<string, number> = {};
  for (const c of clusters) {
    byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
  }
  return {
    status: 'done',
    clusters,
    summary: {
      by_category: byCategory,
      failed_total: failed.length,
      cluster_count: clusters.length,
      noise_reduction: Number((1 - clusters.length / failed.length).toFixed(4)),
    },
  };
}

function buildEventsForRun(run: Run): {
  events: MockStreamEvent[];
  finalStatus: Run['status'];
  stats: RunStats;
} {
  const existing = eventsByRun.get(run.id);
  if (existing && run.stats) {
    return { events: existing, finalStatus: run.status, stats: run.stats };
  }

  const projectCases = getProjectCases(run.project_id);
  const baseTs = Date.now();
  let seq = 0;
  const nextId = () => {
    seq += 1;
    return `${baseTs}-${seq}`;
  };

  const events: MockStreamEvent[] = [
    {
      id: nextId(),
      event: 'run_started',
      data: {
        run_id: run.id,
        case_id: null,
        step: null,
        level: 'info',
        msg: 'running',
        ts: baseTs,
        data_row: null,
        status: 'running',
      },
    },
  ];

  const order500 = run.env_snapshot.faults.order_500 ?? false;
  const boundaryBug = run.env_snapshot.faults.boundary_bug ?? false;
  const contractV2 = run.env_snapshot.faults.contract_v2 ?? false;
  const uiV2 = run.env_snapshot.faults.ui_v2 ?? false;
  const latencyMs = run.env_snapshot.faults.latency_ms ?? 0;
  const useDatasets = run.options.use_datasets;
  const healEnabled = run.options.heal_enabled;

  const durations: number[] = [];
  const runResults: ResultDetail[] = [];
  const runHeals: Heal[] = [];
  let passedCount = 0;
  let healedCount = 0;

  for (const caseId of run.case_ids) {
    const testCase = projectCases.find((item) => item.id === caseId);
    if (!testCase) {
      continue;
    }

    const attachedDatasets = useDatasets ? datasetsByCase.get(caseId) ?? [] : [];
    const expandedRows: Array<DataRow | null> =
      attachedDatasets.length > 0
        ? attachedDatasets.flatMap((ds) => ds.rows)
        : [null];

    for (const dataRow of expandedRows) {
      const rowLabel = dataRow?.name ?? null;
      const tsCaseStart = baseTs + seq * 80;
      events.push({
        id: nextId(),
        event: 'case_started',
        data: {
          run_id: run.id,
          case_id: caseId,
          step: null,
          level: 'info',
          msg: rowLabel ? `${testCase.title} [${rowLabel}]` : testCase.title,
          ts: tsCaseStart,
          data_row: rowLabel,
        },
      });

      let caseFailed = false;
      let caseHealed = false;
      const pendingCaseHeals: Heal[] = [];
      let failedStep: number | null = null;
      let errorType: string | null = null;
      let errorMessage: string | null = null;
      let stack: string | null = null;
      let screenshot: string | null = null;
      let domSnapshot: string | null = null;
      let caseDuration = 0;
      const traces: Trace[] = [];

      if (testCase.case_type === 'ui') {
        for (let idx = 0; idx < testCase.steps.length; idx += 1) {
          const step = testCase.steps[idx];
          const stepNum = idx + 1;
          const elapsed = 180 + idx * 90;
          caseDuration += elapsed;

          const selectorValue =
            'locator' in step ? step.locator.value : '';
          if (
            uiV2 &&
            (selectorValue.includes('#submit-order') ||
              selectorValue.includes('name=coupon'))
          ) {
            const isSubmit = selectorValue.includes('#submit-order');
            if (healEnabled && (step.kind === 'click' || step.kind === 'fill')) {
              const healedSelector = isSubmit ? '#btn-confirm-v2' : 'input[name="promo_code"]';
              const intent = step.intent;
              events.push({
                id: nextId(),
                event: 'heal_attempt',
                data: {
                  run_id: run.id,
                  case_id: caseId,
                  step: stepNum,
                  level: 'warn',
                  msg: intent,
                  ts: tsCaseStart + stepNum * 40,
                  data_row: rowLabel,
                  heal_type: 'locator',
                },
              });
              pendingCaseHeals.push({
                id: nextHealId++,
                run_id: run.id,
                run_result_id: 0,
                case_id: caseId,
                case_title: testCase.title,
                step_index: stepNum,
                heal_type: 'locator',
                before: { strategy: step.locator.strategy, value: selectorValue },
                after: { strategy: 'css', value: healedSelector },
                candidates: isSubmit
                  ? [
                      { tag: 'button', id: 'btn-confirm-v2', type: 'submit', text: '确认下单', unique_css: '#btn-confirm-v2' },
                      { tag: 'input', id: 'promo_code', name: 'promo_code', placeholder: '输入优惠券码', text: '', unique_css: 'input[name="promo_code"]' },
                      { tag: 'select', id: 'sku', name: 'sku_id', text: '帆布包', unique_css: '#sku' },
                    ]
                  : [
                      { tag: 'input', id: 'promo_code', name: 'promo_code', placeholder: '输入优惠券码', text: '', unique_css: 'input[name="promo_code"]' },
                      { tag: 'input', id: 'qty', name: 'quantity', type: 'number', text: '', unique_css: '#qty' },
                      { tag: 'button', id: 'btn-confirm-v2', type: 'submit', text: '确认下单', unique_css: '#btn-confirm-v2' },
                    ],
                confidence: 0.92,
                reasoning: isSubmit
                  ? '按钮 ID 从 #submit-order 变更为 #btn-confirm-v2，但仍为 form 内唯一 submit 按钮且文本匹配“确认下单”。'
                  : '优惠券输入框 name 属性变更为 promo_code，placeholder 仍为“输入优惠券码”，语义高度一致。',
                verify_status: 'passed',
                decision: 'pending',
                decided_at: null,
              });
              caseHealed = true;
              events.push({
                id: nextId(),
                event: 'heal_result',
                data: {
                  run_id: run.id,
                  case_id: caseId,
                  step: stepNum,
                  level: 'warn',
                  msg: 'passed',
                  ts: tsCaseStart + stepNum * 40 + 15,
                  data_row: rowLabel,
                  heal_type: 'locator',
                  verify_status: 'passed',
                },
              });
              continue;
            }
            caseFailed = true;
            failedStep = stepNum;
            errorType = 'locator_not_found';
            errorMessage = `Timeout 9800ms waiting for locator "${selectorValue}"`;
            screenshot = makeMockScreenshotSvg(testCase.title, selectorValue);
            domSnapshot = `data:text/html;charset=utf-8,${encodeURIComponent(
              renderCheckoutHtml(run.env_snapshot.faults),
            )}`;
            events.push({
              id: nextId(),
              event: 'step_log',
              data: {
                run_id: run.id,
                case_id: caseId,
                step: stepNum,
                level: 'error',
                msg: `${errorType}: ${selectorValue}`,
                ts: tsCaseStart + stepNum * 40,
                data_row: rowLabel,
              },
            });
            break;
          }

          events.push({
            id: nextId(),
            event: 'step_log',
            data: {
              run_id: run.id,
              case_id: caseId,
              step: stepNum,
              level: 'info',
              msg: `${step.kind} ok (${elapsed}ms)`,
              ts: tsCaseStart + stepNum * 40,
              data_row: rowLabel,
            },
          });
        }
      } else {
        const httpSteps = testCase.steps.filter((s) => s.kind === 'http');
        for (let idx = 0; idx < httpSteps.length; idx += 1) {
          const step = httpSteps[idx];
          const stepNum = idx + 1;
          const isCreateOrder =
            step.request.method === 'POST' && step.request.path === '/api/orders';
          const elapsed = 42 + stepNum * 25 + Math.min(latencyMs, 500);

          if (caseFailed) {
            traces.push({
              step: stepNum,
              error_type: 'upstream_failed',
              req: step.request,
              resp: null,
              elapsed_ms: 0,
            });
            events.push({
              id: nextId(),
              event: 'step_log',
              data: {
                run_id: run.id,
                case_id: caseId,
                step: stepNum,
                level: 'error',
                msg: 'upstream_failed: missing extracted variable',
                ts: tsCaseStart + stepNum * 30,
                data_row: rowLabel,
              },
            });
            continue;
          }

          caseDuration += elapsed;
          const qtyValue = dataRow?.values?.quantity;
          const expectedStatus = dataRow?.expect.status ?? (isCreateOrder ? 201 : 200);

          if (isCreateOrder && order500) {
            const traceback =
              'Traceback (most recent call last):\n  File "/srv/app.py", line 127, in order_total\n    raise RuntimeError("Injected order_500 during order calculation")\nRuntimeError: Injected order_500 during order calculation';
            traces.push({
              step: stepNum,
              error_type: 'http_5xx',
              req: {
                method: step.request.method,
                url: `http://target:8001/s/mock${step.request.path}`,
                headers: step.request.headers ? { Authorization: '[redacted]' } : {},
                body: dataRow?.values ?? step.request.json ?? null,
              },
              resp: {
                status: 500,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  detail: 'Injected order_500 during order calculation',
                  stack: traceback,
                }),
                truncated: false,
              },
              elapsed_ms: elapsed,
            });
            events.push({
              id: nextId(),
              event: 'step_log',
              data: {
                run_id: run.id,
                case_id: caseId,
                step: stepNum,
                level: 'error',
                msg: `${step.request.method} ${step.request.path} -> 500 (expected ${expectedStatus})`,
                ts: tsCaseStart + stepNum * 30,
                data_row: rowLabel,
              },
            });
            caseFailed = true;
            failedStep = stepNum;
            errorType = 'http_5xx';
            errorMessage = `Expected ${expectedStatus}, received 500`;
            stack = traceback;
            continue;
          }

          if (isCreateOrder && boundaryBug && qtyValue === 99) {
            traces.push({
              step: stepNum,
              error_type: 'assertion',
              req: {
                method: step.request.method,
                url: `http://target:8001/s/mock${step.request.path}`,
                headers: step.request.headers ? { Authorization: '[redacted]' } : {},
                body: dataRow?.values ?? step.request.json ?? null,
              },
              resp: {
                status: 422,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ detail: 'Quantity must be less than 99' }),
                truncated: false,
              },
              elapsed_ms: elapsed,
            });
            events.push({
              id: nextId(),
              event: 'step_log',
              data: {
                run_id: run.id,
                case_id: caseId,
                step: stepNum,
                level: 'error',
                msg: `POST /api/orders -> 422 (boundary_bug: expected ${expectedStatus})`,
                ts: tsCaseStart + stepNum * 30,
                data_row: rowLabel,
              },
            });
            caseFailed = true;
            failedStep = stepNum;
            errorType = 'assertion';
            errorMessage = `Expected ${expectedStatus}, received 422 (Quantity must be less than 99)`;
            continue;
          }

          const status = isCreateOrder ? expectedStatus : 200;
          const amountField = contractV2 ? 'totalAmount' : 'total_amount';
          traces.push({
            step: stepNum,
            error_type: null,
            req: {
              method: step.request.method,
              url: `http://target:8001/s/mock${step.request.path}`,
              headers: step.request.headers ? { Authorization: '[redacted]' } : {},
              body: dataRow?.values ?? step.request.json ?? null,
            },
            resp: {
              status,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                isCreateOrder && status === 201
                  ? { data: { order_id: 'ord_mock_001', [amountField]: 100, status: 'pending' } }
                  : status >= 400
                    ? { detail: 'Validation error' }
                    : { ok: true },
              ),
              truncated: false,
            },
            elapsed_ms: elapsed,
          });
          if (isCreateOrder && status === 201 && contractV2 && healEnabled) {
            const assertIdx = (step.assert ?? []).findIndex(
              (a) => a.type === 'jsonpath' && a.expr === '$.data.total_amount',
            );
            if (assertIdx >= 0) {
              events.push({
                id: nextId(),
                event: 'heal_attempt',
                data: {
                  run_id: run.id,
                  case_id: caseId,
                  step: stepNum,
                  level: 'warn',
                  msg: '$.data.total_amount',
                  ts: tsCaseStart + stepNum * 30 + 5,
                  data_row: rowLabel,
                  heal_type: 'field_drift',
                },
              });
              pendingCaseHeals.push({
                id: nextHealId++,
                run_id: run.id,
                run_result_id: 0,
                case_id: caseId,
                case_title: testCase.title,
                step_index: stepNum,
                heal_type: 'field_drift',
                before: { expr: '$.data.total_amount', assertion_index: assertIdx },
                after: { expr: '$.data.totalAmount', assertion_index: assertIdx },
                candidates: [
                  { expr: '$.data.totalAmount', confidence: 0.93 },
                ],
                confidence: 0.93,
                reasoning: 'Matching value, type and declared response field',
                verify_status: 'passed',
                decision: 'pending',
                decided_at: null,
              });
              caseHealed = true;
              events.push({
                id: nextId(),
                event: 'heal_result',
                data: {
                  run_id: run.id,
                  case_id: caseId,
                  step: stepNum,
                  level: 'warn',
                  msg: 'passed',
                  ts: tsCaseStart + stepNum * 30 + 15,
                  data_row: rowLabel,
                  heal_type: 'field_drift',
                  verify_status: 'passed',
                },
              });
            }
          }
          events.push({
            id: nextId(),
            event: 'step_log',
            data: {
              run_id: run.id,
              case_id: caseId,
              step: stepNum,
              level: 'info',
              msg: `${step.request.method} ${step.request.path} -> ${status} (${elapsed}ms)`,
              ts: tsCaseStart + stepNum * 30,
              data_row: rowLabel,
            },
          });
        }
      }

      durations.push(caseDuration);
      const caseStatus: ResultDetail['status'] = caseFailed
        ? 'failed'
        : caseHealed
          ? 'healed'
          : 'passed';
      if (caseStatus === 'passed') {
        passedCount += 1;
      } else if (caseStatus === 'healed') {
        healedCount += 1;
      }
      const resultId = nextResultId++;
      for (const h of pendingCaseHeals) {
        h.run_result_id = resultId;
        h.verify_status = caseStatus === 'healed' ? 'passed' : 'failed';
        runHeals.push(h);
      }
      runResults.push({
        id: resultId,
        case_id: testCase.id,
        case_version: testCase.version,
        title: testCase.title,
        case_type: testCase.case_type,
        category: testCase.category,
        data_row: rowLabel,
        status: caseStatus,
        duration_ms: caseDuration,
        error_type: errorType,
        error_message: errorMessage,
        cluster_id: null,
        screenshot,
        failed_step: failedStep,
        steps: testCase.steps,
        http_trace: traces,
        stack,
        quarantined: false,
        retry_count: 0,
        artifacts: { screenshot, dom_snapshot: domSnapshot },
        fingerprint: caseFailed ? 'a1b2c3d4e5f60718' : null,
      });
      events.push({
        id: nextId(),
        event: 'case_finished',
        data: {
          run_id: run.id,
          case_id: caseId,
          step: null,
          level: caseFailed ? 'error' : 'info',
          msg: caseStatus,
          ts: tsCaseStart + 100,
          data_row: rowLabel,
          status: caseStatus,
          duration_ms: caseDuration,
        },
      });
    }
  }

  resultsByRun.set(run.id, runResults);
  healsByRun.set(run.id, runHeals);
  const analysis = computeMockAnalysis(runResults, analysisByRun.get(run.id));
  analysisByRun.set(run.id, analysis);

  const total = durations.length;
  const sorted = [...durations].sort((a, b) => a - b);
  const p95 = total > 0 ? sorted[Math.ceil(0.95 * total) - 1] : 0;
  const totalDuration = durations.reduce((sum, item) => sum + item, 0);
  const finalStatus: Run['status'] =
    passedCount + healedCount === total ? 'passed' : 'failed';
  const stats: RunStats = {
    total,
    passed: passedCount,
    failed: total - passedCount - healedCount,
    healed: healedCount,
    skipped: 0,
    flaky: 0,
    quarantined_failed: 0,
    duration_ms: totalDuration,
    p95_case_ms: p95,
  };

  events.push({
    id: nextId(),
    event: 'analysis_ready',
    data: {
      run_id: run.id,
      case_id: null,
      step: null,
      level: 'info',
      msg: analysis.status,
      ts: baseTs + seq * 80,
      data_row: null,
      status: analysis.status,
    },
  });

  events.push({
    id: nextId(),
    event: 'run_finished',
    data: {
      run_id: run.id,
      case_id: null,
      step: null,
      level: finalStatus === 'passed' ? 'info' : 'error',
      msg: finalStatus,
      ts: baseTs + seq * 80,
      data_row: null,
      status: finalStatus,
      stats,
    },
  });

  eventsByRun.set(run.id, events);
  return { events, finalStatus, stats };
}

function renderCheckoutHtml(faults: Faults): string {
  const buttonId = faults.ui_v2 ? 'btn-confirm-v2' : 'submit-order';
  const couponName = faults.ui_v2 ? 'promo_code' : 'coupon';
  const specVersion = faults.contract_v2 ? '2.0' : '1.0';
  const amountField = faults.contract_v2 ? 'totalAmount (currency: CNY)' : 'total_amount';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>确认订单 · AITP 商店 (MSW Mock)</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #f5f6f3; color: #162f29; font: 15px/1.55 system-ui, sans-serif; }
    main { margin: 28px auto; padding: 0 20px; max-width: 460px; }
    form { background: #fff; border: 1px solid #dee5de; padding: 22px; border-radius: 14px; }
    h1 { font-size: 21px; margin: 4px 0 14px; }
    small, label, aside { font-size: 13px; color: #51655d; }
    label { display: block; margin: 12px 0 4px; }
    select, input, button { font: inherit; border-radius: 8px; width: 100%; padding: 9px 10px; border: 1px solid #c5d1ca; }
    aside { margin: 6px 0 14px; }
    .meta { background: #eef4f1; border-radius: 8px; padding: 8px 10px; font-size: 12px; margin-bottom: 14px; }
    button { background: #09644e; color: #fff; border: none; cursor: pointer; font-weight: 600; }
    .result-msg { font-size: 13px; margin-top: 10px; color: #09644e; }
    .error { color: #a23217; }
  </style>
</head>
<body>
  <main>
    <small>AITP 商店 · 演示结算（MSW Mock 预览）</small>
    <h1>确认订单</h1>
    <div class="meta">
      接口文档：<strong>v${specVersion}</strong>（字段 <code>${amountField}</code>） · 按钮：<code>#${buttonId}</code> · 优惠券：<code>${couponName}</code>
    </div>
    <form>
      <label for="sku">商品</label>
      <select name="sku_id" id="sku">
        <option value="1" data-price="100">帆布包 · ¥100（库存 1000）</option>
        <option value="2" data-price="50">笔记本 · ¥50（库存 500）</option>
        <option value="3" data-price="1000">机械键盘 · ¥1000（库存 100）</option>
      </select>
      <label for="qty">购买数量</label>
      <input id="qty" name="quantity" type="number" value="1" min="1" max="99" required />
      <label for="${couponName}">优惠券</label>
      <input id="${couponName}" name="${couponName}" placeholder="输入优惠券码" autocomplete="off" />
      <aside>满 ¥100 使用 SAVE10 享九折，每单限用一张。</aside>
      <button type="submit" id="${buttonId}">确认下单</button>
      <p class="result-msg" role="status" aria-live="polite"></p>
    </form>
  </main>
  <script>
    const form = document.querySelector('form');
    const msg = document.querySelector('.result-msg');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const qty = Number(form.elements.quantity.value);
      if (${faults.order_500 ? 'true' : 'false'}) {
        msg.classList.add('error');
        msg.textContent = '下单失败 · 500 Injected order_500 during order calculation';
        return;
      }
      if (${faults.boundary_bug ? 'true' : 'false'} && qty === 99) {
        msg.classList.add('error');
        msg.textContent = '下单失败 · 422 Quantity must be less than 99';
        return;
      }
      msg.classList.remove('error');
      msg.textContent = '下单成功（Mock）· 按钮 #${buttonId}';
    });
  </script>
</body>
</html>`;
}

export const handlers = [
  ...createV3Handlers({
    getSession: readStoredSession,
    saveSession: saveStoredSession,
    seedCb: {
      seedProject: (pid, name, preset, fromTemplate) => {
        if (preset === 'empty' && !fromTemplate) {
          faultsByProject.set(pid, defaultFaults());
          casesByProject.set(pid, []);
          docsByProject.set(pid, []);
          chunksByProject.set(pid, []);
          specsByProject.set(pid, []);
          selectionsByProject.set(pid, []);
          runsByProject.set(pid, []);
          return;
        }
        resetProjectStore(pid);
        if (preset === 'payments') {
          const pCases = (casesByProject.get(pid) ?? []).slice(0, 5).map((c, idx) => ({
            ...c,
            id: pid * 100 + idx + 1,
            title: c.title.replace('订单', '支付单').replace('商品', '结算账单'),
          }));
          casesByProject.set(pid, pCases);
        } else if (preset === 'users') {
          const uCases = (casesByProject.get(pid) ?? []).slice(0, 4).map((c, idx) => ({
            ...c,
            id: pid * 100 + idx + 1,
            title: `[${name}] ${c.title.replace('订单', '账户会话')}`,
          }));
          casesByProject.set(pid, uCases);
        }
      },
    },
  }),
  http.get('/api/v1/system/health', () => {
    const body: Health = {
      db: 'ok',
      redis: 'ok',
      worker: 'ok',
      target: 'ok',
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.get('/api/v1/system/stats', () => {
    const { session, error } = requireGuestSession();
    if (error || !session) {
      return error;
    }
    const runs = session.project_id !== null ? (runsByProject.get(session.project_id) ?? []) : [];
    const queueLength = runs.filter((item) => item.status === 'queued').length;
    const activeRuns = runs.filter((item) => item.status === 'running').length;
    const body: Stats = {
      queue_length: queueLength,
      ui_in_use: Math.min(2, activeRuns),
      ui_concurrency: 2,
      tokens_today: Math.max(0, 20 - quotaState.ai_remaining) * 1850 + 4200,
      online_guests: 1,
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.post('/api/v1/auth/guest', () => {
    const guest = buildGuestSession();
    saveStoredSession(guest);
    if (guest.project_id !== null) {
      resetProjectStore(guest.project_id);
    }
    return HttpResponse.json(guest, { status: 200 });
  }),

  http.get('/api/v1/me', () => {
    const { session, error } = requireGuestSession();
    if (error) {
      return error;
    }
    const body: Me = {
      user: session.user,
      project_id: session.project_id,
      sandbox_id: session.sandbox_id,
      expires_at: session.expires_at,
      settings: session.settings,
      quota: { ...quotaState },
      llm_mode: 'live',
      readonly: false,
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.get('/api/v1/projects/:pid/target/faults', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    const faults = faultsByProject.get(pid) ?? defaultFaults();
    return HttpResponse.json(faults, { status: 200 });
  }),

  http.put('/api/v1/projects/:pid/target/faults', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody)) {
      return errorJson(422, 'validation_error', 'body must be an object');
    }

    const current = faultsByProject.get(pid) ?? defaultFaults();
    const latency = rawBody.latency_ms ?? current.latency_ms ?? 0;
    if (typeof latency !== 'number' || !Number.isInteger(latency) || latency < 0) {
      return errorJson(
        422,
        'validation_error',
        'body.latency_ms must be a non-negative integer',
      );
    }

    const nextFaults: Faults = {
      order_500:
        typeof rawBody.order_500 === 'boolean' ? rawBody.order_500 : current.order_500,
      boundary_bug:
        typeof rawBody.boundary_bug === 'boolean'
          ? rawBody.boundary_bug
          : current.boundary_bug,
      latency_ms: latency,
      contract_v2:
        typeof rawBody.contract_v2 === 'boolean'
          ? rawBody.contract_v2
          : current.contract_v2,
      ui_v2: typeof rawBody.ui_v2 === 'boolean' ? rawBody.ui_v2 : current.ui_v2,
    };

    faultsByProject.set(pid, nextFaults);
    return HttpResponse.json(nextFaults, { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/target/reset', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    faultsByProject.set(pid, defaultFaults());
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('/api/v1/projects/:pid/cases', ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    const url = new URL(request.url);
    const statusFilter = url.searchParams.get('status');
    const caseTypeFilter = url.searchParams.get('case_type');
    const categoryFilter = url.searchParams.get('category');

    const filtered = getProjectCases(pid).filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (caseTypeFilter && item.case_type !== caseTypeFilter) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      return true;
    });
    return HttpResponse.json(filtered, { status: 200 });
  }),

  http.get('/api/v1/cases/:id', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findCaseById(id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    return HttpResponse.json(found, { status: 200 });
  }),

  http.put('/api/v1/cases/:id', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findCaseById(id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown case');
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody)) {
      return errorJson(422, 'validation_error', 'body must be an object');
    }
    const body = rawBody as Partial<CaseUpdate>;
    if (
      typeof body.title !== 'string' ||
      !body.title.trim() ||
      !Array.isArray(body.steps) ||
      body.steps.length === 0 ||
      typeof body.priority !== 'number' ||
      body.priority < 0 ||
      body.priority > 3 ||
      !Array.isArray(body.tags)
    ) {
      return errorJson(422, 'validation_error', 'Invalid case update payload');
    }

    const rev: Revision = {
      id: nextRevisionId++,
      case_id: found.id,
      version: found.version,
      steps: found.steps,
      change_source: 'human',
      diff: buildJsonPatch(found.steps, body.steps),
      note: typeof body.note === 'string' ? body.note : null,
      created_at: new Date().toISOString(),
    };
    const existingRevs = revisionsByCase.get(found.id) ?? [];
    revisionsByCase.set(found.id, [rev, ...existingRevs]);

    const refs = extractReferences(body.steps);
    found.title = body.title.trim();
    found.priority = body.priority;
    found.tags = body.tags.map(String);
    found.steps = body.steps;
    found.version += 1;
    found.endpoint_refs =
      found.case_type === 'api' ? refs.endpoint_refs : found.endpoint_refs;
    found.field_refs = found.case_type === 'api' ? refs.field_refs : found.field_refs;
    found.updated_at = new Date().toISOString();

    return HttpResponse.json(found, { status: 200 });
  }),

  http.get('/api/v1/cases/:id/revisions', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findCaseById(id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    const revs = [...(revisionsByCase.get(id) ?? [])].sort(
      (a, b) => b.version - a.version,
    );
    return HttpResponse.json(revs, { status: 200 });
  }),

  http.post('/api/v1/cases/confirm', async ({ request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody) || !Array.isArray(rawBody.case_ids) || rawBody.case_ids.length === 0) {
      return errorJson(422, 'validation_error', 'case_ids must be a non-empty array');
    }
    const ids = Array.from(new Set(rawBody.case_ids.map(Number)));
    const rows: Case[] = [];
    for (const cid of ids) {
      const item = findCaseById(cid);
      if (!item) {
        return errorJson(404, 'http_404', `Unknown case ${cid}`);
      }
      if (item.status !== 'draft') {
        return errorJson(422, 'validation_error', 'Expected valid drafts; repair flagged steps first');
      }
      if (item.steps.some((s) => s.kind === 'http' && s.request.path === REPAIR_PATH)) {
        return errorJson(422, 'validation_error', 'Expected valid drafts; repair flagged steps first');
      }
      rows.push(item);
    }
    const now = new Date().toISOString();
    for (const row of rows) {
      row.status = 'active';
      row.updated_at = now;
    }
    return HttpResponse.json(rows, { status: 200 });
  }),

  http.get('/api/v1/projects/:pid/kb/documents', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    return HttpResponse.json(docsByProject.get(pid) ?? [], { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/kb/documents', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    const docs = docsByProject.get(pid) ?? [];
    if (docs.length >= MAX_DOCS_PER_PROJECT) {
      return errorJson(409, 'limit_exceeded', 'Project limit: 10 documents');
    }

    const formData = await request.formData();
    const docType = String(formData.get('doc_type') ?? 'requirement') as DocType;
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return errorJson(422, 'validation_error', 'file field is required');
    }
    if (file.size > MAX_DOC_BYTES) {
      return errorJson(413, 'payload_too_large', 'Document exceeds 1 MiB');
    }
    const dotIndex = file.name.lastIndexOf('.');
    const ext = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : '';
    if (!ALLOWED_DOC_EXTS.has(ext)) {
      return errorJson(415, 'unsupported_media_type', 'Expected md, txt, yaml or json');
    }
    const text = (await file.text()).trim();
    if (!text) {
      return errorJson(422, 'validation_error', 'Document content is empty');
    }

    const docId = nextDocId++;
    const title = dotIndex > 0 ? file.name.slice(0, dotIndex) : file.name;
    const slices: string[] = [];
    for (let i = 0; i < text.length; i += 450) {
      slices.push(text.slice(i, i + 500));
      if (i + 500 >= text.length) break;
    }
    const doc: Document = {
      id: docId,
      doc_type: docType,
      title,
      source_name: file.name,
      status: 'ready',
      created_at: new Date().toISOString(),
      meta: { chunks: slices.length, embedding: 'mock-bge-m3' },
    };
    docs.push(doc);
    docsByProject.set(pid, docs);

    const chunks = chunksByProject.get(pid) ?? [];
    for (const content of slices) {
      chunks.push({
        chunk_id: nextChunkId++,
        document_id: docId,
        doc_type: docType,
        title,
        content,
      });
    }
    chunksByProject.set(pid, chunks);

    const result: UploadResult = { doc_id: docId, chunks: slices.length };
    return HttpResponse.json(result, { status: 200 });
  }),

  http.delete('/api/v1/kb/documents/:id', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    for (const [pid, docs] of docsByProject.entries()) {
      const idx = docs.findIndex((item) => item.id === id);
      if (idx >= 0) {
        docs.splice(idx, 1);
        const chunks = chunksByProject.get(pid) ?? [];
        chunksByProject.set(
          pid,
          chunks.filter((c) => c.document_id !== id),
        );
        return new HttpResponse(null, { status: 204 });
      }
    }
    return errorJson(403, 'http_403', 'Document access denied');
  }),

  http.post('/api/v1/projects/:pid/kb/search', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody) || typeof rawBody.query !== 'string') {
      return errorJson(422, 'validation_error', 'query is required');
    }
    const docTypes = Array.isArray(rawBody.doc_types)
      ? (rawBody.doc_types as string[])
      : null;
    const topK =
      typeof rawBody.top_k === 'number' && rawBody.top_k > 0 ? rawBody.top_k : 5;

    const chunks = chunksByProject.get(pid) ?? [];
    const hits: SearchHit[] = chunks
      .filter((c) => !docTypes || docTypes.length === 0 || docTypes.includes(c.doc_type))
      .map((c) => ({
        chunk_id: c.chunk_id,
        doc_type: c.doc_type,
        title: c.title,
        content: c.content,
        score: scoreChunk(c, rawBody.query as string),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return HttpResponse.json(hits, { status: 200 });
  }),

  http.get('/api/v1/projects/:pid/specs', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    return HttpResponse.json(specsByProject.get(pid) ?? [], { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/specs/import', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody)) {
      return errorJson(422, 'validation_error', 'body must be an object');
    }
    const specs = specsByProject.get(pid) ?? [];
    const faults = faultsByProject.get(pid) ?? defaultFaults();

    let version = faults.contract_v2 ? '2.0' : '1.0';
    let source: Spec['source'] = 'target_live';
    if (isPlainObject(rawBody.raw)) {
      source = 'upload';
      const info = rawBody.raw.info;
      version = isPlainObject(info) && typeof info.version === 'string' ? info.version : '1.0';
    }

    const existing = specs.find((s) => s.version === version && s.source === source);
    if (existing) {
      const res: ImportedSpec = {
        spec_id: existing.id,
        version: existing.version,
        is_new: false,
      };
      return HttpResponse.json(res, { status: 200 });
    }

    const created: Spec = {
      id: nextSpecId++,
      version,
      source,
      content_hash: `${makeRequestId()}${makeRequestId()}`.slice(0, 64),
      created_at: new Date().toISOString(),
    };
    specs.push(created);
    specsByProject.set(pid, specs);
    const res: ImportedSpec = { spec_id: created.id, version, is_new: true };
    return HttpResponse.json(res, { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/cases/generate', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (
      !isPlainObject(rawBody) ||
      typeof rawBody.endpoint !== 'string' ||
      !Array.isArray(rawBody.categories) ||
      rawBody.categories.length === 0
    ) {
      return errorJson(422, 'validation_error', 'Invalid generation request');
    }
    const endpoint = rawBody.endpoint;
    const [methodRaw, pathRaw] = endpoint.split(' ');
    const method = (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(methodRaw)
      ? methodRaw
      : 'POST') as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    const path = pathRaw || '/api/orders';
    const categories = rawBody.categories as Category[];
    const countPer =
      typeof rawBody.count_per_category === 'number' && rawBody.count_per_category > 0
        ? Math.min(rawBody.count_per_category, 5)
        : 1;

    const categoryLabels: Record<Category, { label: string; priority: number; status: number }> = {
      positive: { label: '正向流程', priority: 1, status: path.includes('/orders') ? 201 : 200 },
      boundary: { label: '数量上限边界(99)', priority: 1, status: path.includes('/orders') ? 201 : 200 },
      negative: { label: '非法参数拦截', priority: 2, status: 422 },
      auth: { label: '未鉴权拒绝访问', priority: 1, status: 401 },
    };

    const projectCases = getProjectCases(pid);
    const created: Case[] = [];
    const now = new Date().toISOString();

    for (const category of categories) {
      for (let i = 0; i < countPer; i += 1) {
        const meta = categoryLabels[category];
        const qty = category === 'boundary' ? 99 : category === 'negative' ? 100 : 1;
        const steps: Case['steps'] =
          category === 'auth'
            ? [
                {
                  kind: 'http',
                  id: 's1',
                  name: `未授权请求 ${endpoint}`,
                  request: {
                    method,
                    path,
                    json: method === 'GET' ? null : { sku_id: 1, quantity: 1 },
                  },
                  extract: [],
                  assert: [{ type: 'status', eq: 401 }],
                },
              ]
            : [
                {
                  kind: 'http',
                  id: 's1',
                  name: '获取登录 token',
                  request: {
                    method: 'POST',
                    path: '/api/auth/token',
                    json: { username: 'demo', password: 'demo123' },
                  },
                  extract: [{ var: 'token', from: 'body', expr: '$.token' }],
                  assert: [{ type: 'status', eq: 200 }],
                },
                {
                  kind: 'http',
                  id: 's2',
                  name: `${meta.label} ${endpoint}`,
                  request: {
                    method,
                    path,
                    headers: { Authorization: 'Bearer {{token}}' },
                    json: method === 'GET' ? null : { sku_id: 1, quantity: qty },
                  },
                  extract: [],
                  assert: [{ type: 'status', eq: meta.status }],
                },
              ];
        const refs = extractReferences(steps);
        const newCase: Case = {
          id: nextCaseId++,
          project_id: pid,
          title: `[AI] ${endpoint} ${meta.label}${countPer > 1 ? ` #${i + 1}` : ''}`,
          case_type: 'api',
          category,
          priority: meta.priority,
          status: 'draft',
          steps,
          endpoint_refs: refs.endpoint_refs,
          field_refs: refs.field_refs,
          tags: ['ai-draft', category],
          source: 'ai',
          citations:
            category === 'boundary'
              ? [
                  {
                    chunk_id: 301,
                    doc_type: 'defect',
                    title: '历史缺陷',
                    snippet:
                      'BUG-0312：订单数量上限边界校验曾将 <= 99 误写为 < 99，导致 quantity=99 被错误拦截。',
                  },
                  {
                    chunk_id: 201,
                    doc_type: 'rule',
                    title: '业务规则',
                    snippet:
                      '订单数量上限规则：单个订单商品购买数量 quantity 必须在 1..99 之间。',
                  },
                ]
              : [
                  {
                    chunk_id: 101,
                    doc_type: 'requirement',
                    title: '订单与结算需求',
                    snippet:
                      'POST /api/orders 创建订单需携带 Bearer token，返回 201 与订单信息。',
                  },
                ],
          version: 1,
          created_at: now,
          updated_at: now,
        };
        projectCases.push(newCase);
        created.push(newCase);
      }
    }
    casesByProject.set(pid, projectCases);

    const payload: GeneratedCases = {
      cases: created,
      meta: {
        cache_hit: true,
        tokens: 1280,
        latency_ms: 420,
      },
    };
    return HttpResponse.json(payload, { status: 200 });
  }),

  http.get('/api/v1/cases/:id/datasets', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    if (!findCaseById(id)) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    return HttpResponse.json(datasetsByCase.get(id) ?? [], { status: 200 });
  }),

  http.post('/api/v1/cases/:id/datasets/generate', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const testCase = findCaseById(id);
    if (!testCase) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    if (testCase.case_type !== 'api') {
      return errorJson(422, 'validation_error', 'Expected API case');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    const strategies =
      isPlainObject(rawBody) && Array.isArray(rawBody.strategies)
        ? (rawBody.strategies as string[])
        : ['boundary', 'equivalence', 'invalid', 'linked'];
    const useLlm = isPlainObject(rawBody) ? Boolean(rawBody.use_llm) : true;

    const allRows: DataRow[] = [
      ...createOrderDatasetRows(),
      {
        name: '前置提取 token',
        category: 'linked',
        values: { token: '{{token}}', sku_id: 1, quantity: 1 },
        expect: { status: 201 },
      },
    ];
    const rows = allRows.filter((row) => strategies.includes(row.category));
    if (rows.length === 0) {
      return errorJson(422, 'validation_error', 'No applicable strategies');
    }

    const dataset: Dataset = {
      id: nextDatasetId++,
      case_id: id,
      name: `${testCase.title} 数据`,
      rows,
      strategy: {
        strategies,
        use_llm: useLlm,
        mode: useLlm ? 'enhanced' : 'rules',
        constraints: useLlm ? { max_total: 50000, coupon_min: 100 } : { max_total: null, coupon_min: null },
      },
    };
    const existing = datasetsByCase.get(id) ?? [];
    datasetsByCase.set(id, [...existing, dataset]);

    const res: GeneratedDataset = {
      dataset,
      meta: {
        cache_hit: useLlm,
        tokens: useLlm ? 360 : 0,
        latency_ms: useLlm ? 185 : 14,
      },
    };
    return HttpResponse.json(res, { status: 200 });
  }),

  http.put('/api/v1/datasets/:id', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findDatasetById(id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown dataset');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isPlainObject(rawBody) || !Array.isArray(rawBody.rows)) {
      return errorJson(422, 'validation_error', 'rows must be an array');
    }
    found.rows = rawBody.rows as DataRow[];
    return HttpResponse.json(found, { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/selections', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (
      !isPlainObject(rawBody) ||
      typeof rawBody.base_spec_id !== 'number' ||
      typeof rawBody.budget_ratio !== 'number'
    ) {
      return errorJson(422, 'validation_error', 'Invalid selection request');
    }
    const specs = specsByProject.get(pid) ?? [];
    const baseSpec = specs.find((s) => s.id === rawBody.base_spec_id) ?? specs[0];
    if (!baseSpec) {
      return errorJson(404, 'http_404', 'Unknown base spec');
    }
    const faults = faultsByProject.get(pid) ?? defaultFaults();
    let headSpec: Spec;
    if (rawBody.head === 'target_live') {
      const targetVersion = faults.contract_v2 ? '2.0' : '2.0';
      headSpec =
        specs.find((s) => s.version === targetVersion) ??
        specs[specs.length - 1] ??
        baseSpec;
    } else {
      headSpec =
        specs.find((s) => s.id === rawBody.head) ??
        specs[specs.length - 1] ??
        baseSpec;
    }

    const contractDiff = buildContractDiff(baseSpec.version, headSpec.version);
    const activeCases = getProjectCases(pid).filter((c) => c.status === 'active');
    const budget = Math.ceil(activeCases.length * rawBody.budget_ratio);

    const ranked = activeCases.map((testCase) => {
      const hitsOrder = testCase.endpoint_refs.includes('POST /api/orders');
      const hitsOrderGet = testCase.endpoint_refs.includes('GET /api/orders/{id}');
      const hitsAmount =
        testCase.field_refs.includes('$.data.total_amount') ||
        testCase.field_refs.includes('$.data.totalAmount');
      const impact =
        contractDiff.changes.length === 0
          ? 0
          : hitsAmount
            ? 1.0
            : hitsOrder || hitsOrderGet
              ? 0.5
              : 0;
      const hasDefectCite = testCase.citations.some((c) => c.doc_type === 'defect');
      const defect = impact > 0 ? Math.min(1, 0.42 + (hasDefectCite ? 0.3 : 0)) : 0;
      const history = hitsOrder ? 0.3 : 0;
      const priorityFactor = 1 - testCase.priority / 4;

      const reasons: Reason[] = [
        {
          factor: 'impact',
          detail:
            hitsAmount
              ? '命中 POST /api/orders resp $.data.total_amount → $.data.totalAmount'
              : hitsOrder
                ? '同接口变更 POST /api/orders req $.currency'
                : '接口未变更',
          weight: Number((0.5 * impact).toFixed(4)),
        },
        {
          factor: 'defect',
          detail: hasDefectCite
            ? '命中历史缺陷引用加 0.3'
            : `缺陷相似度 ${defect.toFixed(2)}`,
          weight: Number((0.25 * defect).toFixed(4)),
        },
        {
          factor: 'history',
          detail: hitsOrder ? '最近 10 次结果中失败 3 条' : '最近运行全部通过',
          weight: Number((0.15 * history).toFixed(4)),
        },
        {
          factor: 'priority',
          detail: `P${testCase.priority}`,
          weight: Number((0.1 * priorityFactor).toFixed(4)),
        },
      ];
      const score = Number(reasons.reduce((sum, r) => sum + r.weight, 0).toFixed(4));
      return {
        priority: testCase.priority,
        item: {
          case_id: testCase.id,
          score,
          selected: false,
          reasons,
        } as SelectionItem,
      };
    });

    ranked.sort((a, b) => b.item.score - a.item.score || a.item.case_id - b.item.case_id);
    let remaining = budget - ranked.filter((r) => r.priority === 0).length;
    for (const entry of ranked) {
      let decision = '';
      if (entry.priority === 0) {
        entry.item.selected = true;
        decision = 'P0 冒烟必选';
      } else if (entry.item.score < 0.3) {
        decision = '综合得分低于 0.3';
      } else if (remaining <= 0) {
        decision = `预算 ${budget} 条已用完`;
      } else {
        entry.item.selected = true;
        remaining -= 1;
        decision = `按得分入选，预算 ${budget} 条`;
      }
      entry.item.reasons.push({ factor: 'decision', detail: decision, weight: 0 });
    }

    const items = ranked.map((r) => r.item);
    const selectedCount = items.filter((i) => i.selected).length;
    const totalCount = items.length;
    const selection: Selection = {
      id: nextSelectionId++,
      base_spec_id: baseSpec.id,
      head_spec_id: headSpec.id,
      change_summary: String(rawBody.change_summary ?? ''),
      contract_diff: contractDiff,
      items,
      total_count: totalCount,
      selected_count: selectedCount,
      compression_ratio: totalCount > 0 ? Number((1 - selectedCount / totalCount).toFixed(4)) : 0,
    };
    const existing = selectionsByProject.get(pid) ?? [];
    selectionsByProject.set(pid, [selection, ...existing]);
    return HttpResponse.json(selection, { status: 200 });
  }),

  http.get('/api/v1/selections/:id', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findSelectionById(id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown selections');
    }
    return HttpResponse.json(found, { status: 200 });
  }),

  http.get('/api/v1/projects/:pid/runs', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    return HttpResponse.json(runsByProject.get(pid) ?? [], { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/runs', async ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    if (quotaState.runs_remaining <= 0) {
      return errorJson(429, 'rate_limited', '运行配额已耗尽，请稍后再试', {
        'Retry-After': '60',
        'X-RateLimit-Remaining': '0',
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return errorJson(422, 'validation_error', 'body must be valid JSON');
    }
    if (!isRunCasesBody(rawBody) && !isRunSelectionBody(rawBody)) {
      return errorJson(
        422,
        'validation_error',
        'body must provide case_ids or selection_id along with options',
      );
    }

    let caseIds: number[] = [];
    let selectionId: number | null = null;
    let trigger: Run['trigger'] = 'manual';

    if ('selection_id' in rawBody) {
      const sel = findSelectionById(rawBody.selection_id);
      if (!sel) {
        return errorJson(404, 'http_404', 'Unknown selection');
      }
      selectionId = sel.id;
      trigger = 'regression';
      caseIds = sel.items.filter((i) => i.selected).map((i) => i.case_id);
      if (caseIds.length === 0) {
        return errorJson(422, 'validation_error', 'Empty selection');
      }
    } else {
      caseIds = rawBody.case_ids;
    }

    const runId = nextRunId++;
    const reportToken =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `00000000-0000-4000-8000-${String(runId).padStart(12, '0')}`;
    const faults = faultsByProject.get(pid) ?? defaultFaults();

    const newRun: Run = {
      id: runId,
      project_id: pid,
      trigger,
      status: 'queued',
      case_ids: caseIds,
      selection_id: selectionId,
      options: rawBody.options,
      env_snapshot: {
        faults: { ...faults },
        spec_version: faults.contract_v2 ? '2.0' : '1.0',
      },
      stats: null,
      report_token: reportToken,
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
      duration_ms: null,
    };

    const existing = runsByProject.get(pid) ?? [];
    runsByProject.set(pid, [newRun, ...existing]);
    quotaState.runs_remaining = Math.max(0, quotaState.runs_remaining - 1);

    const accepted: Accepted = {
      run_id: runId,
      report_token: reportToken,
    };
    return HttpResponse.json(accepted, { status: 202 });
  }),

  http.get('/api/v1/runs/:id', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = findRun(id);
    if (found) {
      return HttpResponse.json(found, { status: 200 });
    }
    return errorJson(404, 'http_404', 'Unknown run');
  }),

  http.get('/api/v1/runs/:id/events', ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const run = findRun(id);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown run');
    }

    const url = new URL(request.url);
    const headerCursor = request.headers.get('Last-Event-ID');
    const queryCursor = url.searchParams.get('last_event_id');
    const cursor = headerCursor || queryCursor || '0-0';

    if (!CURSOR_PATTERN.test(cursor)) {
      return errorJson(422, 'validation_error', 'last_event_id does not match pattern');
    }

    const isLive = run.status === 'queued' || run.status === 'running';
    if (isLive && !run.started_at) {
      run.status = 'running';
      run.started_at = new Date().toISOString();
    }

    const { events, finalStatus, stats } = buildEventsForRun(run);
    const pendingEvents = events.filter((item) => compareCursor(item.id, cursor) > 0);
    const encoder = new TextEncoder();

    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const formatEvent = (item: MockStreamEvent) =>
          `id: ${item.id}\nevent: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`;

        const finalizeRun = () => {
          if (run.status === 'queued' || run.status === 'running') {
            run.status = finalStatus;
            run.stats = stats;
            run.duration_ms = stats.duration_ms;
            run.finished_at = new Date().toISOString();
          }
        };

        if (!isLive) {
          for (const item of pendingEvents) {
            controller.enqueue(encoder.encode(formatEvent(item)));
          }
          controller.close();
          return;
        }

        let index = 0;
        const pushNext = () => {
          if (closed) {
            return;
          }
          if (index >= pendingEvents.length) {
            finalizeRun();
            closed = true;
            controller.close();
            return;
          }
          const item = pendingEvents[index];
          index += 1;
          if (item.event === 'run_finished') {
            finalizeRun();
          }
          controller.enqueue(encoder.encode(formatEvent(item)));
          if (index >= pendingEvents.length) {
            closed = true;
            controller.close();
            return;
          }
          timer = setTimeout(pushNext, 160);
        };

        timer = setTimeout(pushNext, 100);
      },
      cancel() {
        closed = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
    });

    return new HttpResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      },
    });
  }),

  http.get('/api/v1/runs/:id/heals', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    if (!findRun(id)) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    return HttpResponse.json(healsByRun.get(id) ?? [], { status: 200 });
  }),

  http.post('/api/v1/heals/:id/apply', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const record = findHealById(id);
    if (!record) {
      return errorJson(404, 'http_404', 'Unknown heal');
    }
    if (record.decision !== 'pending') {
      return errorJson(409, 'conflict', 'Already decided');
    }
    if (record.verify_status !== 'passed') {
      return errorJson(409, 'conflict', 'Unverified or stale heal');
    }
    const targetCase = findCaseById(record.case_id);
    if (!targetCase) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    const idx = record.step_index >= 1 ? record.step_index - 1 : record.step_index;
    const prevSteps = JSON.parse(JSON.stringify(targetCase.steps)) as Case['steps'];
    const nextSteps = JSON.parse(JSON.stringify(targetCase.steps)) as Case['steps'];
    const step = nextSteps[idx];
    if (!step) {
      return errorJson(409, 'conflict', 'Step index out of range');
    }
    if (record.heal_type === 'locator') {
      if (step.kind !== 'click' && step.kind !== 'fill') {
        return errorJson(409, 'conflict', 'Locator changed');
      }
      step.locator = record.after as { strategy: 'css' | 'testid' | 'role' | 'text'; value: string };
    } else if (step.kind === 'http') {
      const assertIndex = Number((record.before as { assertion_index?: number }).assertion_index ?? 0);
      const check = step.assert[assertIndex];
      if (!check || check.type !== 'jsonpath') {
        return errorJson(409, 'conflict', 'Assertion changed');
      }
      check.expr = String((record.after as { expr?: string }).expr ?? check.expr);
    }
    const rev: Revision = {
      id: nextRevisionId++,
      case_id: targetCase.id,
      version: targetCase.version,
      steps: prevSteps,
      change_source: 'heal',
      diff: buildJsonPatch(prevSteps, nextSteps),
      note: `Heal #${record.id} from run #${record.run_id}`,
      created_at: new Date().toISOString(),
    };
    const existingRevs = revisionsByCase.get(targetCase.id) ?? [];
    revisionsByCase.set(targetCase.id, [rev, ...existingRevs]);
    targetCase.steps = nextSteps;
    targetCase.version += 1;
    targetCase.endpoint_refs =
      targetCase.case_type === 'api' ? extractReferences(nextSteps).endpoint_refs : targetCase.endpoint_refs;
    targetCase.field_refs =
      targetCase.case_type === 'api' ? extractReferences(nextSteps).field_refs : targetCase.field_refs;
    targetCase.updated_at = new Date().toISOString();

    record.decision = 'applied';
    record.decided_at = new Date().toISOString();
    return HttpResponse.json(record, { status: 200 });
  }),

  http.post('/api/v1/heals/:id/reject', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const record = findHealById(id);
    if (!record) {
      return errorJson(404, 'http_404', 'Unknown heal');
    }
    if (record.decision !== 'pending') {
      return errorJson(409, 'conflict', 'Already decided');
    }
    record.decision = 'rejected';
    record.decided_at = new Date().toISOString();
    return HttpResponse.json(record, { status: 200 });
  }),

  http.get('/api/v1/runs/:id/analysis', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const run = findRun(id);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    const existing = analysisByRun.get(id);
    if (existing) {
      return HttpResponse.json(existing, { status: 200 });
    }
    if (run.status === 'queued' || run.status === 'running') {
      const running: Analysis = { status: 'running', clusters: [], summary: null };
      return HttpResponse.json(running, { status: 200 });
    }
    if (run.status === 'passed') {
      const skipped: Analysis = {
        status: 'skipped',
        clusters: [],
        summary: {
          by_category: {},
          failed_total: 0,
          cluster_count: 0,
          noise_reduction: 0,
        },
      };
      analysisByRun.set(id, skipped);
      return HttpResponse.json(skipped, { status: 200 });
    }
    return errorJson(404, 'http_404', 'Analysis unavailable');
  }),

  http.post('/api/v1/runs/:id/analysis', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const run = findRun(id);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    if (run.status === 'queued' || run.status === 'running') {
      return errorJson(409, 'conflict', 'Run still active');
    }
    const results = resultsByRun.get(id) ?? [];
    const nextAnalysis = computeMockAnalysis(results, analysisByRun.get(id));
    analysisByRun.set(id, nextAnalysis);
    const payload: Reanalysis = {
      ...nextAnalysis,
      meta: {
        cache_hit: true,
        tokens: nextAnalysis.clusters.length * 480,
        latency_ms: nextAnalysis.clusters.length > 0 ? 310 : 12,
      },
    };
    return HttpResponse.json(payload, { status: 200 });
  }),

  http.post('/api/v1/runs/:id/analysis/clusters/:cid/to-kb', async ({ params, request }) => {
    const { session, error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    const cid = typeof params.cid === 'string' ? params.cid : '';
    if (id === null || !cid) {
      return errorJson(422, 'validation_error', 'Invalid run or cluster id');
    }
    if (!findRun(id)) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    const analysis = analysisByRun.get(id);
    const cluster = analysis?.clusters.find((c) => c.cluster_id === cid);
    if (!cluster) {
      return errorJson(404, 'http_404', 'Unknown failure cluster');
    }
    if (cluster.kb_doc_id !== null) {
      const existing: Insight = { kb_doc_id: cluster.kb_doc_id };
      return HttpResponse.json(existing, { status: 200 });
    }
    let editedRootCause: string | null = null;
    try {
      const raw: unknown = await request.json();
      if (isPlainObject(raw) && typeof raw.edited_root_cause === 'string') {
        editedRootCause = raw.edited_root_cause.trim() || null;
      }
    } catch {
      editedRootCause = null;
    }
    const docId = nextDocId++;
    const title = `Run-${id}-${cid}`;
    const content = `根因：${editedRootCause ?? cluster.root_cause}\n修复建议：${cluster.suggestion}`;
    if (session.project_id === null) return errorJson(403, "http_403", "No active project");
    const targetPid = session.project_id;
    const docs = docsByProject.get(targetPid) ?? [];
    docs.push({
      id: docId,
      doc_type: 'insight',
      title,
      source_name: `${title}.md`,
      status: 'ready',
      created_at: new Date().toISOString(),
      meta: { chunks: 1, embedding: 'mock-bge-m3' },
    });
    docsByProject.set(targetPid, docs);
    const chunks = chunksByProject.get(targetPid) ?? [];
    chunks.push({
      chunk_id: nextChunkId++,
      document_id: docId,
      doc_type: 'insight',
      title,
      content,
    });
    chunksByProject.set(targetPid, chunks);
    cluster.kb_doc_id = docId;

    const insight: Insight = { kb_doc_id: docId };
    return HttpResponse.json(insight, { status: 200 });
  }),

  http.get('/api/v1/runs/:id/report', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const run = findRun(id);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown report');
    }
    return HttpResponse.json(buildMockReport(run), { status: 200 });
  }),

  http.get('/api/v1/runs/:id/report.md', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const run = findRun(id);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown report');
    }
    const markdown = renderMockReportMarkdown(buildMockReport(run));
    return new HttpResponse(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="aitp-report-run-${run.id}.md"`,
      },
    });
  }),

  http.get('/api/v1/public/reports/:token', ({ params }) => {
    const rawToken = typeof params.token === 'string' ? params.token : '';
    const isMarkdown = rawToken.endsWith('.md');
    const token = isMarkdown ? rawToken.slice(0, -3) : rawToken;
    const run = findRunByToken(token);
    if (!run) {
      return errorJson(404, 'http_404', 'Unknown report');
    }
    const report = buildMockReport(run);
    if (isMarkdown) {
      return new HttpResponse(renderMockReportMarkdown(report), {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="aitp-report-run-${run.id}.md"`,
        },
      });
    }
    return HttpResponse.json(report, { status: 200 });
  }),

  http.post('/api/v1/public/reports/:token', () => {
    return errorJson(405, 'method_not_allowed', 'Public report is read-only');
  }),

  http.get('/api/v1/runs/:id/results', ({ params, request }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    if (!findRun(id)) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    const statusFilter = new URL(request.url).searchParams.get('status');
    const items = resultsByRun.get(id) ?? [];
    const filtered = statusFilter
      ? items.filter((item) => item.status === statusFilter)
      : items;
    return HttpResponse.json(filtered.map(toResultSummary), { status: 200 });
  }),

  http.get('/api/v1/runs/:id/results/:rid', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    const rid = parsePositiveInt(params.rid);
    if (id === null || rid === null) {
      return errorJson(422, 'validation_error', 'path params must be positive integers');
    }
    if (!findRun(id)) {
      return errorJson(404, 'http_404', 'Unknown run');
    }
    const items = resultsByRun.get(id) ?? [];
    const found = items.find((item) => item.id === rid);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown result');
    }
    return HttpResponse.json(found, { status: 200 });
  }),

  http.get('/target/s/:sbx/checkout', () => {
    const faults = faultsByProject.get(DEFAULT_PROJECT_ID) ?? defaultFaults();
    return new HttpResponse(renderCheckoutHtml(faults), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
      },
    });
  }),
];
