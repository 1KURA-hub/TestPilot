export type ErrorMessages = ReadonlyArray<readonly [RegExp, string]>;

/** 所有接口都可能返回的英文原因 */
const COMMON_MESSAGES: ErrorMessages = [
  [/Login required/i, '登录已过期，请重新登录。'],
  [/guest_forbidden|Project access denied/i, '当前账号没有权限执行此操作。'],
  [/Request rate exceeded/i, '请求过于频繁，请稍后再试。'],
  [/Configure APP_SECRET first/i, '服务器还没有配置加密密钥，请联系管理员。'],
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

function readRequestId(payload: unknown): string | null {
  const id = (payload as { error?: { request_id?: unknown } } | null | undefined)?.error?.request_id;
  return typeof id === 'string' && id ? id : null;
}

/** 英文原因换成用户可以处理的说明；未收录的英文原因不直接显示，使用调用处的兜底文案。 */
export function translateApiError(
  message: string | null,
  fallback: string,
  messages: ErrorMessages = [],
  status?: number,
): string {
  if (!message) return fallback;
  // 同一个英文原因可能对应不同状态码，规则可以写成「状态码 原因」来区分
  const text = status === undefined ? message : `${status} ${message}`;
  const known = [...messages, ...COMMON_MESSAGES].find(([pattern]) => pattern.test(text));
  if (known) return known[1];
  return /[\u4e00-\u9fff]/.test(message) ? message : fallback;
}

/**
 * 提交失败时的说明。服务器出错（5xx）或限流与用户填写的内容无关，不使用调用处的兜底文案；
 * 服务器出错时附上请求编号，方便管理员查找原因。
 */
export function describeSubmitFailure(
  payload: unknown,
  status: number,
  fallback: string,
  messages: ErrorMessages = [],
): string {
  let reason = fallback;
  if (status >= 500) reason = '服务器暂时出错，请稍后重试；仍然失败时请联系管理员。';
  else if (status === 429) reason = '请求过于频繁，请稍后再试。';
  const text = translateApiError(readApiErrorMessage(payload), reason, messages, status);
  const requestId = status >= 500 ? readRequestId(payload) : null;
  return requestId ? `${text}（请求编号 ${requestId}）` : text;
}

/** 带有可以直接展示给用户的说明的请求错误 */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** 取出接口返回的数据；失败时抛出 RequestError，说明文字已转换为用户可读的中文。 */
export async function unwrap<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
  fallback: string,
  messages: ErrorMessages = [],
): Promise<T> {
  const { data, error, response } = await request;
  if (response.ok && data !== undefined) return data;
  throw new RequestError(
    translateApiError(readApiErrorMessage(error), fallback, messages, response.status),
    response.status,
  );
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
