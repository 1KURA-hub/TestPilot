import { http, HttpResponse } from 'msw';
import type { components } from '../api/schema';

type Health = components['schemas']['Health'];
type User = components['schemas']['User'];
type Guest = components['schemas']['Guest'];
type Me = components['schemas']['Me'];
type Faults = components['schemas']['Faults'];
type Case = components['schemas']['Case'];
type Run = components['schemas']['Run'];
type RunStats = components['schemas']['RunStats'];
type Result = components['schemas']['Result'];
type ResultDetail = components['schemas']['ResultDetail'];
type Trace = components['schemas']['Trace'];
type Accepted = components['schemas']['Accepted'];
type ErrorResponse = components['schemas']['ErrorResponse'];
type RunCases = components['schemas']['RunCases'];
type RunSelection = components['schemas']['RunSelection'];

const DEFAULT_PROJECT_ID = 1;
const SESSION_STORAGE_KEY = 'aitp_msw_session';
const CURSOR_PATTERN = /^([0-9]{1,19})-([0-9]{1,19})$/;

interface MockStreamEvent {
  id: string;
  event:
    | 'run_started'
    | 'case_started'
    | 'step_log'
    | 'case_finished'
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
  };
}

let memoryGuestSession: Guest | null = null;

function readStoredSession(): Guest | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return memoryGuestSession;
    }
    const parsed = JSON.parse(raw) as Guest;
    if (
      parsed &&
      typeof parsed.project_id === 'number' &&
      typeof parsed.sandbox_id === 'string' &&
      parsed.settings &&
      parsed.user
    ) {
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
    // Ignore storage unavailability (e.g., restricted environments)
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

function createSeededCases(): Case[] {
  const now = '2026-12-19T04:00:00Z';
  const loginStep = {
    kind: 'http' as const,
    id: 'login',
    name: 'login',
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
    name: 'create',
    request: {
      method: 'POST' as const,
      path: '/api/orders',
      headers: { Authorization: 'Bearer {{token}}' },
      json: { sku_id: 1, quantity: 1 },
    },
    extract: [{ var: 'order_id', from: 'body' as const, expr: '$.data.order_id' }],
    assert: [{ type: 'status' as const, eq: 201 }],
  };

  return [
    {
      id: 1,
      project_id: DEFAULT_PROJECT_ID,
      title: '获取商品列表',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [
        {
          kind: 'http',
          id: 'products',
          name: 'products',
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
      project_id: DEFAULT_PROJECT_ID,
      title: '登录并创建订单',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [loginStep, createStep],
      endpoint_refs: ['POST /api/auth/token', 'POST /api/orders'],
      field_refs: [],
      tags: ['smoke'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 3,
      project_id: DEFAULT_PROJECT_ID,
      title: '登录、创建并查询订单',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [
        loginStep,
        createStep,
        {
          kind: 'http',
          id: 'query',
          name: 'query',
          request: {
            method: 'GET',
            path: '/api/orders/{{order_id}}',
            headers: { Authorization: 'Bearer {{token}}' },
          },
          extract: [],
          assert: [{ type: 'status', eq: 200 }],
        },
      ],
      endpoint_refs: ['POST /api/auth/token', 'POST /api/orders', 'GET /api/orders/{{order_id}}'],
      field_refs: [],
      tags: ['smoke'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 4,
      project_id: DEFAULT_PROJECT_ID,
      title: '满百优惠券校验',
      case_type: 'api',
      category: 'positive',
      priority: 0,
      status: 'active',
      steps: [
        {
          kind: 'http',
          id: 'coupon',
          name: 'coupon',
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
      field_refs: [],
      tags: ['smoke'],
      source: 'seed',
      citations: [],
      version: 1,
      created_at: now,
      updated_at: now,
    },
  ];
}

const seededCases = createSeededCases();

const seededRun: Run = {
  id: 1,
  project_id: DEFAULT_PROJECT_ID,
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
    p95_case_ms: 420,
    duration_ms: 1480,
  },
  report_token: '11111111-2222-4333-8444-555555555555',
  created_at: '2026-12-19T04:00:00Z',
  started_at: '2026-12-19T04:00:02Z',
  finished_at: '2026-12-19T04:00:04Z',
  duration_ms: 1480,
};

const faultsByProject = new Map<number, Faults>([
  [DEFAULT_PROJECT_ID, defaultFaults()],
]);

const runsByProject = new Map<number, Run[]>([
  [DEFAULT_PROJECT_ID, [seededRun]],
]);

const eventsByRun = new Map<number, MockStreamEvent[]>();
const resultsByRun = new Map<number, ResultDetail[]>();
let nextResultId = 100;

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
  };
}

function buildSeededRunResults(run: Run): ResultDetail[] {
  return run.case_ids
    .map((caseId, index) => {
      const testCase = seededCases.find((item) => item.id === caseId);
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
      };
      return detail;
    })
    .filter((item): item is ResultDetail => item !== null);
}

resultsByRun.set(seededRun.id, buildSeededRunResults(seededRun));

const quotaState: Me['quota'] = {
  ai_remaining: 20,
  runs_remaining: 10,
};

let nextRunId = 2;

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

function findRun(runId: number): Run | null {
  for (const runs of runsByProject.values()) {
    const found = runs.find((item) => item.id === runId);
    if (found) {
      return found;
    }
  }
  return null;
}

function buildEventsForRun(run: Run): { events: MockStreamEvent[]; finalStatus: Run['status']; stats: RunStats } {
  const existing = eventsByRun.get(run.id);
  if (existing && run.stats) {
    return { events: existing, finalStatus: run.status, stats: run.stats };
  }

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
  const latencyMs = run.env_snapshot.faults.latency_ms ?? 0;
  const durations: number[] = [];
  const runResults: ResultDetail[] = [];
  let passedCount = 0;

  for (const caseId of run.case_ids) {
    const testCase = seededCases.find((item) => item.id === caseId);
    if (!testCase) {
      continue;
    }
    const tsCaseStart = baseTs + seq * 120;
    events.push({
      id: nextId(),
      event: 'case_started',
      data: {
        run_id: run.id,
        case_id: caseId,
        step: null,
        level: 'info',
        msg: testCase.title,
        ts: tsCaseStart,
        data_row: null,
      },
    });

    let caseFailed = false;
    let failedStep: number | null = null;
    let errorType: string | null = null;
    let errorMessage: string | null = null;
    let stack: string | null = null;
    let caseDuration = 0;
    const traces: Trace[] = [];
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
            data_row: null,
          },
        });
        continue;
      }

      caseDuration += elapsed;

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
            body: step.request.json ?? null,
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
            level: 'info',
            msg: `${step.request.method} ${step.request.path} -> 500 (${elapsed}ms)`,
            ts: tsCaseStart + stepNum * 30,
            data_row: null,
          },
        });
        events.push({
          id: nextId(),
          event: 'step_log',
          data: {
            run_id: run.id,
            case_id: caseId,
            step: stepNum,
            level: 'error',
            msg: 'Expected 201, received 500',
            ts: tsCaseStart + stepNum * 30 + 10,
            data_row: null,
          },
        });
        caseFailed = true;
        failedStep = stepNum;
        errorType = 'http_5xx';
        errorMessage = 'Expected 201, received 500';
        stack = traceback;
        continue;
      }

      const status = isCreateOrder ? 201 : 200;
      traces.push({
        step: stepNum,
        error_type: null,
        req: {
          method: step.request.method,
          url: `http://target:8001/s/mock${step.request.path}`,
          headers: step.request.headers ? { Authorization: '[redacted]' } : {},
          body: step.request.json ?? null,
        },
        resp: {
          status,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            isCreateOrder
              ? { data: { order_id: 'ord_mock_001', total_amount: 100, status: 'pending' } }
              : { ok: true },
          ),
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
          level: 'info',
          msg: `${step.request.method} ${step.request.path} -> ${status} (${elapsed}ms)`,
          ts: tsCaseStart + stepNum * 30,
          data_row: null,
        },
      });
    }

    durations.push(caseDuration);
    if (!caseFailed) {
      passedCount += 1;
    }
    const caseStatus = caseFailed ? 'failed' : 'passed';
    runResults.push({
      id: nextResultId++,
      case_id: testCase.id,
      case_version: testCase.version,
      title: testCase.title,
      case_type: testCase.case_type,
      category: testCase.category,
      data_row: null,
      status: caseStatus,
      duration_ms: caseDuration,
      error_type: errorType,
      error_message: errorMessage,
      cluster_id: null,
      screenshot: null,
      failed_step: failedStep,
      steps: testCase.steps,
      http_trace: traces,
      stack,
      artifacts: { screenshot: null, dom_snapshot: null },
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
        data_row: null,
        status: caseStatus,
        duration_ms: caseDuration,
      },
    });
  }

  resultsByRun.set(run.id, runResults);

  const total = durations.length;
  const sorted = [...durations].sort((a, b) => a - b);
  const p95 = total > 0 ? sorted[Math.ceil(0.95 * total) - 1] : 0;
  const totalDuration = durations.reduce((sum, item) => sum + item, 0);
  const finalStatus: Run['status'] = passedCount === total ? 'passed' : 'failed';
  const stats: RunStats = {
    total,
    passed: passedCount,
    failed: total - passedCount,
    healed: 0,
    skipped: 0,
    duration_ms: totalDuration,
    p95_case_ms: p95,
  };

  events.push({
    id: nextId(),
    event: 'run_finished',
    data: {
      run_id: run.id,
      case_id: null,
      step: null,
      level: finalStatus === 'passed' ? 'info' : 'error',
      msg: finalStatus,
      ts: baseTs + seq * 120,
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
      契约：<strong>v${specVersion}</strong>（字段 <code>${amountField}</code>） · 按钮：<code>#${buttonId}</code> · 优惠券：<code>${couponName}</code>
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
  http.get('/api/v1/system/health', () => {
    const body: Health = {
      db: 'ok',
      redis: 'ok',
      worker: 'ok',
      target: 'ok',
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.post('/api/v1/auth/guest', () => {
    const guest = buildGuestSession();
    saveStoredSession(guest);
    faultsByProject.set(guest.project_id, defaultFaults());
    runsByProject.set(guest.project_id, [{ ...seededRun, project_id: guest.project_id }]);
    eventsByRun.clear();
    resultsByRun.clear();
    resultsByRun.set(seededRun.id, buildSeededRunResults(seededRun));
    quotaState.ai_remaining = 20;
    quotaState.runs_remaining = 10;
    nextRunId = 2;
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

    const filtered = seededCases.filter((item) => {
      if (statusFilter && item.status !== statusFilter) {
        return false;
      }
      if (caseTypeFilter && item.case_type !== caseTypeFilter) {
        return false;
      }
      if (categoryFilter && item.category !== categoryFilter) {
        return false;
      }
      return true;
    });

    return HttpResponse.json(filtered, { status: 200 });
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
    const runs = runsByProject.get(pid) ?? [];
    return HttpResponse.json(runs, { status: 200 });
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

    if ('selection_id' in rawBody) {
      return errorJson(501, 'not_implemented', 'Selection runs are not implemented');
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
      trigger: 'manual',
      status: 'queued',
      case_ids: rawBody.case_ids,
      selection_id: null,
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

    return errorJson(404, 'http_404', `Unknown run`);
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
          timer = setTimeout(pushNext, 200);
        };

        timer = setTimeout(pushNext, 120);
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

  http.get('/api/v1/cases/:id', ({ params }) => {
    const { error } = requireGuestSession();
    if (error) {
      return error;
    }
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }
    const found = seededCases.find((item) => item.id === id);
    if (!found) {
      return errorJson(404, 'http_404', 'Unknown case');
    }
    return HttpResponse.json(found, { status: 200 });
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
    const run = findRun(id);
    if (!run) {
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
    const run = findRun(id);
    if (!run) {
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
