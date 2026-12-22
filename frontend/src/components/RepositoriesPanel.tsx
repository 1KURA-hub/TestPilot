import {
  Alert,
  App as AntdApp,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Tooltip,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { RepoBuildConfigDrawer } from './RepoBuildConfigDrawer';
import { RepoSyncDrawer } from './RepoSyncDrawer';
import { StudioIcon } from './StudioIcon';

type RepositoryView = ApiSchemas['RepositoryView'];
type DetectedRoot = ApiSchemas['DetectedRoot'];
type RootConfig = ApiSchemas['RootConfig'];
type ReportLocation = ApiSchemas['ReportLocation'];
type RepoIssue = RepositoryView['issues'][number];
type Framework = RootConfig['framework'];
type CleanupPolicy = NonNullable<RootConfig['cleanup']>;
type ReportFormat = ReportLocation['format'];

const GITHUB_ID_RE = /^[1-9][0-9]{0,19}$/;
const FULL_NAME_RE = /^[\w-]+\/[\w-][\w.-]*$/;
const BRANCH_RE = /^[\w][\w./-]*$/;
const WORKFLOW_RE = /^\.github\/workflows\/[\w-][\w.-]*\.ya?ml$/;
const REL_PATH_RE = /^[\w@./-]+$/;
const PATTERN_RE = /^[\w*?.-]{1,100}$/;
const ENV_NAME_RE = /^[\w.-]{1,80}$/;

const STATUS_META: Record<
  RepositoryView['status'],
  { label: string; cls: string; desc: string }
> = {
  waiting: {
    label: '等待首次同步',
    cls: 'pill warn',
    desc: '已完成绑定，请在受信 CI 工作流运行 aitp-ci inspect 上传首次识别结果。',
  },
  partial: {
    label: '部分识别',
    cls: 'pill warn',
    desc: '存在待确认项或能力缺口（如动态配置、未知框架或缺少主报告），当前仅支持只读观察。',
  },
  ready: {
    label: '已可用',
    cls: 'pill ok',
    desc: '测试根与主报告配置已完整识别（只读识别就绪；配置检测不代表已执行测试或验证清理）。',
  },
  failed: {
    label: '识别失败',
    cls: 'pill bad',
    desc: '最近一次扫描失败，请检查工作流配置与扫描日志后重新同步。',
  },
};

const SOURCE_LABEL: Record<NonNullable<DetectedRoot['source']>, { label: string; cls: string }> = {
  detected: { label: '自动识别', cls: 'pill' },
  config: { label: '仓库配置', cls: 'pill' },
  manual: { label: '人工校正', cls: 'pill warn' },
};

const FRAMEWORK_LABEL: Record<Framework, string> = {
  pytest: 'pytest',
  playwright: 'Playwright TS',
  unknown: '未识别框架',
};

const CLEANUP_LABEL: Record<CleanupPolicy, string> = {
  unknown: '未知',
  fixture: 'Fixture 清理',
  tracked: '显式追踪清理',
  disposable: '可销毁环境',
  read_only: '只读无副作用',
};

const ISSUE_LABEL: Record<RepoIssue, string> = {
  dynamic_config: '存在动态配置（需人工确认）',
  invalid_config: '配置格式无效',
  unsupported_framework: '框架未识别或暂不支持',
  missing_report: '缺少主报告配置（pytest 需 allure，Playwright 需 playwright-json）',
  dynamic_workflow: '工作流含动态表达式',
  scan_limit: '触发扫描数量上限',
  scan_failed: '扫描失败',
  missing_config: '缺少配置文件',
  unsafe_path: '检测到不安全路径（已拒绝）',
};

const REPORT_FORMAT_OPTIONS: Array<{ label: string; value: ReportFormat }> = [
  { label: 'allure（pytest 主报告）', value: 'allure' },
  { label: 'playwright-json（Playwright 主报告）', value: 'playwright-json' },
  { label: 'html', value: 'html' },
  { label: 'junit', value: 'junit' },
];

const CLEANUP_OPTIONS: Array<{ label: string; value: CleanupPolicy }> = [
  { label: '未知（unknown）', value: 'unknown' },
  { label: 'Fixture 清理（fixture）', value: 'fixture' },
  { label: '显式追踪清理（tracked）', value: 'tracked' },
  { label: '可销毁环境（disposable）', value: 'disposable' },
  { label: '只读无副作用（read_only）', value: 'read_only' },
];

function isSafeRelativePath(value: string): boolean {
  if (!value || value.length > 240 || !REL_PATH_RE.test(value)) return false;
  if (value === '.') return true;
  if (value.startsWith('/')) return false;
  return !value
    .split('/')
    .some(
      (part) =>
        part === '' ||
        part === '.' ||
        part === '..' ||
        part.toLowerCase().startsWith('.env') ||
        part.toLowerCase().startsWith('.git') ||
        part.toLowerCase().startsWith('.ssh'),
    );
}

function splitList(raw: string): string[] {
  return raw
    .split(/[\n,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '尚未同步';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function hasCapabilityGap(root: DetectedRoot): boolean {
  if (root.framework === 'unknown') return true;
  return (root.issues ?? []).some((i) =>
    ['unsupported_framework', 'missing_report', 'dynamic_config', 'invalid_config', 'scan_failed', 'unsafe_path'].includes(i),
  );
}

function extractApiError(response: Response, fallback: string): Promise<string> {
  return response
    .clone()
    .json()
    .then((payload: { error?: { message?: string }; detail?: unknown }) => {
      if (payload?.error?.message) return payload.error.message;
      if (typeof payload?.detail === 'string') return payload.detail;
      return fallback;
    })
    .catch(() => fallback);
}

function buildWorkflowSnippet(repo: RepositoryView): string {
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

interface EditableRoot {
  root: string;
  framework: Framework;
  workdir: string;
  case_paths_text: string;
  helper_paths_text: string;
  discovery_text: string;
  reports: ReportLocation[];
  preview_environment: string;
  cleanup: CleanupPolicy;
}

function toEditableRoot(item: DetectedRoot): EditableRoot {
  return {
    root: item.root,
    framework: item.framework,
    workdir: item.workdir,
    case_paths_text: (item.case_paths ?? []).join(', '),
    helper_paths_text: (item.helper_paths ?? []).join(', '),
    discovery_text: (item.discovery ?? []).join(', '),
    reports: (item.reports ?? []).map((r) => ({ format: r.format, path: r.path })),
    preview_environment: item.preview_environment ?? '',
    cleanup: item.cleanup ?? 'unknown',
  };
}

function emptyEditableRoot(): EditableRoot {
  return {
    root: '',
    framework: 'pytest',
    workdir: '',
    case_paths_text: '',
    helper_paths_text: '',
    discovery_text: 'test_*.py',
    reports: [{ format: 'allure', path: 'allure-results' }],
    preview_environment: '',
    cleanup: 'unknown',
  };
}

function validateAndConvertRoots(items: EditableRoot[]): { roots?: RootConfig[]; error?: string } {
  const seen = new Set<string>();
  const out: RootConfig[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const row = items[i];
    const idxLabel = `第 ${i + 1} 个测试根`;
    const root = row.root.trim();
    const workdir = row.workdir.trim();
    if (!isSafeRelativePath(root)) {
      return { error: `${idxLabel}的 root 路径无效：必须为安全的相对路径，禁止绝对路径、.. 或 .env/.git/.ssh` };
    }
    if (seen.has(root)) {
      return { error: `${idxLabel}的 root「${root}」重复，请保持每个测试根唯一` };
    }
    seen.add(root);
    if (!isSafeRelativePath(workdir)) {
      return { error: `${idxLabel}的 workdir 路径无效：必须为安全的相对路径` };
    }
    const casePaths = splitList(row.case_paths_text);
    const helperPaths = splitList(row.helper_paths_text);
    const discovery = splitList(row.discovery_text);
    for (const p of [...casePaths, ...helperPaths]) {
      if (!isSafeRelativePath(p)) {
        return { error: `${idxLabel}含非法路径「${p}」：仅允许安全的相对路径` };
      }
    }
    for (const pat of discovery) {
      if (!PATTERN_RE.test(pat)) {
        return { error: `${idxLabel}的发现模式「${pat}」格式无效` };
      }
    }
    if (row.framework !== 'unknown' && (casePaths.length === 0 || discovery.length === 0)) {
      return { error: `${idxLabel}为 ${FRAMEWORK_LABEL[row.framework]}，请填写至少一个用例目录（case_paths）和发现模式（discovery）` };
    }
    const reports: ReportLocation[] = [];
    for (const rep of row.reports) {
      const rp = rep.path.trim();
      if (!rp) continue;
      if (!isSafeRelativePath(rp)) {
        return { error: `${idxLabel}的报告路径「${rp}」无效：仅允许安全的相对路径` };
      }
      reports.push({ format: rep.format, path: rp });
    }
    const previewEnv = row.preview_environment.trim();
    if (previewEnv && !ENV_NAME_RE.test(previewEnv)) {
      return { error: `${idxLabel}的预览环境引用格式无效` };
    }
    out.push({
      root,
      framework: row.framework,
      workdir,
      case_paths: casePaths,
      helper_paths: helperPaths,
      discovery,
      reports,
      preview_environment: previewEnv || null,
      cleanup: row.cleanup,
    });
  }
  return { roots: out };
}

export interface RepositoriesPanelProps {
  onTokensChanged?: () => void;
  onReposChanged?: (repos: RepositoryView[]) => void;
}

export function RepositoriesPanel({
  onTokensChanged,
  onReposChanged,
}: RepositoriesPanelProps) {
  const { message } = AntdApp.useApp();
  const { session, isGuest, isReadOnly, projectEpoch } = useSession();

  const [repos, setRepos] = useState<RepositoryView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createForm] = Form.useForm<{
    github_id: string;
    full_name: string;
    default_branch: string;
    workflow: string;
  }>();

  // Edit / Manual correction drawer
  const [editOpen, setEditOpen] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [editingRepo, setEditingRepo] = useState<RepositoryView | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [rootsDirty, setRootsDirty] = useState(false);
  const [clearRootsMode, setClearRootsMode] = useState(false);
  const [editableRoots, setEditableRoots] = useState<EditableRoot[]>([]);
  const [editForm] = Form.useForm<{
    full_name: string;
    default_branch: string;
    workflow: string;
  }>();
  const watchedBranch = Form.useWatch('default_branch', editForm);
  const watchedWorkflow = Form.useWatch('workflow', editForm);

  // Guide modal + quick ci:sync token issuance
  const [guideRepo, setGuideRepo] = useState<RepositoryView | null>(null);
  const [tokenModalRepo, setTokenModalRepo] = useState<RepositoryView | null>(null);
  const [tokenSaving, setTokenSaving] = useState(false);
  const [tokenForm] = Form.useForm<{ name: string; expires_in_days?: number }>();
  const [issuedPlaintext, setIssuedPlaintext] = useState<string | null>(null);

  // Unbind
  const [unbindingId, setUnbindingId] = useState<number | null>(null);

  // Build config drawer
  const [buildConfigRepo, setBuildConfigRepo] = useState<RepositoryView | null>(null);

  // 同步记录由地址栏参数控制，知识库和用例设计页可以直接链接过来
  const [searchParams, setSearchParams] = useSearchParams();
  const syncsRepoId = Number(searchParams.get('syncs'));
  const syncsRepo = repos.find((item) => item.id === syncsRepoId) ?? null;
  const showSyncs = (repoId: number | null) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (repoId === null) next.delete('syncs');
        else next.set('syncs', String(repoId));
        return next;
      },
      { replace: true },
    );

  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const onReposChangedRef = useRef(onReposChanged);

  useEffect(() => {
    onReposChangedRef.current = onReposChanged;
  }, [onReposChanged]);

  const pid = session?.project_id ?? null;

  const cancelAllRequests = useCallback(() => {
    if (listAbortRef.current) {
      listAbortRef.current.abort();
      listAbortRef.current = null;
    }
    if (detailAbortRef.current) {
      detailAbortRef.current.abort();
      detailAbortRef.current = null;
    }
  }, []);

  const loadRepositories = useCallback(async (projectId: number) => {
    const seq = ++listSeqRef.current;
    if (listAbortRef.current) listAbortRef.current.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid: projectId } },
        signal: controller.signal,
      });
      if (seq !== listSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos(data);
        onReposChangedRef.current?.(data);
      } else {
        setLoadError(await extractApiError(response, '获取仓库列表失败，请稍后重试'));
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (seq === listSeqRef.current) {
        if (controller.signal.aborted) return;
        setLoadError('网络异常，无法加载仓库接入列表');
      }
    } finally {
      if (seq === listSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    listSeqRef.current += 1;
    detailSeqRef.current += 1;
    cancelAllRequests();
    setRepos([]);
    onReposChangedRef.current?.([]);
    setLoadError(null);
    setCreateOpen(false);
    setCreateError(null);
    setEditOpen(false);
    setEditingRepo(null);
    setEditError(null);
    setRootsDirty(false);
    setClearRootsMode(false);
    setEditableRoots([]);
    setGuideRepo(null);
    setTokenModalRepo(null);
    setIssuedPlaintext(null);
    setUnbindingId(null);
    setBuildConfigRepo(null);

    if (pid === null || isGuest) return undefined;
    void loadRepositories(pid);
    return () => {
      cancelAllRequests();
    };
  }, [pid, isGuest, projectEpoch, loadRepositories, cancelAllRequests]);

  const handleRefreshOne = async (rid: number) => {
    const seq = ++detailSeqRef.current;
    if (detailAbortRef.current) detailAbortRef.current.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    try {
      const { data, response } = await apiClient.GET('/api/v1/repositories/{rid}', {
        params: { path: { rid } },
        signal: controller.signal,
      });
      if (seq !== detailSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setRepos((prev) => {
          const next = prev.map((item) => (item.id === rid ? data : item));
          onReposChangedRef.current?.(next);
          return next;
        });
        void message.success(`已刷新 ${data.full_name} 状态`);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
    }
  };

  const openCreateModal = () => {
    setCreateError(null);
    createForm.setFieldsValue({
      github_id: '',
      full_name: '',
      default_branch: 'main',
      workflow: '.github/workflows/quality.yml',
    });
    setCreateOpen(true);
  };

  const handleCreate = async (values: {
    github_id: string;
    full_name: string;
    default_branch: string;
    workflow: string;
  }) => {
    if (pid === null || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid } },
        body: {
          github_id: values.github_id.trim(),
          full_name: values.full_name.trim(),
          default_branch: values.default_branch.trim(),
          workflow: values.workflow.trim(),
        },
      });
      if (response.ok && data) {
        setCreateOpen(false);
        createForm.resetFields();
        setRepos((prev) => {
          const next = [...prev.filter((item) => item.id !== data.id), data];
          onReposChangedRef.current?.(next);
          return next;
        });
        setGuideRepo(data);
        void message.success(`已绑定仓库 ${data.full_name}，请按指引配置 CI 首次同步`);
      } else {
        setCreateError(
          await extractApiError(
            response,
            response.status === 409
              ? '该仓库已绑定到项目或存在冲突，请勿重复绑定'
              : '绑定失败，请检查仓库 ID、名称、分支与工作流路径',
          ),
        );
      }
    } finally {
      setCreating(false);
    }
  };

  const openEditDrawer = async (repo: RepositoryView) => {
    const seq = ++detailSeqRef.current;
    if (detailAbortRef.current) detailAbortRef.current.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setEditingRepo(repo);
    setEditError(null);
    setRootsDirty(false);
    setClearRootsMode(false);
    setEditableRoots((repo.roots ?? []).map(toEditableRoot));
    editForm.setFieldsValue({
      full_name: repo.full_name,
      default_branch: repo.default_branch,
      workflow: repo.workflow,
    });
    setEditOpen(true);
    setEditLoading(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/repositories/{rid}', {
        params: { path: { rid: repo.id } },
        signal: controller.signal,
      });
      if (seq !== detailSeqRef.current || controller.signal.aborted) return;
      if (response.ok && data) {
        setEditingRepo(data);
        setEditableRoots((data.roots ?? []).map(toEditableRoot));
        editForm.setFieldsValue({
          full_name: data.full_name,
          default_branch: data.default_branch,
          workflow: data.workflow,
        });
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
    } finally {
      if (seq === detailSeqRef.current) setEditLoading(false);
    }
  };

  const handleSaveEdit = async (values: {
    full_name: string;
    default_branch: string;
    workflow: string;
  }) => {
    if (!editingRepo || pid === null || editSaving) return;
    const body: ApiSchemas['PatchRepository'] = {};
    const nextName = values.full_name.trim();
    const nextBranch = values.default_branch.trim();
    const nextWorkflow = values.workflow.trim();
    if (nextName !== editingRepo.full_name) body.full_name = nextName;
    if (nextBranch !== editingRepo.default_branch) body.default_branch = nextBranch;
    if (nextWorkflow !== editingRepo.workflow) body.workflow = nextWorkflow;

    if (clearRootsMode) {
      body.roots = [];
    } else if (rootsDirty) {
      const { roots, error } = validateAndConvertRoots(editableRoots);
      if (error) {
        setEditError(error);
        return;
      }
      body.roots = roots;
    }

    if (Object.keys(body).length === 0) {
      void message.info('没有需要保存的变更');
      return;
    }

    setEditSaving(true);
    setEditError(null);
    try {
      const { data, response } = await apiClient.PATCH('/api/v1/repositories/{rid}', {
        params: { path: { rid: editingRepo.id } },
        body,
      });
      if (response.ok && data) {
        setEditOpen(false);
        setEditingRepo(null);
        setRootsDirty(false);
        setClearRootsMode(false);
        setLoadError(null);
        setRepos((prev) => {
          const next = prev.map((item) => (item.id === data.id ? data : item));
          onReposChangedRef.current?.(next);
          return next;
        });
        void message.success(
          data.status === 'waiting'
            ? '已保存并重置同步状态，请在 CI 重新执行同步'
            : '仓库配置与校正结果已保存',
        );
      } else {
        setEditError(await extractApiError(response, '保存失败，请检查表单内容'));
      }
    } finally {
      setEditSaving(false);
    }
  };

  const handleUnbind = async (repo: RepositoryView) => {
    if (pid === null) return;
    if (detailAbortRef.current) {
      detailAbortRef.current.abort();
      detailAbortRef.current = null;
    }
    setUnbindingId(repo.id);
    try {
      const { response } = await apiClient.DELETE('/api/v1/repositories/{rid}', {
        params: { path: { rid: repo.id } },
      });
      if (response.ok) {
        if (guideRepo?.id === repo.id) setGuideRepo(null);
        if (editingRepo?.id === repo.id) {
          setEditOpen(false);
          setEditingRepo(null);
        }
        if (buildConfigRepo?.id === repo.id) {
          setBuildConfigRepo(null);
        }
        setRepos((prev) => {
          const next = prev.filter((item) => item.id !== repo.id);
          onReposChangedRef.current?.(next);
          return next;
        });
        onTokensChanged?.();
        void message.success(`已解绑仓库 ${repo.full_name}，关联同步凭证已自动吊销`);
      }
    } finally {
      setUnbindingId(null);
    }
  };

  const openIssueSyncToken = (repo: RepositoryView) => {
    tokenForm.setFieldsValue({
      name: `sync-${repo.full_name.split('/').pop() ?? repo.id}`,
      expires_in_days: 90,
    });
    setTokenModalRepo(repo);
  };

  const handleIssueSyncToken = async (values: { name: string; expires_in_days?: number }) => {
    if (pid === null || !tokenModalRepo || tokenSaving) return;
    setTokenSaving(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid } },
        body: {
          name: values.name.trim(),
          scopes: ['ci:sync'],
          repository_id: tokenModalRepo.id,
          expires_in_days: values.expires_in_days ?? null,
        },
      });
      if (response.ok && data) {
        setTokenModalRepo(null);
        tokenForm.resetFields();
        setIssuedPlaintext(data.token);
        onTokensChanged?.();
      }
    } finally {
      setTokenSaving(false);
    }
  };

  const copyText = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      void message.success(okMsg);
    } catch {
      void message.warning('浏览器限制剪贴板写入，请手动选中复制');
    }
  };

  const willResetSync = Boolean(
    editingRepo &&
      ((watchedBranch && watchedBranch.trim() !== editingRepo.default_branch) ||
        (watchedWorkflow && watchedWorkflow.trim() !== editingRepo.workflow)),
  );

  if (isGuest) {
    return (
      <div className="empty">
        <div className="mb">免登录演示模式不支持绑定外部 GitHub 仓库</div>
        <div className="sm muted">登录正式账号后可绑定纯 API 或 API + UI 多测试根仓库并查看工程识别结果。</div>
      </div>
    );
  }

  if (pid === null) {
    return <div className="empty">请先创建或选择一个项目</div>;
  }

  return (
    <div>
      <div className="between wrap mb" style={{ gap: 10 }}>
        <span className="sm sub">
          将已有 GitHub 仓库只读接入当前项目，通过受信 CI 扫描识别测试框架、目录与报告位置。支持纯 API、纯 UI 与单仓多测试根。
          检测配置不代表已执行测试或验证数据清理。
        </span>
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn mini"
            disabled={loading}
            onClick={() => void loadRepositories(pid)}
          >
            <StudioIcon name="refresh" size={13} />
            刷新
          </button>
          {!isReadOnly ? (
            <button type="button" className="btn" onClick={openCreateModal}>
              <StudioIcon name="plus" size={14} />
              接入仓库
            </button>
          ) : null}
        </div>
      </div>

      {loadError ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 14 }}
          message={loadError}
          action={
            <button type="button" className="btn mini" onClick={() => void loadRepositories(pid)}>
              重试
            </button>
          }
        />
      ) : null}

      {loading && repos.length === 0 ? (
        <div className="empty">正在加载仓库接入状态...</div>
      ) : repos.length === 0 ? (
        <div className="empty">
          <div className="row" style={{ justifyContent: 'center', gap: 8, marginBottom: 8 }}>
            <span className="pill">未接入</span>
            <b>当前项目尚未绑定任何仓库</b>
          </div>
          <div className="sm muted mb">
            接入后在 GitHub Actions 运行 <code>aitp-ci inspect</code> 即可自动识别 pytest / Playwright 测试根与工作流，无需手工逐文件上传。
          </div>
          {!isReadOnly ? (
            <button type="button" className="btn primary" onClick={openCreateModal}>
              <StudioIcon name="plus" size={14} />
              接入第一个仓库
            </button>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {repos.map((repo) => {
            const st = STATUS_META[repo.status] ?? STATUS_META.waiting;
            const repoIssues = repo.issues ?? [];
            const roots = repo.roots ?? [];
            return (
              <div
                key={repo.id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: 16,
                  background: 'var(--bg-card)',
                }}
              >
                <div className="between wrap" style={{ gap: 10, marginBottom: 8 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <StudioIcon name="branch" size={16} />
                    <b style={{ fontSize: 15 }}>{repo.full_name}</b>
                    <Tooltip title={st.desc}>
                      <span className={st.cls}>{st.label}</span>
                    </Tooltip>
                    <span className="mono muted sm">#{repo.id}</span>
                    <span className="mono muted sm">GitHub ID: {repo.github_id}</span>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn mini"
                      onClick={() => void handleRefreshOne(repo.id)}
                    >
                      <StudioIcon name="refresh" size={12} />
                      刷新
                    </button>
                    <button type="button" className="btn mini" onClick={() => showSyncs(repo.id)}>
                      <StudioIcon name="clock" size={12} />
                      同步记录
                    </button>
                    {!isReadOnly ? (
                      <>
                        <button
                          type="button"
                          className="btn mini"
                          onClick={() => setGuideRepo(repo)}
                        >
                          <StudioIcon name="code" size={12} />
                          CI 指引
                        </button>
                        <button
                          type="button"
                          className="btn mini"
                          onClick={() => openIssueSyncToken(repo)}
                        >
                          <StudioIcon name="key" size={12} />
                          签发同步凭证
                        </button>
                        <button
                          type="button"
                          className="btn mini"
                          onClick={() => void openEditDrawer(repo)}
                        >
                          编辑 / 校正
                        </button>
                        <button
                          type="button"
                          className="btn mini"
                          onClick={() => setBuildConfigRepo(repo)}
                        >
                          构建 Job 配置
                        </button>
                        <Popconfirm
                          title={`解绑仓库「${repo.full_name}」？`}
                          description="解绑后将立即吊销该仓库专用的 ci:sync 凭证并停止后续同步任务；历史执行报告与证据仍会保留，重新接入需使用新绑定 ID 与新凭证。"
                          okText="确认解绑"
                          cancelText="取消"
                          onConfirm={() => void handleUnbind(repo)}
                        >
                          <button
                            type="button"
                            className="btn mini"
                            disabled={unbindingId === repo.id}
                            aria-label={`解绑 ${repo.full_name}`}
                          >
                            {unbindingId === repo.id ? '解绑中...' : '解绑'}
                          </button>
                        </Popconfirm>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="row wrap sm sub" style={{ gap: 16, marginBottom: 10 }}>
                  <span>
                    默认分支：<span className="mono">{repo.default_branch}</span>
                  </span>
                  <span>
                    工作流：<span className="mono">{repo.workflow}</span>
                  </span>
                  <span>
                    最近 SHA：
                    {repo.commit_sha ? (
                      <Tooltip title={repo.commit_sha}>
                        <span className="mono">{repo.commit_sha.slice(0, 7)}</span>
                      </Tooltip>
                    ) : (
                      <span className="muted">尚未同步</span>
                    )}
                  </span>
                  <span>
                    同步时间：<span className="mono">{formatDateTime(repo.synced_at)}</span>
                  </span>
                  {repo.workflows.length > 0 ? (
                    <span>
                      已发现工作流：<b className="mono">{repo.workflows.length}</b> 个
                    </span>
                  ) : null}
                </div>

                <div className="sm muted" style={{ marginBottom: repoIssues.length > 0 || roots.length > 0 ? 10 : 0 }}>
                  {st.desc}
                </div>

                {repoIssues.length > 0 ? (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      marginBottom: 12,
                    }}
                  >
                    <div className="sm" style={{ color: 'var(--heal-fg)', marginBottom: 4 }}>
                      仓库级待确认项 / 缺口：
                    </div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {repoIssues.map((issue) => (
                        <span key={issue} className="pill warn">
                          {ISSUE_LABEL[issue] ?? issue}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
                  <div className="between" style={{ marginBottom: 6 }}>
                    <span className="sm sub">
                      测试根识别结果（{roots.length} 个）
                    </span>
                    <span className="sm muted">
                      本期仅只读识别，不提供原生代码生成
                    </span>
                  </div>

                  {roots.length === 0 ? (
                    <div className="sm muted" style={{ padding: '6px 0' }}>
                      {repo.status === 'waiting'
                        ? '尚未收到 CI 扫描结果，请点击「CI 指引」完成首次同步，或在「编辑 / 校正」中预配置测试根。'
                        : '未识别到有效测试根。请在「编辑 / 校正」中人工补充或保持只读。'}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {roots.map((root) => {
                        const src = SOURCE_LABEL[root.source ?? 'detected'];
                        const gap = hasCapabilityGap(root);
                        return (
                          <div
                            key={root.root}
                            style={{
                              padding: '10px 12px',
                              borderRadius: 8,
                              border: '1px solid var(--border-subtle)',
                              background: 'var(--bg-inset)',
                            }}
                          >
                            <div className="between wrap" style={{ gap: 8, marginBottom: 6 }}>
                              <div className="row wrap" style={{ gap: 8 }}>
                                <span className="mono" style={{ fontWeight: 600 }}>
                                  {root.root}
                                </span>
                                <span className={root.framework === 'unknown' ? 'pill warn' : 'pill'}>
                                  {FRAMEWORK_LABEL[root.framework]}
                                </span>
                                <span className={src.cls}>{src.label}</span>
                                <span className="pill">
                                  清理：{CLEANUP_LABEL[root.cleanup ?? 'unknown']}
                                </span>
                                {gap ? (
                                  <span className="pill warn">能力缺口 · 仅只读</span>
                                ) : (
                                  <span className="pill ok">只读识别就绪</span>
                                )}
                              </div>
                              <span className="mono muted sm">
                                workdir: {root.workdir}
                              </span>
                            </div>

                            <div className="row wrap sm sub" style={{ gap: 14 }}>
                              <span>
                                用例目录：
                                <span className="mono">
                                  {(root.case_paths ?? []).join(', ') || '未配置'}
                                </span>
                              </span>
                              {(root.helper_paths ?? []).length > 0 ? (
                                <span>
                                  辅助目录：
                                  <span className="mono">{(root.helper_paths ?? []).join(', ')}</span>
                                </span>
                              ) : null}
                              <span>
                                发现规则：
                                <span className="mono">
                                  {(root.discovery ?? []).join(', ') || '未配置'}
                                </span>
                              </span>
                              <span>
                                报告：
                                <span className="mono">
                                  {(root.reports ?? []).length > 0
                                    ? (root.reports ?? []).map((r) => `${r.format}:${r.path}`).join(', ')
                                    : '未检测到'}
                                </span>
                              </span>
                              {root.preview_environment ? (
                                <span>
                                  预览环境：<span className="mono">{root.preview_environment}</span>
                                </span>
                              ) : null}
                            </div>

                            {(root.issues ?? []).length > 0 ? (
                              <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                                {(root.issues ?? []).map((iss) => (
                                  <span key={iss} className="pill warn">
                                    {ISSUE_LABEL[iss] ?? iss}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Repository Modal */}
      <Modal
        title="接入 GitHub 仓库（只读）"
        open={createOpen}
        width={520}
        footer={null}
        destroyOnClose={false}
        onCancel={() => {
          if (!creating) {
            setCreateOpen(false);
            setCreateError(null);
          }
        }}
      >
        {createError ? (
          <Alert type="error" showIcon message={createError} style={{ marginBottom: 14 }} />
        ) : null}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message="仅使用数字 GitHub 仓库 ID 唯一标识仓库"
          description="仓库名称后续可重命名，平台不会按名称匹配项目。绑定后请在受信 CI 运行 aitp-ci inspect 上传首次识别结果。"
        />
        <Form
          form={createForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => void handleCreate(values)}
        >
          <Form.Item
            name="github_id"
            label="GitHub 仓库数字 ID"
            extra="可通过 gh api repos/owner/repo --jq .id 获取"
            rules={[
              { required: true, whitespace: true, message: '请输入 GitHub 数字 ID' },
              { pattern: GITHUB_ID_RE, message: '须为 1–20 位纯数字且不能以 0 开头' },
            ]}
          >
            <Input className="font-mono" placeholder="例如：123456789" />
          </Form.Item>
          <Form.Item
            name="full_name"
            label="仓库全名（owner/repo）"
            rules={[
              { required: true, whitespace: true, message: '请输入仓库全名' },
              { pattern: FULL_NAME_RE, message: '格式应为 owner/repo' },
            ]}
          >
            <Input className="font-mono" placeholder="例如：acme/devflow-test" />
          </Form.Item>
          <Form.Item
            name="default_branch"
            label="默认分支"
            rules={[
              { required: true, whitespace: true, message: '请输入默认分支' },
              { pattern: BRANCH_RE, message: '分支名格式无效' },
            ]}
          >
            <Input className="font-mono" placeholder="main" />
          </Form.Item>
          <Form.Item
            name="workflow"
            label="已审核同步工作流路径"
            rules={[
              { required: true, whitespace: true, message: '请输入工作流路径' },
              { pattern: WORKFLOW_RE, message: '必须为 .github/workflows/*.yml 或 .yaml' },
            ]}
          >
            <Input className="font-mono" placeholder=".github/workflows/quality.yml" />
          </Form.Item>
          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={creating}
                onClick={() => {
                  setCreateOpen(false);
                  setCreateError(null);
                }}
              >
                取消
              </button>
              <button type="submit" className="btn primary" disabled={creating}>
                {creating ? '绑定中...' : '确认绑定'}
              </button>
            </div>
          </div>
        </Form>
      </Modal>

      {/* Edit & Manual Root Override Drawer */}
      <Drawer
        title={editingRepo ? `编辑与人工校正 · ${editingRepo.full_name}` : '编辑与人工校正'}
        width={680}
        open={editOpen}
        onClose={() => {
          if (!editSaving) {
            setEditOpen(false);
            setEditError(null);
          }
        }}
        destroyOnClose={false}
      >
        {editLoading ? (
          <div className="empty">正在拉取最新仓库配置...</div>
        ) : editingRepo ? (
          <>
            {editError ? (
              <Alert type="error" showIcon message={editError} style={{ marginBottom: 14 }} />
            ) : null}
            {willResetSync ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 14 }}
                message="修改默认分支或工作流将重置同步状态为「等待首次同步」"
                description="保存后需要在新的分支 / 工作流中重新运行 aitp-ci inspect 上传识别结果。"
              />
            ) : null}
            <Form
              form={editForm}
              layout="vertical"
              requiredMark={false}
              onFinish={(values) => void handleSaveEdit(values)}
            >
              <Form.Item
                name="full_name"
                label="仓库全名（owner/repo）"
                rules={[
                  { required: true, whitespace: true, message: '请输入仓库全名' },
                  { pattern: FULL_NAME_RE, message: '格式应为 owner/repo' },
                ]}
              >
                <Input className="font-mono" />
              </Form.Item>
              <Form.Item
                name="default_branch"
                label="默认分支"
                rules={[
                  { required: true, whitespace: true, message: '请输入默认分支' },
                  { pattern: BRANCH_RE, message: '分支名格式无效' },
                ]}
              >
                <Input className="font-mono" />
              </Form.Item>
              <Form.Item
                name="workflow"
                label="已审核同步工作流路径"
                rules={[
                  { required: true, whitespace: true, message: '请输入工作流路径' },
                  { pattern: WORKFLOW_RE, message: '必须为 .github/workflows/*.yml 或 .yaml' },
                ]}
              >
                <Input className="font-mono" />
              </Form.Item>

              <div
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: 14,
                  marginBottom: 16,
                }}
              >
                <div className="between wrap" style={{ gap: 8, marginBottom: 10 }}>
                  <div>
                    <b style={{ fontSize: 13.5 }}>人工校正测试根（可选）</b>
                    <div className="sm muted">
                      人工校正优先于 CI 自动识别；若未修改则提交时保留原校正。
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn mini"
                      onClick={() => {
                        setClearRootsMode(false);
                        setRootsDirty(true);
                        setEditableRoots((prev) => [...prev, emptyEditableRoot()]);
                      }}
                    >
                      + 添加测试根
                    </button>
                    <button
                      type="button"
                      className="btn mini"
                      onClick={() => {
                        setClearRootsMode(true);
                        setRootsDirty(true);
                        setEditableRoots([]);
                      }}
                    >
                      清除人工校正
                    </button>
                  </div>
                </div>

                {clearRootsMode ? (
                  <Alert
                    type="info"
                    showIcon
                    message="保存时将提交 roots: []，清除全部人工校正并恢复 CI 自动识别结果。"
                    style={{ marginBottom: 10 }}
                  />
                ) : editableRoots.length === 0 ? (
                  <div className="sm muted" style={{ padding: '8px 0' }}>
                    暂无测试根记录，可点击「+ 添加测试根」进行人工校正。
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {editableRoots.map((row, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 12,
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 8,
                          background: 'var(--bg-inset)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div className="between">
                          <span className="sm" style={{ fontWeight: 600 }}>
                            测试根 #{idx + 1}
                          </span>
                          <button
                            type="button"
                            className="btn mini"
                            onClick={() => {
                              setClearRootsMode(false);
                              setRootsDirty(true);
                              setEditableRoots((prev) => prev.filter((_, i) => i !== idx));
                            }}
                          >
                            移除
                          </button>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr 1fr',
                            gap: 8,
                          }}
                        >
                          <div>
                            <div className="sm muted">root（相对路径）</div>
                            <Input
                              className="font-mono"
                              placeholder="tests/api"
                              value={row.root}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, root: v } : item)),
                                );
                              }}
                            />
                          </div>
                          <div>
                            <div className="sm muted">workdir（相对路径）</div>
                            <Input
                              className="font-mono"
                              placeholder="tests/api"
                              value={row.workdir}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, workdir: v } : item)),
                                );
                              }}
                            />
                          </div>
                          <div>
                            <div className="sm muted">framework</div>
                            <Select<Framework>
                              style={{ width: '100%' }}
                              value={row.framework}
                              options={[
                                { label: 'pytest', value: 'pytest' },
                                { label: 'Playwright TS', value: 'playwright' },
                                { label: 'unknown（未识别）', value: 'unknown' },
                              ]}
                              onChange={(val) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, framework: val } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: 8,
                          }}
                        >
                          <div>
                            <div className="sm muted">case_paths（逗号分隔）</div>
                            <Input
                              className="font-mono"
                              placeholder="tests/api/tests"
                              value={row.case_paths_text}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, case_paths_text: v } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                          <div>
                            <div className="sm muted">helper_paths（可选，逗号分隔）</div>
                            <Input
                              className="font-mono"
                              placeholder="tests/api/clients"
                              value={row.helper_paths_text}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, helper_paths_text: v } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr 1fr',
                            gap: 8,
                          }}
                        >
                          <div>
                            <div className="sm muted">discovery（逗号分隔）</div>
                            <Input
                              className="font-mono"
                              placeholder="test_*.py"
                              value={row.discovery_text}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, discovery_text: v } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                          <div>
                            <div className="sm muted">cleanup 策略</div>
                            <Select<CleanupPolicy>
                              style={{ width: '100%' }}
                              value={row.cleanup}
                              options={CLEANUP_OPTIONS}
                              onChange={(val) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, cleanup: val } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                          <div>
                            <div className="sm muted">preview_environment（可选）</div>
                            <Input
                              className="font-mono"
                              placeholder="staging"
                              value={row.preview_environment}
                              onChange={(e) => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                const v = e.target.value;
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, preview_environment: v } : item,
                                  ),
                                );
                              }}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="between" style={{ marginBottom: 4 }}>
                            <span className="sm muted">报告位置（reports）</span>
                            <button
                              type="button"
                              className="btn mini"
                              onClick={() => {
                                setClearRootsMode(false);
                                setRootsDirty(true);
                                setEditableRoots((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? {
                                          ...item,
                                          reports: [
                                            ...item.reports,
                                            { format: 'allure', path: '' },
                                          ],
                                        }
                                      : item,
                                  ),
                                );
                              }}
                            >
                              + 添加报告
                            </button>
                          </div>
                          {row.reports.map((rep, rIdx) => (
                            <div
                              key={rIdx}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '200px 1fr auto',
                                gap: 8,
                                marginBottom: 6,
                              }}
                            >
                              <Select<ReportFormat>
                                value={rep.format}
                                options={REPORT_FORMAT_OPTIONS}
                                onChange={(val) => {
                                  setClearRootsMode(false);
                                  setRootsDirty(true);
                                  setEditableRoots((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            reports: item.reports.map((r, j) =>
                                              j === rIdx ? { ...r, format: val } : r,
                                            ),
                                          }
                                        : item,
                                    ),
                                  );
                                }}
                              />
                              <Input
                                className="font-mono"
                                placeholder="allure-results 或 aitp-report.json"
                                value={rep.path}
                                onChange={(e) => {
                                  setClearRootsMode(false);
                                  setRootsDirty(true);
                                  const v = e.target.value;
                                  setEditableRoots((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            reports: item.reports.map((r, j) =>
                                              j === rIdx ? { ...r, path: v } : r,
                                            ),
                                          }
                                        : item,
                                    ),
                                  );
                                }}
                              />
                              <button
                                type="button"
                                className="btn mini"
                                onClick={() => {
                                  setClearRootsMode(false);
                                  setRootsDirty(true);
                                  setEditableRoots((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            reports: item.reports.filter((_, j) => j !== rIdx),
                                          }
                                        : item,
                                    ),
                                  );
                                }}
                              >
                                移除
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
                <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={editSaving}
                    onClick={() => {
                      setEditOpen(false);
                      setEditError(null);
                    }}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn primary" disabled={editSaving}>
                    {editSaving ? '保存中...' : '保存变更'}
                  </button>
                </div>
              </div>
            </Form>
          </>
        ) : null}
      </Drawer>

      {/* CI Integration & Re-sync Guide Modal */}
      <Modal
        title={guideRepo ? `CI 接入与重新同步指引 · ${guideRepo.full_name}` : 'CI 接入指引'}
        open={guideRepo !== null}
        width={680}
        footer={null}
        destroyOnClose
        onCancel={() => setGuideRepo(null)}
      >
        {guideRepo ? (
          <>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="所有示例仅使用变量占位符，请勿在仓库提交任何明文凭证"
              description={`请在仓库 Secrets 中配置 AITP_SYNC_TOKEN（专属 ci:sync，绑定仓库 #${guideRepo.id}），在 Variables 中配置 AITP_URL、AITP_KIT_REPO 与 AITP_KIT_SHA。`}
            />
            <div className="between" style={{ marginBottom: 6 }}>
              <span className="sm sub">GitHub Actions 只读同步步骤（可复制）：</span>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => openIssueSyncToken(guideRepo)}
                >
                  <StudioIcon name="key" size={12} />
                  签发同步凭证
                </button>
                <button
                  type="button"
                  className="btn mini primary"
                  onClick={() =>
                    void copyText(buildWorkflowSnippet(guideRepo), 'CI 接入 YAML 已复制')
                  }
                >
                  <StudioIcon name="copy" size={12} />
                  复制 YAML
                </button>
              </div>
            </div>
            <pre
              className="font-mono"
              style={{
                margin: 0,
                padding: '12px 14px',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 8,
                overflowX: 'auto',
                fontSize: 12,
                lineHeight: 1.6,
                color: 'var(--text-primary)',
              }}
            >
              {buildWorkflowSnippet(guideRepo)}
            </pre>
            <div className="sm muted" style={{ marginTop: 10 }}>
              提示：本地试运行不带 <code>--upload</code> 即可只输出版本 1 的识别 JSON，不需要任何凭证。
            </div>
          </>
        ) : null}
      </Modal>

      {/* Quick Issue Repository-scoped ci:sync Token Modal */}
      <Modal
        title={tokenModalRepo ? `签发同步凭证（ci:sync）· ${tokenModalRepo.full_name}` : '签发同步凭证'}
        open={tokenModalRepo !== null}
        width={460}
        footer={null}
        destroyOnClose
        onCancel={() => !tokenSaving && setTokenModalRepo(null)}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message="此凭证仅授予 ci:sync 权限，且严格绑定当前仓库"
          description="不可用于上报构建结果、触发套件或执行修复；解绑仓库时会自动吊销。"
        />
        <Form
          form={tokenForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => void handleIssueSyncToken(values)}
        >
          <Form.Item
            name="name"
            label="凭证名称"
            rules={[{ required: true, whitespace: true, message: '请输入凭证名称' }]}
          >
            <Input placeholder="例如：sync-devflow" />
          </Form.Item>
          <Form.Item name="expires_in_days" label="有效期（天，留空为长期有效）">
            <InputNumber min={1} max={365} style={{ width: '100%' }} placeholder="90" />
          </Form.Item>
          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={tokenSaving}
                onClick={() => setTokenModalRepo(null)}
              >
                取消
              </button>
              <button type="submit" className="btn primary" disabled={tokenSaving}>
                {tokenSaving ? '创建中...' : '生成同步凭证'}
              </button>
            </div>
          </div>
        </Form>
      </Modal>

      {/* One-time Plaintext Token Display */}
      <Modal
        title="请立即保存你的仓库同步凭证"
        open={issuedPlaintext !== null}
        footer={null}
        width={480}
        maskClosable={false}
        destroyOnClose
        onCancel={() => setIssuedPlaintext(null)}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 14 }}
          message="此明文凭证仅显示一次，关闭弹窗后将无法再次查看"
        />
        <Input.TextArea
          readOnly
          autoSize={{ minRows: 2, maxRows: 4 }}
          value={issuedPlaintext ?? ''}
          className="font-mono"
          style={{ marginBottom: 14 }}
        />
        <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
            <button
              type="button"
              className="btn"
              onClick={() =>
                issuedPlaintext && void copyText(issuedPlaintext, '同步凭证已复制到剪贴板')
              }
            >
              <StudioIcon name="copy" size={14} />
              复制凭证
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => setIssuedPlaintext(null)}
            >
              我已保存，关闭
            </button>
          </div>
        </div>
      </Modal>

      <RepoBuildConfigDrawer
        repo={buildConfigRepo}
        open={buildConfigRepo !== null}
        onClose={() => setBuildConfigRepo(null)}
      />
      <RepoSyncDrawer repo={syncsRepo} onClose={() => showSyncs(null)} />
    </div>
  );
}
