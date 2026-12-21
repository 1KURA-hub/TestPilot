import type { ApiSchemas } from '../../api/client';

export type ScenarioDetail = ApiSchemas['ScenarioDetail'];
export type ScenarioCreate = ApiSchemas['ScenarioCreate'];
export type ScenarioReview = ApiSchemas['ScenarioReview'];
export type ScenarioDesign = ApiSchemas['ScenarioDesign'];
export type ScenarioExpectation = ApiSchemas['ScenarioExpectation'];
export type ScenarioRevision = ApiSchemas['ScenarioRevision'];
export type ScenarioAssessment = ApiSchemas['ScenarioAssessment'];
export type ScenarioInput = ApiSchemas['ScenarioInput'];
export type ScenarioMatch = ApiSchemas['ScenarioMatch'];
export type ScenarioReference = ApiSchemas['ScenarioReference'];
export type ScenarioReuse = ApiSchemas['ScenarioReuse'];
export type RepositoryView = ApiSchemas['RepositoryView'];
export type Progress = ApiSchemas['Progress'];
export type Entry = ApiSchemas['Entry'];
export type Annotation = ApiSchemas['Annotation'];
export type Document = ApiSchemas['Document'];

export const COVERAGE_META: Record<
  ScenarioAssessment['coverage'],
  { label: string; cls: string; desc: string }
> = {
  equivalent: {
    label: '已有等价用例',
    cls: 'pill warn',
    desc: '同一用例备注的操作、条件、输入分区与预期全部一致，建议优先核对并标记重复。',
  },
  partial: {
    label: '部分覆盖',
    cls: 'pill warn',
    desc: '已有用例命中部分维度，需核对差异后决定是否补充新场景。',
  },
  candidate: {
    label: '候选新增',
    cls: 'pill ok',
    desc: '未发现同条件的完整覆盖，仅为候选，仍需人工复核。',
  },
  insufficient: {
    label: '依据不足',
    cls: 'pill bad',
    desc: '需求、引用、依赖或快照不完整，仅可保留草稿，不可确认或发起生成。',
  },
};

export const STATUS_META: Record<
  ScenarioRevision['status'],
  { label: string; cls: string; dot: string; desc: string }
> = {
  draft: {
    label: '草稿',
    cls: 'pill warn',
    dot: 'warn',
    desc: '存在未解决阻塞项或依据不足，仅可保存草稿继续修订，禁止确认或生成脚本。',
  },
  pending: {
    label: '待审核',
    cls: 'pill',
    dot: '',
    desc: '已完成基础校验，等待人工核对覆盖关系、期望依据与清理方案。',
  },
  confirmed: {
    label: '已确认',
    cls: 'pill ok',
    dot: 'ok',
    desc: '仅冻结审核后的测试意图，不代表原生脚本已生成、已验证或已入库回归。',
  },
  rejected: {
    label: '已驳回',
    cls: 'pill bad',
    dot: 'bad',
    desc: '该场景设计已驳回。',
  },
  duplicate: {
    label: '已标记重复',
    cls: 'pill',
    dot: '',
    desc: '已标记为现有 Git 用例的重复场景。',
  },
};

export const ACTION_LABEL: Record<ScenarioRevision['action'], string> = {
  create: '发起设计',
  edit: '编辑修订',
  confirm: '确认场景',
  reject: '驳回',
  duplicate: '标记重复',
};

export const MODEL_STATUS_META: Record<
  ScenarioAssessment['model_status'],
  { label: string; cls: string; desc: string }
> = {
  generated: {
    label: 'AI 实时生成',
    cls: 'pill',
    desc: '通过 llm_gateway strict 结构化输出生成并通过服务端校验。',
  },
  cache: {
    label: 'AI 缓存命中',
    cls: 'pill ok',
    desc: '命中当前项目、知识快照与策略版本隔离的缓存。',
  },
  manual: {
    label: '手工编辑',
    cls: 'pill',
    desc: '由人工起草或编辑修订的场景意图。',
  },
  unavailable: {
    label: '模型不可用 · 降级草稿',
    cls: 'pill warn',
    desc: '当前模型服务不可用或达到配额上限，已保留检索到的覆盖、引用与符号证据，可手工补充。',
  },
};

export const KIND_LABEL: Record<ScenarioInput['kind'], string> = {
  requirement: '需求',
  api: '接口',
  change: '变更',
};

export const DIMENSION_LABEL: Record<string, string> = {
  operation: '操作',
  condition: '条件',
  partition: '输入分区',
  expectations: '预期',
};

export const ALL_DIMENSIONS = ['operation', 'condition', 'partition', 'expectations'] as const;

export type BlockerCategory =
  | 'snapshot'
  | 'design'
  | 'coverage'
  | 'requirement'
  | 'evidence'
  | 'symbol'
  | 'cleanup';

export interface BlockerInfo {
  code: string;
  label: string;
  detail: string;
  targetId?: string;
  category: BlockerCategory;
}

const FIXED_BLOCKERS: Record<string, Omit<BlockerInfo, 'code'>> = {
  incomplete_snapshot: {
    label: '快照不完整',
    detail: '当前知识快照存在解析问题或缺失信息，请重新同步后再审核确认。',
    category: 'snapshot',
  },
  missing_design: {
    label: '缺少场景设计内容',
    detail: '当前没有结构化的场景意图（例如模型不可用），请手工编辑补充后再审核。',
    category: 'design',
  },
  missing_symbols: {
    label: '未选择复用封装',
    detail: '请至少选择一个可见且有效的 Fixture、API Client、PO 或辅助封装。',
    category: 'symbol',
  },
  missing_cleanup: {
    label: '缺少清理方案',
    detail: '当前测试根要求可验证的清理机制，请在复用封装或清理方案中补全并验证清理链。',
    category: 'cleanup',
  },
  open_gaps: {
    label: '存在未解决缺口',
    detail: '场景设计仍列有缺失项（gaps），需补全或澄清后才能确认。',
    category: 'design',
  },
  missing_expectation: {
    label: '缺少独立期望',
    detail: '必须至少包含一条带来源依据的独立期望断言意图。',
    category: 'evidence',
  },
  conflicting_requirements: {
    label: '需求或期望存在冲突',
    detail: '输入需求、引用资料或期望中包含相互矛盾的状态码或允许/禁止结论，请人工核实。',
    category: 'requirement',
  },
  already_covered: {
    label: '已有等价覆盖',
    detail: '同一用例备注的 4 项维度全部一致，禁止重复确认，请核对后标记重复。',
    category: 'coverage',
  },
  test_identity_unverified: {
    label: '已有用例身份待复核',
    detail: '命中的已有用例标记为需人工复核身份（如文件移动或重命名不确定）。',
    category: 'coverage',
  },
  insufficient_evidence: {
    label: '覆盖或依赖证据不足',
    detail: '缺少可核实的用例操作备注或依赖证据，建议保留草稿并补充说明。',
    category: 'evidence',
  },
  dependency_limit: {
    label: '依赖链超出上限',
    detail: '符号依赖展开超过 64 个节点，请精简选用的封装。',
    category: 'symbol',
  },
};

export function describeBlocker(code: string): BlockerInfo {
  const fixed = FIXED_BLOCKERS[code];
  if (fixed) {
    return { code, ...fixed };
  }

  const colonIdx = code.indexOf(':');
  if (colonIdx > 0) {
    const prefix = code.slice(0, colonIdx);
    const targetId = code.slice(colonIdx + 1);
    switch (prefix) {
      case 'invalid_symbol':
        return {
          code,
          targetId,
          label: '无效或越界符号',
          detail: `符号 ${targetId} 不在当前测试根可见作用域内，或误引用了测试用例本身。`,
          category: 'symbol',
        };
      case 'dependency_cycle':
        return {
          code,
          targetId,
          label: '依赖存在循环',
          detail: `符号 ${targetId} 的依赖链检测到循环引用，请核查仓库代码。`,
          category: 'symbol',
        };
      case 'ambiguous_symbol':
        return {
          code,
          targetId,
          label: '同名符号歧义',
          detail: `符号 ${targetId} 在同一作用域下存在多个同名定义，无法安全复用。`,
          category: 'symbol',
        };
      case 'unresolved_symbol':
        return {
          code,
          targetId,
          label: '符号签名未解析',
          detail: `符号 ${targetId} 存在动态封装、未知作用域或签名不完整，禁止编造调用。`,
          category: 'symbol',
        };
      case 'cleanup_failed':
        return {
          code,
          targetId,
          label: '清理失败或存在残留',
          detail: `符号 ${targetId} 最近一次验证存在残留或清理失败，阻断确认。`,
          category: 'cleanup',
        };
      case 'cleanup_unverified':
        return {
          code,
          targetId,
          label: '清理链未验证',
          detail: `符号 ${targetId} 会创建或写入资源，但尚无运行验证通过的清理证据。`,
          category: 'cleanup',
        };
      case 'invalid_source':
        return {
          code,
          targetId,
          label: '期望依据无效',
          detail: `来源 ${targetId} 不存在、不在当前作用域，或原文中未找到该期望值的逐字依据。`,
          category: 'evidence',
        };
      default:
        break;
    }
  }

  return {
    code,
    label: code,
    detail: '存在未满足的服务端校验条件。',
    category: 'evidence',
  };
}

const PROSE_FORBIDDEN_REGEX =
  /[`{}\x00-\x1f]|=>|\w+\s*\([^)]*\)|(?:^|\s)(?:import|from \S+ import|def|class|assert|curl|function|const|let|return)\s|\$\(|(?:password|secret|token|api[_-]?key)\s*[:=]|bearer\s+|-----BEGIN|[\w.+-]+@[\w.-]+/i;

export function validatePlainLanguageIntent(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return '内容不能为空';
  if (trimmed.length > 500) return '长度不能超过 500 字符';
  if (PROSE_FORBIDDEN_REGEX.test(trimmed)) {
    return '仅允许非敏感的自然语言意图（禁止代码片段、反引号、大括号、函数调用、命令、凭据或邮箱）';
  }
  return null;
}

export function validateRelativeTargetPath(
  targetPath: string,
  framework: ScenarioInput['framework'],
  allowedCasePaths: string[],
): string | null {
  const trimmed = targetPath.trim();
  if (!trimmed) return '请输入目标测试文件相对路径';
  if (trimmed.startsWith('/') || trimmed.includes('..') || trimmed.includes('\\')) {
    return '路径必须为仓库根目录下的安全相对路径，且不能包含 ..';
  }
  const expectedExts = framework === 'pytest' ? ['.py'] : ['.ts', '.mts', '.cts'];
  if (!expectedExts.some((ext) => trimmed.endsWith(ext))) {
    return `${framework} 框架目标文件后缀必须为 ${expectedExts.join(' / ')}`;
  }
  if (allowedCasePaths.length > 0) {
    const insideAllowed = allowedCasePaths.some((dir) => {
      const normalized = dir.replace(/\/+$/, '');
      return trimmed === normalized || trimmed.startsWith(`${normalized}/`);
    });
    if (!insideAllowed) {
      return `路径必须位于允许的用例目录内：${allowedCasePaths.join('、')}`;
    }
  }
  return null;
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export function matchesDiscoveryPattern(targetPath: string, discovery?: string[]): boolean {
  if (!discovery || discovery.length === 0) return true;
  const trimmed = targetPath.trim();
  const baseName = trimmed.split('/').pop() ?? trimmed;
  if (!baseName) return false;
  return discovery.some((pat) => globToRegExp(pat).test(baseName));
}

export function buildDefaultTargetPath(
  casePaths: string[],
  framework: ScenarioInput['framework'],
  discovery?: string[],
): string {
  const baseDir = (casePaths[0] ?? (framework === 'pytest' ? 'tests' : 'e2e')).replace(/\/+$/, '');
  if (framework === 'pytest') {
    if (discovery && discovery.length > 0) {
      if (discovery.some((p) => p === 'test_*.py')) return `${baseDir}/test_new_scenario.py`;
      if (discovery.some((p) => p === '*_test.py')) return `${baseDir}/new_scenario_test.py`;
      const firstPy = discovery.find((p) => p.endsWith('.py') && p.includes('*'));
      if (firstPy) return `${baseDir}/${firstPy.replace('*', 'new_scenario')}`;
    }
    return `${baseDir}/test_new_scenario.py`;
  }
  if (discovery && discovery.length > 0) {
    const firstTs = discovery.find(
      (p) => (p.endsWith('.ts') || p.endsWith('.mts') || p.endsWith('.cts')) && p.includes('*'),
    );
    if (firstTs) {
      return `${baseDir}/${firstTs.replace('*', 'new_scenario')}`;
    }
  }
  return `${baseDir}/new_scenario.spec.ts`;
}

export async function extractScenarioApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload = (await response.clone().json()) as {
      error?: { message?: string };
      detail?: unknown;
    };
    if (typeof payload?.error?.message === 'string' && payload.error.message.trim()) {
      return payload.error.message;
    }
    if (typeof payload?.detail === 'string' && payload.detail.trim()) {
      return payload.detail;
    }
    if (Array.isArray(payload?.detail) && payload.detail.length > 0) {
      const first = payload.detail[0] as { msg?: string; loc?: unknown[] };
      const loc = Array.isArray(first?.loc) ? first.loc.join('.') : '';
      if (first?.msg) {
        return loc ? `${loc}: ${first.msg}` : first.msg;
      }
    }
  } catch {
    // ignore json parse error
  }
  return fallback;
}

export interface RecentScenarioEntry {
  id: number;
  repository_id: number;
  goal: string;
  framework: ScenarioInput['framework'];
  root: string;
  commit_sha: string;
  status: ScenarioRevision['status'];
  coverage: ScenarioAssessment['coverage'];
  stale: boolean;
  version: number;
  updated_at: string;
}

const RECENT_MAX = 20;

function recentStorageKey(pid: number): string {
  return `aitp_v4_recent_scenarios_p_${pid}`;
}

export function loadRecentScenarios(pid: number | null): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(recentStorageKey(pid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentScenarioEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as RecentScenarioEntry).id === 'number' &&
        typeof (item as RecentScenarioEntry).repository_id === 'number',
    );
  } catch {
    return [];
  }
}

export function saveRecentScenario(
  pid: number | null,
  detail: ScenarioDetail,
): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  const entry: RecentScenarioEntry = {
    id: detail.id,
    repository_id: detail.repository_id,
    goal:
      detail.current.evidence.design?.goal ||
      detail.request.requirement.slice(0, 60),
    framework: detail.request.framework,
    root: detail.request.root,
    commit_sha: detail.request.commit_sha,
    status: detail.current.status,
    coverage: detail.current.evidence.coverage,
    stale: detail.stale,
    version: detail.current.version,
    updated_at: detail.current.created_at,
  };
  const prev = loadRecentScenarios(pid).filter((item) => item.id !== detail.id);
  const next = [entry, ...prev].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(recentStorageKey(pid), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function removeRecentScenario(
  pid: number | null,
  scenarioId: number,
): RecentScenarioEntry[] {
  if (pid === null || typeof window === 'undefined') return [];
  const next = loadRecentScenarios(pid).filter((item) => item.id !== scenarioId);
  try {
    window.localStorage.setItem(recentStorageKey(pid), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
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

export function buildEmptyDesign(requirement: string): ScenarioDesign {
  const safeGoal = requirement.trim().slice(0, 120) || '待补充测试目标';
  return {
    goal: safeGoal,
    preconditions: [],
    operation: '',
    condition: '',
    partition: '',
    expectations: [{ expected: '', source: 'request' }],
    symbol_ids: [],
    cleanup: '待定',
    gaps: [],
  };
}

export function getSymbolBlockerCodes(blockers: string[], sid: string): BlockerInfo[] {
  return blockers
    .filter((code) => code.endsWith(`:${sid}`))
    .map((code) => describeBlocker(code));
}

export function getSourceBlocker(blockers: string[], source: string): BlockerInfo | null {
  const hit = blockers.find((code) => code === `invalid_source:${source}`);
  return hit ? describeBlocker(hit) : null;
}

export function getAllRevisions(detail: ScenarioDetail): ScenarioRevision[] {
  return [detail.current, ...detail.history.slice().reverse()];
}

export {
  CLEANUP_STATUS_META,
  formatDateTime,
  formatShortSha,
  safeGithubUrl,
  SYMBOL_KIND_LABEL,
} from '../SymbolDetailDrawer';
