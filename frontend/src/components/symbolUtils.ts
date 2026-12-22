import type { ApiSchemas } from '../api/client';

type Entry = ApiSchemas['Entry'];

export const SYMBOL_KIND_LABEL: Record<Entry['kind'], string> = {
  test: '测试用例',
  fixture: 'Fixture',
  client: 'API Client',
  class: '类',
  method: '方法',
  function: '函数',
  page: 'Page Object',
  component: '组件',
  locator: '定位器',
  custom_test: '自定义 test',
};

export const CLEANUP_STATUS_META: Record<
  NonNullable<Entry['cleanup_status']>,
  { label: string; cls: string; risk: boolean; desc: string }
> = {
  verified: {
    label: '运行验证通过',
    cls: 'pill ok',
    risk: false,
    desc: '已在隔离 CI 运行中完成残留校验且无脏数据。',
  },
  inferred: {
    label: '静态推断有清理',
    cls: 'pill',
    risk: false,
    desc: '静态语法识别到删除/清理调用，但尚未经运行验证确认无残留。',
  },
  unknown: {
    label: '清理未知',
    cls: 'pill warn',
    risk: true,
    desc: '未识别到明确的业务数据清理证据（关闭连接不等于删除业务记录），使用前请人工确认。',
  },
  residue: {
    label: '检测到残留',
    cls: 'pill bad',
    risk: true,
    desc: '运行验证发现未清理的资源残留，需修复收尾机制。',
  },
  failed: {
    label: '清理失败',
    cls: 'pill bad',
    risk: true,
    desc: '最近一次运行验证的清理步骤失败，阻断自动入库。',
  },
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
