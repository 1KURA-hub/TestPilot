import createClient, { type Middleware } from 'openapi-fetch';
import { notifyApiError, notifyRateLimit } from './notifier';
import { translateApiError } from './requestErrors';
import type { components, paths } from './schema';

export type ApiPaths = paths;
export type ApiSchemas = components['schemas'];
export type ErrorResponse = ApiSchemas['ErrorResponse'];
export type ErrorDetail = ApiSchemas['ErrorDetail'];

export interface ApiClientOptions {
  baseUrl?: string;
  silentStatuses?: number[];
  /** 网络断开时不弹全局提示。用于自动刷新：页面内已有说明，不能每次刷新都弹 */
  silentNetwork?: boolean;
  credentials?: RequestCredentials;
}

export function isErrorResponse(payload: unknown): payload is ErrorResponse {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
    return false;
  }
  const error = (payload as { error: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const detail = error as Record<string, unknown>;
  return (
    typeof detail.code === 'string' &&
    typeof detail.message === 'string' &&
    typeof detail.request_id === 'string'
  );
}

function parseRetryAfterSeconds(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return null;
}

function parseRemaining(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : null;
}

export function createErrorHandlingMiddleware(
  options: Pick<ApiClientOptions, 'silentStatuses' | 'silentNetwork'> = {},
): Middleware {
  const silentStatuses = new Set(options.silentStatuses ?? []);

  return {
    async onResponse({ request, response }) {
      if (response.ok || silentStatuses.has(response.status)) {
        return response;
      }

      let detail: ErrorDetail | undefined;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        try {
          const payload: unknown = await response.clone().json();
          if (isErrorResponse(payload)) {
            detail = payload.error;
          }
        } catch {
          detail = undefined;
        }
      }

      if (response.status === 429) {
        notifyRateLimit({
          message: detail?.message || '请求过于频繁，已触发限流保护',
          retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('Retry-After')),
          remaining: parseRemaining(response.headers.get('X-RateLimit-Remaining')),
          requestId: detail?.request_id,
        });
        // 刷新剩余次数会重新请求 /me；它自己被限流时不能再触发
        if (typeof window !== 'undefined' && !new URL(request.url).pathname.endsWith('/me')) {
          window.dispatchEvent(new CustomEvent('aitp:quota-refresh'));
        }
        return response;
      }

      if (detail) {
        const reason = translateApiError(detail.message, '请求没有成功，请稍后重试。');
        notifyApiError(`${reason}（请求编号 ${detail.request_id}）`);
        return response;
      }

      notifyApiError(`请求没有成功，请稍后重试。（HTTP ${response.status}）`);
      return response;
    },
    onError({ error }) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'AbortError'
      ) {
        return;
      }
      if (!options.silentNetwork) notifyApiError('网络请求失败，请检查服务连接后重试');
    },
  };
}

export function createApiClient(options: ApiClientOptions = {}) {
  const client = createClient<paths>({
    baseUrl: options.baseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '',
    credentials: options.credentials ?? 'include',
  });
  client.use(createErrorHandlingMiddleware(options));
  return client;
}

export const apiClient = createApiClient();
export const silentApiClient = createApiClient({ silentStatuses: [401, 503] });
