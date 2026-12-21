import type { ApiSchemas } from '../../api/client';

export type GenerationAvailability = ApiSchemas['Availability'];
export type GenerationDetail = ApiSchemas['app__api__v1__generations__Detail'];
export type GenerationAttempt = ApiSchemas['Attempt'];
export type GenerationEvidence = ApiSchemas['Evidence'];
export type GenerationCheck = ApiSchemas['Check'];
export type GenerationCleanup = ApiSchemas['Cleanup'];
export type GenerationDiffSummary = ApiSchemas['DiffSummary'];
export type PlaywrightDiff = ApiSchemas['PlaywrightDiff'];
export type PlaywrightIntent = ApiSchemas['PlaywrightIntent'];
export type UIResult = ApiSchemas['UIResult'];
export type UIBlocker = NonNullable<GenerationEvidence['ui_blocker']>;
export type UIFailureStep = NonNullable<UIResult['failure_step']>;
export type NativeIntent = ApiSchemas['NativeIntent'];
export type ApprovedNative = ApiSchemas['ApprovedNative'];
export type GenerationStart = ApiSchemas['Start'];
export type GenerationRetry = ApiSchemas['Retry'];

export function isPytestNativeIntent(
  intent: ApprovedNative['intent'] | null | undefined,
): intent is NativeIntent {
  return Boolean(intent && 'expected_status' in intent && 'client' in intent);
}

export function isPlaywrightNativeIntent(
  intent: ApprovedNative['intent'] | null | undefined,
): intent is PlaywrightIntent {
  return Boolean(intent && 'framework' in intent && intent.framework === 'playwright');
}

export function isPytestDiffSummary(
  diff: GenerationEvidence['diff'],
): diff is GenerationDiffSummary {
  return Boolean(diff && 'expected_status' in diff && 'fixture' in diff);
}

export function isPlaywrightDiff(
  diff: GenerationEvidence['diff'],
): diff is PlaywrightDiff {
  return Boolean(diff && 'intent_sha256' in diff && 'tracked' in diff);
}

export type AttemptStatus = GenerationAttempt['status'];
export type FailureKind = NonNullable<GenerationCheck['failure']>;
export type InterruptionKind = NonNullable<GenerationEvidence['interruption']>;
export type ResidueStatus = GenerationCleanup['residue'];

export interface ReasonMeta {
  code: string;
  label: string;
  detail: string;
}

export const AVAILABILITY_REASON_META: Record<string, { label: string; detail: string }> = {
  native_generation_not_authorized: {
    label: '未授权 pytest 原生生成意图',
    detail:
      '需在确认场景时附带经审核的 Fixture、客户端类、方法、关联回归测试与预期状态码意图。若当前版本已无意图确认，请编辑修订后点击「确认并授权生成」重新确认。',
  },
  approval_required: {
    label: '场景尚未确认或存在未解决阻塞项',
    detail: '仅已确认且无阻塞项的场景版本可发起生成任务，请先完成审核确认。',
  },
  unsupported_framework: {
    label: '当前框架暂不支持',
    detail: '目前仅支持 pytest（API）与 Playwright TS（UI）的原生测试生成与隔离验证。',
  },
  stale: {
    label: '知识快照或场景版本已过期',
    detail: '底层工程知识快照、备注或仓库配置已变更，或场景已产生新版本。请基于最新快照重新设计与确认。',
  },
};

export function describeAvailabilityReason(
  code: string,
  framework?: 'pytest' | 'playwright',
): ReasonMeta {
  if (code === 'native_generation_not_authorized' && framework === 'playwright') {
    return {
      code,
      label: '未授权 Playwright 原生生成意图',
      detail:
        '需在确认场景时附带经审核的自定义 test 入口、Fixture、页面对象 PO（及可选组件）、页面动作、数据清理助手（写入场景必填）与关联流程回归测试。请点击「确认并授权生成」完成授权。',
    };
  }
  const known = AVAILABILITY_REASON_META[code];
  if (known) {
    return { code, ...known };
  }
  return {
    code,
    label: code,
    detail: '当前场景不满足原生测试生成条件，请刷新状态后核查。',
  };
}

export const UI_BLOCKER_META: Record<UIBlocker, { label: string; detail: string }> = {
  binding: {
    label: 'PO / 组件 / 自定义入口绑定阻断',
    detail:
      '目标提交下的自定义 test 入口、页面对象 PO、组合组件、公开动作或关联回归测试绑定未通过复核（可能存在同名歧义、重复标题、符号变更或缺少公开动作）。请人工核查工程索引，不绕过 PO 手写定位器。',
  },
  missing_residue_probe: {
    label: '缺少服务端残留校验探针',
    detail:
      '当前 UI 场景启用了数据跟踪清理（track），但 CI 运行器未提供服务端残留核验探针，无法证明测试写入的资源已从服务端消失，已阻断继续执行与发布。',
  },
};

export const UI_FAILURE_STEP_META: Record<
  UIFailureStep,
  { label: string; scenarioStep: string; desc: string }
> = {
  preview: {
    label: '预览环境启动失败',
    scenarioStep: '前置环境 · 独立预览服务',
    desc: '独立预览环境或 webServer 未能正常启动，尚未进入场景页面操作与业务断言，不属于产品断言缺陷。',
  },
  collection: {
    label: '测试收集失败',
    scenarioStep: '测试发现 · 目标文件与标题',
    desc: 'Playwright 未精确收集到唯一的目标测试标题，或存在重复标题/收集错误。',
  },
  action: {
    label: '页面操作失败',
    scenarioStep: '场景操作 · PO / 组件方法',
    desc: '执行页面交互动作时失败（可能是定位器变化、超时、前置状态或 PO 方法异常）。',
  },
  assertion: {
    label: '期望断言失败',
    scenarioStep: '场景期望 · 业务结果校验',
    desc: '已审核的业务结果断言未通过，请保留现场证据并核查被测产品或预期依据。',
  },
  cleanup: {
    label: '数据清理失败',
    scenarioStep: '数据清理 · 资源回收与残留校验',
    desc: 'UI 写入资源未完成跟踪清理或服务端仍检测到残留，发布已阻断。',
  },
  runner: {
    label: 'Runner 执行异常',
    scenarioStep: 'CI Runner · 隔离执行环境',
    desc: '受控 Runner 或 Playwright 报告解析过程发生异常、中断或非零重试。',
  },
};

export const PRIVATE_ARTIFACT_RETENTION_DAYS = 7;

export type PrivateScreenshotLinkState =
  | 'none'
  | 'valid'
  | 'expired_retention'
  | 'expired_lease'
  | 'missing_link';

export function getPrivateScreenshotLinkState(
  attempt: GenerationAttempt,
  screenshotSha256: string | null | undefined,
  safeReportUrl: string | null,
): { state: PrivateScreenshotLinkState; label: string; detail: string } {
  if (!screenshotSha256) {
    return {
      state: 'none',
      label: '无截图',
      detail: '',
    };
  }
  if (attempt.status === 'expired') {
    return {
      state: 'expired_lease',
      label: '私有截图链接已过期',
      detail: 'Runner 租约已过期失效，关联私有截图链接不可访问，仅保留 SHA-256 指纹供审计。请重新验证以获取新截图。',
    };
  }
  const createdMs = new Date(attempt.created_at).getTime();
  const maxAgeMs = PRIVATE_ARTIFACT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  if (!Number.isNaN(createdMs) && Date.now() - createdMs > maxAgeMs) {
    return {
      state: 'expired_retention',
      label: '私有截图链接已过期',
      detail: `该次验证已超过 ${PRIVATE_ARTIFACT_RETENTION_DAYS} 天 CI 私有制品保留期，私有截图链接已过期。仅保留 SHA-256 指纹用于审计；如需查看最新现场截图，请重新执行验证。`,
    };
  }
  if (!safeReportUrl) {
    return {
      state: 'missing_link',
      label: '私有截图链接已过期',
      detail: '关联的 GitHub Actions 私有制品链接已失效或不可用，仅保留截图 SHA-256 指纹。请核查仓库制品保留策略或重新触发验证。',
    };
  }
  return {
    state: 'valid',
    label: '私有制品可访问',
    detail: `截图保存在受控 GitHub Actions 私有制品中（需仓库访问权限，默认保留 ${PRIVATE_ARTIFACT_RETENTION_DAYS} 天），平台不公开托管截图原图。`,
  };
}

export interface UiStepMapping {
  title: string;
  phaseLabel: string;
  scenarioStep: string;
  stepDetail: string;
  symbols: Array<{ role: string; sid: string; label: string }>;
}

export function mapUiResultToScenarioStep(
  uiResult: UIResult,
  index: number,
  allUi: UIResult[],
  detail: GenerationDetail,
  symbolNameMap: Map<string, string>,
): UiStepMapping {
  const approvedIntent = isPlaywrightNativeIntent(detail.approval.evidence.native?.intent)
    ? detail.approval.evidence.native.intent
    : null;
  const design = detail.approval.evidence.design;

  const validatingIdx =
    uiResult.phase === 'validating'
      ? allUi.slice(0, index + 1).filter((item) => item.phase === 'validating').length
      : 0;

  const phaseLabel =
    uiResult.phase === 'collecting'
      ? '测试收集 (--list)'
      : uiResult.phase === 'validating'
        ? `第 ${validatingIdx} 次验证`
        : uiResult.phase === 'regression'
          ? '关联流程回归'
          : '反例验证';

  const nameOf = (sid: string) => symbolNameMap.get(sid) ?? formatShortHash(sid);

  const actionSymbols: Array<{ role: string; sid: string; label: string }> = approvedIntent
    ? [
        { role: 'PO', sid: approvedIntent.page, label: nameOf(approvedIntent.page) },
        ...(approvedIntent.field
          ? [{ role: '字段', sid: approvedIntent.field, label: nameOf(approvedIntent.field) }]
          : []),
        ...(approvedIntent.component
          ? [{ role: '组件', sid: approvedIntent.component, label: nameOf(approvedIntent.component) }]
          : []),
        { role: '动作', sid: approvedIntent.method, label: nameOf(approvedIntent.method) },
      ]
    : [];

  const cleanupSymbols: Array<{ role: string; sid: string; label: string }> =
    approvedIntent?.data_fixture && approvedIntent?.track
      ? [
          {
            role: '数据助手',
            sid: approvedIntent.data_fixture,
            label: nameOf(approvedIntent.data_fixture),
          },
          { role: '跟踪清理', sid: approvedIntent.track, label: nameOf(approvedIntent.track) },
        ]
      : [];

  const step = uiResult.failure_step;
  if (step === 'preview') {
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.preview.label}`,
      phaseLabel,
      scenarioStep: UI_FAILURE_STEP_META.preview.scenarioStep,
      stepDetail: `测试根 ${detail.request.root} 的独立预览环境启动失败，未进入页面操作或断言。`,
      symbols: [],
    };
  }
  if (step === 'collection') {
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.collection.label}`,
      phaseLabel,
      scenarioStep: UI_FAILURE_STEP_META.collection.scenarioStep,
      stepDetail: `目标文件 ${detail.request.target_path}`,
      symbols: approvedIntent
        ? [{ role: '入口', sid: approvedIntent.entry, label: nameOf(approvedIntent.entry) }]
        : [],
    };
  }
  if (step === 'action') {
    const ops = [design?.operation, design?.condition, design?.partition].filter(Boolean).join(' · ');
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.action.label}`,
      phaseLabel,
      scenarioStep: design?.operation ? `场景操作：${design.operation}` : UI_FAILURE_STEP_META.action.scenarioStep,
      stepDetail: ops || '对应页面对象 PO / 组件调用步骤',
      symbols: actionSymbols,
    };
  }
  if (step === 'assertion') {
    const exp = design?.expectations?.[0];
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.assertion.label}`,
      phaseLabel,
      scenarioStep: exp ? `场景期望：${exp.expected}` : UI_FAILURE_STEP_META.assertion.scenarioStep,
      stepDetail: exp ? `期望依据来源：${exp.source}` : '对应已审核的期望断言步骤',
      symbols: actionSymbols.slice(-1),
    };
  }
  if (step === 'cleanup') {
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.cleanup.label}`,
      phaseLabel,
      scenarioStep: design?.cleanup ? `数据清理：${design.cleanup}` : UI_FAILURE_STEP_META.cleanup.scenarioStep,
      stepDetail: '对应数据跟踪清理与服务端残留检查步骤',
      symbols: cleanupSymbols,
    };
  }
  if (step === 'runner') {
    return {
      title: `${phaseLabel} · ${UI_FAILURE_STEP_META.runner.label}`,
      phaseLabel,
      scenarioStep: UI_FAILURE_STEP_META.runner.scenarioStep,
      stepDetail: 'CI Runner 或报告采集阶段异常',
      symbols: [],
    };
  }

  // Passed UIResult step mapping
  if (uiResult.phase === 'collecting') {
    return {
      title: `${phaseLabel} · 通过`,
      phaseLabel,
      scenarioStep: `测试发现：${detail.request.target_path}`,
      stepDetail: '精确收集到目标测试标题',
      symbols: approvedIntent
        ? [{ role: '入口', sid: approvedIntent.entry, label: nameOf(approvedIntent.entry) }]
        : [],
    };
  }
  if (uiResult.phase === 'regression') {
    return {
      title: `${phaseLabel} · 通过`,
      phaseLabel,
      scenarioStep: '关联存量 UI 流程回归',
      stepDetail: '与当前测试入口/Fixture 关联的存量流程通过',
      symbols: approvedIntent
        ? [{ role: '流程', sid: approvedIntent.regression, label: nameOf(approvedIntent.regression) }]
        : [],
    };
  }
  if (uiResult.phase === 'counterexample') {
    return {
      title: `${phaseLabel} · 未完成预期断言失败`,
      phaseLabel,
      scenarioStep: '反例验证（须检出断言失败）',
      stepDetail: '反例运行未在指定断言处失败',
      symbols: [],
    };
  }
  return {
    title: `${phaseLabel} · 通过`,
    phaseLabel,
    scenarioStep: design?.operation ? `场景操作与期望：${design.operation}` : '独立浏览器上下文验证',
    stepDetail: design?.expectations?.[0] ? `预期：${design.expectations[0].expected}` : '禁用重试单次通过',
    symbols: actionSymbols,
  };
}

export interface PlaywrightSymbolLike {
  sid: string;
  name: string;
  kind: string;
  path: string;
  signature: string;
  scope: string;
  source_url?: string | null;
  dependency_ids: string[];
  cleanup?: string[];
  cleanup_status?: string | null;
  unresolved?: string[];
}

export interface PlaywrightCapabilityGap {
  code:
    | 'missing_entry'
    | 'missing_fixture'
    | 'missing_page'
    | 'ambiguous_page'
    | 'unresolved_page'
    | 'missing_action'
    | 'missing_cleanup_helper';
  title: string;
  detail: string;
  sourcePath?: string;
  sid?: string;
  sourceUrl?: string | null;
}

export interface PlaywrightCapabilitySummary {
  entries: PlaywrightSymbolLike[];
  fixtures: PlaywrightSymbolLike[];
  pages: PlaywrightSymbolLike[];
  locators: PlaywrightSymbolLike[];
  components: PlaywrightSymbolLike[];
  methods: PlaywrightSymbolLike[];
  dataFixtures: PlaywrightSymbolLike[];
  trackMethods: PlaywrightSymbolLike[];
  pageActionsBySid: Map<string, PlaywrightSymbolLike[]>;
  ambiguousPageNames: string[];
  gaps: PlaywrightCapabilityGap[];
}

export function analyzePlaywrightSymbols(
  allSymbols: PlaywrightSymbolLike[],
  selectedSymbolIds?: string[],
  rootCleanup?: string,
): PlaywrightCapabilitySummary {
  const selectedSet =
    selectedSymbolIds && selectedSymbolIds.length > 0 ? new Set(selectedSymbolIds) : null;
  const scoped = selectedSet ? allSymbols.filter((s) => selectedSet.has(s.sid)) : allSymbols;

  const entries = scoped.filter((s) => s.kind === 'custom_test');
  const fixtures = scoped.filter((s) => s.kind === 'fixture');
  const pages = scoped.filter((s) => s.kind === 'page' || s.kind === 'class');
  const locators = scoped.filter((s) => s.kind === 'locator');
  const components = scoped.filter((s) => s.kind === 'component' || s.kind === 'class');
  const methods = scoped.filter((s) => s.kind === 'method');

  const allBySid = new Map(allSymbols.map((s) => [s.sid, s]));
  const pageNameCounts = new Map<string, number>();
  for (const p of pages) {
    pageNameCounts.set(p.name, (pageNameCounts.get(p.name) ?? 0) + 1);
  }
  const ambiguousPageNames = Array.from(pageNameCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([name]) => name);

  // Map each page/component to its reachable public actions (methods)
  const pageActionsBySid = new Map<string, PlaywrightSymbolLike[]>();
  for (const page of pages) {
    const direct = methods.filter((m) => page.dependency_ids.includes(m.sid));
    const viaComponents: PlaywrightSymbolLike[] = [];
    for (const depSid of page.dependency_ids) {
      const loc = allBySid.get(depSid);
      if (!loc || loc.kind !== 'locator') continue;
      for (const compSid of loc.dependency_ids) {
        const comp = allBySid.get(compSid);
        if (!comp || (comp.kind !== 'component' && comp.kind !== 'class')) continue;
        for (const m of methods) {
          if (comp.dependency_ids.includes(m.sid) && !viaComponents.some((x) => x.sid === m.sid)) {
            viaComponents.push(m);
          }
        }
      }
    }
    pageActionsBySid.set(page.sid, [...direct, ...viaComponents]);
  }

  // Data fixture & track method detection
  const entryDepSet = new Set(entries.flatMap((e) => e.dependency_ids));
  const dataFixtures = fixtures.filter((f) => entryDepSet.size === 0 || entryDepSet.has(f.sid));
  const trackMethods: PlaywrightSymbolLike[] = [];
  for (const df of dataFixtures) {
    for (const depSid of df.dependency_ids) {
      const helper = allBySid.get(depSid);
      if (!helper) continue;
      for (const m of methods) {
        if (helper.dependency_ids.includes(m.sid) && !trackMethods.some((x) => x.sid === m.sid)) {
          trackMethods.push(m);
        }
      }
    }
  }

  const gaps: PlaywrightCapabilityGap[] = [];
  if (entries.length === 0) {
    gaps.push({
      code: 'missing_entry',
      title: '缺少自定义 test 入口 (custom_test)',
      detail: '未识别到或未在当前场景中选用 Playwright 自定义 test 入口。请检查测试根 helper_paths 并重新同步，不要在前端手写导入配置。',
    });
  }
  if (fixtures.length === 0) {
    gaps.push({
      code: 'missing_fixture',
      title: '缺少自定义 Fixture',
      detail: '未找到可供页面对象绑定的自定义 Fixture。',
    });
  }
  if (pages.length === 0) {
    gaps.push({
      code: 'missing_page',
      title: '缺少页面对象 (Page Object)',
      detail: '未识别到可用的 Page Object（page/class）。首版不自动新增公共 PO，请先在仓库封装并同步快照。',
    });
  }
  for (const dupName of ambiguousPageNames) {
    const dupPages = pages.filter((p) => p.name === dupName);
    gaps.push({
      code: 'ambiguous_page',
      title: `页面对象 PO 存在同名歧义：${dupName}`,
      detail: `在当前作用域下检测到 ${dupPages.length} 个同名对象（${dupPages.map((p) => p.path).join('、')}），请人工确认唯一来源，禁止猜测或拼装定位器。`,
      sourcePath: dupPages[0]?.path,
      sid: dupPages[0]?.sid,
      sourceUrl: dupPages[0]?.source_url,
    });
  }
  for (const p of pages) {
    if (p.unresolved && p.unresolved.length > 0) {
      gaps.push({
        code: 'unresolved_page',
        title: `页面对象存在未解析动态引用：${p.name}`,
        detail: `${p.path} 中存在动态封装或未解析字段（${p.unresolved.slice(0, 3).join('、')}），需人工核查后再授权。`,
        sourcePath: p.path,
        sid: p.sid,
        sourceUrl: p.source_url,
      });
    }
    const actions = pageActionsBySid.get(p.sid) ?? [];
    if (actions.length === 0) {
      const allActionsForPage = allSymbols.filter(
        (m) => m.kind === 'method' && p.dependency_ids.includes(m.sid),
      );
      gaps.push({
        code: 'missing_action',
        title: `没有可用页面动作：${p.name}`,
        detail:
          selectedSet && allActionsForPage.length > 0
            ? `来源 ${p.path} 已存在 ${allActionsForPage.length} 个公开方法，但未选入当前场景设计的 symbol_ids。请点击「编辑设计」补充选用对应方法。`
            : `来源 ${p.path} 及其组合组件未暴露可用的公开页面动作（method）。首版不绕过 PO 手写定位器，也不自动新增公共 PO。`,
        sourcePath: p.path,
        sid: p.sid,
        sourceUrl: p.source_url,
      });
    }
  }
  if (rootCleanup && rootCleanup !== 'read_only' && trackMethods.length === 0) {
    gaps.push({
      code: 'missing_cleanup_helper',
      title: '缺少数据跟踪与清理助手 (data_fixture → track)',
      detail: `当前测试根清理策略为 ${rootCleanup}（非只读），必须绑定可跟踪并清理测试数据的 Fixture 及 track 方法，否则禁止授权与发布。`,
    });
  }

  return {
    entries,
    fixtures,
    pages,
    locators,
    components,
    methods,
    dataFixtures,
    trackMethods,
    pageActionsBySid,
    ambiguousPageNames,
    gaps,
  };
}

export interface AttemptStatusMeta {
  label: string;
  cls: string;
  dot: string;
  desc: string;
  active: boolean;
  terminal: boolean;
}

export const ATTEMPT_STATUS_META: Record<AttemptStatus, AttemptStatusMeta> = {
  waiting: {
    label: '等候 Runner',
    cls: 'pill',
    dot: 'warn',
    desc: '任务已入队，等待受信 CI Runner 领取。平台不代跑仓库代码。',
    active: true,
    terminal: false,
  },
  generating: {
    label: '生成中',
    cls: 'pill',
    dot: 'warn',
    desc: '受信 CI Runner 已领取租约，正通过白名单 AST 模板生成 pytest 测试文件。',
    active: true,
    terminal: false,
  },
  collecting: {
    label: '测试收集中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在执行 pytest --collect-only 校验新测试是否被准确收集。',
    active: true,
    terminal: false,
  },
  checking: {
    label: '项目检查中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在运行项目静态/规范检查。',
    active: true,
    terminal: false,
  },
  validating: {
    label: '三次验证中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在关闭重试的情况下连续执行目标测试 3 次。',
    active: true,
    terminal: false,
  },
  regression: {
    label: '相关回归中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在运行与所用 Fixture 关联的存量回归测试。',
    active: true,
    terminal: false,
  },
  counterexample: {
    label: '反例验证中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在注入可控故障验证新断言确实能够检出失败。',
    active: true,
    terminal: false,
  },
  cleanup: {
    label: '数据清理中',
    cls: 'pill',
    dot: 'warn',
    desc: '正在逆序回收已登记资源并核验环境残留。',
    active: true,
    terminal: false,
  },
  verified: {
    label: '已验证通过',
    cls: 'pill ok',
    dot: 'ok',
    desc: '隔离验证、反例检查与数据清理全部通过，候选保留在受控 CI 私有制品中。',
    active: false,
    terminal: true,
  },
  assertion_failed: {
    label: '断言失败（产品缺陷）',
    cls: 'pill bad',
    dot: 'bad',
    desc: '目标或回归测试触发断言失败，已保留现场证据供排查，不可重试绕过或跳过。',
    active: false,
    terminal: true,
  },
  cleanup_blocked: {
    label: '清理阻断（不可跳过）',
    cls: 'pill bad',
    dot: 'bad',
    desc: '资源未完整回收、残留状态为 present/unknown 或缺少环境回收证明，严禁发布或从前端跳过清理。',
    active: false,
    terminal: true,
  },
  blocked: {
    label: '门禁阻断',
    cls: 'pill warn',
    dot: 'warn',
    desc: '收集数不符、存在跳过/重试、项目检查非零或反例未如期失败，已阻断发布。',
    active: false,
    terminal: true,
  },
  failed: {
    label: '执行失败（可重试）',
    cls: 'pill bad',
    dot: 'bad',
    desc: '执行器中断、超时或前置 setup 异常，属可恢复问题，可发起重试。',
    active: false,
    terminal: true,
  },
  expired: {
    label: '租约过期（可重试）',
    cls: 'pill warn',
    dot: 'warn',
    desc: 'Runner 租约超时未续租或未回报，旧租约结果已被拒绝，可发起重试。',
    active: false,
    terminal: true,
  },
};

export const FAILURE_KIND_LABEL: Record<FailureKind, string> = {
  setup: '前置准备失败 (setup)',
  assertion: '断言失败 (assertion)',
  teardown: '后置清理失败 (teardown)',
  runner: '运行器异常 (runner)',
  interrupted: '执行中断 (interrupted)',
};

export const INTERRUPTION_LABEL: Record<InterruptionKind, string> = {
  runner: 'CI Runner 异常',
  interrupted: '执行被中断',
  timeout: '任务超时',
};

export const RESIDUE_META: Record<ResidueStatus, { label: string; cls: string }> = {
  absent: { label: '无残留 (absent)', cls: 'pill ok' },
  present: { label: '存在残留 (present)', cls: 'pill bad' },
  unknown: { label: '残留未知 (unknown)', cls: 'pill bad' },
};

export const SELECTION_LABEL: Record<GenerationDiffSummary['selection'], string> = {
  reviewed: '按人工审核固定',
  gateway: 'CI 侧网关在授权范围选定',
};

export type PipelineStageKey =
  | 'waiting'
  | 'generating'
  | 'collecting'
  | 'checking'
  | 'validating'
  | 'regression'
  | 'counterexample'
  | 'cleanup';

export type PipelineStageVisual = 'done' | 'active' | 'failed' | 'blocked' | 'pending';

export interface PipelineStageState {
  key: PipelineStageKey;
  label: string;
  state: PipelineStageVisual;
  summary: string;
}

const ACTIVE_ORDER: PipelineStageKey[] = [
  'waiting',
  'generating',
  'collecting',
  'checking',
  'validating',
  'regression',
  'counterexample',
  'cleanup',
];

export const PIPELINE_STAGES: Array<{ key: PipelineStageKey; label: string }> = [
  { key: 'waiting', label: '等候 Runner' },
  { key: 'generating', label: '生成' },
  { key: 'collecting', label: '测试收集' },
  { key: 'checking', label: '项目检查' },
  { key: 'validating', label: '三次验证' },
  { key: 'regression', label: '相关回归' },
  { key: 'counterexample', label: '反例验证' },
  { key: 'cleanup', label: '数据清理' },
];

export function isCheckPassed(
  check: GenerationCheck | null | undefined,
  expected: number,
): boolean {
  if (!check) return false;
  return (
    check.collected === expected &&
    expected > 0 &&
    check.passed === expected &&
    check.skipped === 0 &&
    check.retries === 0 &&
    check.exit_code === 0 &&
    check.failure === null
  );
}

export function isCollectionPassed(
  check: GenerationCheck | null | undefined,
  expected: number,
): boolean {
  if (!check) return false;
  return (
    check.collected === expected &&
    expected > 0 &&
    check.passed === 0 &&
    check.skipped === 0 &&
    check.retries === 0 &&
    check.exit_code === 0 &&
    check.failure === null
  );
}

export function isCounterexamplePassed(
  check: GenerationCheck | null | undefined,
  expected: number,
): boolean {
  if (!check) return false;
  return (
    check.collected === expected &&
    expected > 0 &&
    check.exit_code === 1 &&
    check.failure === 'assertion' &&
    check.passed === 0 &&
    check.skipped === 0 &&
    check.retries === 0
  );
}

export interface FirstFailureInfo {
  stage: string;
  failure: FailureKind | InterruptionKind | 'cleanup' | 'exit_code' | 'preview' | 'ui_blocker';
  failureLabel: string;
  exitCode: number | null;
  detail: string;
}

export interface EvidenceAnalysis {
  isPlaywright: boolean;
  targetsPassedCount: number;
  targetsAllPassed: boolean;
  collectionPassed: boolean;
  projectCheckPassed: boolean;
  regressionPassed: boolean;
  counterexamplePassed: boolean;
  cleanupPassed: boolean;
  uiResiduePassed: boolean;
  uiSequencePassed: boolean;
  cleanupAbsentCount: number;
  uniqueCleanupHashCount: number;
  cleanupLastIsEnv: boolean;
  cleanupEarlierHasEnv: boolean;
  targetsPassedButCleanupBlocked: boolean;
  hasPreviewFailure: boolean;
  firstFailure: FirstFailureInfo | null;
  gateIssues: string[];
}

const EXPECTED_UI_PHASES = [
  'collecting',
  'validating',
  'validating',
  'validating',
  'regression',
  'counterexample',
] as const;

export function analyzeEvidence(
  detail: GenerationDetail,
  attempt: GenerationAttempt,
): EvidenceAnalysis {
  const ev = attempt.evidence;
  const expected = detail.expected_collection;
  const isPlaywright =
    detail.request.framework === 'playwright' ||
    isPlaywrightNativeIntent(detail.approval.evidence.native?.intent) ||
    isPlaywrightDiff(ev?.diff) ||
    Boolean(ev?.ui && ev.ui.length > 0) ||
    Boolean(ev?.ui_blocker);

  if (!ev) {
    return {
      isPlaywright,
      targetsPassedCount: 0,
      targetsAllPassed: false,
      collectionPassed: false,
      projectCheckPassed: false,
      regressionPassed: false,
      counterexamplePassed: false,
      cleanupPassed: false,
      uiResiduePassed: true,
      uiSequencePassed: false,
      cleanupAbsentCount: 0,
      uniqueCleanupHashCount: 0,
      cleanupLastIsEnv: false,
      cleanupEarlierHasEnv: false,
      targetsPassedButCleanupBlocked: false,
      hasPreviewFailure: false,
      firstFailure: null,
      gateIssues:
        attempt.status === 'waiting'
          ? ['等候受信 CI Runner 领取任务']
          : attempt.status === 'expired'
            ? ['Runner 租约已过期，未收到最终证据']
            : [],
    };
  }

  const uiList = ev.ui ?? [];
  const isTrackedUi = isPlaywrightDiff(ev.diff) && ev.diff.tracked;
  const nonCollectUi = uiList.filter((x) => x.phase !== 'collecting');
  const uiResiduePassed =
    !isTrackedUi || (nonCollectUi.length > 0 && nonCollectUi.every((x) => x.residue === 'absent'));
  const hasPreviewFailure = uiList.some((x) => x.failure_step === 'preview');

  const uiSequencePassed =
    !isPlaywrightDiff(ev.diff) ||
    (uiList.length === EXPECTED_UI_PHASES.length &&
      uiList.every((x, i) => x.phase === EXPECTED_UI_PHASES[i] && Boolean(x.report_sha256)) &&
      uiList.slice(0, -1).every((x) => !x.failure_step) &&
      uiList[uiList.length - 1]?.failure_step === 'assertion');

  const collectionPassed = isCollectionPassed(ev.collection, expected);
  const projectCheckPassed = ev.project_exit_code === 0;
  const targetsPassedCount = ev.targets.filter((t) => isCheckPassed(t, expected)).length;
  const targetsAllPassed = ev.targets.length === 3 && targetsPassedCount === 3;
  const regressionPassed = isCheckPassed(ev.regression, expected);
  const counterexamplePassed = isCounterexamplePassed(ev.counterexample, expected);

  const uniqueHashes = new Set(ev.cleanup.map((c) => c.resource_hash));
  const cleanupAbsentCount = ev.cleanup.filter(
    (c) => c.removed && c.residue === 'absent',
  ).length;
  const cleanupLastIsEnv =
    ev.cleanup.length > 0 && ev.cleanup[ev.cleanup.length - 1]?.kind === 'environment';
  const cleanupEarlierHasEnv = ev.cleanup
    .slice(0, -1)
    .some((c) => c.kind === 'environment');

  const cleanupPassed =
    uiResiduePassed &&
    ev.cleanup.length > 0 &&
    ev.registered_count > 0 &&
    ev.cleanup.length === ev.registered_count &&
    uniqueHashes.size === ev.registered_count &&
    cleanupAbsentCount === ev.cleanup.length &&
    cleanupLastIsEnv &&
    !cleanupEarlierHasEnv;

  const targetsPassedButCleanupBlocked =
    targetsAllPassed && (attempt.status === 'cleanup_blocked' || !cleanupPassed);

  const gateIssues: string[] = [];

  if (ev.ui_blocker) {
    gateIssues.push(`${UI_BLOCKER_META[ev.ui_blocker].label}：${UI_BLOCKER_META[ev.ui_blocker].detail}`);
  }

  if (hasPreviewFailure) {
    gateIssues.push('预览环境启动失败（failure_step=preview）：独立服务未就绪，未进入业务断言');
  }

  if (!ev.collection) {
    gateIssues.push('缺少测试收集 (collection) 证据');
  } else if (ev.collection.collected === 0) {
    gateIssues.push(`收集为零：预计收集 ${expected} 条，实际收集 0 条`);
  } else if (ev.collection.collected !== expected) {
    gateIssues.push(
      `收集数量不符：预计收集 ${expected} 条，实际收集 ${ev.collection.collected} 条`,
    );
  } else if (ev.collection.failure) {
    gateIssues.push(`测试收集阶段失败：${FAILURE_KIND_LABEL[ev.collection.failure]}`);
  } else if (ev.collection.skipped > 0 || ev.collection.retries > 0 || ev.collection.exit_code !== 0) {
    gateIssues.push(
      `测试收集存在异常（exit=${ev.collection.exit_code}, skipped=${ev.collection.skipped}, retries=${ev.collection.retries}）`,
    );
  } else if (ev.collection.passed !== 0) {
    gateIssues.push(`收集检查不应执行用例（passed=${ev.collection.passed}）`);
  }

  if (ev.project_exit_code === null) {
    gateIssues.push(
      isPlaywright
        ? '缺少 TypeScript 类型检查退出码 (tsc --noEmit)'
        : '缺少项目检查退出码 (project_exit_code)',
    );
  } else if (ev.project_exit_code !== 0) {
    gateIssues.push(
      isPlaywright
        ? `TypeScript 类型检查失败（tsc 退出码 ${ev.project_exit_code}）`
        : `项目检查失败（退出码 ${ev.project_exit_code}）`,
    );
  }

  if (ev.targets.length !== 3) {
    gateIssues.push(`三次验证记录不足：仅记录 ${ev.targets.length}/3 次`);
  }
  ev.targets.forEach((t, idx) => {
    if (!isCheckPassed(t, expected)) {
      const bits: string[] = [];
      if (t.failure) bits.push(FAILURE_KIND_LABEL[t.failure]);
      if (t.collected !== expected) bits.push(`收集 ${t.collected}/${expected}`);
      if (t.passed !== expected) bits.push(`通过 ${t.passed}/${expected}`);
      if (t.skipped > 0) bits.push(`跳过 ${t.skipped}`);
      if (t.retries > 0) bits.push(`存在重试 ${t.retries}`);
      if (t.exit_code !== 0) bits.push(`exit=${t.exit_code}`);
      gateIssues.push(`第 ${idx + 1} 次验证未通过：${bits.join('，') || '未知原因'}`);
    }
  });

  if (!ev.regression) {
    gateIssues.push(isPlaywright ? '缺少关联流程回归验证记录' : '缺少相关回归验证记录');
  } else if (!regressionPassed) {
    const bits: string[] = [];
    if (ev.regression.failure) bits.push(FAILURE_KIND_LABEL[ev.regression.failure]);
    if (ev.regression.collected !== expected) bits.push(`收集 ${ev.regression.collected}/${expected}`);
    if (ev.regression.passed !== expected) bits.push(`通过 ${ev.regression.passed}/${expected}`);
    if (ev.regression.skipped > 0) bits.push(`跳过 ${ev.regression.skipped}`);
    if (ev.regression.retries > 0) bits.push(`存在重试 ${ev.regression.retries}`);
    if (ev.regression.exit_code !== 0) bits.push(`exit=${ev.regression.exit_code}`);
    gateIssues.push(
      `${isPlaywright ? '关联流程回归' : '相关回归'}未通过：${bits.join('，') || '未知原因'}`,
    );
  }

  if (!ev.counterexample) {
    gateIssues.push('缺少可控反例验证记录');
  } else if (!counterexamplePassed) {
    if (ev.counterexample.failure !== 'assertion' || ev.counterexample.exit_code !== 1) {
      gateIssues.push(
        `反例验证未按预期断言失败（exit=${ev.counterexample.exit_code}, failure=${ev.counterexample.failure ?? 'none'}），无法证明新断言有效`,
      );
    } else {
      gateIssues.push(
        `反例验证指标异常（collected=${ev.counterexample.collected}, passed=${ev.counterexample.passed}, skipped=${ev.counterexample.skipped}, retries=${ev.counterexample.retries}）`,
      );
    }
  }

  if (isPlaywrightDiff(ev.diff) && !uiSequencePassed) {
    gateIssues.push(
      'Playwright 6 阶段证据序列不完整或异常（须依次包含 collecting、3 次 validating、regression、counterexample 且均带 JSON 报告哈希）',
    );
  }

  if (isTrackedUi && !uiResiduePassed) {
    const badItems = nonCollectUi.filter((x) => x.residue !== 'absent');
    gateIssues.push(
      `UI 写入操作服务端残留核验未通过：${
        badItems.length > 0
          ? `${badItems.length} 个阶段残留状态为 present/unknown`
          : '缺少非收集阶段的服务端残留核验记录'
      }`,
    );
  }

  if (ev.interruption) {
    gateIssues.push(`执行发生中断：${INTERRUPTION_LABEL[ev.interruption]}`);
  }

  if (!ev.cleanup.length) {
    gateIssues.push('缺少数据清理与残留检查记录');
  } else {
    if (ev.cleanup.length !== ev.registered_count) {
      gateIssues.push(
        `清理记录数与已登记资源数不符（已回收记录 ${ev.cleanup.length} / 已登记 ${ev.registered_count}）`,
      );
    }
    if (uniqueHashes.size !== ev.registered_count) {
      gateIssues.push(
        `清理资源哈希去重后数量不足（唯一哈希 ${uniqueHashes.size} / 已登记 ${ev.registered_count}）`,
      );
    }
    const failedItems = ev.cleanup.filter((c) => !c.removed || c.residue !== 'absent');
    if (failedItems.length > 0) {
      gateIssues.push(
        `存在 ${failedItems.length} 项资源未完成清理或残留状态异常（present/unknown）`,
      );
    }
    if (!cleanupLastIsEnv) {
      gateIssues.push('清理链末尾缺少环境级回收证明 (kind=environment)');
    }
    if (cleanupEarlierHasEnv) {
      gateIssues.push('环境级回收 (environment) 必须位于逆序清理链最后一项');
    }
  }

  if (!ev.diff || !ev.candidate_sha256 || !ev.artifact_sha256 || ev.added_lines <= 0) {
    gateIssues.push('缺少脱敏差异摘要、候选哈希或私有制品哈希');
  }

  // First failure diagnosis
  let firstFailure: FirstFailureInfo | null = null;
  if (ev.ui_blocker) {
    firstFailure = {
      stage: 'Playwright 绑定与前置校验',
      failure: 'ui_blocker',
      failureLabel: UI_BLOCKER_META[ev.ui_blocker].label,
      exitCode: null,
      detail: UI_BLOCKER_META[ev.ui_blocker].detail,
    };
  }
  if (!firstFailure && hasPreviewFailure) {
    firstFailure = {
      stage: '独立预览环境启动',
      failure: 'preview',
      failureLabel: UI_FAILURE_STEP_META.preview.label,
      exitCode: null,
      detail: UI_FAILURE_STEP_META.preview.desc,
    };
  }

  const checkFirst = (stage: string, check: GenerationCheck | null | undefined) => {
    if (firstFailure || !check) return;
    if (check.failure) {
      firstFailure = {
        stage,
        failure: check.failure,
        failureLabel: FAILURE_KIND_LABEL[check.failure],
        exitCode: check.exit_code,
        detail: `退出码 ${check.exit_code}，收集 ${check.collected}，通过 ${check.passed}，跳过 ${check.skipped}，重试 ${check.retries}`,
      };
    } else if (check.exit_code !== 0) {
      firstFailure = {
        stage,
        failure: 'exit_code',
        failureLabel: `非零退出码 (${check.exit_code})`,
        exitCode: check.exit_code,
        detail: `收集 ${check.collected}，通过 ${check.passed}，跳过 ${check.skipped}，重试 ${check.retries}`,
      };
    }
  };

  checkFirst('测试收集', ev.collection);
  ev.targets.forEach((t, idx) => checkFirst(`第 ${idx + 1} 次验证`, t));
  checkFirst(isPlaywright ? '关联流程回归' : '相关回归', ev.regression);

  if (!firstFailure && ev.project_exit_code !== null && ev.project_exit_code !== 0) {
    firstFailure = {
      stage: isPlaywright ? 'TypeScript 类型检查 (tsc)' : '项目检查',
      failure: 'exit_code',
      failureLabel: isPlaywright
        ? `TypeScript 类型检查失败 (${ev.project_exit_code})`
        : `项目检查失败 (${ev.project_exit_code})`,
      exitCode: ev.project_exit_code,
      detail: isPlaywright
        ? `tsc --noEmit 返回退出码 ${ev.project_exit_code}`
        : `项目静态/规范检查返回退出码 ${ev.project_exit_code}`,
    };
  }
  if (!firstFailure && ev.counterexample && !counterexamplePassed) {
    firstFailure = {
      stage: '反例验证',
      failure: ev.counterexample.failure ?? 'exit_code',
      failureLabel: ev.counterexample.failure
        ? FAILURE_KIND_LABEL[ev.counterexample.failure]
        : '反例未按预期断言失败',
      exitCode: ev.counterexample.exit_code,
      detail: `预期 exit=1 且 failure=assertion；实际 exit=${ev.counterexample.exit_code}, failure=${ev.counterexample.failure ?? 'none'}, passed=${ev.counterexample.passed}`,
    };
  }
  if (!firstFailure && ev.interruption) {
    firstFailure = {
      stage: '运行器执行',
      failure: ev.interruption,
      failureLabel: INTERRUPTION_LABEL[ev.interruption],
      exitCode: null,
      detail: '任务未正常完成，可检查 Runner 状态后重试。',
    };
  }
  if (!firstFailure && !cleanupPassed) {
    firstFailure = {
      stage: '数据清理与残留检查',
      failure: 'cleanup',
      failureLabel: !uiResiduePassed
        ? 'UI 写入资源服务端残留未清除'
        : '清理未通过或存在残留',
      exitCode: null,
      detail: !uiResiduePassed
        ? 'UI 跟踪清理核验存在 present/unknown 残留或缺少核验记录，发布已阻断。'
        : ev.cleanup.length === 0
          ? '未上报任何清理与残留核验记录'
          : `已登记 ${ev.registered_count} 项，回收记录 ${ev.cleanup.length} 项，确认无残留 ${cleanupAbsentCount} 项`,
    };
  }

  return {
    isPlaywright,
    targetsPassedCount,
    targetsAllPassed,
    collectionPassed,
    projectCheckPassed,
    regressionPassed,
    counterexamplePassed,
    cleanupPassed,
    uiResiduePassed,
    uiSequencePassed,
    cleanupAbsentCount,
    uniqueCleanupHashCount: uniqueHashes.size,
    cleanupLastIsEnv,
    cleanupEarlierHasEnv,
    targetsPassedButCleanupBlocked,
    hasPreviewFailure,
    firstFailure,
    gateIssues,
  };
}

export function getPipelineStageStates(
  detail: GenerationDetail,
  attempt: GenerationAttempt,
): PipelineStageState[] {
  const analysis = analyzeEvidence(detail, attempt);
  const ev = attempt.evidence;
  const activeIdx = ACTIVE_ORDER.indexOf(attempt.status as PipelineStageKey);
  const expected = detail.expected_collection;

  return PIPELINE_STAGES.map(({ key, label: defaultLabel }, idx) => {
    const label = analysis.isPlaywright
      ? key === 'checking'
        ? '类型检查 (tsc)'
        : key === 'regression'
          ? '关联流程'
          : defaultLabel
      : defaultLabel;

    if (activeIdx >= 0) {
      const state: PipelineStageVisual =
        idx < activeIdx ? 'done' : idx === activeIdx ? 'active' : 'pending';
      return {
        key,
        label,
        state,
        summary: state === 'active' ? '进行中' : state === 'done' ? '已完成' : '待执行',
      };
    }

    if (attempt.status === 'verified') {
      const summary =
        key === 'collecting'
          ? `${ev?.collection?.collected ?? 0}/${expected}`
          : key === 'checking'
            ? `exit ${ev?.project_exit_code ?? 0}`
            : key === 'validating'
              ? `${analysis.targetsPassedCount}/3`
              : key === 'regression'
                ? '1/1 通过'
                : key === 'counterexample'
                  ? '检出失败'
                  : key === 'cleanup'
                    ? `${analysis.cleanupAbsentCount}/${ev?.registered_count ?? 0} 无残留`
                    : '已完成';
      return { key, label, state: 'done', summary };
    }

    if (!ev) {
      return {
        key,
        label,
        state: key === 'waiting' && attempt.status === 'expired' ? 'blocked' : 'pending',
        summary:
          key === 'waiting' && attempt.status === 'expired' ? '租约过期' : '未执行',
      };
    }

    switch (key) {
      case 'waiting':
        return { key, label, state: 'done', summary: '已领取' };
      case 'generating':
        return {
          key,
          label,
          state: ev.ui_blocker
            ? 'blocked'
            : ev.diff && ev.candidate_sha256
              ? 'done'
              : 'pending',
          summary: ev.ui_blocker
            ? ev.ui_blocker === 'binding'
              ? '绑定阻断'
              : '缺探针'
            : ev.added_lines > 0
              ? `+${ev.added_lines} 行`
              : '未完成',
        };
      case 'collecting':
        if (!ev.collection) return { key, label, state: 'pending', summary: '未执行' };
        return {
          key,
          label,
          state: analysis.collectionPassed ? 'done' : ev.collection.failure ? 'failed' : 'blocked',
          summary: `${ev.collection.collected}/${expected}`,
        };
      case 'checking':
        if (ev.project_exit_code === null) return { key, label, state: 'pending', summary: '未执行' };
        return {
          key,
          label,
          state: analysis.projectCheckPassed ? 'done' : 'failed',
          summary: `exit ${ev.project_exit_code}`,
        };
      case 'validating': {
        if (ev.targets.length === 0) return { key, label, state: 'pending', summary: '未执行' };
        const previewErr = (ev.ui ?? []).some(
          (x) => x.phase === 'validating' && x.failure_step === 'preview',
        );
        return {
          key,
          label,
          state: analysis.targetsAllPassed
            ? 'done'
            : ev.targets.some((t) => t.failure)
              ? 'failed'
              : 'blocked',
          summary: previewErr ? '服务启动失败' : `${analysis.targetsPassedCount}/3 通过`,
        };
      }
      case 'regression':
        if (!ev.regression) return { key, label, state: 'pending', summary: '未执行' };
        return {
          key,
          label,
          state: analysis.regressionPassed
            ? 'done'
            : ev.regression.failure
              ? 'failed'
              : 'blocked',
          summary: analysis.regressionPassed ? '通过' : '未通过',
        };
      case 'counterexample':
        if (!ev.counterexample) return { key, label, state: 'pending', summary: '未执行' };
        return {
          key,
          label,
          state: analysis.counterexamplePassed ? 'done' : 'blocked',
          summary: analysis.counterexamplePassed ? '已检出' : '异常',
        };
      case 'cleanup':
        if (!ev.cleanup.length) {
          return {
            key,
            label,
            state: 'blocked',
            summary: ev.registered_count > 0 ? `0/${ev.registered_count}` : '缺失证据',
          };
        }
        return {
          key,
          label,
          state: analysis.cleanupPassed ? 'done' : 'blocked',
          summary: !analysis.uiResiduePassed
            ? '服务端残留'
            : analysis.cleanupPassed
              ? `${analysis.cleanupAbsentCount}/${ev.registered_count} 无残留`
              : '阻断',
        };
    }
  });
}

const IDENTIFIER_REGEX = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const LITERAL_STR_REGEX = /^[\p{L}\p{N}_ -]{0,100}$/u;

export function validateNativeIntentArgKey(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return '参数名不能为空';
  if (!IDENTIFIER_REGEX.test(trimmed)) {
    return '参数名必须以英文字母开头，仅含字母/数字/下划线（最多 64 字符）';
  }
  return null;
}

export function validateNativeIntentArgValue(
  raw: string,
  valueType: 'string' | 'int',
): { valid: true; value: string | number } | { valid: false; error: string } {
  if (valueType === 'int') {
    const trimmed = raw.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return { valid: false, error: '整数参数必须是有效的整数' };
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num < -2147483648 || num > 2147483647) {
      return { valid: false, error: '整数范围需在 -2147483648 到 2147483647 之间' };
    }
    return { valid: true, value: num };
  }
  if (!LITERAL_STR_REGEX.test(raw)) {
    return {
      valid: false,
      error: '字符串字面量仅允许字母、数字、下划线、空格与连字符（最多 100 字符）',
    };
  }
  return { valid: true, value: raw };
}

export function formatShortHash(hash: string | null | undefined): string {
  if (!hash) return '--';
  return hash.length > 14 ? `${hash.slice(0, 10)}…${hash.slice(-4)}` : hash;
}

export {
  extractScenarioApiError,
  formatDateTime,
  formatShortSha,
  isAbortError,
  safeGithubUrl,
} from '../scenarios/scenarioUtils';
