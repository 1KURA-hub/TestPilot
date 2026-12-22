import type { Page } from '@playwright/test';
import type { components } from '../../src/api/schema';
import { apiError, json, repository, setupMocks, SYNCS, type Repo, type Sync } from './knowledgeMocks';

/** UX-6 项目设置用例的模拟接口 */

type Schemas = components['schemas'];
export type Env = Schemas['EnvView'];
export type Token = Schemas['TokenView'];
type Job = Schemas['ExpectedJob'];

export const ENVS: Env[] = [
  {
    id: 3,
    name: '预发布环境',
    base_url: 'https://staging.example.com',
    allowed_hosts: ['staging.example.com'],
    is_default: true,
    variables: [{ key: 'API_KEY', value: '******', secret: true }],
  },
  {
    id: 4,
    name: '开发环境',
    base_url: 'https://dev.example.com',
    allowed_hosts: ['dev.example.com'],
    is_default: false,
    variables: [],
  },
];

export const TOKENS: Token[] = [
  {
    id: 5,
    name: '流水线上报',
    prefix: 'aitp_report1',
    scopes: ['ci:report', 'ci:repair'],
    repository_id: null,
    expires_at: null,
    last_used_at: null,
    revoked_at: null,
  },
  {
    id: 6,
    name: '旧的同步凭证',
    prefix: 'aitp_sync001',
    scopes: ['ci:sync'],
    repository_id: 101,
    expires_at: '2027-03-20T08:00:00Z',
    last_used_at: '2026-12-20T08:00:00Z',
    revoked_at: '2026-12-21T08:00:00Z',
  },
];

const FLAKY: Schemas['Item'][] = [
  {
    test_key: 'ext:checkout-coupon',
    title: '优惠券叠加',
    sample_size: 12,
    flip_rate: 0.33,
    retry_pass_rate: 0.75,
    score: 0.58,
    quarantined: true,
    source: 'auto',
    consecutive_passes: 4,
    recent: [{ status: 'passed', retry_count: 1, created_at: '2026-12-20T08:00:00Z' }],
  },
  {
    test_key: 'ext:order-export',
    title: '订单导出',
    sample_size: 8,
    flip_rate: 0,
    retry_pass_rate: 0.7,
    score: 0.42,
    quarantined: false,
    source: null,
    consecutive_passes: 0,
    recent: [],
  },
];

export interface SettingsData {
  repos: Repo[];
  envs: Env[];
  tokens: Token[];
  hook: Schemas['HookInfo'];
  jobs: Job[];
  /** 为 null 时返回网关错误页 */
  health: Schemas['Health'] | null;
  stats: Schemas['Stats'];
  syncs: Sync[];
  flaky: Schemas['Item'][];
  /** 覆盖登录用户的账号信息 */
  me: Partial<Schemas['Me']>;
}

export interface Write {
  method: string;
  path: string;
  body: unknown;
}

export interface SettingsOptions extends Partial<SettingsData> {
  session?: 'user' | 'readonly';
  /** 返回状态码和后端原文时，这次修改失败 */
  reject?: (write: Write) => [number, string] | undefined;
  /** 返回 true 时，这次读取返回 500 */
  failGet?: (path: string) => boolean;
}

export const ISSUED_TOKEN = 'aitp_plaintext_only_once';

export async function setupSettings(page: Page, options: SettingsOptions = {}) {
  const { session, reject, failGet, ...over } = options;
  const data: SettingsData = {
    repos: [repository()],
    envs: ENVS,
    tokens: TOKENS,
    hook: { configured: false, enabled: false, deliveries: [] },
    jobs: [],
    health: { db: 'ok', redis: 'ok', worker: 'ok', target: 'ok' },
    stats: { queue_length: 2, ui_in_use: 1, ui_concurrency: 4, tokens_today: 12345, online_guests: 0 },
    syncs: SYNCS,
    flaky: FLAKY,
    me: {},
    ...over,
  };
  const writes: Write[] = [];
  const state = await setupMocks(page, {
    session,
    repos: data.repos,
    override: async (route, path, method) => {
      const reply = async (body: unknown, status = 200) => {
        await json(route, body, status);
        return true;
      };
      if (method === 'GET' && failGet?.(path)) {
        await apiError(route, 500, 'Internal server error');
        return true;
      }
      if (path === '/api/v1/me' && state.session === 'user') {
        return reply({
          user: { id: 1, username: 'tester', is_guest: false },
          readonly: false,
          project_id: state.projectId,
          sandbox_id: 'devflow-a001',
          expires_at: null,
          settings: null,
          quota: { ai_remaining: 20, runs_remaining: 5 },
          llm_mode: 'live',
          ...data.me,
        } satisfies Schemas['Me']);
      }
      if (path === '/api/v1/system/health') {
        if (!data.health) {
          await route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' });
          return true;
        }
        return reply(data.health, Object.values(data.health).includes('error') ? 503 : 200);
      }
      if (path === '/api/v1/system/stats') return reply(data.stats);

      const managed = /\/projects\/1\/(environments|tokens|webhook)$/.exec(path)?.[1];
      if (managed && state.session === 'readonly') {
        await apiError(route, 401, 'Login required');
        return true;
      }
      if (method === 'GET') {
        if (managed === 'environments') return reply(data.envs);
        if (managed === 'tokens') return reply(data.tokens);
        if (managed === 'webhook') return reply(data.hook);
        if (/\/projects\/1\/flaky$/.test(path)) return reply(data.flaky);
        if (/\/repositories\/\d+\/syncs$/.test(path)) return reply(data.syncs);
        if (/\/repositories\/\d+\/build-config$/.test(path)) return reply({ jobs: data.jobs });
        const detail = /\/repositories\/(\d+)$/.exec(path);
        if (detail) return reply(data.repos.find((item) => item.id === Number(detail[1])));
        return false;
      }
      if (path.includes('/auth/')) return false;

      const write = { method, path, body: route.request().postDataJSON() as unknown };
      const failure = reject?.(write);
      if (failure) {
        await apiError(route, ...failure);
        return true;
      }
      writes.push(write);
      if (method === 'DELETE') {
        // 只有地址正确时才真正删除，请求发错地址时页面仍会显示原来的配置
        if (managed === 'webhook') data.hook = { configured: false, enabled: false, deliveries: [] };
        await route.fulfill({ status: 204 });
        return true;
      }
      if (managed === 'tokens') return reply({ id: 9, token: ISSUED_TOKEN });
      if (managed === 'webhook') {
        const { enabled } = write.body as Schemas['Hook'];
        data.hook = { ...data.hook, configured: true, enabled };
        return reply(data.hook);
      }
      if (/\/projects\/1\/repositories$/.test(path)) {
        const repo = repository({
          ...(write.body as Partial<Repo>),
          id: 102,
          status: 'waiting',
          commit_sha: null,
          synced_at: null,
          roots: [],
        });
        data.repos.push(repo);
        return reply(repo, 201);
      }
      if (/\/repositories\/\d+$/.test(path)) return reply(data.repos[0]);
      return reply(write.body);
    },
  });
  return { state, data, writes };
}
