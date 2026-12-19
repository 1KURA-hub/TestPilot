import { http, HttpResponse } from 'msw';
import type { components } from '../api/schema';

type Health = components['schemas']['Health'];
type User = components['schemas']['User'];
type Guest = components['schemas']['Guest'];
type Me = components['schemas']['Me'];
type Faults = components['schemas']['Faults'];
type Run = components['schemas']['Run'];
type Accepted = components['schemas']['Accepted'];
type ErrorResponse = components['schemas']['ErrorResponse'];
type RunCases = components['schemas']['RunCases'];
type RunSelection = components['schemas']['RunSelection'];

const DEFAULT_PROJECT_ID = 1;
const DEFAULT_SANDBOX_ID = 'sbx-demo0001';

const DEFAULT_USER: User = {
  id: 1001,
  username: 'guest_demo0001',
  is_guest: true,
};

function defaultFaults(): Faults {
  return {
    order_500: false,
    boundary_bug: false,
    latency_ms: 0,
    contract_v2: false,
    ui_v2: false,
  };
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

const quotaState: Me['quota'] = {
  ai_remaining: 20,
  runs_remaining: 10,
};

let nextRunId = 2;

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
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const body: Guest = {
      user: DEFAULT_USER,
      project_id: DEFAULT_PROJECT_ID,
      sandbox_id: DEFAULT_SANDBOX_ID,
      expires_at: expiresAt,
      settings: {
        internal_target_base: `http://target:8001/s/${DEFAULT_SANDBOX_ID}`,
        public_target_base: `/target/s/${DEFAULT_SANDBOX_ID}`,
        allowed_hosts: ['target'],
        step_timeout_ms: 10000,
      },
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.get('/api/v1/me', () => {
    const body: Me = {
      user: DEFAULT_USER,
      quota: { ...quotaState },
      llm_mode: 'live',
    };
    return HttpResponse.json(body, { status: 200 });
  }),

  http.get('/api/v1/projects/:pid/target/faults', ({ params }) => {
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    const faults = faultsByProject.get(pid) ?? defaultFaults();
    return HttpResponse.json(faults, { status: 200 });
  }),

  http.put('/api/v1/projects/:pid/target/faults', async ({ params, request }) => {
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
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    faultsByProject.set(pid, defaultFaults());
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('/api/v1/projects/:pid/runs', ({ params }) => {
    const pid = parsePositiveInt(params.pid);
    if (pid === null) {
      return errorJson(422, 'validation_error', 'path.pid must be a positive integer');
    }
    const runs = runsByProject.get(pid) ?? [];
    return HttpResponse.json(runs, { status: 200 });
  }),

  http.post('/api/v1/projects/:pid/runs', async ({ params, request }) => {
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

    const runId = nextRunId++;
    const reportToken =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `00000000-0000-4000-8000-${String(runId).padStart(12, '0')}`;
    const faults = faultsByProject.get(pid) ?? defaultFaults();

    const newRun: Run = {
      id: runId,
      project_id: pid,
      trigger: 'selection_id' in rawBody ? 'regression' : 'manual',
      status: 'queued',
      case_ids: 'case_ids' in rawBody ? rawBody.case_ids : [],
      selection_id: 'selection_id' in rawBody ? rawBody.selection_id : null,
      options: rawBody.options,
      env_snapshot: {
        faults,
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
    quotaState.runs_remaining -= 1;

    const accepted: Accepted = {
      run_id: runId,
      report_token: reportToken,
    };
    return HttpResponse.json(accepted, { status: 202 });
  }),

  http.get('/api/v1/runs/:id', ({ params }) => {
    const id = parsePositiveInt(params.id);
    if (id === null) {
      return errorJson(422, 'validation_error', 'path.id must be a positive integer');
    }

    for (const runs of runsByProject.values()) {
      const found = runs.find((item) => item.id === id);
      if (found) {
        return HttpResponse.json(found, { status: 200 });
      }
    }

    return errorJson(404, 'http_404', `Run #${id} not found`);
  }),
];
