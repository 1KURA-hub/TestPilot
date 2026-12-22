import type { ApiSchemas } from '../../api/client';
import { CLEANUP_STRATEGY_TERMS, translateTerm } from '../../i18n/terms';
import type { StatusView } from '../ui';

/** 仓库接入：识别结果的说明，以及人工校正表单与接口数据的转换 */

export type RepositoryView = ApiSchemas['RepositoryView'];
export type DetectedRoot = ApiSchemas['DetectedRoot'];
type RootConfig = ApiSchemas['RootConfig'];
type ReportLocation = ApiSchemas['ReportLocation'];
type RepoIssue = RepositoryView['issues'][number];
type Framework = RootConfig['framework'];
type CleanupPolicy = RootConfig['cleanup'];

export const GITHUB_ID_RE = /^[1-9][0-9]{0,19}$/;
export const FULL_NAME_RE = /^[\w-]+\/[\w-][\w.-]*$/;
export const BRANCH_RE = /^[\w][\w./-]*$/;
export const WORKFLOW_RE = /^\.github\/workflows\/[\w-][\w.-]*\.ya?ml$/;
const REL_PATH_RE = /^[\w@./-]+$/;
const PATTERN_RE = /^[\w*?.-]{1,100}$/;
const ENV_NAME_RE = /^[\w.-]{1,80}$/;

export const REPO_STATUS_VIEW: Record<RepositoryView['status'], StatusView> = {
  waiting: { kind: 'neutral', label: '等待首次同步' },
  partial: { kind: 'pending_review', label: '部分识别' },
  ready: { kind: 'passed', label: '已可用' },
  failed: { kind: 'failed', label: '识别失败' },
};

/** 识别没有完成时，说明现状；访客没有管理按钮，不提示下一步操作 */
export function describeRepoStatus(
  status: RepositoryView['status'],
  isReadOnly: boolean,
): string | null {
  const [state, next] = {
    waiting: ['仓库还没有完成识别。', '请按「CI 指引」在工作流中加入识别步骤。'],
    partial: ['识别结果还不完整。', '请处理下面列出的问题，或用「编辑 / 校正」补全。'],
    failed: ['最近一次扫描没有成功。', '请检查 CI 运行日志，处理后重新运行。'],
    ready: ['', ''],
  }[status];
  return (isReadOnly ? state : state + next) || null;
}

export const SOURCE_LABEL: Record<DetectedRoot['source'], string> = {
  detected: '自动识别',
  config: '仓库配置',
  manual: '人工校正',
};

export const FRAMEWORK_LABEL: Record<Framework, string> = {
  pytest: 'pytest',
  playwright: 'Playwright TS',
  unknown: '未识别框架',
};

export const ISSUE_LABEL: Record<RepoIssue, string> = {
  dynamic_config: '配置中有动态内容，需要人工确认',
  invalid_config: '配置文件格式不正确',
  unsupported_framework: '没有识别出测试框架，目前支持 pytest 和 Playwright',
  missing_report: '没有找到主报告配置：pytest 使用 Allure，Playwright 使用 JSON 报告',
  dynamic_workflow: '工作流中有动态表达式，无法完整识别',
  scan_limit: '文件数量超过扫描上限，结果可能不完整',
  scan_failed: '扫描失败',
  missing_config: '缺少测试框架的配置文件',
  unsafe_path: '有路径超出允许范围，已忽略',
};

export const FRAMEWORK_OPTIONS = (['pytest', 'playwright', 'unknown'] as const).map((value) => ({
  value,
  label: FRAMEWORK_LABEL[value],
}));

export const CLEANUP_OPTIONS = (
  ['unknown', 'fixture', 'tracked', 'disposable', 'read_only'] as const
).map((value) => ({ value, label: translateTerm(CLEANUP_STRATEGY_TERMS, value) }));

export const REPORT_FORMAT_OPTIONS: Array<{ label: string; value: ReportLocation['format'] }> = [
  { label: 'Allure（pytest）', value: 'allure' },
  { label: 'JSON（Playwright）', value: 'playwright-json' },
  { label: 'HTML', value: 'html' },
  { label: 'JUnit', value: 'junit' },
];

const GAP_ISSUES: readonly RepoIssue[] = [
  'unsupported_framework',
  'missing_report',
  'dynamic_config',
  'invalid_config',
  'scan_failed',
  'unsafe_path',
];

/** 测试目录是否还缺少必要配置 */
export function hasCapabilityGap(root: DetectedRoot): boolean {
  return (
    root.framework === 'unknown' || (root.issues ?? []).some((issue) => GAP_ISSUES.includes(issue))
  );
}

export function buildWorkflowSnippet(repo: RepositoryView): string {
  return `# 在 ${repo.workflow} 中添加独立只读同步步骤（仅限默认分支 ${repo.default_branch}）
# 权限要求：contents: read；请勿对 PR / fork 开放同步凭证
- name: Checkout trusted CI kit
  if: github.ref == 'refs/heads/${repo.default_branch}' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
  uses: actions/checkout@v4
  with:
    repository: \${{ vars.AITP_KIT_REPO }}
    ref: \${{ vars.AITP_KIT_SHA }}
    path: .aitp-kit
    persist-credentials: false
    token: \${{ secrets.AITP_KIT_READ_TOKEN || github.token }}

- name: Install AITP CI kit
  if: github.ref == 'refs/heads/${repo.default_branch}' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
  run: python -m pip install ./.aitp-kit/backend/ci-kit

- name: Inspect repository (read-only)
  if: github.ref == 'refs/heads/${repo.default_branch}' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
  env:
    AITP_URL: \${{ vars.AITP_URL }}
    AITP_TOKEN: \${{ secrets.AITP_SYNC_TOKEN }}
  run: aitp-ci inspect --checkout "$GITHUB_WORKSPACE" --upload ${repo.id}`;
}

/** 表单中的测试根：多个路径写在同一个输入框中 */
export interface EditableRoot {
  root: string;
  framework: Framework;
  workdir: string;
  casePaths: string;
  helperPaths: string;
  discovery: string;
  reports: ReportLocation[];
  previewEnvironment: string;
  cleanup: CleanupPolicy;
}

export function toEditableRoot(item: DetectedRoot): EditableRoot {
  return {
    root: item.root,
    framework: item.framework,
    workdir: item.workdir,
    casePaths: (item.case_paths ?? []).join(', '),
    helperPaths: (item.helper_paths ?? []).join(', '),
    discovery: (item.discovery ?? []).join(', '),
    reports: (item.reports ?? []).map(({ format, path }) => ({ format, path })),
    previewEnvironment: item.preview_environment ?? '',
    cleanup: item.cleanup ?? 'unknown',
  };
}

export function emptyEditableRoot(): EditableRoot {
  return {
    root: '',
    framework: 'pytest',
    workdir: '',
    casePaths: '',
    helperPaths: '',
    discovery: 'test_*.py',
    reports: [{ format: 'allure', path: 'allure-results' }],
    previewEnvironment: '',
    cleanup: 'unknown',
  };
}

function isSafeRelativePath(value: string): boolean {
  if (!value || value.length > 240 || !REL_PATH_RE.test(value)) return false;
  if (value === '.') return true;
  if (value.startsWith('/')) return false;
  return !value
    .split('/')
    .some(
      (part) => part === '' || part === '.' || part === '..' || /^\.(env|git|ssh)/i.test(part),
    );
}

const splitList = (raw: string) => raw.split(/[\s,，]+/).filter(Boolean);

const PATH_RULE = '请填写仓库内的相对路径，不能使用绝对路径、..，也不能指向 .env、.git 或 .ssh';

/** 检查表单内容并转换为接口格式；有问题时返回第一个问题的说明 */
export function parseRoots(items: readonly EditableRoot[]): { roots: RootConfig[] } | { error: string } {
  const seen = new Set<string>();
  const roots: RootConfig[] = [];
  for (const [index, item] of items.entries()) {
    const fail = (reason: string) => ({ error: `第 ${index + 1} 个测试根：${reason}。` });
    const root = item.root.trim();
    const workdir = item.workdir.trim();
    const casePaths = splitList(item.casePaths);
    const helperPaths = splitList(item.helperPaths);
    const discovery = splitList(item.discovery);
    const reports = item.reports
      .map(({ format, path }) => ({ format, path: path.trim() }))
      .filter(({ path }) => path);
    const previewEnvironment = item.previewEnvironment.trim();

    if (!isSafeRelativePath(root)) return fail(`目录无效，${PATH_RULE}`);
    if (seen.has(root)) return fail(`目录「${root}」重复，每个测试根只能填写一次`);
    seen.add(root);
    if (!isSafeRelativePath(workdir)) return fail(`工作目录无效，${PATH_RULE}`);
    const badPath = [...casePaths, ...helperPaths, ...reports.map(({ path }) => path)].find(
      (path) => !isSafeRelativePath(path),
    );
    if (badPath) return fail(`路径「${badPath}」无效，${PATH_RULE}`);
    const badPattern = discovery.find((pattern) => !PATTERN_RE.test(pattern));
    if (badPattern) return fail(`用例文件名规则「${badPattern}」格式不正确，例如 test_*.py`);
    if (item.framework !== 'unknown' && (casePaths.length === 0 || discovery.length === 0)) {
      return fail(`使用 ${FRAMEWORK_LABEL[item.framework]} 时，用例目录和用例文件名规则都不能为空`);
    }
    if (previewEnvironment && !ENV_NAME_RE.test(previewEnvironment)) {
      return fail('预览环境只能包含字母、数字、点、下划线和短横线');
    }
    roots.push({
      root,
      framework: item.framework,
      workdir,
      case_paths: casePaths,
      helper_paths: helperPaths,
      discovery,
      reports,
      preview_environment: previewEnvironment || null,
      cleanup: item.cleanup,
    });
  }
  return { roots };
}
