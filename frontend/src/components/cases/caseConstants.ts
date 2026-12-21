import type { ApiSchemas } from '../../api/client';

type Case = ApiSchemas['Case'];
type CaseStatus = Case['status'];
type CaseType = Case['case_type'];
type Category = Case['category'];
type CaseSource = Case['source'];
type Revision = ApiSchemas['Revision'];
type Document = ApiSchemas['Document'];
type DataRow = ApiSchemas['DataRow'];

export interface PillMeta {
  label: string;
  pill: string;
}

export const CASE_STATUS_META: Record<CaseStatus, PillMeta> = {
  draft: { label: '草稿', pill: 'pill-heal' },
  active: { label: '已启用', pill: 'pill-pass' },
  deprecated: { label: '已弃用', pill: 'pill-info' },
};

export const CASE_TYPE_META: Record<CaseType, PillMeta> = {
  api: { label: 'API', pill: 'pill-indigo' },
  ui: { label: 'UI', pill: 'pill-cyan' },
};

export const CASE_CATEGORY_META: Record<Category, PillMeta> = {
  positive: { label: '正向', pill: 'pill-pass' },
  boundary: { label: '边界', pill: 'pill-heal' },
  negative: { label: '异常', pill: 'pill-fail' },
  auth: { label: '鉴权', pill: 'pill-indigo' },
};

export const PRIORITY_META: Record<number, PillMeta> = {
  0: { label: 'P0', pill: 'pill-fail' },
  1: { label: 'P1', pill: 'pill-heal' },
  2: { label: 'P2', pill: 'pill-indigo' },
  3: { label: 'P3', pill: 'pill-info' },
};

export const CASE_SOURCE_META: Record<CaseSource, PillMeta> = {
  ai: { label: 'AI', pill: 'pill-indigo' },
  manual: { label: '人工', pill: 'pill-info' },
  healed: { label: '自愈', pill: 'pill-heal' },
  seed: { label: '内置', pill: 'pill-cyan' },
};

export const REVISION_SOURCE_META: Record<Revision['change_source'], PillMeta> = {
  human: { label: 'human', pill: 'pill-info' },
  heal: { label: 'heal', pill: 'pill-heal' },
  ai_regen: { label: 'ai_regen', pill: 'pill-indigo' },
};

export const DOC_TYPE_META: Record<Document['doc_type'], PillMeta> = {
  requirement: { label: '需求文档', pill: 'pill-indigo' },
  openapi: { label: 'OpenAPI 接口文档', pill: 'pill-cyan' },
  rule: { label: '业务规则', pill: 'pill-pass' },
  defect: { label: '历史缺陷', pill: 'pill-fail' },
  insight: { label: '运行洞察', pill: 'pill-heal' },
};

export const DATASET_CATEGORY_META: Record<DataRow['category'], PillMeta> = {
  boundary: { label: 'boundary', pill: 'pill-heal' },
  equivalence: { label: 'equivalence', pill: 'pill-pass' },
  invalid: { label: 'invalid', pill: 'pill-fail' },
  linked: { label: 'linked', pill: 'pill-cyan' },
};

export const TARGET_ENDPOINTS: string[] = [
  'POST /api/orders',
  'POST /api/auth/token',
  'GET /api/products',
  'POST /api/coupons/validate',
  'GET /api/orders/{id}',
  'POST /api/orders/{id}/pay',
];

export const REPAIR_PATH = '/__needs_revision__';

const UI_STEP_KINDS = new Set(['goto', 'fill', 'click', 'expect_text', 'expect_visible']);
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const LOCATOR_STRATEGIES = new Set(['testid', 'role', 'text', 'css']);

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

export function needsRepair(testCase: Pick<Case, 'tags' | 'steps'>): boolean {
  if (testCase.tags.includes('需修正')) {
    return true;
  }
  return testCase.steps.some(
    (step) => step.kind === 'http' && step.request.path === REPAIR_PATH,
  );
}

export function extractBugId(text: string): string | null {
  const match = /BUG-\d+/.exec(text);
  return match ? match[0] : null;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidLocator(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value.strategy === 'string' &&
    LOCATOR_STRATEGIES.has(value.strategy) &&
    isNonEmptyString(value.value)
  );
}

export function validateCaseSteps(
  caseType: CaseType,
  steps: unknown,
): string | null {
  if (!Array.isArray(steps) || steps.length === 0) {
    return 'steps 必须为至少包含 1 个步骤的非空数组';
  }

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!isPlainObject(step)) {
      return `第 ${i + 1} 步必须为 JSON 对象`;
    }
    if (caseType === 'api') {
      if (step.kind !== 'http') {
        return `第 ${i + 1} 步 kind 必须为 "http"`;
      }
      if (!isNonEmptyString(step.id)) {
        return `第 ${i + 1} 步缺少非空 id`;
      }
      if (!isNonEmptyString(step.name)) {
        return `第 ${i + 1} 步缺少非空 name`;
      }
      if (!isPlainObject(step.request)) {
        return `第 ${i + 1} 步缺少 request 对象`;
      }
      if (typeof step.request.method !== 'string' || !HTTP_METHODS.has(step.request.method)) {
        return `第 ${i + 1} 步 request.method 不合法`;
      }
      if (
        typeof step.request.path !== 'string' ||
        !/^\/[^/\\]|^\/$/.test(step.request.path)
      ) {
        return `第 ${i + 1} 步 request.path 必须以单个 / 开头`;
      }
      if (!Array.isArray(step.assert) || step.assert.length === 0) {
        return `第 ${i + 1} 步 assert 必须为非空数组`;
      }
      for (let j = 0; j < step.assert.length; j += 1) {
        const ast = step.assert[j];
        if (!isPlainObject(ast) || typeof ast.type !== 'string') {
          return `第 ${i + 1} 步的第 ${j + 1} 条断言缺少 type`;
        }
        if (ast.type === 'status') {
          const validNum =
            typeof ast.eq === 'number' &&
            Number.isInteger(ast.eq) &&
            ast.eq >= 100 &&
            ast.eq <= 599;
          const validTpl =
            typeof ast.eq === 'string' && /^\{\{[^{}]+\}\}$/.test(ast.eq);
          if (!validNum && !validTpl) {
            return `第 ${i + 1} 步 status 断言 eq 需为 100–599 整数或 {{变量}} 模板`;
          }
        } else if (ast.type === 'jsonpath') {
          if (!isNonEmptyString(ast.expr) || typeof ast.op !== 'string' || !('value' in ast)) {
            return `第 ${i + 1} 步 jsonpath 断言需包含 expr / op / value`;
          }
        } else if (ast.type === 'schema') {
          if (typeof ast.ref !== 'string' || !/^#\/components\/schemas\/[^/]+$/.test(ast.ref)) {
            return `第 ${i + 1} 步 schema 断言 ref 需形如 #/components/schemas/Name`;
          }
        } else if (ast.type === 'latency_ms') {
          if (
            typeof ast.op !== 'string' ||
            typeof ast.value !== 'number' ||
            !Number.isInteger(ast.value) ||
            ast.value < 0
          ) {
            return `第 ${i + 1} 步 latency_ms 断言需包含 op 与非负整数 value`;
          }
        } else {
          return `第 ${i + 1} 步不支持的断言类型: ${ast.type}`;
        }
      }
    } else {
      const kind = step.kind;
      if (typeof kind !== 'string' || !UI_STEP_KINDS.has(kind)) {
        return `第 ${i + 1} 步 kind 不合法（允许 goto/fill/click/expect_text/expect_visible）`;
      }
      if (kind === 'goto') {
        if (!isNonEmptyString(step.url)) {
          return `第 ${i + 1} 步 goto 缺少 url`;
        }
      } else if (kind === 'fill') {
        if (!isValidLocator(step.locator) || !isNonEmptyString(step.intent) || typeof step.value !== 'string') {
          return `第 ${i + 1} 步 fill 需包含 locator / value / intent`;
        }
      } else if (kind === 'click') {
        if (!isValidLocator(step.locator) || !isNonEmptyString(step.intent)) {
          return `第 ${i + 1} 步 click 需包含 locator / intent`;
        }
      } else if (kind === 'expect_text') {
        if (!isValidLocator(step.locator) || !isNonEmptyString(step.contains)) {
          return `第 ${i + 1} 步 expect_text 需包含 locator / contains`;
        }
      } else if (kind === 'expect_visible') {
        if (!isValidLocator(step.locator)) {
          return `第 ${i + 1} 步 expect_visible 需包含合法 locator`;
        }
      }
    }
  }
  return null;
}
