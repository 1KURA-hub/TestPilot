import { http, HttpResponse } from 'msw';
import type { components } from '../api/schema';

type Guest = components['schemas']['Guest'];
type ProjectView = components['schemas']['ProjectView'];
type EnvView = components['schemas']['EnvView'];
type EnvInput = components['schemas']['EnvInput'];
type EnvPatch = components['schemas']['EnvPatch'];
type TokenView = components['schemas']['TokenView'];
type TokenInput = components['schemas']['TokenInput'];
type Issued = components['schemas']['Issued'];
type Hook = components['schemas']['Hook'];
type HookInfo = components['schemas']['HookInfo'];
type SuiteView = components['schemas']['SuiteView'];
type FlakyItem = components['schemas']['Item'];
type RepositoryView = components['schemas']['RepositoryView'];
type CreateRepository = components['schemas']['CreateRepository'];
type PatchRepository = components['schemas']['PatchRepository'];
type DetectedRoot = components['schemas']['DetectedRoot'];
type Entry = components['schemas']['Entry'];
type Progress = components['schemas']['Progress'];
type Annotation = components['schemas']['Annotation'];
type NoteInput = components['schemas']['NoteInput'];
type BuildConfig = components['schemas']['BuildConfig'];
type ExpectedJob = components['schemas']['ExpectedJob'];
type GroupView = components['schemas']['GroupView'];
type ScenarioCreate = components['schemas']['ScenarioCreate'];
type ScenarioDesign = components['schemas']['ScenarioDesign'];
type ScenarioDetail = components['schemas']['ScenarioDetail'];
type ScenarioInput = components['schemas']['ScenarioInput'];
type ScenarioReview = components['schemas']['ScenarioReview'];
type ScenarioRevision = components['schemas']['ScenarioRevision'];
type ScenarioAssessment = components['schemas']['ScenarioAssessment'];
type GenerationAvailability = components['schemas']['Availability'];
type GenerationDetail = components['schemas']['app__api__v1__generations__Detail'];
type GenerationAttempt = components['schemas']['Attempt'];
type GenerationStart = components['schemas']['Start'];
type GenerationRetry = components['schemas']['Retry'];
type Publication = components['schemas']['Publication'];
type Impact = components['schemas']['Impact'];
type GitTask = components['schemas']['Task'];
type GitSelectionInput = components['schemas']['Selection-Input'];
type ErrorResponse = components['schemas']['ErrorResponse'];

export const MOCK_SESSION_KEY = 'aitp_msw_session';
export const MOCK_LOGGED_OUT_KEY = 'testpilot_logged_out';

export interface MockProjectSeededCallback {
  seedProject: (pid: number, name: string, preset: 'orders' | 'payments' | 'users' | 'empty', fromTemplate?: boolean) => void;
}

interface StoredEnv extends EnvView {
  project_id: number;
  rawSecrets: Record<string, string>;
}

interface StoredToken extends TokenView {
  project_id: number;
}

interface StoredSuite extends SuiteView {
  project_id: number;
}

interface StoredFlaky extends FlakyItem {
  project_id: number;
}

const mockHooks = new Map<number, { configured: boolean; enabled: boolean; url: string; deliveries: Array<Record<string, unknown>> }>();
const mockSuites = new Map<number, StoredSuite>();
const mockFlaky = new Map<string, StoredFlaky>();
const mockRepos = new Map<number, RepositoryView>();
const mockSyncs: Array<Progress & { repository_id: number }> = [];
const mockSymbols: Array<Entry & { repository_id: number; status: 'published' | 'archived' }> = [];
const mockNotes: Array<Annotation & { repository_id: number }> = [];
const mockBuildConfigs = new Map<number, ExpectedJob[]>();
const mockBuildGroups = new Map<number, GroupView>();
const mockScenarios = new Map<number, { project_id: number; detail: ScenarioDetail }>();
const mockGenerations = new Map<
  number,
  {
    project_id: number;
    scenario_id: number;
    version: number;
    detail: GenerationDetail;
  }
>();
let nextNoteId = 10;
let nextScenarioId = 100;
let nextGenerationId = 500;
let nextRegressionTaskId = 900;
const mockRegressionTasks = new Map<number, { project_id: number; repository_id: number; task: GitTask }>();

const DEMO_PROJECTS: Array<ProjectView & { preset: 'orders' | 'payments' | 'users' }> = [
  { id: 1, name: '电商订单系统', sandbox_id: 'ord-9f2a1c', preset: 'orders' },
  { id: 2, name: '支付结算服务', sandbox_id: 'pay-4e8b3d', preset: 'payments' },
  { id: 3, name: '用户中心 API', sandbox_id: 'usr-7c1d5e', preset: 'users' },
];

export const mockProjectsByUser = new Map<number, ProjectView[]>([
  [2001, DEMO_PROJECTS.map(({ id, name, sandbox_id }) => ({ id, name, sandbox_id }))],
  [2002, []],
]);

export const mockEnvs = new Map<number, StoredEnv>();
export const mockTokens = new Map<number, StoredToken>();

let nextProjectId = 10;
let nextEnvId = 10;
let nextTokenId = 10;
let nextRepoId = 10;

function err(status: number, code: string, message: string) {
  const body: ErrorResponse = {
    error: { code, message, request_id: `mock-${Date.now()}-${Math.random().toString(16).slice(2, 6)}` },
  };
  return HttpResponse.json(body, { status });
}

function makeSandbox(prefix = 'tp') {
  return `${prefix}-${Math.random().toString(16).slice(2, 8)}`;
}

function buildSettings(sbx: string) {
  return {
    internal_target_base: `http://target:8001/s/${sbx}`,
    public_target_base: `/target/s/${sbx}`,
    allowed_hosts: ['target'],
    step_timeout_ms: 10000,
  };
}

export function ensureDefaultEnvForProject(project: ProjectView) {
  const existing = Array.from(mockEnvs.values()).some((e) => e.project_id === project.id);
  if (existing) return;
  const id = nextEnvId++;
  mockEnvs.set(id, {
    id,
    project_id: project.id,
    name: '示例测试环境',
    base_url: `http://target:8001/s/${project.sandbox_id}`,
    allowed_hosts: ['target'],
    is_default: true,
    variables: [
      { key: 'ENV_NAME', value: 'demo', secret: false },
      { key: 'API_KEY', value: '******', secret: true },
    ],
    rawSecrets: { API_KEY: 'demo-secret-key-001' },
  });
}

function seedInitialV3Store() {
  for (const p of DEMO_PROJECTS) {
    ensureDefaultEnvForProject(p);
  }
  if (!mockEnvs.has(9001)) {
    mockEnvs.set(9001, {
      id: 9001,
      project_id: 1,
      name: '预发布环境 (Staging)',
      base_url: 'https://staging.testpilot.example',
      allowed_hosts: ['staging.testpilot.example'],
      is_default: false,
      variables: [
        { key: 'REGION', value: 'cn-east', secret: false },
        { key: 'SERVICE_TOKEN', value: '******', secret: true },
      ],
      rawSecrets: { SERVICE_TOKEN: 'stg-tok-demo' },
    });
  }
  if (!mockTokens.has(1)) {
    mockTokens.set(1, {
      id: 1,
      project_id: 1,
      repository_id: null,
      name: 'GitHub Actions CI',
      prefix: 'aitp_9f2a1c8',
      scopes: ['ci:report', 'ci:run', 'ci:repair'],
      expires_at: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
      revoked_at: null,
      last_used_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    });
  }
  if (!mockRepos.has(1)) {
    mockRepos.set(1, {
      id: 1,
      project_id: 1,
      github_id: '100001',
      full_name: 'acme/devflow-sample',
      default_branch: 'main',
      workflow: '.github/workflows/quality.yml',
      status: 'ready',
      commit_sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      synced_at: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
      workflows: ['.github/workflows/quality.yml'],
      issues: [],
      roots: [
        {
          root: 'tests/api',
          framework: 'pytest',
          workdir: 'tests/api',
          case_paths: ['tests/api/tests'],
          helper_paths: ['tests/api/clients'],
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
          helper_paths: ['tests/e2e/src/pages'],
          discovery: ['*.spec.ts'],
          reports: [{ format: 'playwright-json', path: 'aitp-report.json' }],
          preview_environment: 'staging',
          cleanup: 'tracked',
          source: 'detected',
          issues: [],
        },
      ],
    });
  }
  if (mockSyncs.length === 0) {
    const shaA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const shaOld = '9999999999999999999999999999999999999999';
    const shaB = 'f0e1d2c3b4a5968778695a4b3c2d1e0f98765432';
    mockSyncs.push(
      {
        id: 1, repository_id: 1, root: 'tests/api', framework: 'pytest', commit_sha: shaA,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(), run_number: 2, attempt: 1,
      },
      {
        id: 2, repository_id: 1, root: 'tests/api', framework: 'pytest', commit_sha: shaOld,
        pr_number: 0, status: 'archived', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 120 * 60 * 1000).toISOString(), run_number: 1, attempt: 1,
      },
      {
        id: 3, repository_id: 2, root: 'tests', framework: 'pytest', commit_sha: shaB,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), run_number: 1, attempt: 1,
      },
      {
        id: 4, repository_id: 1, root: 'tests/e2e', framework: 'playwright', commit_sha: shaA,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 15 * 60 * 1000).toISOString(), run_number: 3, attempt: 1,
      },
    );
    const fixKeyA = '1'.repeat(64);
    const fixKeyB = '2'.repeat(64);
    const testKeyA = '3'.repeat(64);
    const pwEntryKey = 'a'.repeat(64);
    const pwFixtureKey = 'b'.repeat(64);
    const pwPageKey = 'c'.repeat(64);
    const pwFieldKey = 'd'.repeat(64);
    const pwCompKey = 'e'.repeat(64);
    const pwMethodKey = 'f'.repeat(64);
    const pwDataFixKey = '6'.repeat(64);
    const pwHelperKey = '7'.repeat(64);
    const pwTrackKey = '8'.repeat(64);
    const pwTestKey = '9'.repeat(64);
    mockSymbols.push(
      {
        repository_id: 1, status: 'published', sid: `1-${fixKeyA}`,
        root: 'tests/api', framework: 'pytest', commit_sha: shaA, pr_number: 0,
        path: 'tests/api/conftest.py', line: 12, kind: 'fixture', name: 'auth_client',
        signature: 'def auth_client(api_base: str) -> OrderClient', scope: 'tests/api',
        content_hash: fixKeyA, dependencies: [], dependency_ids: [],
        unresolved: [], setup: ['create_token'], resources: ['user_session'],
        cleanup: ['delete_session'], cleanup_check: null, parameterized: false,
        fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'unknown', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/api/conftest.py#L12`,
      },
      {
        repository_id: 1, status: 'published', sid: `1-${testKeyA}`,
        root: 'tests/api', framework: 'pytest', commit_sha: shaA, pr_number: 0,
        path: 'tests/api/tests/test_order.py', line: 20, kind: 'test', name: 'test_create_order',
        signature: 'def test_create_order(auth_client)', scope: 'tests/api/tests',
        content_hash: testKeyA, dependencies: [fixKeyA], dependency_ids: [`1-${fixKeyA}`],
        unresolved: ['dynamic_env_var'], setup: ['auth_client'], resources: ['order'],
        cleanup: ['delete_order'], cleanup_check: null, parameterized: true,
        fixture_scope: null, instances: ['4'.repeat(64), '5'.repeat(64)], collected: true,
        evidence: 'collection', cleanup_status: 'inferred', needs_review: true, test_id: 'a'.repeat(64),
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/api/tests/test_order.py#L20`,
      },
      {
        repository_id: 2, status: 'published', sid: `3-${fixKeyB}`,
        root: 'tests', framework: 'pytest', commit_sha: shaB, pr_number: 0,
        path: 'tests/conftest.py', line: 8, kind: 'fixture', name: 'auth_client',
        signature: 'def auth_client(merchant_id: int) -> PayClient', scope: 'tests',
        content_hash: fixKeyB, dependencies: [], dependency_ids: [],
        unresolved: [], setup: ['create_merchant'], resources: ['payment_token'],
        cleanup: ['revoke_token'], cleanup_check: null, parameterized: false,
        fixture_scope: 'module', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'inferred', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/payment-api-tests/blob/${shaB}/tests/conftest.py#L8`,
      },
      // Playwright UI symbols for repo 1 (tests/e2e)
      {
        repository_id: 1, status: 'published', sid: `4-${pwEntryKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 6, kind: 'custom_test', name: 'appTest',
        signature: '()', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwEntryKey, dependencies: [pwFixtureKey, pwDataFixKey],
        dependency_ids: [`4-${pwFixtureKey}`, `4-${pwDataFixKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L6`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwFixtureKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 10, kind: 'fixture', name: 'feedPage',
        signature: '(page)', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwFixtureKey, dependencies: [pwPageKey], dependency_ids: [`4-${pwPageKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L10`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwPageKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/FeedPage.ts', line: 4, kind: 'page', name: 'FeedPage',
        signature: '(page)', scope: 'tests/e2e/src/pages/FeedPage.ts',
        content_hash: pwPageKey, dependencies: [pwFieldKey], dependency_ids: [`4-${pwFieldKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/FeedPage.ts#L4`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwFieldKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/FeedPage.ts', line: 6, kind: 'locator', name: 'composer',
        signature: '()', scope: 'tests/e2e/src/pages/FeedPage.ts',
        content_hash: pwFieldKey, dependencies: [pwCompKey], dependency_ids: [`4-${pwCompKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/FeedPage.ts#L6`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwCompKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/ComposerModal.ts', line: 3, kind: 'component', name: 'ComposerModal',
        signature: '(root)', scope: 'tests/e2e/src/pages/ComposerModal.ts',
        content_hash: pwCompKey, dependencies: [pwMethodKey], dependency_ids: [`4-${pwMethodKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/ComposerModal.ts#L3`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwMethodKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/ComposerModal.ts', line: 12, kind: 'method', name: 'ComposerModal.submitDraft',
        signature: '(title)', scope: 'tests/e2e/src/pages/ComposerModal.ts',
        content_hash: pwMethodKey, dependencies: [], dependency_ids: [],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/ComposerModal.ts#L12`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwDataFixKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 16, kind: 'fixture', name: 'data',
        signature: '()', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwDataFixKey, dependencies: [pwHelperKey], dependency_ids: [`4-${pwHelperKey}`],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['trackPost'], cleanup_check: null,
        parameterized: false, fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L16`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwHelperKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/DataHelper.ts', line: 3, kind: 'class', name: 'DataHelper',
        signature: '()', scope: 'tests/e2e/src/pages/DataHelper.ts',
        content_hash: pwHelperKey, dependencies: [pwTrackKey], dependency_ids: [`4-${pwTrackKey}`],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['trackPost'], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/DataHelper.ts#L3`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwTrackKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/DataHelper.ts', line: 8, kind: 'method', name: 'DataHelper.trackPost',
        signature: '(id)', scope: 'tests/e2e/src/pages/DataHelper.ts',
        content_hash: pwTrackKey, dependencies: [], dependency_ids: [],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['deletePost'], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/DataHelper.ts#L8`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwTestKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/tests/feed.spec.ts', line: 5, kind: 'test', name: 'existing feed flow',
        signature: '()', scope: 'tests/e2e/tests/feed.spec.ts',
        content_hash: pwTestKey, dependencies: [pwEntryKey, pwFixtureKey],
        dependency_ids: [`4-${pwEntryKey}`, `4-${pwFixtureKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: true,
        evidence: 'collection', cleanup_status: 'verified', needs_review: false, test_id: 'b'.repeat(64),
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/tests/feed.spec.ts#L5`,
      },
    );
  }
  if (!mockRepos.has(2)) {
    mockRepos.set(2, {
      id: 2,
      project_id: 2,
      github_id: '100002',
      full_name: 'acme/payment-api-tests',
      default_branch: 'main',
      workflow: '.github/workflows/api.yml',
      status: 'ready',
      commit_sha: 'f0e1d2c3b4a5968778695a4b3c2d1e0f98765432',
      synced_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      workflows: ['.github/workflows/api.yml'],
      issues: [],
      roots: [
        {
          root: 'tests',
          framework: 'pytest',
          workdir: '.',
          case_paths: ['tests'],
          helper_paths: [],
          discovery: ['test_*.py'],
          reports: [{ format: 'allure', path: 'allure-results' }],
          preview_environment: null,
          cleanup: 'unknown',
          source: 'detected',
          issues: [],
        },
      ],
    });
  }
  if (mockSyncs.length === 0) {
    const shaA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const shaOld = '9999999999999999999999999999999999999999';
    const shaB = 'f0e1d2c3b4a5968778695a4b3c2d1e0f98765432';
    mockSyncs.push(
      {
        id: 1, repository_id: 1, root: 'tests/api', framework: 'pytest', commit_sha: shaA,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(), run_number: 2, attempt: 1,
      },
      {
        id: 2, repository_id: 1, root: 'tests/api', framework: 'pytest', commit_sha: shaOld,
        pr_number: 0, status: 'archived', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 120 * 60 * 1000).toISOString(), run_number: 1, attempt: 1,
      },
      {
        id: 3, repository_id: 2, root: 'tests', framework: 'pytest', commit_sha: shaB,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), run_number: 1, attempt: 1,
      },
      {
        id: 4, repository_id: 1, root: 'tests/e2e', framework: 'playwright', commit_sha: shaA,
        pr_number: 0, status: 'published', received: 1, total: 1, issues: [],
        created_at: new Date(Date.now() - 15 * 60 * 1000).toISOString(), run_number: 3, attempt: 1,
      },
    );
    const fixKeyA = '1'.repeat(64);
    const fixKeyB = '2'.repeat(64);
    const testKeyA = '3'.repeat(64);
    const pwEntryKey = 'a'.repeat(64);
    const pwFixtureKey = 'b'.repeat(64);
    const pwPageKey = 'c'.repeat(64);
    const pwFieldKey = 'd'.repeat(64);
    const pwCompKey = 'e'.repeat(64);
    const pwMethodKey = 'f'.repeat(64);
    const pwDataFixKey = '6'.repeat(64);
    const pwHelperKey = '7'.repeat(64);
    const pwTrackKey = '8'.repeat(64);
    const pwTestKey = '9'.repeat(64);
    mockSymbols.push(
      {
        repository_id: 1, status: 'published', sid: `1-${fixKeyA}`,
        root: 'tests/api', framework: 'pytest', commit_sha: shaA, pr_number: 0,
        path: 'tests/api/conftest.py', line: 12, kind: 'fixture', name: 'auth_client',
        signature: 'def auth_client(api_base: str) -> OrderClient', scope: 'tests/api',
        content_hash: fixKeyA, dependencies: [], dependency_ids: [],
        unresolved: [], setup: ['create_token'], resources: ['user_session'],
        cleanup: ['delete_session'], cleanup_check: null, parameterized: false,
        fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'unknown', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/api/conftest.py#L12`,
      },
      {
        repository_id: 1, status: 'published', sid: `1-${testKeyA}`,
        root: 'tests/api', framework: 'pytest', commit_sha: shaA, pr_number: 0,
        path: 'tests/api/tests/test_order.py', line: 20, kind: 'test', name: 'test_create_order',
        signature: 'def test_create_order(auth_client)', scope: 'tests/api/tests',
        content_hash: testKeyA, dependencies: [fixKeyA], dependency_ids: [`1-${fixKeyA}`],
        unresolved: ['dynamic_env_var'], setup: ['auth_client'], resources: ['order'],
        cleanup: ['delete_order'], cleanup_check: null, parameterized: true,
        fixture_scope: null, instances: ['4'.repeat(64), '5'.repeat(64)], collected: true,
        evidence: 'collection', cleanup_status: 'inferred', needs_review: true, test_id: 'a'.repeat(64),
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/api/tests/test_order.py#L20`,
      },
      {
        repository_id: 2, status: 'published', sid: `3-${fixKeyB}`,
        root: 'tests', framework: 'pytest', commit_sha: shaB, pr_number: 0,
        path: 'tests/conftest.py', line: 8, kind: 'fixture', name: 'auth_client',
        signature: 'def auth_client(merchant_id: int) -> PayClient', scope: 'tests',
        content_hash: fixKeyB, dependencies: [], dependency_ids: [],
        unresolved: [], setup: ['create_merchant'], resources: ['payment_token'],
        cleanup: ['revoke_token'], cleanup_check: null, parameterized: false,
        fixture_scope: 'module', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'inferred', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/payment-api-tests/blob/${shaB}/tests/conftest.py#L8`,
      },
      // Playwright UI symbols for repo 1 (tests/e2e)
      {
        repository_id: 1, status: 'published', sid: `4-${pwEntryKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 6, kind: 'custom_test', name: 'appTest',
        signature: '()', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwEntryKey, dependencies: [pwFixtureKey, pwDataFixKey],
        dependency_ids: [`4-${pwFixtureKey}`, `4-${pwDataFixKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L6`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwFixtureKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 10, kind: 'fixture', name: 'feedPage',
        signature: '(page)', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwFixtureKey, dependencies: [pwPageKey], dependency_ids: [`4-${pwPageKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L10`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwPageKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/FeedPage.ts', line: 4, kind: 'page', name: 'FeedPage',
        signature: '(page)', scope: 'tests/e2e/src/pages/FeedPage.ts',
        content_hash: pwPageKey, dependencies: [pwFieldKey], dependency_ids: [`4-${pwFieldKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/FeedPage.ts#L4`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwFieldKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/FeedPage.ts', line: 6, kind: 'locator', name: 'composer',
        signature: '()', scope: 'tests/e2e/src/pages/FeedPage.ts',
        content_hash: pwFieldKey, dependencies: [pwCompKey], dependency_ids: [`4-${pwCompKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/FeedPage.ts#L6`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwCompKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/ComposerModal.ts', line: 3, kind: 'component', name: 'ComposerModal',
        signature: '(root)', scope: 'tests/e2e/src/pages/ComposerModal.ts',
        content_hash: pwCompKey, dependencies: [pwMethodKey], dependency_ids: [`4-${pwMethodKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/ComposerModal.ts#L3`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwMethodKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/ComposerModal.ts', line: 12, kind: 'method', name: 'ComposerModal.submitDraft',
        signature: '(title)', scope: 'tests/e2e/src/pages/ComposerModal.ts',
        content_hash: pwMethodKey, dependencies: [], dependency_ids: [],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/ComposerModal.ts#L12`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwDataFixKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/fixtures.ts', line: 16, kind: 'fixture', name: 'data',
        signature: '()', scope: 'tests/e2e/src/fixtures.ts',
        content_hash: pwDataFixKey, dependencies: [pwHelperKey], dependency_ids: [`4-${pwHelperKey}`],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['trackPost'], cleanup_check: null,
        parameterized: false, fixture_scope: 'function', instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/fixtures.ts#L16`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwHelperKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/DataHelper.ts', line: 3, kind: 'class', name: 'DataHelper',
        signature: '()', scope: 'tests/e2e/src/pages/DataHelper.ts',
        content_hash: pwHelperKey, dependencies: [pwTrackKey], dependency_ids: [`4-${pwTrackKey}`],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['trackPost'], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/DataHelper.ts#L3`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwTrackKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/src/pages/DataHelper.ts', line: 8, kind: 'method', name: 'DataHelper.trackPost',
        signature: '(id)', scope: 'tests/e2e/src/pages/DataHelper.ts',
        content_hash: pwTrackKey, dependencies: [], dependency_ids: [],
        unresolved: [], setup: [], resources: ['post'], cleanup: ['deletePost'], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: false,
        evidence: 'static', cleanup_status: 'verified', needs_review: false, test_id: null,
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/src/pages/DataHelper.ts#L8`,
      },
      {
        repository_id: 1, status: 'published', sid: `4-${pwTestKey}`,
        root: 'tests/e2e', framework: 'playwright', commit_sha: shaA, pr_number: 0,
        path: 'tests/e2e/tests/feed.spec.ts', line: 5, kind: 'test', name: 'existing feed flow',
        signature: '()', scope: 'tests/e2e/tests/feed.spec.ts',
        content_hash: pwTestKey, dependencies: [pwEntryKey, pwFixtureKey],
        dependency_ids: [`4-${pwEntryKey}`, `4-${pwFixtureKey}`],
        unresolved: [], setup: [], resources: [], cleanup: [], cleanup_check: null,
        parameterized: false, fixture_scope: null, instances: [], collected: true,
        evidence: 'collection', cleanup_status: 'verified', needs_review: false, test_id: 'b'.repeat(64),
        source_url: `https://github.com/acme/devflow-sample/blob/${shaA}/tests/e2e/tests/feed.spec.ts#L5`,
      },
    );
  }
  if (!mockHooks.has(1)) {
    mockHooks.set(1, {
      configured: true,
      enabled: true,
      url: 'https://hooks.example.com/aitp',
      deliveries: [
        { event: 'failed:101', status: 'delivered', attempts: 1, error: null },
      ],
    });
  }
  if (!mockFlaky.has('ext:demo-flaky-1')) {
    mockFlaky.set('ext:demo-flaky-1', {
      project_id: 1,
      test_key: 'ext:demo-flaky-1',
      title: 'checkout > 优惠券弹窗偶发超时',
      sample_size: 12,
      flip_rate: 0.33,
      retry_pass_rate: 0.75,
      score: 0.68,
      quarantined: true,
      source: 'auto',
      consecutive_passes: 4,
      recent: [
        { status: 'passed', retry_count: 0, created_at: new Date().toISOString() },
        { status: 'passed', retry_count: 1, created_at: new Date().toISOString() },
        { status: 'failed', retry_count: 2, created_at: new Date().toISOString() },
      ],
    });
  }
  if (!mockFlaky.has('ext:demo-flaky-2')) {
    mockFlaky.set('ext:demo-flaky-2', {
      project_id: 1,
      test_key: 'ext:demo-flaky-2',
      title: 'checkout > 确认下单按钮状态刷新',
      sample_size: 8,
      flip_rate: 0.25,
      retry_pass_rate: 0.5,
      score: 0.42,
      quarantined: false,
      source: null,
      consecutive_passes: 2,
      recent: [
        { status: 'passed', retry_count: 1, created_at: new Date().toISOString() },
        { status: 'passed', retry_count: 0, created_at: new Date().toISOString() },
      ],
    });
  }
  if (!mockBuildConfigs.has(1)) {
    mockBuildConfigs.set(1, [
      { job: 'api-tests', root: 'tests/api', format: 'allure', matrix: {}, shard: 1 },
      { job: 'e2e', root: 'tests/e2e', format: 'playwright-json', matrix: { browser: 'chromium' }, shard: 1 },
    ]);
  }
  if (mockBuildGroups.size === 0) {
    mockBuildGroups.set(1, {
      id: 1,
      project_id: 1,
      repository_id: 1,
      repo: 'acme/devflow-sample',
      branch: 'main',
      commit_sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      external_run_id: 'gh-demo-101',
      attempt: 1,
      pr_number: 42,
      created_at: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
      finalized_at: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
      status: 'failed',
      conclusion: { interrupted: false, runner_failed: false },
      jobs: [
        {
          job: 'api-tests',
          root: 'tests/api',
          group_id: 1,
          build_id: 501,
          run_id: 1,
          format: 'allure',
          matrix: {},
          shard: 1,
          exit_code: 1,
          execution_url: 'https://github.com/acme/devflow-sample/actions/runs/101',
          original_report_url: 'https://github.com/acme/devflow-sample/actions/runs/101',
          status: 'failed',
          summary: {
            total: 4,
            passed: 2,
            failed: 1,
            error: 1,
            skipped: 0,
            flaky: 1,
            retries: 1,
            quarantined: 0,
            quarantined_failed: 0,
            teardown_failed: 1,
            repairable: 0,
          },
          reasons: ['nonzero_exit', 'test_failed', 'execution_error', 'teardown_failed'],
        },
      ],
      missing: [
        { job: 'e2e', root: 'tests/e2e', format: 'playwright-json', matrix: { browser: 'chromium' }, shard: 1 },
      ],
      reasons: ['execution_error', 'missing_job', 'nonzero_exit', 'teardown_failed', 'test_failed'],
      summary: {
        total: 4,
        passed: 2,
        failed: 1,
        error: 1,
        skipped: 0,
        flaky: 1,
        retries: 1,
        quarantined: 0,
        quarantined_failed: 0,
        teardown_failed: 1,
        repairable: 0,
      },
    });
    mockBuildGroups.set(2, {
      id: 2,
      project_id: 1,
      repository_id: 1,
      repo: 'acme/devflow-sample',
      branch: 'main',
      commit_sha: 'b2c3d4e5f60718293a4b5c6d7e8f901234567890',
      external_run_id: 'gh-demo-102',
      attempt: 1,
      pr_number: null,
      created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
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
    });
  }
  if (mockRegressionTasks.size === 0) {
    const shaA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const shaOld = '9999999999999999999999999999999999999999';
    const uiTests = mockSymbols
      .filter((s) => s.repository_id === 1 && s.root === 'tests/e2e' && s.kind === 'test' && Boolean(s.test_id))
      .slice(0, 2);
    if (uiTests.length > 0) {
      mockRegressionTasks.set(801, {
        project_id: 1,
        repository_id: 1,
        task: {
          id: 801,
          status: 'passed',
          group_id: 1,
          expires_at: null,
          selection: {
            root: 'tests/e2e',
            framework: 'playwright',
            baseline: shaOld,
            commit_sha: shaA,
            full: false,
            reasons: [],
            changes: ['tests/e2e/src/pages/OrderPage.ts'],
            candidates: [],
            tests: uiTests.map((t) => {
              const inst = t.instances && t.instances.length > 0 ? t.instances : [t.test_id!];
              return {
                test_id: t.test_id!,
                sid: t.sid,
                path: t.path,
                name: t.name,
                line: t.line,
                instances: inst,
                reasons: ['dependency:OrderPage.buy → git:tests/e2e/src/pages/OrderPage.ts'],
              };
            }),
          },
        },
      });
      mockRegressionTasks.set(802, {
        project_id: 1,
        repository_id: 1,
        task: {
          id: 802,
          status: 'incomplete',
          group_id: 1,
          expires_at: null,
          selection: {
            root: 'tests/e2e',
            framework: 'playwright',
            baseline: shaOld,
            commit_sha: shaA,
            full: false,
            reasons: [],
            changes: ['tests/e2e/src/pages/OrderPage.ts'],
            candidates: ['tests/e2e/src/pages/UnmappedBanner.ts'],
            tests: uiTests.map((t) => {
              const inst = t.instances && t.instances.length > 0 ? t.instances : [t.test_id!];
              return {
                test_id: t.test_id!,
                sid: t.sid,
                path: t.path,
                name: t.name,
                line: t.line,
                instances: inst,
                reasons: ['dependency:OrderPage.buy → git:tests/e2e/src/pages/OrderPage.ts'],
              };
            }),
          },
        },
      });
    }
  }
}

seedInitialV3Store();

function envToView(e: StoredEnv): EnvView {
  return {
    id: e.id,
    name: e.name,
    base_url: e.base_url,
    allowed_hosts: e.allowed_hosts ?? [],
    is_default: e.is_default,
    variables: (e.variables ?? []).map((v) => (v.secret ? { ...v, value: '******' } : { ...v })),
  };
}

function toGuestPayload(user: Guest['user'], project: ProjectView | null): Guest {
  return {
    user,
    project_id: project ? project.id : null,
    sandbox_id: project ? project.sandbox_id : null,
    expires_at: project ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null,
    settings: project ? buildSettings(project.sandbox_id) : null,
    readonly: false,
  };
}

export function buildAutoDemoSession(): Guest {
  const firstProject = DEMO_PROJECTS[0];
  return toGuestPayload({ id: 2001, username: 'demo', is_guest: false }, firstProject);
}

export function isMockLoggedOut(): boolean {
  try {
    return window.sessionStorage.getItem(MOCK_LOGGED_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

export function createV3Handlers(opts: {
  getSession: () => Guest | null;
  saveSession: (s: Guest | null) => void;
  seedCb: MockProjectSeededCallback;
}) {
  const requireAuth = () => {
    const s = opts.getSession();
    if (!s) return { session: null, error: err(401, 'http_401', 'Invalid or expired session') };
    return { session: s, error: null };
  };

  const requireStandard = (session: Guest) => {
    if (session.user.is_guest) return err(403, 'http_403', 'guest_forbidden');
    return null;
  };

  return [
    http.post('/api/v1/auth/login', async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as {
        username?: string;
        password?: string;
      };
      const username = (body.username ?? '').trim();
      const password = body.password ?? '';
      if (password !== 'demo123' || (username !== 'demo' && username !== 'newuser')) {
        return err(401, 'http_401', '用户名或密码错误（演示账号：demo / demo123 或 newuser / demo123）');
      }
      try {
        window.sessionStorage.removeItem(MOCK_LOGGED_OUT_KEY);
      } catch {
        // ignore
      }
      const userId = username === 'demo' ? 2001 : 2002;
      const list = mockProjectsByUser.get(userId) ?? [];
      const active = list[0] ?? null;
      const payload = toGuestPayload({ id: userId, username, is_guest: false }, active);
      opts.saveSession(payload);
      return HttpResponse.json(payload, { status: 200 });
    }),

    http.post('/api/v1/auth/logout', () => {
      try {
        window.sessionStorage.setItem(MOCK_LOGGED_OUT_KEY, '1');
      } catch {
        // ignore
      }
      opts.saveSession(null);
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('/api/v1/projects', () => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      if (session.user.is_guest) {
        const list =
          session.project_id !== null
            ? [{ id: session.project_id, name: '电商订单系统', sandbox_id: session.sandbox_id ?? 'guest' }]
            : [];
        return HttpResponse.json(list, { status: 200 });
      }
      return HttpResponse.json(mockProjectsByUser.get(session.user.id) ?? [], { status: 200 });
    }),

    http.post('/api/v1/projects', async ({ request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
        from_template?: boolean;
      };
      const name = (body.name ?? '').trim();
      if (!name) return err(422, 'validation_error', 'body.name must not be empty');
      const project: ProjectView = {
        id: nextProjectId++,
        name,
        sandbox_id: makeSandbox('prj'),
      };
      const list = mockProjectsByUser.get(session.user.id) ?? [];
      list.push(project);
      mockProjectsByUser.set(session.user.id, list);
      ensureDefaultEnvForProject(project);
      opts.seedCb.seedProject(project.id, name, body.from_template ? 'orders' : 'empty', Boolean(body.from_template));
      const payload = toGuestPayload(session.user, project);
      opts.saveSession(payload);
      return HttpResponse.json(payload, { status: 200 });
    }),

    http.patch('/api/v1/projects/:pid', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json().catch(() => ({}))) as { name?: string };
      const name = (body.name ?? '').trim();
      if (!name) return err(422, 'validation_error', 'body.name must not be empty');
      const list = mockProjectsByUser.get(session.user.id) ?? [];
      const found = list.find((p) => p.id === pid);
      if (!found) return err(403, 'http_403', 'Project access denied');
      found.name = name;
      return HttpResponse.json(found, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/select', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const list = mockProjectsByUser.get(session.user.id) ?? [];
      const found = list.find((p) => p.id === pid);
      if (!found) return err(403, 'http_403', 'Project access denied');
      const payload = toGuestPayload(session.user, found);
      opts.saveSession(payload);
      return HttpResponse.json(payload, { status: 200 });
    }),

    http.get('/api/v1/projects/:pid/environments', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const pid = Number(params.pid);
      const items = Array.from(mockEnvs.values())
        .filter((e) => e.project_id === pid)
        .map(envToView);
      return HttpResponse.json(items, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/environments', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as EnvInput;
      const dup = Array.from(mockEnvs.values()).some(
        (e) => e.project_id === pid && e.name === body.name.trim(),
      );
      if (dup) return err(409, 'http_409', '环境名称已存在，请更换名称');
      if (body.is_default) {
        for (const e of mockEnvs.values()) {
          if (e.project_id === pid) e.is_default = false;
        }
      }
      const id = nextEnvId++;
      const rawSecrets: Record<string, string> = {};
      const vars = (body.variables ?? []).map((v) => {
        if (v.secret) {
          rawSecrets[v.key] = v.value;
          return { ...v, value: '******' };
        }
        return v;
      });
      const stored: StoredEnv = {
        id,
        project_id: pid,
        name: body.name.trim(),
        base_url: body.base_url.trim().replace(/\/$/, ''),
        allowed_hosts: body.allowed_hosts ?? [],
        is_default: Boolean(body.is_default),
        variables: vars,
        rawSecrets,
      };
      mockEnvs.set(id, stored);
      return HttpResponse.json(envToView(stored), { status: 200 });
    }),

    http.patch('/api/v1/environments/:id', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const id = Number(params.id);
      const env = mockEnvs.get(id);
      if (!env || env.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown environment');
      }
      const body = (await request.json()) as EnvPatch;
      const nextUrl = (body.base_url ?? env.base_url).trim().replace(/\/$/, '');
      const nextVars = body.variables ?? env.variables ?? [];
      if (nextUrl !== env.base_url && nextVars.some((v) => v.secret && v.value === '******')) {
        return err(422, 'validation_error', '修改目标地址后必须重新填写所有密钥变量');
      }
      if (env.is_default && body.is_default === false) {
        return err(409, 'http_409', '请先将其他环境设为默认环境');
      }
      if (body.name && body.name.trim() !== env.name) {
        const dup = Array.from(mockEnvs.values()).some(
          (e) => e.project_id === env.project_id && e.id !== id && e.name === body.name!.trim(),
        );
        if (dup) return err(409, 'http_409', '环境名称已存在');
      }
      if (body.is_default) {
        for (const e of mockEnvs.values()) {
          if (e.project_id === env.project_id) e.is_default = false;
        }
        env.is_default = true;
      }
      if (body.name) env.name = body.name.trim();
      env.base_url = nextUrl;
      if (body.allowed_hosts) env.allowed_hosts = body.allowed_hosts;
      if (body.variables) {
        env.variables = body.variables.map((v) => {
          if (v.secret) {
            if (v.value !== '******') env.rawSecrets[v.key] = v.value;
            return { ...v, value: '******' };
          }
          return v;
        });
      }
      return HttpResponse.json(envToView(env), { status: 200 });
    }),

    http.delete('/api/v1/environments/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const id = Number(params.id);
      const env = mockEnvs.get(id);
      if (!env || env.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown environment');
      }
      if (env.is_default) {
        return err(409, 'http_409', '默认环境不可删除，请先切换默认环境');
      }
      mockEnvs.delete(id);
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('/api/v1/projects/:pid/tokens', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const list = Array.from(mockTokens.values())
        .filter((t) => t.project_id === pid)
        .map(({ project_id: _pid, ...rest }) => rest);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/tokens', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as TokenInput;
      if (
        (body.scopes.includes('ci:sync') ||
          body.scopes.includes('ci:generate') ||
          body.scopes.includes('ci:publish') ||
          body.repository_id != null) &&
        (body.scopes.length !== 1 ||
          (body.scopes[0] !== 'ci:sync' &&
            body.scopes[0] !== 'ci:generate' &&
            body.scopes[0] !== 'ci:publish') ||
          !body.repository_id)
      ) {
        return err(
          422,
          'validation_error',
          'ci:sync, ci:generate or ci:publish requires a dedicated repository token',
        );
      }
      const id = nextTokenId++;
      const raw = `aitp_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 14)}`;
      const stored: StoredToken = {
        id,
        project_id: pid,
        repository_id: body.repository_id ?? null,
        name: body.name.trim(),
        prefix: raw.slice(0, 12),
        scopes: body.scopes,
        expires_at: body.expires_in_days
          ? new Date(Date.now() + body.expires_in_days * 86400 * 1000).toISOString()
          : null,
        revoked_at: null,
        last_used_at: null,
      };
      mockTokens.set(id, stored);
      const issued: Issued = { id, token: raw };
      return HttpResponse.json(issued, { status: 200 });
    }),

    http.delete('/api/v1/tokens/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const id = Number(params.id);
      const tok = mockTokens.get(id);
      if (!tok || tok.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown resource');
      }
      tok.revoked_at = new Date().toISOString();
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('/api/v1/projects/:pid/webhook', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const hook = mockHooks.get(pid);
      const info: HookInfo = {
        configured: Boolean(hook?.configured),
        enabled: Boolean(hook?.enabled),
        deliveries: hook?.deliveries ?? [],
      };
      return HttpResponse.json(info, { status: 200 });
    }),

    http.put('/api/v1/projects/:pid/webhook', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as Hook;
      if (!body.url.startsWith('https://') || body.secret.length < 16) {
        return err(422, 'validation_error', 'Webhook URL 必须为公网 HTTPS 且密钥至少 16 位');
      }
      const existing = mockHooks.get(pid);
      const next = {
        configured: true,
        enabled: body.enabled ?? true,
        url: body.url,
        deliveries: existing?.deliveries ?? [],
      };
      mockHooks.set(pid, next);
      return HttpResponse.json({ configured: true, enabled: next.enabled, deliveries: next.deliveries }, { status: 200 });
    }),

    http.delete('/api/v1/projects/:pid/webhook', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      mockHooks.delete(Number(params.pid));
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('/api/v1/projects/:pid/suites', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const pid = Number(params.pid);
      const list = Array.from(mockSuites.values())
        .filter((s) => s.project_id === pid)
        .map(({ project_id: _p, ...rest }) => rest);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.get('/api/v1/projects/:pid/flaky', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const pid = Number(params.pid);
      const list = Array.from(mockFlaky.values())
        .filter((f) => f.project_id === pid)
        .map(({ project_id: _p, ...rest }) => rest);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/flaky/quarantine', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as { test_key: string };
      const item = mockFlaky.get(body.test_key);
      if (!item || item.project_id !== pid) {
        return err(404, 'http_404', 'Unknown test identity');
      }
      item.quarantined = true;
      item.source = 'manual';
      item.consecutive_passes = 0;
      const { project_id: _p, ...view } = item;
      return HttpResponse.json(view, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/flaky/release', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as { test_key: string };
      const item = mockFlaky.get(body.test_key);
      if (!item || item.project_id !== pid) {
        return err(404, 'http_404', 'Unknown test identity');
      }
      item.quarantined = false;
      item.source = null;
      item.consecutive_passes = 0;
      item.sample_size = 0;
      item.flip_rate = 0;
      item.retry_pass_rate = 0;
      item.score = 0;
      const { project_id: _p, ...view } = item;
      return HttpResponse.json(view, { status: 200 });
    }),

    http.get('/api/v1/projects/:pid/repositories', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const list = Array.from(mockRepos.values()).filter((r) => r.project_id === pid);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.post('/api/v1/projects/:pid/repositories', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      const body = (await request.json()) as CreateRepository;
      const dup = Array.from(mockRepos.values()).some(
        (r) => r.project_id === pid && r.github_id === body.github_id,
      );
      if (dup) return err(409, 'http_409', 'Name or resource already in use');
      const id = nextRepoId++;
      const created: RepositoryView = {
        id,
        project_id: pid,
        github_id: body.github_id,
        full_name: body.full_name,
        default_branch: body.default_branch,
        workflow: body.workflow,
        status: 'waiting',
        commit_sha: null,
        synced_at: null,
        workflows: [],
        issues: [],
        roots: (body.roots ?? []).map((r) => ({ ...r, source: 'manual', issues: [] })),
      };
      mockRepos.set(id, created);
      return HttpResponse.json(created, { status: 201 });
    }),

    http.get('/api/v1/repositories/:rid', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const repo = mockRepos.get(Number(params.rid));
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      return HttpResponse.json(repo, { status: 200 });
    }),

    http.patch('/api/v1/repositories/:rid', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const repo = mockRepos.get(Number(params.rid));
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const body = (await request.json()) as PatchRepository;
      if (body.full_name) repo.full_name = body.full_name;
      if (
        (body.default_branch && body.default_branch !== repo.default_branch) ||
        (body.workflow && body.workflow !== repo.workflow)
      ) {
        repo.status = 'waiting';
        repo.commit_sha = null;
        repo.synced_at = null;
      }
      if (body.default_branch) repo.default_branch = body.default_branch;
      if (body.workflow) repo.workflow = body.workflow;
      if (body.roots !== undefined && body.roots !== null) {
        const nextRoots: DetectedRoot[] = body.roots.map((r) => ({
          ...r,
          source: 'manual',
          issues: r.framework === 'unknown' ? ['unsupported_framework'] : [],
        }));
        repo.roots = nextRoots;
        if (nextRoots.some((r) => r.issues && r.issues.length > 0)) {
          repo.status = 'partial';
        }
      }
      return HttpResponse.json(repo, { status: 200 });
    }),

    http.delete('/api/v1/repositories/:rid', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      mockRepos.delete(rid);
      for (const tok of mockTokens.values()) {
        if (tok.repository_id === rid && !tok.revoked_at) {
          tok.revoked_at = new Date().toISOString();
        }
      }
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('/api/v1/repositories/:rid/syncs', ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const url = new URL(request.url);
      const root = url.searchParams.get('root');
      const fw = url.searchParams.get('framework');
      const sha = url.searchParams.get('commit_sha');
      const list = mockSyncs
        .filter((s) => s.repository_id === rid)
        .filter((s) => (!root || s.root === root) && (!fw || s.framework === fw) && (!sha || s.commit_sha === sha))
        .map(({ repository_id: _r, ...rest }) => rest);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.get('/api/v1/repositories/:rid/knowledge', ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const url = new URL(request.url);
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const kind = url.searchParams.get('kind');
      const root = url.searchParams.get('root');
      const fw = url.searchParams.get('framework');
      const sha = url.searchParams.get('commit_sha');
      const symbols = mockSymbols
        .filter((s) => s.repository_id === rid && (sha ? s.commit_sha === sha : s.status === 'published'))
        .filter((s) => (!root || s.root === root) && (!fw || s.framework === fw) && (!kind || s.kind === kind))
        .filter((s) => !q || `${s.name} ${s.signature} ${s.path}`.toLowerCase().includes(q))
        .map(({ repository_id: _r, status: _st, ...rest }) => rest);
      const notes = mockNotes
        .filter((n) => n.repository_id === rid)
        .map(({ repository_id: _r, ...rest }) => rest);
      return HttpResponse.json({ symbols, notes, documents: [] }, { status: 200 });
    }),

    http.get('/api/v1/repositories/:rid/tests', ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const url = new URL(request.url);
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const sha = url.searchParams.get('commit_sha');
      const tests = mockSymbols
        .filter((s) => s.repository_id === rid && s.kind === 'test' && (sha ? s.commit_sha === sha : s.status === 'published'))
        .filter((s) => !q || `${s.name} ${s.path} ${s.test_id ?? ''}`.toLowerCase().includes(q))
        .map(({ repository_id: _r, status: _st, ...rest }) => rest);
      return HttpResponse.json(tests, { status: 200 });
    }),

    http.get('/api/v1/repositories/:rid/symbols/:sid', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const sid = String(params.sid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const sym = mockSymbols.find((s) => s.repository_id === rid && s.sid === sid);
      if (!sym) return err(404, 'http_404', 'Unknown symbol');
      const notes = mockNotes
        .filter((n) => n.repository_id === rid && n.sid === sid)
        .map(({ repository_id: _r, ...rest }) => rest);
      const { repository_id: _r, status: _st, ...rest } = sym;
      const publications: Publication[] = [];
      if (sym.test_id && sym.pr_number === 0) {
        for (const gen of mockGenerations.values()) {
          const pub = gen.detail.publication;
          if (pub && pub.repository_id === rid && pub.test_id === sym.test_id) {
            publications.push(pub);
          }
        }
      }
      return HttpResponse.json({ symbol: rest, notes, publications }, { status: 200 });
    }),

    http.post('/api/v1/repositories/:rid/knowledge/notes', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const body = (await request.json()) as NoteInput;
      if (/password|secret|bearer|token|api[_-]?key|-----BEGIN/i.test(body.content)) {
        return err(422, 'validation_error', 'Remove sensitive material');
      }
      const note = {
        id: nextNoteId++,
        repository_id: rid,
        sid: body.sid,
        content: body.content,
        author_id: session.user.id,
        created_at: new Date().toISOString(),
        source: 'human' as const,
      };
      mockNotes.push(note);
      const { repository_id: _r, ...view } = note;
      return HttpResponse.json(view, { status: 201 });
    }),

    http.get('/api/v1/repositories/:rid/build-config', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      return HttpResponse.json({ jobs: mockBuildConfigs.get(rid) ?? [] }, { status: 200 });
    }),

    http.put('/api/v1/repositories/:rid/build-config', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const body = (await request.json()) as BuildConfig;
      const knownRoots = new Set((repo.roots ?? []).map((r) => r.root));
      const seenKeys = new Set<string>();
      for (const job of body.jobs ?? []) {
        if (!knownRoots.has(job.root)) {
          return err(422, 'validation_error', 'Unknown test root');
        }
        const sortedMatrix = Object.keys(job.matrix ?? {})
          .sort()
          .reduce<Record<string, string>>((acc, k) => {
            acc[k] = job.matrix![k];
            return acc;
          }, {});
        const key = JSON.stringify([job.job, sortedMatrix, job.shard ?? 1]);
        if (seenKeys.has(key)) {
          return err(422, 'validation_error', 'Only one primary report per job, matrix and shard');
        }
        seenKeys.add(key);
      }
      mockBuildConfigs.set(rid, body.jobs ?? []);
      return HttpResponse.json({ jobs: body.jobs ?? [] }, { status: 200 });
    }),

    http.get('/api/v1/projects/:pid/build-groups', ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const pid = Number(params.pid);
      if (pid !== session.project_id) {
        return err(403, 'http_403', 'Project access denied');
      }
      const url = new URL(request.url);
      const ridParam = url.searchParams.get('repository_id');
      const branch = url.searchParams.get('branch');
      const sha = url.searchParams.get('commit_sha');
      const offset = Number(url.searchParams.get('offset') ?? '0') || 0;
      const limit = Number(url.searchParams.get('limit') ?? '20') || 20;
      const list = Array.from(mockBuildGroups.values())
        .filter((g) => g.project_id === pid)
        .filter((g) => !ridParam || g.repository_id === Number(ridParam))
        .filter((g) => !branch || g.branch === branch)
        .filter((g) => !sha || g.commit_sha.startsWith(sha))
        .sort((a, b) => b.id - a.id)
        .slice(offset, offset + limit);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.get('/api/v1/build-groups/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const group = mockBuildGroups.get(Number(params.id));
      if (!group || group.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown build group');
      }
      return HttpResponse.json(group, { status: 200 });
    }),

    http.get('/api/v1/runs/:id/artifacts/:artifactId', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const artifactId = String(params.artifactId);
      if (artifactId === 'expired') {
        return err(410, 'http_410', 'Attachment expired');
      }
      if (artifactId.startsWith('mock-md-') || artifactId.endsWith('.md')) {
        return new HttpResponse('# Mock Allure Evidence\n\nSanitized teardown log sample.\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Cache-Control': 'private, no-store',
          },
        });
      }
      return err(404, 'http_404', 'Unknown attachment');
    }),

    http.post('/api/v1/repositories/:rid/scenarios', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const body = (await request.json()) as ScenarioCreate;
      const reqInput: ScenarioInput = {
        root: body.root,
        framework: body.framework,
        commit_sha: body.commit_sha,
        target_path: body.target_path,
        kind: body.kind,
        requirement: body.requirement,
        approved_refs: body.approved_refs ?? [],
      };

      const repoSymbols = mockSymbols.filter(
        (s) =>
          s.repository_id === rid &&
          s.status === 'published' &&
          s.root === reqInput.root &&
          s.framework === reqInput.framework,
      );
      const helperSymbols = repoSymbols.filter((s) => s.kind !== 'test');
      const testSymbols = repoSymbols.filter((s) => s.kind === 'test');
      const repoNotes = mockNotes.filter((n) => n.repository_id === rid);

      const refs: ScenarioAssessment['references'] = [
        { ref: 'request', text: reqInput.requirement, origin: reqInput.kind, sid: null, source_url: null },
        ...repoNotes.slice(0, 5).map((n) => ({
          ref: `note:${n.id}`,
          text: n.content,
          origin: 'human',
          sid: n.sid,
          source_url: repoSymbols.find((s) => s.sid === n.sid)?.source_url ?? null,
        })),
      ];

      const symbols: ScenarioAssessment['symbols'] = helperSymbols.map((s) => ({
        sid: s.sid,
        name: s.name,
        kind: s.kind,
        path: s.path,
        signature: s.signature,
        scope: s.scope,
        source_url: s.source_url,
        dependency_ids: s.dependency_ids ?? [],
        cleanup: s.cleanup ?? [],
        cleanup_status: s.cleanup_status ?? 'unknown',
      }));

      const matches: ScenarioAssessment['matches'] = testSymbols.slice(0, 5).map((t, idx) => ({
        sid: t.sid,
        name: t.name,
        source_url: t.source_url,
        matched:
          idx === 0 && /等价|重复|已覆盖|未登录/.test(reqInput.requirement)
            ? ['operation', 'condition', 'partition', 'expectations']
            : idx === 0 && /部分|边界/.test(reqInput.requirement)
              ? ['operation', 'condition']
              : [],
        note_id: repoNotes.find((n) => n.sid === t.sid)?.id ?? null,
      }));

      const evaluateMock = (
        design: ScenarioDesign | null,
        modelStatus: ScenarioAssessment['model_status'],
      ): ScenarioAssessment => {
        const blockers: string[] = [];
        if (!design) {
          blockers.push('missing_design');
        } else {
          if (design.symbol_ids.length === 0) blockers.push('missing_symbols');
          for (const sid of design.symbol_ids) {
            if (!symbols.some((s) => s.sid === sid)) blockers.push(`invalid_symbol:${sid}`);
          }
          if (/未知|待定|unknown|待补充/i.test(design.cleanup)) {
            blockers.push('missing_cleanup');
          }
          if (design.gaps.length > 0) blockers.push('open_gaps');
          if (design.expectations.length === 0) blockers.push('missing_expectation');
          for (const exp of design.expectations) {
            const ref = refs.find((r) => r.ref === exp.source);
            if (!ref || !ref.text.includes(exp.expected)) {
              blockers.push(`invalid_source:${exp.source}`);
            }
          }
          const codes = new Set(
            [reqInput.requirement, ...design.expectations.map((e) => e.expected)].flatMap((t) =>
              Array.from(t.matchAll(/\b([1-5]\d\d)\b/g)).map((m) => m[1]),
            ),
          );
          if (codes.size > 1) blockers.push('conflicting_requirements');
        }

        const topMatched = matches[0]?.matched.length ?? 0;
        let coverage: ScenarioAssessment['coverage'] = 'candidate';
        let reason = '未发现同条件的完整覆盖，仅为候选，需人工复核';
        if (
          !design ||
          blockers.some((b) =>
            /^(invalid_source|missing_expectation|conflicting_requirements|missing_design)/.test(b),
          )
        ) {
          coverage = 'insufficient';
          reason = '需求、引用或设计不完整，需人工核实';
        } else if (topMatched === 4) {
          coverage = 'equivalent';
          reason = '同一用例备注的操作、条件、输入分区和预期全部一致';
          blockers.push('already_covered');
        } else if (topMatched >= 2) {
          coverage = 'partial';
          reason = `同一用例有 ${topMatched}/4 项一致，需复核差异及用例身份`;
        } else if (blockers.length > 0) {
          coverage = 'insufficient';
          reason = '缺少可核实的覆盖或依赖证据';
        }

        return {
          design,
          coverage,
          confidence_reason: reason,
          matches,
          references: refs,
          symbols,
          blockers: Array.from(new Set(blockers)),
          knowledge_digest: `mock-digest-${rid}-${reqInput.commit_sha.slice(0, 8)}`,
          duplicate_sid: null,
          model_status: modelStatus,
          ai: null,
        };
      };

      const id = nextScenarioId++;
      const evidence = body.design
        ? evaluateMock(body.design, 'manual')
        : evaluateMock(null, 'unavailable');

      const revision: ScenarioRevision = {
        version: 1,
        author_id: session.user.id,
        created_at: new Date().toISOString(),
        action: 'create',
        status: evidence.blockers.length > 0 ? 'draft' : 'pending',
        evidence,
      };
      const detail: ScenarioDetail = {
        id,
        repository_id: rid,
        snapshot_id: 1,
        request: reqInput,
        stale: false,
        current: revision,
        history: [],
      };
      mockScenarios.set(id, { project_id: session.project_id, detail });
      return HttpResponse.json(detail, { status: 201 });
    }),

    http.get('/api/v1/scenarios/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const record = mockScenarios.get(Number(params.id));
      if (!record || record.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown scenario');
      }
      return HttpResponse.json(record.detail, { status: 200 });
    }),

    http.post('/api/v1/scenarios/:id/review', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const id = Number(params.id);
      const record = mockScenarios.get(id);
      if (!record || record.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown scenario');
      }
      const body = (await request.json()) as ScenarioReview;
      const prev = record.detail;
      if (prev.current.version !== body.version) {
        return err(409, 'http_409', 'Review version changed');
      }
      if (prev.stale) {
        return err(409, 'http_409', 'Stale knowledge snapshot');
      }
      if ((body.action === 'edit') !== Boolean(body.design)) {
        return err(422, 'validation_error', 'Edit requires design');
      }
      if ((body.action === 'duplicate') !== Boolean(body.duplicate_sid)) {
        return err(422, 'validation_error', 'Duplicate requires duplicate_sid');
      }

      const nextEvidence: ScenarioAssessment = { ...prev.current.evidence };
      let nextStatus: ScenarioRevision['status'] = 'pending';

      if (body.action === 'edit' && body.design) {
        const d = body.design;
        const blockers: string[] = [];
        if (d.symbol_ids.length === 0) blockers.push('missing_symbols');
        if (/未知|待定|unknown|待补充/i.test(d.cleanup)) blockers.push('missing_cleanup');
        if (d.gaps.length > 0) blockers.push('open_gaps');
        if (d.expectations.length === 0) blockers.push('missing_expectation');
        for (const exp of d.expectations) {
          const ref = prev.current.evidence.references.find((r) => r.ref === exp.source);
          if (!ref || !ref.text.includes(exp.expected)) {
            blockers.push(`invalid_source:${exp.source}`);
          }
        }
        nextEvidence.design = d;
        nextEvidence.native = null;
        nextEvidence.blockers = Array.from(new Set(blockers));
        nextEvidence.model_status = 'manual';
        nextEvidence.coverage = blockers.length > 0 ? 'insufficient' : 'candidate';
        nextEvidence.confidence_reason =
          blockers.length > 0
            ? '存在未解决阻塞项，请补全后再审核'
            : '已完成手工修订并通过基础校验，等待确认';
        nextStatus = blockers.length > 0 ? 'draft' : 'pending';
      } else if (body.action === 'confirm') {
        if (prev.current.status !== 'pending' || prev.current.evidence.blockers.length > 0) {
          return err(409, 'http_409', 'Unresolved evidence');
        }
        if (body.native) {
          const design = prev.current.evidence.design;
          if ('framework' in body.native && body.native.framework === 'playwright') {
            if (
              prev.request.framework !== 'playwright' ||
              !design ||
              design.expectations.map((e) => e.expected).join(',') !== String(body.native.expected)
            ) {
              return err(409, 'http_409', 'Missing or ambiguous Playwright binding');
            }
            const hashes: Record<string, string> = {};
            for (const sid of [
              body.native.entry,
              body.native.fixture,
              body.native.page,
              ...(body.native.field ? [body.native.field] : []),
              ...(body.native.component ? [body.native.component] : []),
              body.native.method,
              ...(body.native.data_fixture ? [body.native.data_fixture] : []),
              ...(body.native.track ? [body.native.track] : []),
              body.native.regression,
            ]) {
              hashes[sid] = 'a'.repeat(64);
            }
            nextEvidence.native = { intent: body.native, hashes };
          } else if ('expected_status' in body.native) {
            if (
              prev.request.framework !== 'pytest' ||
              !design ||
              design.expectations.map((e) => e.expected).join(',') !== String(body.native.expected_status)
            ) {
              return err(409, 'http_409', 'Native intent does not match reviewed design');
            }
            const hashes: Record<string, string> = {};
            for (const sid of [
              body.native.fixture,
              body.native.client,
              body.native.method,
              body.native.regression,
              ...(body.native.assertion ? [body.native.assertion] : []),
            ]) {
              hashes[sid] = 'a'.repeat(64);
            }
            nextEvidence.native = { intent: body.native, hashes };
          } else {
            return err(409, 'http_409', 'Native intent does not match reviewed design');
          }
        }
        nextStatus = 'confirmed';
      } else if (body.action === 'reject') {
        nextStatus = 'rejected';
      } else if (body.action === 'duplicate') {
        nextEvidence.duplicate_sid = body.duplicate_sid ?? null;
        nextStatus = 'duplicate';
      }

      const nextRev: ScenarioRevision = {
        version: prev.current.version + 1,
        author_id: session.user.id,
        created_at: new Date().toISOString(),
        action: body.action,
        status: nextStatus,
        evidence: nextEvidence,
      };
      const updated: ScenarioDetail = {
        ...prev,
        current: nextRev,
        history: [...prev.history, prev.current],
      };
      mockScenarios.set(id, { project_id: session.project_id, detail: updated });
      return HttpResponse.json(updated, { status: 200 });
    }),

    http.get('/api/v1/scenarios/:id/generations', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const scenarioId = Number(params.id);
      const record = mockScenarios.get(scenarioId);
      if (!record || record.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown scenario');
      }
      const sc = record.detail;
      const issues: string[] = [];
      if (!sc.current.evidence.native) issues.push('native_generation_not_authorized');
      if (sc.current.status !== 'confirmed' || sc.current.evidence.blockers.length > 0) {
        issues.push('approval_required');
      }
      if (sc.request.framework !== 'pytest' && sc.request.framework !== 'playwright') {
        issues.push('unsupported_framework');
      }
      if (sc.stale) issues.push('stale');
      let existingGenId: number | null = null;
      for (const g of mockGenerations.values()) {
        if (g.scenario_id === scenarioId && g.version === sc.current.version) {
          existingGenId = g.detail.id;
          break;
        }
      }
      const payload: GenerationAvailability = {
        enabled: issues.length === 0,
        reasons: issues,
        generation_id: existingGenId,
      };
      return HttpResponse.json(payload, { status: 200 });
    }),

    http.post('/api/v1/scenarios/:id/generations', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const scenarioId = Number(params.id);
      const record = mockScenarios.get(scenarioId);
      if (!record || record.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown scenario');
      }
      const body = (await request.json()) as GenerationStart;
      const sc = record.detail;
      if (sc.current.version !== body.version) {
        return err(409, 'http_409', 'Approval changed');
      }
      const issues: string[] = [];
      if (!sc.current.evidence.native) issues.push('native_generation_not_authorized');
      if (sc.current.status !== 'confirmed' || sc.current.evidence.blockers.length > 0) {
        issues.push('approval_required');
      }
      if (sc.request.framework !== 'pytest' && sc.request.framework !== 'playwright') {
        issues.push('unsupported_framework');
      }
      if (sc.stale) issues.push('stale');
      if (issues.length > 0) {
        return err(
          issues.includes('native_generation_not_authorized') ? 403 : 409,
          'http_error',
          issues.join(', '),
        );
      }
      for (const g of mockGenerations.values()) {
        if (g.scenario_id === scenarioId && g.version === sc.current.version) {
          return HttpResponse.json(g.detail, { status: 200 });
        }
      }
      const gid = nextGenerationId++;
      const attempt: GenerationAttempt = {
        number: 1,
        status: 'waiting',
        created_at: new Date().toISOString(),
        expires_at: null,
        report_url: null,
        evidence: null,
      };
      const detail: GenerationDetail = {
        id: gid,
        scenario_id: scenarioId,
        repository_id: sc.repository_id,
        snapshot_id: sc.snapshot_id,
        request: sc.request,
        approval: sc.current,
        expected_collection: 1,
        attempts: [attempt],
        stale: false,
        retryable: false,
        publish_blockers: ['verification_required'],
        publication: null,
      };
      mockGenerations.set(gid, {
        project_id: session.project_id,
        scenario_id: scenarioId,
        version: sc.current.version,
        detail,
      });
      return HttpResponse.json(detail, { status: 200 });
    }),

    http.get('/api/v1/generations/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const gid = Number(params.id);
      const gen = mockGenerations.get(gid);
      if (!gen || gen.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown generation');
      }
      const sc = mockScenarios.get(gen.scenario_id)?.detail;
      const isStale = Boolean(!sc || sc.stale || sc.current.version !== gen.version);
      const last = gen.detail.attempts[gen.detail.attempts.length - 1];
      const publishBlockers: string[] = [];
      if (isStale) publishBlockers.push('stale');
      if (gen.detail.publication) publishBlockers.push('already_requested');
      if (!last || last.status !== 'verified' || !last.evidence) {
        publishBlockers.push('verification_required');
      }
      const detail: GenerationDetail = {
        ...gen.detail,
        stale: isStale,
        publish_blockers: publishBlockers,
        retryable: !isStale && Boolean(last && (last.status === 'expired' || last.status === 'failed')),
      };
      return HttpResponse.json(detail, { status: 200 });
    }),

    http.post('/api/v1/generations/:id/publish', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const gid = Number(params.id);
      const gen = mockGenerations.get(gid);
      if (!gen || gen.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown generation');
      }
      const sc = mockScenarios.get(gen.scenario_id)?.detail;
      const repo = mockRepos.get(gen.detail.repository_id);
      if (!repo) return err(404, 'http_404', 'Unknown repository');
      const isStale = Boolean(!sc || sc.stale || sc.current.version !== gen.version);
      const last = gen.detail.attempts[gen.detail.attempts.length - 1];

      if (!gen.detail.publication) {
        const blockers: string[] = [];
        if (isStale) blockers.push('stale');
        if (
          !last ||
          last.status !== 'verified' ||
          !last.evidence ||
          !last.evidence.candidate_sha256 ||
          !last.evidence.artifact_sha256
        ) {
          blockers.push('verification_required');
        }
        if (blockers.length > 0) {
          return err(409, 'http_409', blockers.join(', '));
        }
        const sha = last!.evidence!.candidate_sha256!;
        const artifactSha = last!.evidence!.artifact_sha256!;
        const pub: Publication = {
          project_id: session.project_id,
          repository_id: repo.id,
          github_id: repo.github_id,
          repo: repo.full_name,
          workflow: repo.workflow,
          branch: repo.default_branch,
          generation_id: gid,
          scenario_id: gen.scenario_id,
          version: gen.version,
          attempt: last!.number,
          baseline: gen.detail.request.commit_sha,
          candidate_sha256: sha,
          artifact_sha256: artifactSha,
          approval_digest: 'a'.repeat(64),
          evidence_digest: 'b'.repeat(64),
          head_branch: `aitp/${repo.id}-${gid}-${sha.slice(0, 20)}`,
          root: gen.detail.request.root,
          workdir: gen.detail.request.root,
          path: gen.detail.request.target_path,
          name:
            gen.detail.request.framework === 'pytest'
              ? 'test_reviewed_status'
              : `aitp scenario ${gen.scenario_id} version ${gen.version}`,
          status: 'requested',
          pr_url: null,
          merge_sha: null,
          sid: null,
          test_id: null,
          source_url: null,
          events: [],
          regressions: [],
        };
        gen.detail = {
          ...gen.detail,
          stale: false,
          publication: pub,
          publish_blockers: ['already_requested'],
        };
      }
      return HttpResponse.json(gen.detail, { status: 200 });
    }),

    http.post('/api/v1/generations/:id/retry', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const gid = Number(params.id);
      const gen = mockGenerations.get(gid);
      if (!gen || gen.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown generation');
      }
      const sc = mockScenarios.get(gen.scenario_id)?.detail;
      if (!sc || sc.stale || sc.current.version !== gen.version) {
        return err(409, 'http_409', 'stale');
      }
      const body = (await request.json()) as GenerationRetry;
      const attempts = [...gen.detail.attempts];
      const target = attempts[body.attempt - 1];
      if (body.attempt > attempts.length || !target || (target.status !== 'expired' && target.status !== 'failed')) {
        return err(409, 'http_409', 'Attempt cannot be retried');
      }
      if (body.attempt === attempts.length) {
        attempts.push({
          number: attempts.length + 1,
          status: 'waiting',
          created_at: new Date().toISOString(),
          expires_at: null,
          report_url: null,
          evidence: null,
        });
      }
      const updated: GenerationDetail = {
        ...gen.detail,
        attempts,
        stale: false,
        retryable: false,
      };
      gen.detail = updated;
      return HttpResponse.json(updated, { status: 200 });
    }),

    // V4-8: Git change impact & trusted CI regression tasks
    http.get('/api/v1/repositories/:rid/impact', ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const url = new URL(request.url);
      const root = url.searchParams.get('root') || '';
      const commitSha = url.searchParams.get('commit_sha') || '';
      const baseline = url.searchParams.get('baseline');
      const rootCfg = repo.roots.find((r) => r.root === root);
      if (!rootCfg) {
        return err(404, 'http_404', 'Unknown root');
      }
      const hasSnap = mockSyncs.some(
        (s) =>
          s.repository_id === rid &&
          s.root === root &&
          s.commit_sha === commitSha &&
          (s.status === 'published' || s.status === 'archived'),
      );
      if (!hasSnap) {
        return err(409, 'http_409', 'Sync target first');
      }
      const archived = mockSyncs.find(
        (s) =>
          s.repository_id === rid &&
          s.root === root &&
          s.status === 'archived' &&
          s.commit_sha !== commitSha,
      );
      const effectiveBaseline = baseline || archived?.commit_sha || null;
      const tests = mockSymbols
        .filter(
          (sym) =>
            sym.repository_id === rid &&
            sym.root === root &&
            sym.commit_sha === commitSha &&
            sym.kind === 'test' &&
            Boolean(sym.test_id),
        )
        .map((sym) => {
          const inst = sym.instances && sym.instances.length > 0 ? sym.instances : [sym.test_id!];
          return {
            test_id: sym.test_id!,
            sid: sym.sid,
            path: sym.path,
            name: sym.name,
            line: sym.line,
            instances: inst,
            reasons: [] as string[],
          };
        });

      const missingBaseline = !effectiveBaseline || (baseline !== null && archived?.commit_sha !== baseline);
      const reasons: string[] = [];
      if (missingBaseline) reasons.push('missing_baseline');
      if (rootCfg.framework === 'playwright' && !missingBaseline) {
        const changedPath = `${root}/src/pages/OrderPage.ts`;
        const selected = tests.slice(0, Math.min(2, tests.length)).map((t) => ({
          ...t,
          reasons: [`dependency:OrderPage.buy → git:${changedPath}`],
        }));
        const impact: Impact = {
          root,
          framework: rootCfg.framework,
          baseline: effectiveBaseline,
          commit_sha: commitSha,
          full: false,
          reasons: [],
          changes: [changedPath],
          candidates: [],
          tests: selected,
        };
        return HttpResponse.json(impact, { status: 200 });
      }
      const fallbackPath = `${root}/clients/helper.py`;
      if (tests.length === 0) reasons.push('unmapped_change');
      const impact: Impact = {
        root,
        framework: rootCfg.framework,
        baseline: effectiveBaseline,
        commit_sha: commitSha,
        full: reasons.length > 0,
        reasons,
        changes: [fallbackPath],
        candidates: reasons.includes('unmapped_change') ? [fallbackPath] : [],
        tests: tests.map((t, idx) => ({
          ...t,
          reasons: [
            ...(idx === 0 ? [`git:${fallbackPath}`] : []),
            ...reasons,
          ],
        })),
      };
      return HttpResponse.json(impact, { status: 200 });
    }),

    http.get('/api/v1/repositories/:rid/regressions', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const list = Array.from(mockRegressionTasks.values())
        .filter((x) => x.project_id === session.project_id && x.repository_id === rid)
        .sort((a, b) => b.task.id - a.task.id)
        .map((x) => x.task);
      return HttpResponse.json(list, { status: 200 });
    }),

    http.get('/api/v1/repositories/:rid/regressions/:id', ({ params }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const taskId = Number(params.id);
      const entry = mockRegressionTasks.get(taskId);
      if (!entry || entry.project_id !== session.project_id || entry.repository_id !== rid) {
        return err(404, 'http_404', 'Unknown regression');
      }
      return HttpResponse.json(entry.task, { status: 200 });
    }),

    http.post('/api/v1/repositories/:rid/regressions', async ({ params, request }) => {
      const { session, error } = requireAuth();
      if (error || !session) return error;
      const denied = requireStandard(session);
      if (denied) return denied;
      const rid = Number(params.rid);
      const repo = mockRepos.get(rid);
      if (!repo || repo.project_id !== session.project_id) {
        return err(404, 'http_404', 'Unknown repository');
      }
      const body = (await request.json()) as GitSelectionInput;
      const rootCfg = repo.roots.find((r) => r.root === body.root);
      if (!rootCfg) {
        return err(404, 'http_404', 'Unknown root');
      }
      const allTests = mockSymbols.filter(
        (sym) =>
          sym.repository_id === rid &&
          sym.root === body.root &&
          sym.commit_sha === body.commit_sha &&
          sym.kind === 'test' &&
          Boolean(sym.test_id),
      );
      const validIds = new Set(allTests.map((t) => t.test_id!));
      const extra = body.extra ?? [];
      if (extra.some((tid) => !validIds.has(tid))) {
        return err(422, 'http_422', 'Unknown Git identity');
      }
      const selectedTests = allTests
        .filter((t, idx) => idx === 0 || extra.includes(t.test_id!))
        .map((t) => {
          const inst = t.instances && t.instances.length > 0 ? t.instances : [t.test_id!];
          return {
            test_id: t.test_id!,
            sid: t.sid,
            path: t.path,
            name: t.name,
            line: t.line,
            instances: inst,
            reasons: extra.includes(t.test_id!) ? ['manual'] : [`git:${t.path}`],
          };
        });
      if (selectedTests.length === 0) {
        return err(409, 'http_409', 'Empty selection');
      }
      const id = nextRegressionTaskId++;
      const task: GitTask = {
        id,
        status: 'waiting',
        group_id: null,
        expires_at: null,
        selection: {
          root: body.root,
          framework: rootCfg.framework,
          baseline: body.baseline ?? null,
          commit_sha: body.commit_sha,
          full: false,
          reasons: [],
          changes: [`${body.root}/src/pages/OrderPage.ts`],
          candidates: [],
          tests: selectedTests,
        },
      };
      mockRegressionTasks.set(id, {
        project_id: session.project_id,
        repository_id: rid,
        task,
      });
      return HttpResponse.json(task, { status: 201 });
    }),
  ];
}
