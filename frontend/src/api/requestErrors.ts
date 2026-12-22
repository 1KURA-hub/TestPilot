export type ErrorMessages = ReadonlyArray<readonly [RegExp, string]>;

/** 所有接口都可能返回的英文原因 */
const COMMON_MESSAGES: ErrorMessages = [
  [/Login required/i, '登录已过期，请重新登录。'],
  [/guest_forbidden|Project access denied/i, '当前账号没有权限执行此操作。'],
  [/Request rate exceeded/i, '请求过于频繁，请稍后再试。'],
];

/** 读取接口错误内容。响应体已被 openapi-fetch 读取，只能使用它解析好的 error。 */
export function readApiErrorMessage(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { error, detail } = payload as { error?: { message?: unknown }; detail?: unknown };
  for (const value of [error?.message, detail]) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** 英文原因换成用户可以处理的说明；未收录的英文原因不直接显示，使用调用处的兜底文案。 */
export function translateApiError(
  message: string | null,
  fallback: string,
  messages: ErrorMessages = [],
): string {
  if (!message) return fallback;
  const known = [...messages, ...COMMON_MESSAGES].find(([pattern]) => pattern.test(message));
  if (known) return known[1];
  return /[\u4e00-\u9fff]/.test(message) ? message : fallback;
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name?: unknown }).name === 'AbortError')
  );
}
