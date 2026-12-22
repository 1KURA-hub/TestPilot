import type { ApiSchemas } from '../../api/client';

type Document = ApiSchemas['Document'];

export interface PillMeta {
  label: string;
  pill: string;
}

export const DOC_TYPE_META: Record<Document['doc_type'], PillMeta> = {
  requirement: { label: '需求文档', pill: 'pill-indigo' },
  openapi: { label: 'OpenAPI 接口文档', pill: 'pill-cyan' },
  rule: { label: '业务规则', pill: 'pill-pass' },
  defect: { label: '历史缺陷', pill: 'pill-fail' },
  insight: { label: '运行洞察', pill: 'pill-heal' },
};

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '--';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function extractBugId(text: string): string | null {
  const match = /BUG-\d+/.exec(text);
  return match ? match[0] : null;
}
