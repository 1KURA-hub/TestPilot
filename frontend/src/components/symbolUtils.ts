import type { ApiSchemas } from '../api/client';

type Entry = ApiSchemas['Entry'];

/** 清理状态在用例列表中的胶囊样式；文案来自 CLEANUP_STATUS_TERMS */
export const CLEANUP_STATUS_CLASS: Record<NonNullable<Entry['cleanup_status']>, string> = {
  verified: 'pill ok',
  inferred: 'pill',
  unknown: 'pill warn',
  residue: 'pill bad',
  failed: 'pill bad',
};

export function safeGithubUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && u.hostname === 'github.com') return u.toString();
    return null;
  } catch {
    return null;
  }
}

export function formatShortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { hour12: false });
}

/**
 * sid 的格式是「快照编号-符号键」。同一提交重新同步后快照编号会变，符号键不变，
 * 历史任务与当前目录之间只能按符号键对应。
 */
export function symbolKey(sid: string): string {
  return sid.slice(sid.indexOf('-') + 1);
}

/** 参数列表：[名称, 类型]；没有标注类型时类型为 null */
export type SymbolParameter = readonly [name: string, type: string | null];

const CALLABLE_KINDS: ReadonlySet<Entry['kind']> = new Set(['test', 'fixture', 'method', 'function']);

/** 从签名中读取参数；没有参数时返回空数组，签名不完整或该类型没有参数时返回 null。 */
export function parseParameters(kind: Entry['kind'], signature: string): SymbolParameter[] | null {
  const start = signature.indexOf('(');
  if (!CALLABLE_KINDS.has(kind) || start < 0) return null;
  const parts: string[] = [];
  let depth = 0;
  let from = start + 1;
  for (let i = start; i < signature.length; i += 1) {
    const char = signature[i];
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    if (depth === 0 || (depth === 1 && char === ',')) {
      parts.push(signature.slice(from, i).trim());
      from = i + 1;
      if (depth === 0) {
        return parts
          .filter((part) => part !== '' && !/^(self|cls)\b/.test(part))
          .map((part) => {
            const colon = part.indexOf(':');
            if (colon < 0) return [part, null] as const;
            return [part.slice(0, colon).trim(), part.slice(colon + 1).trim() || null] as const;
          });
      }
    }
  }
  return null;
}

/** 完整签名。扫描结果通常只有参数部分，需要补上名称；类、页面对象等没有签名时返回 null。 */
export function formatSignature(entry: Pick<Entry, 'kind' | 'name' | 'signature'>): string | null {
  const signature = entry.signature.trim();
  if (!signature || (signature === '()' && !CALLABLE_KINDS.has(entry.kind))) return null;
  return signature.startsWith('(') ? `${entry.name}${signature}` : signature;
}

/** 文件所在目录 */
export function directoryOf(path: string): string {
  const end = path.lastIndexOf('/');
  return end > 0 ? path.slice(0, end) : '仓库根目录';
}
