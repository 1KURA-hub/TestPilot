/**
 * 内部枚举 → 测试人员可读中文文案的唯一映射表。
 *
 * 原则：
 * - L1 / L2 主界面禁止直接渲染原始枚举码，统一通过本文件转换。
 * - L3「技术信息」折叠区可使用 formatTechTerm() 同时展示中文说明与原始枚举值。
 */

export interface TermEntry {
  label: string;
  description?: string;
}

export type TermDict = Readonly<Record<string, TermEntry>>;

/** 回归扩大原因 */
export const EXPANSION_REASON_TERMS: TermDict = {
  missing_baseline: {
    label: '缺少可用的对比版本',
    description: '未找到可用于比对变更的历史版本，为避免漏测建议执行全量。',
  },
  missing_diff: {
    label: '未获取到有效代码变更记录',
    description: '当前版本未包含可用的代码差异清单，为避免漏测建议执行全量。',
  },
  stale_graph: {
    label: '依赖关系待更新',
    description: '依赖分析结果不是最新状态或存在解析告警，为避免漏测建议执行全量。',
  },
  dynamic_dependency: {
    label: '部分依赖关系无法确认',
    description: '部分模块存在动态调用或待人工确认的依赖，无法准确缩小执行范围。',
  },
  removed_symbol: {
    label: '存在已移除的代码模块',
    description: '对比历史版本有代码对象被移除，影响范围可能超出当前关联关系。',
  },
  unmapped_change: {
    label: '存在未关联测试的代码变更',
    description: '至少一处变更尚未映射到现有测试用例，建议补测并执行全量。',
  },
};

/** 数据清理策略 */
export const CLEANUP_STRATEGY_TERMS: TermDict = {
  disposable: {
    label: '用完即销毁',
    description: '每次执行使用独立临时资源，结束后整体销毁。',
  },
  isolated: {
    label: '独立隔离环境',
    description: '与其他任务隔离运行，避免测试数据相互污染。',
  },
  teardown: {
    label: '自动回收清理',
    description: '用例结束后按预设步骤删除产生的测试数据。',
  },
  shared: {
    label: '共享环境',
    description: '复用已有测试环境，需注意数据清理与并发影响。',
  },
  unknown: {
    label: '未指定清理方式',
  },
};

/** 清理验证状态 */
export const CLEANUP_STATUS_TERMS: TermDict = {
  verified: {
    label: '已验证无残留',
    description: '已在隔离执行中完成残留检查，未发现遗留数据。',
  },
  inferred: {
    label: '静态识别有清理',
    description: '从代码结构中识别到清理动作，尚未经过实际运行验证。',
  },
  unknown: {
    label: '需确认数据清理',
    description: '暂未识别到明确的业务数据清理证据，使用前请确认。',
  },
  residue: {
    label: '检测到数据残留',
    description: '实际运行后检测到未清理的数据残留，需要补充收尾步骤。',
  },
  failed: {
    label: '清理步骤失败',
    description: '最近一次运行的清理动作执行失败，暂不能自动入库。',
  },
};

/** 证据 / 解析来源 */
export const PROVENANCE_TERMS: TermDict = {
  static: {
    label: '静态推断',
    description: '根据代码结构静态解析得出。',
  },
  manual: {
    label: '人工确认',
    description: '已由团队成员人工核实或补充。',
  },
  runtime: {
    label: '运行验证',
    description: '已在实际隔离执行中验证通过。',
  },
  external_ci: {
    label: '外部 CI',
  },
  ai: {
    label: 'AI 生成',
  },
};

/** 测试框架 */
export const FRAMEWORK_TERMS: TermDict = {
  playwright: { label: 'Playwright' },
  pytest: { label: 'pytest' },
  api: { label: '接口测试' },
  ui: { label: 'UI 自动化' },
  dsl: { label: '平台编排' },
};

/** 用例设计来源类型 */
export const SCENARIO_KIND_TERMS: TermDict = {
  requirement: { label: '产品需求' },
  api: { label: '接口文档' },
  change: { label: '代码变更' },
};

/** 知识库资料类型 */
export const DOC_TYPE_TERMS: TermDict = {
  requirement: { label: '需求' },
  openapi: { label: '接口' },
  rule: { label: '规则' },
  defect: { label: '缺陷' },
  insight: { label: '经验' },
};

/** 自动化资源（工程符号）类型 */
export const SYMBOL_KIND_TERMS: TermDict = {
  test: { label: '测试用例' },
  fixture: { label: '测试夹具' },
  client: { label: '接口客户端' },
  class: { label: '类' },
  method: { label: '方法' },
  function: { label: '函数' },
  page: { label: '页面对象' },
  component: { label: '组件' },
  locator: { label: '元素定位器' },
  custom_test: { label: '自定义测试' },
};

/** 测试执行结果状态 */
export const RESULT_STATUS_TERMS: TermDict = {
  passed: { label: '通过' },
  failed: { label: '失败' },
  error: { label: '执行异常' },
  healed: { label: '修复后通过' },
  skipped: { label: '已跳过' },
  running: { label: '运行中' },
  queued: { label: '排队中' },
  flaky_passed: { label: '重试后通过' },
};

/** 失败分诊分类 */
export const TRIAGE_CATEGORY_TERMS: TermDict = {
  passed: { label: '首次通过' },
  product_bug: { label: '疑似产品缺陷' },
  locator_drift: { label: '元素定位变更' },
  api_drift: { label: '接口字段变更' },
  contract_drift: { label: '接口契约变更' },
  flaky: { label: '偶发不稳定' },
  env_error: { label: '环境异常' },
  timeout: { label: '执行超时' },
  assertion: { label: '断言未通过' },
  unknown: { label: '待确认原因' },
};

/** 场景设计审核状态 */
export const SCENARIO_STATUS_TERMS: TermDict = {
  draft: { label: '草稿' },
  pending: { label: '待审核' },
  confirmed: { label: '已确认' },
  rejected: { label: '已驳回' },
  duplicate: { label: '重复场景' },
};

/** 回归任务状态 */
export const REGRESSION_TASK_STATUS_TERMS: TermDict = {
  waiting: { label: '等待执行' },
  running: { label: '执行中' },
  passed: { label: '通过' },
  failed: { label: '失败' },
  incomplete: { label: '结果不完整' },
  expired: { label: '任务已超时' },
};

/** 仅返回面向测试人员的可读文案；未收录时回退为 fallback 或原值 */
export function translateTerm(
  dict: TermDict,
  key: string | null | undefined,
  fallback?: string,
): string {
  if (!key) return fallback ?? '--';
  return dict[key]?.label ?? fallback ?? key;
}

/** 返回术语的中文说明（无说明时返回 undefined） */
export function describeTerm(
  dict: TermDict,
  key: string | null | undefined,
): string | undefined {
  if (!key) return undefined;
  return dict[key]?.description;
}

/** 仅供 L3「技术信息」使用：同时返回可读文案与原始枚举码 */
export function formatTechTerm(
  dict: TermDict,
  key: string | null | undefined,
): string {
  if (!key) return '--';
  const entry = dict[key];
  if (!entry || entry.label === key) return key;
  return `${entry.label}（${key}）`;
}
