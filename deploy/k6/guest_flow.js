// Each VU holds one real guest session. Use an isolated load-test environment.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const base = (__ENV.BASE_URL || 'http://localhost').replace(/\/+$/, '') + '/api/v1';
const errors = new Rate('flow_errors');

export const options = {
  noCookiesReset: true,
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    flow_errors: ['rate<0.01'],
  },
};

let project;
function request(name, method, path, payload, validate) {
  const res = http.request(method, base + path, payload ? JSON.stringify(payload) : null, {
    headers: { 'Content-Type': 'application/json' },
    tags: { name }, redirects: 0, timeout: '10s',
  });
  let data;
  try { data = res.json(); } catch (_) { data = null; }
  const ok = check(res, { [name]: r => r.status === 200 && !!data && validate(data) });
  errors.add(!ok);
  return ok ? data : null;
}

export default function () {
  // Spread initial session creation and pace one-IP traffic below the 10 r/s edge limit.
  if (__ITER === 0) sleep((__VU - 1) * 0.6);
  if (__ITER > 0) sleep(Number(__ENV.PAUSE_SECONDS || 12));
  if (!project) {
    const guest = request('guest', 'POST', '/auth/guest', null, d => d.project_id > 0);
    if (!guest) return;
    project = '/projects/' + guest.project_id;
  }
  if (!request('cases', 'GET', project + '/cases', null, d => Array.isArray(d) && d.length > 0)) return;
  const path = project + '/target/faults';
  if (!request('inject', 'PUT', path, { boundary_bug: true }, d => d.boundary_bug === true)) return;
  try {
    const runs = request('history', 'GET', project + '/runs', null, d => Array.isArray(d) && d.length > 0);
    if (runs) {
      const id = runs[0].id;
      request('report', 'GET', '/runs/' + id + '/report', null,
        d => d.run && d.run.id === id && d.overview && d.overview.total > 0);
    }
  } finally {
    request('restore', 'PUT', path, { boundary_bug: false }, d => d.boundary_bug === false);
  }
}
