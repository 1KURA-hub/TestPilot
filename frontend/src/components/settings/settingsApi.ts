import { createApiClient } from '../../api/client';
import { describeSubmitFailure, type ErrorMessages } from '../../api/requestErrors';

/** 项目设置使用的接口。失败原因由页面自己说明，接口层不再重复提示。 */
export const settingsClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 429, 500, 502, 503, 504],
});

export const ENVIRONMENT_ERRORS: ErrorMessages = [
  // 接口不区分是目标地址还是其他域名，域名写错时也返回这个原因
  [
    /Public host required/i,
    '目标地址或允许访问的其他域名中，有域名不能从公网访问。请检查这两处是否填写正确，不要使用内网地址。',
  ],
  [/Invalid URL/i, '目标地址格式不正确，应以 http:// 或 https:// 开头，并且不带参数。'],
  [/Select another default/i, '请先把其他环境设为默认，再取消这个环境的默认设置。'],
  [/Duplicate or reserved variable/i, '变量名重复，或使用了保留名称 target_base。'],
  [/Missing secret|Re-enter secrets/i, '请重新填写密钥变量。'],
  [/variables\.\d+\.key/i, '变量名只能包含字母、数字和下划线，并且不能以数字开头。'],
  [/has active runs/i, '有测试正在使用这个环境，请等执行结束后再操作。'],
  [/Environment in use/i, '默认环境或正在使用的环境不能删除。'],
  [/already in use/i, '已有同名环境，请换一个名称。'],
];

export const REPOSITORY_ERRORS: ErrorMessages = [
  [/already in use/i, '这个仓库已经接入当前项目，不需要重复接入。'],
  [/Unknown repository/i, '没有找到这个仓库，可能已经解绑。请刷新列表。'],
  [/Unknown test root/i, '有测试根已不在当前仓库中，请刷新仓库后重新选择。'],
];

export const WEBHOOK_ERRORS: ErrorMessages = [
  [/Public host required/i, '地址不能从公网访问。请检查域名是否填写正确，不要使用内网地址。'],
  [/Invalid URL/i, 'Webhook 地址格式不正确，应以 https:// 开头。'],
];

export interface Outcome<T> {
  ok: boolean;
  data?: T;
  /** 失败原因；网络错误已由接口层统一提示，此时为 null */
  error: string | null;
}

/** 提交修改 */
export async function send<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
  /** 原因没有收录时的说明；服务器出错时不使用 */
  fallback: string,
  messages: ErrorMessages = [],
): Promise<Outcome<T>> {
  try {
    const { data, error, response } = await request;
    if (response.ok) return { ok: true, data, error: null };
    return { ok: false, error: describeSubmitFailure(error, response.status, fallback, messages) };
  } catch {
    return { ok: false, error: null };
  }
}
