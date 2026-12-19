import createClient, { type Middleware } from 'openapi-fetch';
import { notifyApiError, notifyApiWarning } from './notifier';
import type { components, paths } from './schema';

export type ApiPaths = paths;
export type ApiSchemas = components['schemas'];
export type ErrorResponse = ApiSchemas['ErrorResponse'];
export type ErrorDetail = ApiSchemas['ErrorDetail'];

export interface ApiClientOptions {
  baseUrl?: string;
  silentStatuses?: number[];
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

function formatRateLimitMessage(response: Response, detail?: ErrorDetail): string {
  const retryAfter = response.headers.get('Retry-After');
  const remaining = response.headers.get('X-RateLimit-Remaining');
  const parts: string[] = [];

  if (detail?.message) {
    parts.push(detail.message);
  } else {
    parts.push('请求过于频繁，已触发限流');
  }

  if (retryAfter) {
    parts.push(`请在 ${retryAfter} 秒后重试`);
  }

  if (remaining !== null && remaining !== '') {
    parts.push(`剩余配额: ${remaining}`);
  }

  if (detail?.request_id) {
    parts.push(`请求ID: ${detail.request_id}`);
  }

  return parts.join('，');
}

export function createErrorHandlingMiddleware(
  options: Pick<ApiClientOptions, 'silentStatuses'> = {},
): Middleware {
  const silentStatuses = new Set(options.silentStatuses ?? []);

  return {
    async onResponse({ response }) {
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
        notifyApiWarning(formatRateLimitMessage(response, detail));
        return response;
      }

      if (detail) {
        notifyApiError(
          `${detail.message}（${detail.code}，请求ID: ${detail.request_id}）`,
        );
        return response;
      }

      notifyApiError(`请求失败（HTTP ${response.status}）`);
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
      notifyApiError('网络请求失败，请检查服务连接后重试');
    },
  };
}

export function createApiClient(options: ApiClientOptions = {}) {
  const client = createClient<paths>({
    baseUrl: options.baseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '',
    credentials: 'include',
  });
  client.use(createErrorHandlingMiddleware({ silentStatuses: options.silentStatuses }));
  return client;
}

export const apiClient = createApiClient();
export const silentApiClient = createApiClient({ silentStatuses: [401, 503] });
