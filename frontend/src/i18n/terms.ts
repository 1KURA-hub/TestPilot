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
  exact: {
    label: '手动勾选的用例',
    description: '由用户在用例列表中勾选，未按变更范围扩大。',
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
  fixture: {
    label: '由测试夹具清理',
    description: '测试夹具在用例结束后删除创建的数据。',
  },
  tracked: {
    label: '跟踪并清理',
    description: '记录用例创建的数据，结束后逐项删除并核对残留。',
  },
  read_only: {
    label: '只读，不产生数据',
    description: '用例只读取数据，不需要清理。',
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

/** 测试夹具的生效范围 */
export const FIXTURE_SCOPE_TERMS: TermDict = {
  function: { label: '每条用例单独创建' },
  class: { label: '同一个测试类共用' },
  module: { label: '同一个文件共用' },
  package: { label: '同一个目录共用' },
  session: { label: '整次执行共用' },
  unknown: { label: '无法识别' },
};

/** 仓库同步记录状态 */
export const SYNC_STATUS_TERMS: TermDict = {
  published: { label: '已发布', description: '知识库正在使用这个版本。' },
  pending: { label: '同步中', description: '内容还没有上传完，完成前不影响正在使用的版本。' },
  archived: { label: '已归档', description: '已被更新的版本取代，仍可以查看。' },
  failed: { label: '同步失败', description: '内容没有通过检查，不影响正在使用的版本。' },
  stale: { label: '已过期', description: '还没有完成就被更新的同步取代。' },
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
  collection: {
    label: '收集验证',
    description: '由 CI 实际收集到这条用例。',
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
  requirement: { label: '需求', description: '需求说明、用户故事或验收标准。' },
  openapi: { label: '接口', description: 'OpenAPI 3.x 定义（.json / .yaml），或 .md / .txt 格式的接口说明。' },
  rule: { label: '规则', description: '业务规则、计算口径与限制条件。' },
  defect: { label: '缺陷', description: '历史缺陷的现象、原因与复现方法。' },
  insight: { label: '经验', description: '从测试执行和失败分析中总结的结论。' },
};

/** 接口定义的导入方式 */
export const SPEC_SOURCE_TERMS: TermDict = {
  upload: { label: '上传导入' },
  target_live: { label: '从被测服务读取' },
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
  skipped: { label: '已跳过' },
  code_bug: { label: '疑似产品缺陷' },
  env_timeout: {
    label: '环境或网络异常',
    description: '执行期间出现网络失败、响应过慢或服务不可用，请先确认测试环境。',
  },
  script_outdated: { label: '测试脚本需更新' },
  unexpected: { label: '与预期结果不符' },
  unknown: { label: '待确认原因' },
};

/** 失败原因（error_type） */
export const ERROR_TYPE_TERMS: TermDict = {
  assertion: {
    label: '断言未通过',
    description: '实际结果与预期不一致。',
  },
  timeout: {
    label: '执行超时',
    description: '步骤没有在限定时间内完成。',
  },
  conn_error: {
    label: '无法连接被测服务',
    description: '请求没有得到响应，请确认被测服务和网络是否可用。',
  },
  http_5xx: {
    label: '服务端返回错误',
    description: '被测接口返回了 5xx 状态码。',
  },
  path_not_found: {
    label: '响应中缺少预期字段',
    description: '接口返回内容中找不到用例要检查的字段。',
  },
  upstream_failed: {
    label: '前置步骤失败',
    description: '依赖的上一步没有成功，本步骤无法继续执行。',
  },
  schema_not_found: {
    label: '找不到接口契约定义',
    description: '用例引用的接口结构定义不存在或无法解析。',
  },
  locator_not_found: {
    label: '未找到页面元素',
    description: '页面上没有与用例定位方式匹配的元素，可能是页面改版导致。',
  },
  setup: {
    label: '前置准备失败',
    description: '用例开始前的准备步骤执行失败。',
  },
  teardown: {
    label: '数据清理失败',
    description: '用例结束后的清理步骤执行失败。',
  },
  environment: {
    label: '执行异常',
    description: '用例执行过程中抛出了非断言异常，具体原因请结合错误信息确认。',
  },
  unknown: { label: '原因待确认' },
};

/** 单次执行（重试记录）与步骤状态 */
export const ATTEMPT_STATUS_TERMS: TermDict = {
  passed: { label: '通过' },
  failed: { label: '失败' },
  broken: { label: '执行异常' },
  timedOut: { label: '执行超时' },
  interrupted: { label: '已中断' },
  skipped: { label: '已跳过' },
  unknown: { label: '未知' },
};

/** 用例场景分类 */
export const CASE_CATEGORY_TERMS: TermDict = {
  positive: { label: '正常流程' },
  boundary: { label: '边界测试' },
  negative: { label: '异常场景' },
  auth: { label: '权限校验' },
};

/** 场景设计审核状态 */
export const SCENARIO_STATUS_TERMS: TermDict = {
  draft: { label: '草稿' },
  pending: { label: '待审核' },
  confirmed: { label: '已确认' },
  rejected: { label: '已退回' },
  duplicate: { label: '已标记重复' },
};

/** 场景设计：与已有用例的重复程度 */
export const SCENARIO_COVERAGE_TERMS: TermDict = {
  equivalent: { label: '已有等价用例', description: '已有用例与本场景完全一致，建议标记重复。' },
  partial: { label: '部分覆盖', description: '已有用例覆盖了其中一部分，请核对差异。' },
  candidate: { label: '未发现重复用例', description: '没有找到相同条件的用例，仍需人工复核。' },
  insufficient: { label: '依据不足', description: '资料不完整，暂时无法判断是否重复。' },
};

/** 场景设计：内容来源 */
export const SCENARIO_MODEL_TERMS: TermDict = {
  generated: { label: 'AI 生成' },
  cache: { label: 'AI 生成（使用缓存结果）' },
  manual: { label: '人工编写' },
  unavailable: { label: 'AI 暂不可用' },
};

/**
 * 场景设计：确认前需要处理的问题。
 * `前缀:目标` 形式的问题码以前缀收录，文案中的 {target} 由界面替换为可读名称。
 */
export const SCENARIO_BLOCKER_TERMS: TermDict = {
  incomplete_snapshot: {
    label: '知识版本不完整',
    description: '该版本有内容解析失败，请重新同步仓库后再设计。',
  },
  missing_design: {
    label: '还没有场景内容',
    description: 'AI 没有返回场景，请手工补充后再审核。',
  },
  missing_symbols: {
    label: '没有选择可复用的测试封装',
    description: '请编辑场景，至少选择一个测试夹具、接口客户端或页面对象。',
  },
  missing_cleanup: {
    label: '缺少数据清理方案',
    description: '当前目录要求清理效果经过验证。请选用已验证的测试夹具，或在项目设置中调整清理策略。',
  },
  open_gaps: {
    label: '还有内容待补充',
    description: '请处理「还缺少」中的内容后再确认。',
  },
  missing_expectation: {
    label: '缺少预期结果',
    description: '请至少写一条预期结果，并注明依据来自哪里。',
  },
  conflicting_requirements: {
    label: '需求或期望存在冲突',
    description: '需求、参考资料或预期结果互相矛盾，请核对后修改。',
  },
  already_covered: {
    label: '已有相似用例',
    description: '操作、条件、输入和预期都与已有用例一致，建议标记重复。',
  },
  test_identity_unverified: {
    label: '相似用例需要人工核对',
    description: '匹配到的用例可能被移动或改名，请先确认它是否仍然有效。',
  },
  insufficient_evidence: {
    label: '无法判断是否已有覆盖',
    description: '已有用例缺少说明，暂时无法比较。请在知识库中为相关用例补充团队约定。',
  },
  dependency_limit: {
    label: '选用的测试封装过多',
    description: '展开后的依赖超过上限，请减少选用数量。',
  },
  invalid_symbol: {
    label: '「{target}」不能在这里使用',
    description: '它不在当前测试目录的可用范围内，请更换。',
  },
  dependency_cycle: {
    label: '「{target}」存在循环依赖',
    description: '请检查仓库代码，或更换其他测试封装。',
  },
  ambiguous_symbol: {
    label: '「{target}」有多个同名定义',
    description: '无法确定该用哪一个，请更换其他测试封装。',
  },
  unresolved_symbol: {
    label: '「{target}」的用法无法识别',
    description: '它的参数或依赖无法确认，请更换其他测试封装。',
  },
  cleanup_failed: {
    label: '「{target}」清理数据失败',
    description: '最近一次运行后仍有数据残留，请先修复。',
  },
  cleanup_unverified: {
    label: '「{target}」的数据清理未验证',
    description: '它会写入数据，但没有证据表明能清理干净。',
  },
  invalid_source: {
    label: '预期结果找不到依据',
    description: '在「{target}」中没有找到对应的原文，请修改预期或更换依据。',
  },
};

/** AI 用例设计第三步：验证状态 */
export const VERIFY_STATE_TERMS: TermDict = {
  waiting: { label: '等待 CI' },
  running: { label: '验证中' },
  passed: { label: '通过' },
  failed: { label: '失败' },
};

/** 回归任务状态 */
export const REGRESSION_TASK_STATUS_TERMS: TermDict = {
  waiting: { label: '等待执行' },
  running: { label: '执行中' },
  passed: { label: '通过' },
  failed: { label: '失败' },
  incomplete: { label: '结果不完整' },
  expired: { label: '执行超时' },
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
