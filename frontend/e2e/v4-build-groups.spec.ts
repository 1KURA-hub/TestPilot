import crypto from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function makeNetworkBase64(
  statuses: number[],
  targetPresent: boolean,
  slow = false,
  failed = false,
) {
  return Buffer.from(
    JSON.stringify({ statuses, slow, failed, target_present: targetPresent }),
  ).toString('base64');
}

function symKey(path: string, kind: string, name: string): string {
  return sha256(`${path}\0${kind}\0${name}`);
}

async function mockCommonReadonlySession(page: Page) {
  const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  const shaOld = '9999999999999999999999999999999999999999';
  const projects = [
    { id: 1, name: 'V43-Mock-A', sandbox_id: 'v43-a001' },
    { id: 2, name: 'V43-Mock-B', sandbox_id: 'v43-b002' },
  ];
  let activeProjectId = 1;
  let buildConfig: Array<{
    job: string;
    root: string;
    format: 'allure' | 'playwright-json';
    matrix: Record<string, string>;
    shard: number;
  }> = [
    { job: 'api-tests', root: 'tests/api', format: 'allure', matrix: {}, shard: 1 },
  ];

  const repos = [
    {
      id: 10,
      project_id: 1,
      github_id: '900001',
      full_name: 'acme/devflow-v43',
      default_branch: 'main',
      workflow: '.github/workflows/quality.yml',
      status: 'ready',
      commit_sha: sha,
      synced_at: new Date().toISOString(),
      workflows: ['.github/workflows/quality.yml'],
      issues: [],
      roots: [
        {
          root: 'tests/api',
          framework: 'pytest',
          workdir: 'tests/api',
          case_paths: ['tests/api/tests'],
          helper_paths: ['tests/api/conftest.py'],
          discovery: ['test_*.py'],
          reports: [{ format: 'allure', path: 'allure-results' }],
          preview_environment: null,
          cleanup: 'fixture',
          source: 'detected',
          issues: [],
        },
        {
          root: 'tests/e2e',
          framework: 'playwright',
          workdir: 'tests/e2e',
          case_paths: ['tests/e2e/tests'],
          helper_paths: ['tests/e2e/pages'],
          discovery: ['*.spec.ts'],
          reports: [{ format: 'playwright-json', path: 'report.json' }],
          preview_environment: null,
          cleanup: 'tracked',
          source: 'detected',
          issues: [],
        },
      ],
    },
  ];

  const attachmentId = 'att-md-1';
  const expiredAttachmentId = 'att-md-expired';
  const shareToken = '11111111-2222-4333-8444-555555555555';
  const symSid = `77-${'a'.repeat(64)}`;

  const groupCollecting = {
    id: 101,
    project_id: 1,
    repository_id: 10,
    repo: 'acme/devflow-v43',
    branch: 'main',
    commit_sha: sha,
    external_run_id: 'gh-101',
    attempt: 1,
    pr_number: 42,
    created_at: new Date().toISOString(),
    finalized_at: null,
    status: 'collecting',
    conclusion: null,
    jobs: [],
    missing: [
      { job: 'api-tests', root: 'tests/api', format: 'allure', matrix: {}, shard: 1 },
      { job: 'e2e', root: 'tests/e2e', format: 'playwright-json', matrix: { browser: 'chromium' }, shard: 1 },
    ],
    reasons: [],
    summary: {},
  };

  const groupFinalized = {
    id: 102,
    project_id: 1,
    repository_id: 10,
    repo: 'acme/devflow-v43',
    branch: 'release',
    commit_sha: shaOld,
    external_run_id: 'gh-102',
    attempt: 2,
    pr_number: 43,
    created_at: new Date(Date.now() - 60_000).toISOString(),
    finalized_at: new Date().toISOString(),
    status: 'failed',
    conclusion: { interrupted: true, runner_failed: false },
    jobs: [
      {
        job: 'api-tests',
        root: 'tests/api',
        group_id: 102,
        build_id: 501,
        run_id: 801,
        format: 'allure',
        matrix: {},
        shard: 1,
        exit_code: 1,
        execution_url: 'https://github.com/acme/devflow-v43/actions/runs/102/attempts/2',
        original_report_url: 'https://github.com/acme/devflow-v43/actions/runs/102/artifacts/999',
        status: 'failed',
        summary: {
          total: 3,
          passed: 1,
          failed: 0,
          error: 2,
          skipped: 0,
          flaky: 1,
          retries: 1,
          quarantined: 0,
          quarantined_failed: 0,
          teardown_failed: 1,
          repairable: 0,
        },
        reasons: ['execution_error', 'nonzero_exit', 'teardown_failed'],
      },
      {
        job: 'e2e',
        root: 'tests/e2e',
        group_id: 102,
        build_id: 502,
        run_id: 802,
        format: 'playwright-json',
        matrix: { browser: 'chromium' },
        shard: 1,
        exit_code: 0,
        execution_url: null,
        original_report_url: null,
        status: 'passed',
        summary: {
          total: 2,
          passed: 2,
          failed: 0,
          error: 0,
          skipped: 0,
          flaky: 0,
          retries: 0,
          quarantined: 0,
          quarantined_failed: 0,
          teardown_failed: 0,
          repairable: 1,
        },
        reasons: [],
      },
    ],
    missing: [
      { job: 'smoke-shard', root: 'tests/api', format: 'allure', matrix: {}, shard: 2 },
    ],
    reasons: ['execution_error', 'interrupted', 'missing_job', 'nonzero_exit', 'teardown_failed'],
    summary: {
      total: 5,
      passed: 3,
      failed: 0,
      error: 2,
      skipped: 0,
      flaky: 1,
      retries: 1,
      quarantined: 0,
      quarantined_failed: 0,
      teardown_failed: 1,
      repairable: 1,
    },
  };

  const groupAllSkipped = {
    id: 103,
    project_id: 1,
    repository_id: 10,
    repo: 'acme/devflow-v43',
    branch: 'main',
    commit_sha: sha,
    external_run_id: 'gh-103',
    attempt: 1,
    pr_number: null,
    created_at: new Date().toISOString(),
    finalized_at: new Date().toISOString(),
    status: 'failed',
    conclusion: { interrupted: false, runner_failed: false },
    jobs: [
      {
        job: 'api-tests',
        root: 'tests/api',
        group_id: 103,
        build_id: 503,
        run_id: 803,
        format: 'allure',
        matrix: {},
        shard: 1,
        exit_code: 0,
        execution_url: null,
        original_report_url: null,
        status: 'failed',
        summary: {
          total: 1,
          passed: 0,
          failed: 0,
          error: 0,
          skipped: 1,
          flaky: 0,
          retries: 0,
          quarantined: 0,
          quarantined_failed: 0,
          teardown_failed: 0,
          repairable: 0,
        },
        reasons: ['all_skipped'],
      },
    ],
    missing: [],
    reasons: ['all_skipped'],
    summary: { total: 1, passed: 0, failed: 0, error: 0, skipped: 1 },
  };

  const groupEmpty = {
    id: 104,
    project_id: 1,
    repository_id: 10,
    repo: 'acme/devflow-v43',
    branch: 'main',
    commit_sha: sha,
    external_run_id: 'gh-104',
    attempt: 1,
    pr_number: null,
    created_at: new Date().toISOString(),
    finalized_at: new Date().toISOString(),
    status: 'failed',
    conclusion: { interrupted: false, runner_failed: true },
    jobs: [
      {
        job: 'api-tests',
        root: 'tests/api',
        group_id: 104,
        build_id: 504,
        run_id: 804,
        format: 'allure',
        matrix: {},
        shard: 1,
        exit_code: 2,
        execution_url: null,
        original_report_url: null,
        status: 'failed',
        summary: { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 },
        reasons: ['empty_report', 'nonzero_exit'],
      },
    ],
    missing: [],
    reasons: ['empty_report', 'nonzero_exit', 'runner_failed'],
    summary: { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 },
  };

  const report801 = {
    ci: {
      build_id: 501,
      repo: 'acme/devflow-v43',
      branch: 'release',
      commit_sha: shaOld,
      pr_number: 43,
      gate: { should_fail: true },
      files: {
        [attachmentId]: 'teardown-proof.md',
        [expiredAttachmentId]: 'expired-log.md',
      },
    },
    repairs: [],
    run: {
      id: 801,
      trigger: 'ci',
      status: 'failed',
      started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: 4200,
      env_snapshot: { faults: { order_500: false, boundary_bug: false, latency_ms: 0, contract_v2: false, ui_v2: false }, spec_version: 'external' },
    },
    overview: {
      total: 3,
      passed: 1,
      failed: 2,
      healed: 0,
      skipped: 0,
      flaky: 1,
      quarantined_failed: 0,
      pass_rate: 1 / 3,
      pass_rate_after_heal: 1 / 3,
      p95_case_ms: 2100,
      by_type: { api: { total: 0, failed: 0 }, ui: { total: 0, failed: 0 } },
      by_category: { positive: { total: 0, failed: 0 }, boundary: { total: 0, failed: 0 }, negative: { total: 0, failed: 0 }, auth: { total: 0, failed: 0 } },
    },
    selection: null,
    analysis: { status: 'skipped', clusters: [], summary: null },
    heals: [],
    ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
    results: [
      {
        id: 9001,
        case_id: null,
        title: 'test_create_order_cleanup',
        case_type: null,
        category: null,
        triage: { category: 'unknown', repairable: false },
        retry_count: 1,
        quarantined: false,
        test_key: 'ext:mapped-1',
        data_row: null,
        status: 'error',
        duration_ms: 2100,
        error_type: 'teardown',
        error_message: 'DELETE /orders failed during teardown',
        cluster_id: null,
        screenshot: null,
      },
      {
        id: 9002,
        case_id: null,
        title: 'unmapped_legacy_case',
        case_type: null,
        category: null,
        triage: { category: 'unknown', repairable: false },
        retry_count: 0,
        quarantined: false,
        test_key: 'ext:unmapped-2',
        data_row: null,
        status: 'error',
        duration_ms: 900,
        error_type: 'environment',
        error_message: 'Connection reset by remote fixture',
        cluster_id: null,
        screenshot: null,
      },
      {
        id: 9003,
        case_id: null,
        title: 'test_list_orders',
        case_type: null,
        category: null,
        triage: { category: 'passed', repairable: false },
        retry_count: 0,
        quarantined: false,
        test_key: 'ext:pass-3',
        data_row: null,
        status: 'passed',
        duration_ms: 1200,
        error_type: null,
        error_message: null,
        cluster_id: null,
        screenshot: null,
      },
    ],
    share_url: `/r/${shareToken}`,
  };

  const report802 = {
    ...report801,
    ci: {
      build_id: 502,
      repo: 'acme/devflow-v43',
      branch: 'release',
      commit_sha: shaOld,
      pr_number: 43,
      gate: { should_fail: false },
      files: {},
    },
    repairs: [
      {
        id: 601,
        result_id: 9101,
        layer: 'L1',
        parent_id: null,
        status: 'verified',
        ops: [],
        evidence: { reason: 'Updated button role locator', trace: ['read file'], before: null, after: null },
        usage: { prompt_tokens: 100, completion_tokens: 50, duration_ms: 800, tool_steps: 2 },
        verify: { passed: 3, file_passed: true, invariant: true },
        pr_url: 'https://github.com/acme/devflow-v43/pull/88',
        diff: '@@ -1 +1 @@\n-old\n+new',
        created_at: new Date().toISOString(),
      },
    ],
    run: { ...report801.run, id: 802, status: 'passed' },
    overview: { ...report801.overview, total: 2, passed: 2, failed: 0, flaky: 0, pass_rate: 1, pass_rate_after_heal: 1 },
    results: [
      {
        id: 9101,
        case_id: null,
        title: 'checkout > submit order',
        case_type: null,
        category: null,
        triage: { category: 'passed', repairable: false },
        retry_count: 0,
        quarantined: false,
        test_key: 'ext:ui-1',
        data_row: null,
        status: 'passed',
        duration_ms: 1500,
        error_type: null,
        error_message: null,
        cluster_id: null,
        screenshot: null,
      },
    ],
  };

  const report803 = {
    ...report801,
    ci: { ...report801.ci, build_id: 503, files: {} },
    run: { ...report801.run, id: 803 },
    overview: { ...report801.overview, total: 1, passed: 0, failed: 0, skipped: 1, pass_rate: 0, pass_rate_after_heal: 0 },
    results: [
      {
        ...report801.results[2],
        id: 9201,
        title: 'test_skipped_only',
        status: 'skipped',
        triage: { category: 'skipped', repairable: false },
      },
    ],
  };

  const report804 = {
    ...report801,
    ci: { ...report801.ci, build_id: 504, files: {} },
    run: { ...report801.run, id: 804 },
    overview: { ...report801.overview, total: 0, passed: 0, failed: 0, skipped: 0, pass_rate: 0, pass_rate_after_heal: 0 },
    results: [],
  };

  const publicReport = {
    ...report801,
    ci: null,
    repairs: [],
    results: report801.results.map((r) => ({
      ...r,
      title: `Test #${r.id}`,
      error_message: null,
      test_key: null,
      data_row: null,
      screenshot: null,
      case_id: null,
    })),
  };

  let allGroups = [groupEmpty, groupAllSkipped, groupFinalized, groupCollecting];
  let group101Arrived = false;

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === '/api/v1/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1, username: 'v43_tester', is_guest: false },
          project_id: activeProjectId,
          sandbox_id: activeProjectId === 1 ? 'v43-a001' : 'v43-b002',
          expires_at: null,
          settings: null,
          quota: { ai_remaining: 20, runs_remaining: 10 },
          llm_mode: 'live',
        }),
      });
    }
    if (path === '/api/v1/projects') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(projects) });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/select$/) && method === 'POST') {
      activeProjectId = Number(path.split('/')[4]);
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/cases$/)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/environments$/)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/tokens$/)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/webhook$/)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: false, enabled: false, deliveries: [] }),
      });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/repositories$/)) {
      const pid = Number(path.split('/')[4]);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(repos.filter((r) => r.project_id === pid)),
      });
    }
    if (path === '/api/v1/repositories/10/build-config') {
      if (method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ jobs: buildConfig }),
        });
      }
      if (method === 'PUT') {
        const body = req.postDataJSON() as { jobs: typeof buildConfig };
        buildConfig = body.jobs;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ jobs: buildConfig }),
        });
      }
    }
    if (path === '/api/v1/repositories/10/symbols/' + symSid) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbol: {
            sid: symSid,
            root: 'tests/api',
            framework: 'pytest',
            commit_sha: shaOld,
            pr_number: 0,
            path: 'tests/api/tests/test_order.py',
            line: 18,
            kind: 'test',
            name: 'test_create_order_cleanup',
            signature: 'def test_create_order_cleanup(order_client)',
            scope: 'tests/api/tests',
            content_hash: 'a'.repeat(64),
            dependencies: [],
            dependency_ids: [],
            unresolved: [],
            setup: ['order_client'],
            resources: ['order'],
            cleanup: ['delete_order'],
            cleanup_check: null,
            parameterized: true,
            fixture_scope: null,
            instances: ['case-a', 'case-b'],
            collected: true,
            evidence: 'collection',
            cleanup_status: 'failed',
            needs_review: false,
            test_id: 'b'.repeat(64),
            source_url: `https://github.com/acme/devflow-v43/blob/${shaOld}/tests/api/tests/test_order.py#L18`,
          },
          notes: [],
        }),
      });
    }
    if (path.match(/^\/api\/v1\/projects\/\d+\/build-groups$/)) {
      const pid = Number(path.split('/')[4]);
      const branch = url.searchParams.get('branch');
      const shaFilter = url.searchParams.get('commit_sha');
      const filtered = allGroups
        .filter((g) => g.project_id === pid)
        .filter((g) => !branch || g.branch === branch)
        .filter((g) => !shaFilter || g.commit_sha.startsWith(shaFilter));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(filtered),
      });
    }
    if (path.match(/^\/api\/v1\/build-groups\/\d+$/)) {
      const gid = Number(path.split('/')[4]);
      if (gid === 101) {
        const dynamicGroup = group101Arrived
          ? {
              ...groupCollecting,
              jobs: [groupFinalized.jobs[1]],
              missing: [groupCollecting.missing[0]],
              summary: groupFinalized.jobs[1].summary,
            }
          : groupCollecting;
        if (activeProjectId !== 1) {
          return route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'http_404', message: 'Unknown build group', request_id: 'r1' } }),
          });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dynamicGroup) });
      }
      const found = allGroups.find((g) => g.id === gid && g.project_id === activeProjectId);
      if (!found) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'http_404', message: 'Unknown build group', request_id: 'r2' } }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(found) });
    }
    if (path === '/api/v1/runs/801/report') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report801) });
    }
    if (path === '/api/v1/runs/802/report') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report802) });
    }
    if (path === '/api/v1/runs/803/report') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report803) });
    }
    if (path === '/api/v1/runs/804/report') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report804) });
    }
    if (path === '/api/v1/runs/801/results/9001') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...report801.results[0],
          external_meta: {
            title: 'test_create_order_cleanup',
            format: 'allure',
            root: 'tests/api',
            full_name: 'tests.test_order.test_create_order_cleanup',
            failure_phase: 'teardown',
            git_test: {
              test_id: 'b'.repeat(64),
              sid: symSid,
              repository_id: 10,
              source_url: `https://github.com/acme/devflow-v43/blob/${shaOld}/tests/api/tests/test_order.py#L18`,
            },
            attempts: [
              {
                name: 'test_create_order_cleanup[qty=1]',
                status: 'passed',
                duration: 1100,
                error: '',
                parameters: ['qty=1'],
                befores: [{ name: 'setup_order_client', status: 'passed', duration: 120, error: '', depth: 0, attachments: [] }],
                steps: [{ name: 'POST /orders', status: 'passed', duration: 400, error: '', depth: 0, attachments: [] }],
                afters: [
                  {
                    name: 'cleanup_order',
                    status: 'broken',
                    duration: 300,
                    error: 'DELETE /orders returned 500',
                    depth: 0,
                    attachments: ['teardown-proof.md', 'expired-log.md'],
                  },
                ],
                attachments: [],
              },
            ],
          },
          case_version: null,
          failed_step: null,
          steps: null,
          http_trace: [],
          stack: null,
          artifacts: { screenshot: null, dom_snapshot: null },
          fingerprint: 'f0123456789abcde',
        }),
      });
    }
    if (path === '/api/v1/runs/801/results/9002') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...report801.results[1],
          external_meta: {
            title: 'unmapped_legacy_case',
            format: 'allure',
            root: 'tests/api',
            full_name: 'legacy.mod.unmapped_legacy_case',
            failure_phase: 'environment',
            attempts: [
              {
                name: 'unmapped_legacy_case',
                status: 'broken',
                duration: 900,
                error: 'Connection reset by remote fixture',
                parameters: [],
                befores: [],
                steps: [],
                afters: [],
                attachments: [],
              },
            ],
          },
          case_version: null,
          failed_step: null,
          steps: null,
          http_trace: [],
          stack: null,
          artifacts: { screenshot: null, dom_snapshot: null },
          fingerprint: '1122334455667788',
        }),
      });
    }
    if (path === `/api/v1/runs/801/artifacts/${attachmentId}`) {
      return route.fulfill({
        status: 200,
        contentType: 'text/markdown; charset=utf-8',
        body: '# Sanitized Teardown Evidence\n\nOrder cleanup returned HTTP 500.',
      });
    }
    if (path === `/api/v1/runs/801/artifacts/${expiredAttachmentId}`) {
      return route.fulfill({
        status: 410,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'http_410', message: 'Attachment expired', request_id: 'r3' } }),
      });
    }
    if (path === `/api/v1/public/reports/${shareToken}`) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(publicReport) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  return {
    shareToken,
    attachmentId,
    arriveJob101: () => {
      group101Arrived = true;
    },
  };
}

test.describe('V4-3 Build Groups & Allure Integration', () => {
  test('LIVE: Vite proxy health, guest permission notice, legacy run report, public share, and theme toggle', async ({
    page,
    browser,
  }) => {
    const healthRes = await page.request.get('/api/v1/system/health');
    expect(healthRes.ok()).toBeTruthy();
    const health = await healthRes.json();
    expect(health).toEqual({ db: 'ok', redis: 'ok', worker: 'ok', target: 'ok' });

    await page.goto('/build-groups');
    // Check either live guest notice (when guest quota available) or graceful HTTP 429 rate-limit gate
    const guestNotice = page.getByText('免登录演示模式不支持多任务外部构建组报告');
    const rateLimited = page.getByText(/Guest limit reached/);
    await expect(guestNotice.or(rateLimited).first()).toBeVisible({ timeout: 15_000 });

    // Default dark theme -> toggle to light -> toggle back
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: '切换深色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    if (await guestNotice.isVisible()) {
      // Legacy single-run report still works against live backend
      await page.goto('/runs/latest/report');
      await expect(page.getByText(/测试报告 · Run #\d+/)).toBeVisible({ timeout: 15_000 });

      const me = await (await page.request.get('/api/v1/me')).json();
      expect(me.project_id).toBeGreaterThan(0);
      const runs = await (await page.request.get(`/api/v1/projects/${me.project_id}/runs`)).json();
      if (Array.isArray(runs) && runs.length > 0 && runs[0].report_token) {
        const publicCtx = await browser.newContext();
        const pubPage = await publicCtx.newPage();
        const privateHits: string[] = [];
        pubPage.on('request', (r) => {
          if (
            r.url().includes('/api/v1/runs/') ||
            r.url().includes('/api/v1/build-groups/')
          ) {
            privateHits.push(r.url());
          }
        });
        await pubPage.goto(`/r/${runs[0].report_token}`);
        await expect(pubPage.getByText('只读分享视图')).toBeVisible({ timeout: 15_000 });
        expect(privateHits).toEqual([]);
        await publicCtx.close();
      }
    }
  });

  test('MOCKED: validates build-config drawer, staggered arrival, teardown/missing/skipped/empty gates, Allure detail, Git symbol jump, private attachments, public summary isolation, filters, project switch, and themes', async ({
    page,
    browser,
  }) => {
    const { shareToken, attachmentId, arriveJob101 } = await mockCommonReadonlySession(page);

    // 1. Build-config drawer validation + save
    await page.goto('/settings');
    await page.getByRole('tab', { name: /仓库接入/ }).click();
    await page.getByRole('button', { name: '构建 Job 配置' }).click();
    const drawer = page.locator('.ant-drawer-open').filter({ hasText: '构建 Job 配置' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: '+ 添加预期 Job' }).click();
    const jobInputs = drawer.getByPlaceholder('如 api-tests 或 e2e');
    await jobInputs.nth(1).fill('api-tests');
    await drawer.getByRole('button', { name: '保存配置' }).click();
    await expect(
      drawer.getByText('同一 (job, matrix, shard) 只能配置一个主报告来源，请避免重复计数'),
    ).toBeVisible();
    await jobInputs.nth(1).fill('e2e');
    const rootSelect = drawer.locator('.ant-select').nth(2);
    await rootSelect.click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'tests/e2e' }).click();
    await drawer.getByRole('button', { name: '保存配置' }).click();
    await expect(page.locator('.ant-drawer-open').filter({ hasText: '构建 Job 配置' })).toHaveCount(0);

    // 2. Build groups list & filtering
    await page.goto('/build-groups');
    await expect(page.getByText('原始结果：').first()).toBeVisible();
    await expect(page.getByText('未知（等待任务上报）')).toBeVisible();
    await page.getByLabel('分支筛选').fill('release');
    await page.getByRole('button', { name: '查询' }).click();
    await expect(page.getByText('#102')).toBeVisible();
    await expect(page.getByText('#101')).toHaveCount(0);

    // 3. Staggered arrival on collecting group #101
    await page.goto('/build-groups/101');
    await expect(page.getByText('构建收集中（自动轮询中）')).toBeVisible();
    await expect(page.getByText('等待任务上报（无结果时保留未知）')).toBeVisible();
    arriveJob101();
    await page.getByRole('button', { name: '刷新' }).click();
    await expect(page.getByRole('button', { name: '查看运行报告' })).toBeVisible();
    await expect(page.getByText('等待上报（收集中）')).toBeVisible();

    // 4. Finalized group #102: teardown failure, missing job, interrupted, Allure detail, Git symbol jump, unmapped, private attachments
    await page.goto('/build-groups/102');
    await expect(page.getByText('CI 门禁阻断')).toBeVisible();
    await expect(page.getByText('缺失上报（门禁阻断）')).toBeVisible();
    await expect(page.getByText('清理 / Teardown 失败').first()).toBeVisible();
    await expect(page.getByText('CI 中断信号')).toBeVisible();
    await expect(page.getByText('原始失败构建不会因后续修复或 PR 变绿。')).toBeVisible();

    // Mapped Allure teardown failure -> SymbolDetailDrawer + private attachment preview + 410 expired
    await page.getByText('test_create_order_cleanup').click();
    const resDrawer = page.locator('.ant-drawer-open').filter({ hasText: '结果详情' });
    await expect(resDrawer.getByText('Fixture 后置清理（Teardown）失败')).toBeVisible();
    await resDrawer.getByRole('button', { name: '技术信息' }).click();
    await expect(resDrawer.getByText('已定位到 Git 测试用例')).toBeVisible();
    await resDrawer.getByRole('button', { name: '执行详情' }).click();
    await expect(resDrawer.getByText('qty=1')).toBeVisible();
    await expect(resDrawer.getByText('DELETE /orders returned 500')).toBeVisible();
    await resDrawer.getByRole('button', { name: '预览附件' }).first().click();
    await expect(resDrawer.getByText('Sanitized Teardown Evidence')).toBeVisible();
    // After the first attachment expands its label changes to "收起预览", so the second is now the first "预览附件"
    await resDrawer.getByRole('button', { name: '预览附件' }).first().click();
    await expect(resDrawer.getByText('附件已过期清理（410）')).toBeVisible();

    await resDrawer.getByRole('button', { name: '查看符号详情' }).click();
    const symDrawer = page.locator('.ant-drawer-open').filter({ hasText: 'test_create_order_cleanup · 测试用例' });
    await expect(symDrawer.getByText('def test_create_order_cleanup(order_client)')).toBeVisible();
    await symDrawer.locator('.ant-drawer-close').click();
    await expect(symDrawer).toHaveCount(0);
    await resDrawer.locator('.ant-drawer-close').click();
    await expect(resDrawer).toHaveCount(0);

    // Unmapped failure preserves original name & error
    await page.getByText('unmapped_legacy_case').click();
    await resDrawer.getByRole('button', { name: '技术信息' }).click();
    await expect(resDrawer.getByText('未映射到 Git 用例')).toBeVisible();
    await expect(resDrawer.getByText('legacy.mod.unmapped_legacy_case').first()).toBeVisible();
    await resDrawer.locator('.ant-drawer-close').click();
    await expect(resDrawer).toHaveCount(0);

    // Navigate into Run Report with groupId context & check light theme
    await page.getByRole('button', { name: '查看运行报告' }).first().click();
    await expect(page.getByRole('button', { name: /返回构建汇总 #102/ })).toBeVisible();
    await expect(page.getByText('私有附件（需项目会话）')).toBeVisible();
    await page.getByRole('button', { name: '切换浅色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: '切换深色主题' }).click();

    // All-skipped #103 & empty_report #104 edge cases
    await page.goto('/build-groups/103');
    await expect(page.getByText('全部用例跳过').first()).toBeVisible();
    await page.goto('/build-groups/104');
    await expect(page.getByText('空报告').first()).toBeVisible();
    await expect(page.getByText('Runner 失败信号')).toBeVisible();

    // Project switch clears stale build group view
    await page.goto('/build-groups/102');
    await expect(page.getByText('构建汇总 · #102')).toBeVisible();
    await page.getByRole('button', { name: '切换项目' }).click();
    await page.getByRole('button', { name: 'V43-Mock-B' }).click();
    await expect(page).toHaveURL(/\/build-groups$/);
    await expect(page.getByText('#102')).toHaveCount(0);

    // Public read-only summary fires zero private requests and leaks no attachment/original URL
    const pubCtx = await browser.newContext();
    const pubPage = await pubCtx.newPage();
    const privateHits: string[] = [];
    await pubPage.route('**/api/v1/public/reports/' + shareToken, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ci: null,
          repairs: [],
          run: {
            id: 801,
            trigger: 'ci',
            status: 'failed',
            started_at: new Date().toISOString(),
            finished_at: new Date().toISOString(),
            duration_ms: 4200,
            env_snapshot: { faults: { order_500: false, boundary_bug: false, latency_ms: 0, contract_v2: false, ui_v2: false }, spec_version: '—' },
          },
          overview: {
            total: 3,
            passed: 1,
            failed: 2,
            healed: 0,
            skipped: 0,
            flaky: 1,
            quarantined_failed: 0,
            pass_rate: 1 / 3,
            pass_rate_after_heal: 1 / 3,
            p95_case_ms: 2100,
            by_type: { api: { total: 0, failed: 0 }, ui: { total: 0, failed: 0 } },
            by_category: { positive: { total: 0, failed: 0 }, boundary: { total: 0, failed: 0 }, negative: { total: 0, failed: 0 }, auth: { total: 0, failed: 0 } },
          },
          selection: null,
          analysis: { status: 'skipped', clusters: [], summary: null },
          heals: [],
          ai_usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_hit_rate: 0 },
          results: [
            {
              id: 9001,
              case_id: null,
              title: 'Test #9001',
              case_type: null,
              category: null,
              triage: { category: 'unknown', repairable: false },
              retry_count: 1,
              quarantined: false,
              test_key: null,
              data_row: null,
              status: 'error',
              duration_ms: 2100,
              error_type: 'teardown',
              error_message: null,
              cluster_id: null,
              screenshot: null,
            },
          ],
          share_url: `/r/${shareToken}`,
        }),
      });
    });
    pubPage.on('request', (r) => {
      if (
        r.url().includes('/api/v1/runs/') ||
        r.url().includes('/api/v1/build-groups/') ||
        r.url().includes(attachmentId)
      ) {
        privateHits.push(r.url());
      }
    });
    await pubPage.goto(`/r/${shareToken}`);
    await expect(pubPage.getByText('公开只读摘要')).toBeVisible();
    await expect(pubPage.getByText('原始报告入口')).toHaveCount(0);
    await expect(pubPage.getByText('私有附件（需项目会话）')).toHaveCount(0);
    await expect(pubPage.getByText('test_create_order_cleanup')).toHaveCount(0);
    expect(privateHits).toEqual([]);
    await pubCtx.close();
  });

  test('LIVE STANDARD ACCOUNT: full multi-job Allure + Playwright JSON, non-primary 409, teardown failure, private attachments, public summary, legacy report, and project isolation', async ({
    page,
    browser,
  }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD to run live V4-3 E2E');

    const suffix = Date.now().toString(36);
    const numBase = String(Date.now()).slice(-8);
    const projAName = `V43-A-${suffix}`;
    const projBName = `V43-B-${suffix}`;
    const repoAGid = `91${numBase}`;
    const repoAName = `acme/v43-live-${suffix}`;
    const sha = 'a'.repeat(40);

    await page.goto('/settings');
    await page.getByRole('button', { name: /^登录$|登录正式账号|登录账号/ }).first().click();
    const loginModal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
    await loginModal.getByPlaceholder('输入正式账号用户名').fill(USERNAME);
    await loginModal.getByPlaceholder('输入密码').fill(PASSWORD);
    await loginModal.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByText('免登录模式')).toHaveCount(0, { timeout: 15_000 });

    const projA = await (
      await page.request.post('/api/v1/projects', { data: { name: projAName, from_template: false } })
    ).json();
    const repoA = await (
      await page.request.post(`/api/v1/projects/${projA.project_id}/repositories`, {
        data: {
          github_id: repoAGid,
          full_name: repoAName,
          default_branch: 'main',
          workflow: '.github/workflows/quality.yml',
        },
      })
    ).json();
    const syncTok = (
      await (
        await page.request.post(`/api/v1/projects/${projA.project_id}/tokens`, {
          data: { name: 'sync', scopes: ['ci:sync'], repository_id: repoA.id },
        })
      ).json()
    ).token;
    const reportTok = (
      await (
        await page.request.post(`/api/v1/projects/${projA.project_id}/tokens`, {
          data: { name: 'report', scopes: ['ci:report', 'ci:repair'] },
        })
      ).json()
    ).token;

    await page.request.post(`/api/v1/ci/repositories/${repoA.id}/inspect`, {
      headers: { Authorization: `Bearer ${syncTok}` },
      data: {
        github_id: repoAGid,
        branch: 'main',
        workflow: '.github/workflows/quality.yml',
        event: 'push',
        commit_sha: sha,
        run_number: 1,
        attempt: 1,
        description: {
          version: 1,
          workflows: ['.github/workflows/quality.yml'],
          issues: [],
          roots: [
            {
              root: 'tests/api',
              framework: 'pytest',
              workdir: 'tests/api',
              case_paths: ['tests/api/tests'],
              helper_paths: ['tests/api/conftest.py'],
              discovery: ['test_*.py'],
              reports: [{ format: 'allure', path: 'allure-results' }],
              preview_environment: null,
              cleanup: 'fixture',
              source: 'detected',
              issues: [],
            },
            {
              root: 'tests/e2e',
              framework: 'playwright',
              workdir: 'tests/e2e',
              case_paths: ['tests/e2e/tests'],
              helper_paths: ['tests/e2e/pages'],
              discovery: ['*.spec.ts'],
              reports: [{ format: 'playwright-json', path: 'report.json' }],
              preview_environment: null,
              cleanup: 'tracked',
              source: 'detected',
              issues: [],
            },
          ],
        },
      },
    });

    await page.request.post(`/api/v1/ci/repositories/${repoA.id}/snapshots`, {
      headers: { Authorization: `Bearer ${syncTok}` },
      data: {
        version: 1,
        github_id: repoAGid,
        workflow: '.github/workflows/quality.yml',
        branch: 'main',
        commit_sha: sha,
        pr_number: 0,
        run_number: 1,
        attempt: 1,
        root: 'tests/api',
        framework: 'pytest',
        part: 0,
        total: 1,
        issues: [],
        items: [
          {
            kind: 'test',
            name: 'test_units',
            path: 'tests/api/unit/test_stock.py',
            line: 7,
            scope: 'tests/api/unit',
            signature: '()',
            content_hash: 'd'.repeat(64),
          },
        ],
      },
    });

    // Configure build jobs via UI
    await page.goto('/settings');
    await page.getByRole('tab', { name: /仓库接入/ }).click();
    await page.getByRole('button', { name: '构建 Job 配置' }).click();
    const drawer = page.locator('.ant-drawer-open').filter({ hasText: '构建 Job 配置' });
    await drawer.getByRole('button', { name: '+ 添加预期 Job' }).click();
    await drawer.getByPlaceholder('如 api-tests 或 e2e').fill('api-tests');
    await drawer.getByRole('button', { name: '+ 添加预期 Job' }).click();
    await drawer.getByPlaceholder('如 api-tests 或 e2e').nth(1).fill('e2e');
    const rootSelect2 = drawer.locator('.ant-select').nth(2);
    await rootSelect2.click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'tests/e2e' }).click();
    await drawer.getByRole('button', { name: '保存配置' }).click();
    await expect(drawer).toHaveCount(0);

    // Open group (0 jobs -> collecting + unknown)
    const groupRes = await page.request.post('/api/v1/ci/build-groups', {
      headers: { Authorization: `Bearer ${reportTok}` },
      data: {
        repository_id: repoA.id,
        repo: repoAName,
        branch: 'main',
        commit_sha: sha,
        external_run_id: `gh-live-${suffix}`,
        attempt: 1,
      },
    });
    const group = await groupRes.json();
    await page.goto(`/build-groups/${group.id}`);
    await expect(page.getByText('等待任务上报（无结果时保留未知）')).toBeVisible();

    // Non-primary Allure upload to UI slot must be rejected (409)
    const rejectRes = await page.request.post('/api/v1/ci/builds', {
      headers: {
        Authorization: `Bearer ${reportTok}`,
        'Idempotency-Key': `reject-${suffix}`,
      },
      multipart: {
        meta: JSON.stringify({
          repo: repoAName,
          branch: 'main',
          commit_sha: sha,
          external_run_id: `gh-live-${suffix}`,
          attempt: 1,
          group_id: group.id,
          job: 'e2e',
          format: 'allure',
          exit_code: 0,
        }),
        report: {
          name: 'report.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify({ attempts: [] })),
        },
      },
    });
    expect(rejectRes.status()).toBe(409);

    // Upload real UI job (Playwright JSON) and API job (Allure teardown failure)
    const uiUpload = await page.request.post('/api/v1/ci/builds', {
      headers: {
        Authorization: `Bearer ${reportTok}`,
        'Idempotency-Key': `ui-${suffix}`,
      },
      multipart: {
        meta: JSON.stringify({
          repo: repoAName,
          branch: 'main',
          commit_sha: sha,
          external_run_id: `gh-live-${suffix}`,
          attempt: 1,
          group_id: group.id,
          job: 'e2e',
          format: 'playwright-json',
          exit_code: 0,
        }),
        report: {
          name: 'report.json',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({
              suites: [
                {
                  title: 'UI',
                  specs: [
                    {
                      title: 'checkout passes',
                      file: 'checkout.spec.ts',
                      line: 3,
                      tests: [
                        {
                          projectName: 'chromium',
                          expectedStatus: 'passed',
                          results: [
                            {
                              status: 'passed',
                              duration: 100,
                              retry: 0,
                              attachments: [{ name: 'aitp-network', body: makeNetworkBase64([200], true) }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
              errors: [],
            }),
          ),
        },
      },
    });
    expect(uiUpload.ok()).toBeTruthy();

    const allureUpload = await page.request.post('/api/v1/ci/builds', {
      headers: {
        Authorization: `Bearer ${reportTok}`,
        'Idempotency-Key': `api-${suffix}`,
      },
      multipart: {
        meta: JSON.stringify({
          repo: repoAName,
          branch: 'main',
          commit_sha: sha,
          external_run_id: `gh-live-${suffix}`,
          attempt: 1,
          group_id: group.id,
          job: 'api-tests',
          format: 'allure',
          exit_code: 1,
          original_report_url: 'https://example.com/private-allure',
        }),
        report: {
          name: 'report.json',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({
              attempts: [
                {
                  name: 'test_units',
                  full_name: 'unit.test_stock#test_units',
                  identity: symKey('u', 't', '1'),
                  duration: 10,
                  status: 'passed',
                  start: 1,
                  parameters: ['qty=1'],
                  steps: [],
                  befores: [],
                  afters: [
                    { name: 'cleanup', duration: 2, status: 'broken', error: 'token=hidden', attachments: [] },
                  ],
                },
              ],
            }),
          ),
        },
      },
    });
    expect(allureUpload.ok()).toBeTruthy();
    const apiIngest = await allureUpload.json();

    await page.request.post(`/api/v1/ci/build-groups/${group.id}/finalize`, {
      headers: { Authorization: `Bearer ${reportTok}` },
      data: {},
    });

    await page.reload();
    await expect(page.getByText('CI 门禁阻断')).toBeVisible();
    await expect(page.getByText('清理 / Teardown 失败').first()).toBeVisible();

    // Public share page leaks nothing
    const pubCtx = await browser.newContext();
    const pubPage = await pubCtx.newPage();
    await pubPage.goto(apiIngest.report_url);
    await expect(pubPage.getByText('公开只读摘要')).toBeVisible();
    await expect(pubPage.getByText('example.com')).toHaveCount(0);
    await expect(pubPage.getByText('test_units')).toHaveCount(0);
    await pubCtx.close();

    // Project B isolation
    await page.request.post('/api/v1/projects', { data: { name: projBName, from_template: false } });
    await page.goto(`/build-groups/${group.id}`);
    await expect(page.getByText('未找到构建组')).toBeVisible();
  });
});
