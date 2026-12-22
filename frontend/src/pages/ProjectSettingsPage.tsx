import {
  Alert,
  App as AntdApp,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Switch,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { CreateProjectModal, LoginModal } from '../components/AuthProjectModals';
import { FlakyPanel } from '../components/FlakyPanel';
import { RepositoriesPanel } from '../components/RepositoriesPanel';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type EnvView = ApiSchemas['EnvView'];
type Variable = ApiSchemas['Variable'];
type TokenView = ApiSchemas['TokenView'];
type TokenScope = ApiSchemas['TokenInput']['scopes'][number];
type HookInfo = ApiSchemas['HookInfo'];
type RepositoryView = ApiSchemas['RepositoryView'];

const SCOPE_OPTIONS: Array<{ label: string; value: TokenScope }> = [
  { label: '上报结果 (ci:report)', value: 'ci:report' },
  { label: 'AI 修复 (ci:repair)', value: 'ci:repair' },
  { label: '仓库同步 (ci:sync，须专用且绑定仓库)', value: 'ci:sync' },
  { label: '原生生成 (ci:generate，须专用且绑定仓库)', value: 'ci:generate' },
  { label: '发布与状态观测 (ci:publish，须专用且绑定仓库)', value: 'ci:publish' },
];

const SECRET_MASK = '******';

const SETTINGS_TABS = [
  'projects',
  'repositories',
  'environments',
  'tokens',
  'webhook',
  'flaky',
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

function formatShortDate(value: string | null | undefined): string {
  if (!value) return '永不过期';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('zh-CN');
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '从未';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { hour12: false });
}

interface EnvFormValues {
  name: string;
  base_url: string;
  allowed_hosts_text: string;
  is_default: boolean;
}

export function ProjectSettingsPage() {
  const { message } = AntdApp.useApp();
  const {
    session,
    projects,
    currentProject,
    isGuest,
    isReadOnly,
    needsProject,
    projectEpoch,
    loading,
    selectProject,
    renameProject,
  } = useSession();
  const restricted = isGuest || isReadOnly;

  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const tab: SettingsTab = SETTINGS_TABS.find((item) => item === requestedTab) ?? 'projects';
  const setTab = (next: SettingsTab) =>
    setSearchParams(next === 'projects' ? {} : { tab: next }, { replace: true });
  const [loginOpen, setLoginOpen] = useState(false);
  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Environments
  const [envs, setEnvs] = useState<EnvView[]>([]);
  const [envsLoading, setEnvsLoading] = useState(false);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [editingEnv, setEditingEnv] = useState<EnvView | null>(null);
  const [envSaving, setEnvSaving] = useState(false);
  const [envVars, setEnvVars] = useState<Variable[]>([]);
  const [envForm] = Form.useForm<EnvFormValues>();
  const watchedBaseUrl = Form.useWatch('base_url', envForm);

  // CI Tokens
  const [tokens, setTokens] = useState<TokenView[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [tokenSaving, setTokenSaving] = useState(false);
  const [tokenForm] = Form.useForm<{
    name: string;
    scopes: TokenScope[];
    repository_id?: number;
    expires_in_days?: number;
  }>();
  const watchedTokenScopes = Form.useWatch('scopes', tokenForm) ?? [];
  const hasRepoOnlyScope =
    watchedTokenScopes.includes('ci:sync') ||
    watchedTokenScopes.includes('ci:generate') ||
    watchedTokenScopes.includes('ci:publish');
  const [issuedPlaintext, setIssuedPlaintext] = useState<string | null>(null);
  const [projectRepos, setProjectRepos] = useState<RepositoryView[]>([]);

  // Webhook
  const [hookInfo, setHookInfo] = useState<HookInfo | null>(null);
  const [hookLoading, setHookLoading] = useState(false);
  const [hookModalOpen, setHookModalOpen] = useState(false);
  const [hookSaving, setHookSaving] = useState(false);
  const [hookError, setHookError] = useState<string | null>(null);
  const [hookForm] = Form.useForm<{ url: string; secret: string; enabled: boolean }>();

  const envSeqRef = useRef(0);
  const tokenSeqRef = useRef(0);
  const hookSeqRef = useRef(0);

  const pid = session?.project_id ?? null;

  useEffect(() => {
    setRenameValue(currentProject?.name ?? '');
  }, [currentProject?.name]);

  const loadEnvs = useCallback(async (projectId: number) => {
    const seq = ++envSeqRef.current;
    setEnvsLoading(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/environments', {
        params: { path: { pid: projectId } },
      });
      if (seq === envSeqRef.current && response.ok && data) {
        setEnvs(data);
      }
    } finally {
      if (seq === envSeqRef.current) setEnvsLoading(false);
    }
  }, []);

  const loadTokens = useCallback(async (projectId: number) => {
    const seq = ++tokenSeqRef.current;
    setTokensLoading(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid: projectId } },
      });
      if (seq === tokenSeqRef.current && response.ok && data) {
        setTokens(data);
      }
    } finally {
      if (seq === tokenSeqRef.current) setTokensLoading(false);
    }
  }, []);

  const loadWebhook = useCallback(async (projectId: number) => {
    const seq = ++hookSeqRef.current;
    setHookLoading(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/webhook', {
        params: { path: { pid: projectId } },
      });
      if (seq === hookSeqRef.current && response.ok && data) {
        setHookInfo(data);
      }
    } finally {
      if (seq === hookSeqRef.current) setHookLoading(false);
    }
  }, []);

  useEffect(() => {
    envSeqRef.current += 1;
    tokenSeqRef.current += 1;
    hookSeqRef.current += 1;
    setEnvs([]);
    setTokens([]);
    setProjectRepos([]);
    setHookInfo(null);
    setEnvModalOpen(false);
    setTokenModalOpen(false);
    setHookModalOpen(false);
    setIssuedPlaintext(null);
    if (pid === null) {
      return;
    }
    if (!restricted) {
      void loadEnvs(pid);
      void loadTokens(pid);
      void loadWebhook(pid);
    }
    if (!isGuest) {
      void apiClient
        .GET('/api/v1/projects/{pid}/repositories', { params: { path: { pid } } })
        .then(({ data, response }) => {
          if (response.ok && data) setProjectRepos(data);
        });
    }
  }, [pid, isGuest, restricted, projectEpoch, loadEnvs, loadTokens, loadWebhook]);

  // Clear one-time plaintext token on unmount
  useEffect(() => {
    return () => {
      setIssuedPlaintext(null);
    };
  }, []);

  const secretNeedsReenter = useMemo(() => {
    if (!editingEnv) return false;
    const changedUrl = (watchedBaseUrl ?? editingEnv.base_url).trim().replace(/\/$/, '') !== editingEnv.base_url.replace(/\/$/, '');
    if (!changedUrl) return false;
    return envVars.some((v) => v.secret && v.value === SECRET_MASK);
  }, [editingEnv, envVars, watchedBaseUrl]);

  const handleRenameSubmit = async () => {
    if (pid === null || restricted) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      void message.warning('项目名称不能为空');
      return;
    }
    setRenaming(true);
    try {
      await renameProject(pid, trimmed);
    } finally {
      setRenaming(false);
    }
  };

  const openCreateEnv = () => {
    setEditingEnv(null);
    setEnvVars([]);
    envForm.setFieldsValue({
      name: '',
      base_url: '',
      allowed_hosts_text: '',
      is_default: envs.length === 0,
    });
    setEnvModalOpen(true);
  };

  const openEditEnv = (env: EnvView) => {
    setEditingEnv(env);
    setEnvVars((env.variables ?? []).map((v) => ({ ...v })));
    envForm.setFieldsValue({
      name: env.name,
      base_url: env.base_url,
      allowed_hosts_text: (env.allowed_hosts ?? []).join(', '),
      is_default: env.is_default,
    });
    setEnvModalOpen(true);
  };

  const handleSaveEnv = async (values: EnvFormValues) => {
    if (pid === null) return;
    if (secretNeedsReenter) {
      void message.error('修改目标地址后，请重新输入所有密钥变量的明文值');
      return;
    }
    const allowedHosts = values.allowed_hosts_text
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanVars = envVars
      .map((v) => ({ ...v, key: v.key.trim() }))
      .filter((v) => v.key.length > 0);

    setEnvSaving(true);
    try {
      if (editingEnv) {
        const { response } = await apiClient.PATCH('/api/v1/environments/{id}', {
          params: { path: { id: editingEnv.id } },
          body: {
            name: values.name.trim(),
            base_url: values.base_url.trim().replace(/\/$/, ''),
            allowed_hosts: allowedHosts,
            is_default: values.is_default,
            variables: cleanVars,
          },
        });
        if (response.ok) {
          void message.success('测试环境已更新');
          setEnvModalOpen(false);
          await loadEnvs(pid);
        }
      } else {
        const { response } = await apiClient.POST('/api/v1/projects/{pid}/environments', {
          params: { path: { pid } },
          body: {
            name: values.name.trim(),
            base_url: values.base_url.trim().replace(/\/$/, ''),
            allowed_hosts: allowedHosts,
            is_default: values.is_default,
            variables: cleanVars,
          },
        });
        if (response.ok) {
          void message.success('测试环境已创建');
          setEnvModalOpen(false);
          await loadEnvs(pid);
        }
      }
    } finally {
      setEnvSaving(false);
    }
  };

  const handleDeleteEnv = async (envId: number) => {
    if (pid === null) return;
    const { response } = await apiClient.DELETE('/api/v1/environments/{id}', {
      params: { path: { id: envId } },
    });
    if (response.ok) {
      void message.success('测试环境已删除');
      await loadEnvs(pid);
    }
  };

  const handleSetDefaultEnv = async (env: EnvView) => {
    if (pid === null || env.is_default) return;
    const { response } = await apiClient.PATCH('/api/v1/environments/{id}', {
      params: { path: { id: env.id } },
      body: { is_default: true },
    });
    if (response.ok) {
      void message.success(`已将「${env.name}」设为默认环境`);
      await loadEnvs(pid);
    }
  };

  const handleCreateToken = async (values: {
    name: string;
    scopes: TokenScope[];
    repository_id?: number;
    expires_in_days?: number;
  }) => {
    if (pid === null) return;
    const needsRepoScope =
      values.scopes.includes('ci:sync') ||
      values.scopes.includes('ci:generate') ||
      values.scopes.includes('ci:publish');
    if (needsRepoScope) {
      if (values.scopes.length !== 1) {
        void message.error('ci:sync、ci:generate 与 ci:publish 必须为专用凭证，不可与其他权限混选');
        return;
      }
      if (!values.repository_id) {
        void message.error('ci:sync、ci:generate 与 ci:publish 凭证必须绑定一个仓库');
        return;
      }
    }
    setTokenSaving(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid } },
        body: {
          name: values.name.trim(),
          scopes: values.scopes,
          repository_id: needsRepoScope ? values.repository_id ?? null : null,
          expires_in_days: values.expires_in_days ?? null,
        },
      });
      if (response.ok && data) {
        setTokenModalOpen(false);
        tokenForm.resetFields();
        setIssuedPlaintext(data.token);
        await loadTokens(pid);
      }
    } finally {
      setTokenSaving(false);
    }
  };

  const handleRevokeToken = async (tokenId: number) => {
    if (pid === null) return;
    const { response } = await apiClient.DELETE('/api/v1/tokens/{id}', {
      params: { path: { id: tokenId } },
    });
    if (response.ok) {
      void message.success('CI 凭证已吊销');
      await loadTokens(pid);
    }
  };

  const handleCopyPlaintext = async () => {
    if (!issuedPlaintext) return;
    try {
      await navigator.clipboard.writeText(issuedPlaintext);
      void message.success('凭证已复制到剪贴板');
    } catch {
      void message.warning('请手动选中并复制凭证');
    }
  };

  const openWebhookModal = () => {
    setHookError(null);
    hookForm.setFieldsValue({
      url: '',
      secret: '',
      enabled: hookInfo ? hookInfo.enabled : true,
    });
    setHookModalOpen(true);
  };

  const handleSaveWebhook = async (values: { url: string; secret: string; enabled: boolean }) => {
    if (pid === null || hookSaving) return;
    setHookSaving(true);
    setHookError(null);
    try {
      const { data, response } = await apiClient.PUT('/api/v1/projects/{pid}/webhook', {
        params: { path: { pid } },
        body: {
          url: values.url.trim(),
          secret: values.secret,
          enabled: Boolean(values.enabled),
        },
      });
      if (response.ok && data) {
        setHookInfo(data);
        setHookModalOpen(false);
        hookForm.resetFields();
        void message.success('Webhook 通知配置已保存');
      } else {
        let msg = '保存失败，请确认使用公网 HTTPS 地址且签名密钥不少于 16 位';
        try {
          const payload = (await response.clone().json()) as { error?: { message?: string } };
          if (payload?.error?.message) msg = payload.error.message;
        } catch {
          // keep default
        }
        setHookError(msg);
      }
    } finally {
      setHookSaving(false);
    }
  };

  const handleDeleteWebhook = async () => {
    if (pid === null) return;
    const { response } = await apiClient.DELETE('/api/v1/projects/{pid}/webhook', {
      params: { path: { pid } },
    });
    if (response.ok) {
      void message.success('已删除 Webhook 配置');
      await loadWebhook(pid);
    }
  };

  if (loading) {
    return (
      <>
        <div className="intro"><div><h1>项目设置</h1></div></div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  return (
    <>
      <div className="intro">
        <div>
          <h1>项目设置</h1>
          <div className="lead">管理多项目、被测环境与 CI 访问凭证</div>
        </div>
        <div className="group">
          {restricted ? (
            <button type="button" className="btn primary" onClick={() => setLoginOpen(true)}>
              <StudioIcon name="user" size={15} />
              登录正式账号
            </button>
          ) : session ? (
            <button type="button" className="btn primary" onClick={() => setCreateProjOpen(true)}>
              <StudioIcon name="plus" size={15} />
              新建项目
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => setLoginOpen(true)}>
              <StudioIcon name="user" size={15} />
              登录账号
            </button>
          )}
        </div>
      </div>

      {restricted ? (
        <div className="mb">
          <Alert
            type="info"
            showIcon
            message={isReadOnly ? '当前为只读模式，仅展示公开项目信息' : '当前为免登录演示模式，仅展示单个示例项目'}
            description="只读模式不可查看或修改项目敏感配置（测试环境、CI 凭证、通知配置）。登录正式账号后可管理多项目与全部配置。"
          />
        </div>
      ) : null}

      <div className="tabs mb" role="tablist" aria-label="设置分区">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'projects'}
          className={tab === 'projects' ? 'active' : ''}
          onClick={() => setTab('projects')}
        >
          项目列表 ({projects.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'repositories'}
          className={tab === 'repositories' ? 'active' : ''}
          onClick={() => setTab('repositories')}
        >
          仓库接入 ({isGuest ? '需登录' : projectRepos.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'environments'}
          className={tab === 'environments' ? 'active' : ''}
          onClick={() => setTab('environments')}
        >
          测试环境 ({restricted ? '需登录' : envs.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tokens'}
          className={tab === 'tokens' ? 'active' : ''}
          onClick={() => setTab('tokens')}
        >
          CI 凭证 ({restricted ? '需登录' : tokens.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'webhook'}
          className={tab === 'webhook' ? 'active' : ''}
          onClick={() => setTab('webhook')}
        >
          通知配置 ({restricted ? '需登录' : hookInfo?.configured ? (hookInfo.enabled ? '已启用' : '已停用') : '未配置'})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'flaky'}
          className={tab === 'flaky' ? 'active' : ''}
          onClick={() => setTab('flaky')}
        >
          Flaky 治理
        </button>
      </div>

      {tab === 'projects' ? (
        <div>
          {currentProject && !restricted ? (
            <div
              className="mb"
              style={{
                borderBottom: '1px solid var(--rule)',
                paddingBottom: 20,
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span className="sm sub">当前项目名称</span>
              <input
                type="text"
                className="input"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                aria-label="项目名称"
                style={{ width: 260 }}
              />
              <button
                type="button"
                className="btn"
                disabled={renaming || renameValue.trim() === currentProject.name}
                onClick={() => void handleRenameSubmit()}
              >
                {renaming ? '保存中...' : '保存名称'}
              </button>
            </div>
          ) : null}

          {needsProject ? (
            <div className="empty">
              <div className="mb">当前账号还没有项目，请先创建第一个项目。</div>
              <button
                type="button"
                className="btn primary"
                onClick={() => setCreateProjOpen(true)}
              >
                <StudioIcon name="plus" size={15} />
                创建第一个项目
              </button>
            </div>
          ) : projects.length === 0 ? (
            <div className="empty">暂无项目</div>
          ) : (
            <div>
              {projects.map((project) => {
                const isActive = project.id === pid;
                return (
                  <div
                    key={project.id}
                    className="listrow between"
                    style={{ padding: '14px 4px', cursor: 'default' }}
                  >
                    <div className="row" style={{ gap: 12 }}>
                      <span className="mono muted">#{project.id}</span>
                      <b>{project.name}</b>
                      <span className="mono muted" style={{ fontSize: 12 }}>
                        {project.sandbox_id}
                      </span>
                    </div>
                    <div className="row" style={{ gap: 10 }}>
                      {isActive ? (
                        <span className="pill ok">当前项目</span>
                      ) : (
                        <button
                          type="button"
                          className="btn mini"
                          disabled={restricted}
                          onClick={() => void selectProject(project.id)}
                        >
                          切换至此项目
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'environments' ? (
        <div>
          <div className="between mb">
            <span className="sm sub">
              配置不同被测环境的 URL、访问白名单域名与加密变量；运行测试时可选择目标环境。
            </span>
            {!restricted && pid !== null ? (
              <button type="button" className="btn" onClick={openCreateEnv}>
                <StudioIcon name="plus" size={14} />
                新建环境
              </button>
            ) : null}
          </div>

          {restricted ? (
            <div className="empty">
              <div className="mb">只读模式不可查看或修改项目敏感配置</div>
              <button type="button" className="btn primary" onClick={() => setLoginOpen(true)}>
                <StudioIcon name="user" size={15} />
                登录正式账号
              </button>
            </div>
          ) : pid === null ? (
            <div className="empty">请先创建或选择一个项目</div>
          ) : envsLoading ? (
            <div className="empty">正在加载环境配置...</div>
          ) : envs.length === 0 ? (
            <div className="empty">当前项目暂无测试环境</div>
          ) : (
            envs.map((env) => (
              <div
                key={env.id}
                className="listrow between wrap"
                style={{ padding: '16px 4px', cursor: 'default', gap: 12 }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                    <b>{env.name}</b>
                    {env.is_default ? <span className="pill ok">默认</span> : null}
                  </div>
                  <div className="mono muted" style={{ fontSize: 12.5 }}>
                    {env.base_url}
                  </div>
                  <div className="sm sub" style={{ marginTop: 4 }}>
                    白名单：{(env.allowed_hosts ?? []).join(', ') || '—'}
                    {(env.variables ?? []).length > 0 ? `　·　变量 ${(env.variables ?? []).length} 项` : ''}
                  </div>
                </div>
                {!restricted ? (
                  <div className="row" style={{ gap: 8 }}>
                    {!env.is_default ? (
                      <button
                        type="button"
                        className="btn mini"
                        onClick={() => void handleSetDefaultEnv(env)}
                      >
                        设为默认
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn mini"
                      onClick={() => openEditEnv(env)}
                    >
                      编辑
                    </button>
                    <Popconfirm
                      title="删除该测试环境？"
                      description={
                        env.is_default
                          ? '默认环境不能直接删除，请先切换默认环境。'
                          : '删除后不可恢复，若有套件或运行正在使用会提示冲突。'
                      }
                      okText="确认删除"
                      cancelText="取消"
                      onConfirm={() => void handleDeleteEnv(env.id)}
                    >
                      <button type="button" className="btn mini" aria-label={`删除 ${env.name}`}>
                        删除
                      </button>
                    </Popconfirm>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {tab === 'repositories' ? (
        <RepositoriesPanel
          onTokensChanged={() => {
            if (pid !== null && !restricted) void loadTokens(pid);
          }}
          onReposChanged={setProjectRepos}
        />
      ) : null}


      {tab === 'flaky' ? <FlakyPanel /> : null}

      {tab === 'webhook' ? (
        <div>
          {restricted ? (
            <div className="empty">
              <div className="mb">只读模式不可查看或修改项目敏感配置</div>
              <button type="button" className="btn primary" onClick={() => setLoginOpen(true)}>
                <StudioIcon name="user" size={15} />
                登录正式账号
              </button>
            </div>
          ) : pid === null ? (
            <div className="empty">请先创建或选择一个项目</div>
          ) : (
            <>
              <div className="between wrap mb" style={{ gap: 10 }}>
                <span className="sm sub">
                  配置通用 Webhook 接收 CI 失败与修复 PR 通知。<b>通知投递失败不影响原始测试执行与门禁结果。</b>更新时需重新输入完整 HTTPS 地址与签名密钥，历史密文不会回显。
                </span>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn mini" onClick={() => void loadWebhook(pid)}>
                    <StudioIcon name="refresh" size={13} />
                    刷新
                  </button>
                  <button type="button" className="btn" onClick={openWebhookModal}>
                    {hookInfo?.configured ? '更新 Webhook' : '配置 Webhook'}
                  </button>
                  {hookInfo?.configured ? (
                    <Popconfirm
                      title="删除 Webhook 配置？"
                      description="删除后不再推送通知，不影响历史投递记录与执行结果。"
                      okText="确认删除"
                      cancelText="取消"
                      onConfirm={() => void handleDeleteWebhook()}
                    >
                      <button type="button" className="btn">
                        删除
                      </button>
                    </Popconfirm>
                  ) : null}
                </div>
              </div>

              {hookLoading && !hookInfo ? (
                <div className="empty">正在加载通知配置...</div>
              ) : (
                <>
                  <div
                    className="listrow between wrap mb"
                    style={{ padding: '14px 4px', cursor: 'default', gap: 12 }}
                  >
                    <div className="row wrap" style={{ gap: 10 }}>
                      <b>Webhook 状态</b>
                      {hookInfo?.configured ? (
                        <span className={hookInfo.enabled ? 'pill ok' : 'pill'}>
                          {hookInfo.enabled ? '已配置 · 已启用' : '已配置 · 已停用'}
                        </span>
                      ) : (
                        <span className="pill">未配置</span>
                      )}
                    </div>
                    <span className="sm muted">
                      出于安全考虑，不回显已保存的 Webhook URL 与密钥
                    </span>
                  </div>

                  <div className="head" style={{ marginTop: 18, marginBottom: 8 }}>
                    <h3>最近投递记录（{hookInfo?.deliveries?.length ?? 0}）</h3>
                  </div>
                  {!hookInfo?.deliveries || hookInfo.deliveries.length === 0 ? (
                    <div className="empty">暂无通知投递记录</div>
                  ) : (
                    hookInfo.deliveries.map((d, idx) => {
                      const status = String(d.status ?? 'unknown');
                      const pillCls =
                        status === 'delivered' || status === 'sent' || status === 'ok'
                          ? 'pill ok'
                          : status === 'failed' || status === 'dead'
                            ? 'pill bad'
                            : 'pill warn';
                      return (
                        <div
                          key={`${String(d.event ?? idx)}-${idx}`}
                          className="listrow between wrap"
                          style={{ padding: '12px 4px', cursor: 'default', gap: 12 }}
                        >
                          <div className="row wrap" style={{ gap: 10 }}>
                            <span className="mono">{String(d.event ?? '--')}</span>
                            <span className={pillCls}>{status}</span>
                            <span className="sm muted">尝试 {String(d.attempts ?? 0)} 次</span>
                          </div>
                          {d.error ? (
                            <span className="sm bad font-mono" style={{ wordBreak: 'break-word' }}>
                              {String(d.error)}
                            </span>
                          ) : (
                            <span className="sm muted">无错误</span>
                          )}
                        </div>
                      );
                    })
                  )}
                </>
              )}
            </>
          )}
        </div>
      ) : null}

      {tab === 'tokens' ? (
        <div>
          {restricted ? (
            <div className="empty">
              <div className="mb">只读模式不可查看或修改项目敏感配置</div>
              <button type="button" className="btn primary" onClick={() => setLoginOpen(true)}>
                <StudioIcon name="user" size={15} />
                登录正式账号
              </button>
            </div>
          ) : pid === null ? (
            <div className="empty">请先创建或选择一个项目</div>
          ) : (
            <>
              <div className="between mb">
                <span className="sm sub">
                  用于 GitHub Actions 等 CI 流水线上报结果、触发套件或执行 AI 修复。明文仅在创建时显示一次。
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    tokenForm.setFieldsValue({
                      name: '',
                      scopes: ['ci:report'],
                      expires_in_days: 90,
                    });
                    setTokenModalOpen(true);
                  }}
                >
                  <StudioIcon name="key" size={14} />
                  新建凭证
                </button>
              </div>

              {tokensLoading ? (
                <div className="empty">正在加载凭证列表...</div>
              ) : tokens.length === 0 ? (
                <div className="empty">暂未签发 CI 凭证</div>
              ) : (
                tokens.map((tok) => {
                  const revoked = Boolean(tok.revoked_at);
                  return (
                    <div
                      key={tok.id}
                      className="listrow between wrap"
                      style={{ padding: '14px 4px', cursor: 'default', gap: 12 }}
                    >
                      <div>
                        <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                          <b>{tok.name}</b>
                          <span className="mono muted" style={{ fontSize: 12 }}>
                            {tok.prefix}...
                          </span>
                          {revoked ? <span className="pill bad">已吊销</span> : null}
                        </div>
                        <div className="sm sub">
                          权限：{tok.scopes.join(', ')}
                          {tok.repository_id !== null ? `　·　绑定仓库 #${tok.repository_id}` : ''}
                          　·　到期：{formatShortDate(tok.expires_at)}
                          　·　最近使用：{formatDateTime(tok.last_used_at)}
                        </div>
                      </div>
                      {!revoked ? (
                        <Popconfirm
                          title="吊销该 CI 凭证？"
                          description="吊销后立即失效，使用该凭证的流水线将无法访问平台。"
                          okText="确认吊销"
                          cancelText="取消"
                          onConfirm={() => void handleRevokeToken(tok.id)}
                        >
                          <button type="button" className="btn mini">
                            吊销
                          </button>
                        </Popconfirm>
                      ) : null}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>
      ) : null}

      <Modal
        title={editingEnv ? `编辑环境 · ${editingEnv.name}` : '新建测试环境'}
        open={envModalOpen}
        width={560}
        footer={null}
        destroyOnClose
        onCancel={() => setEnvModalOpen(false)}
      >
        {secretNeedsReenter ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 14 }}
            message="已修改目标地址，请重新填写密钥变量"
            description="出于安全保护，修改 base_url 后不能保留原密文占位符 (******)，请重新输入明文或移除该密钥变量。"
          />
        ) : null}
        <Form
          form={envForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => void handleSaveEnv(values)}
        >
          <Form.Item
            name="name"
            label="环境名称"
            rules={[{ required: true, whitespace: true, message: '请输入环境名称' }]}
          >
            <Input placeholder="例如：预发布环境 (Staging)" />
          </Form.Item>
          <Form.Item
            name="base_url"
            label="目标地址 (base_url)"
            rules={[{ required: true, whitespace: true, message: '请输入目标地址' }]}
          >
            <Input placeholder="https://staging.example.com" />
          </Form.Item>
          <Form.Item
            name="allowed_hosts_text"
            label="允许访问域名白名单（逗号分隔）"
          >
            <Input placeholder="staging.example.com, api.example.com" />
          </Form.Item>
          <Form.Item name="is_default" label="设为默认环境" valuePropName="checked">
            <Switch />
          </Form.Item>

          <div style={{ marginBottom: 16 }}>
            <div className="between" style={{ marginBottom: 8 }}>
              <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>环境变量</span>
              <button
                type="button"
                className="btn mini"
                onClick={() =>
                  setEnvVars((prev) => [...prev, { key: '', value: '', secret: false }])
                }
              >
                + 添加变量
              </button>
            </div>
            {envVars.map((item, idx) => (
              <div
                key={idx}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1.2fr auto auto',
                  gap: 8,
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <Input
                  placeholder="KEY_NAME"
                  value={item.key}
                  onChange={(e) =>
                    setEnvVars((prev) =>
                      prev.map((v, i) => (i === idx ? { ...v, key: e.target.value } : v)),
                    )
                  }
                />
                <Input
                  type={item.secret && item.value !== SECRET_MASK ? 'password' : 'text'}
                  placeholder={item.secret ? '重新输入密钥值' : '变量值'}
                  value={item.value}
                  onChange={(e) =>
                    setEnvVars((prev) =>
                      prev.map((v, i) => (i === idx ? { ...v, value: e.target.value } : v)),
                    )
                  }
                />
                <Checkbox
                  checked={item.secret}
                  onChange={(e) =>
                    setEnvVars((prev) =>
                      prev.map((v, i) =>
                        i === idx
                          ? { ...v, secret: e.target.checked, value: e.target.checked ? '' : v.value }
                          : v,
                      ),
                    )
                  }
                >
                  密钥
                </Checkbox>
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => setEnvVars((prev) => prev.filter((_, i) => i !== idx))}
                >
                  移除
                </button>
              </div>
            ))}
          </div>

          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn" onClick={() => setEnvModalOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn primary" disabled={envSaving}>
                {envSaving ? '保存中...' : '保存环境'}
              </button>
            </div>
          </div>
        </Form>
      </Modal>

      <Modal
        title="新建 CI 凭证"
        open={tokenModalOpen}
        width={460}
        footer={null}
        destroyOnClose
        onCancel={() => setTokenModalOpen(false)}
      >
        <Form
          form={tokenForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => void handleCreateToken(values)}
        >
          <Form.Item
            name="name"
            label="凭证名称"
            rules={[{ required: true, whitespace: true, message: '请输入凭证名称' }]}
          >
            <Input placeholder="例如：GitHub Actions 主分支" />
          </Form.Item>
          <Form.Item
            name="scopes"
            label="授权范围（最小权限原则）"
            rules={[
              { required: true, type: 'array', min: 1, message: '请至少选择一项权限' },
              {
                validator: async (_, vals: TokenScope[] | undefined) => {
                  if (
                    vals &&
                    (vals.includes('ci:sync') ||
                      vals.includes('ci:generate') ||
                      vals.includes('ci:publish')) &&
                    vals.length > 1
                  ) {
                    throw new Error('ci:sync、ci:generate 与 ci:publish 必须为专用凭证，不能与其他权限混选');
                  }
                },
              },
            ]}
          >
            <Select mode="multiple" options={SCOPE_OPTIONS} placeholder="选择所需权限" />
          </Form.Item>
          {hasRepoOnlyScope ? (
            <Form.Item
              name="repository_id"
              label="绑定仓库（ci:sync / ci:generate / ci:publish 必填）"
              rules={[{ required: true, message: '请选择绑定的仓库' }]}
            >
              <Select
                placeholder={projectRepos.length === 0 ? '请先在「仓库接入」绑定仓库' : '选择目标仓库'}
                options={projectRepos.map((repo) => ({
                  label: `${repo.full_name} (#${repo.id})`,
                  value: repo.id,
                }))}
              />
            </Form.Item>
          ) : null}
          <Form.Item name="expires_in_days" label="有效期（天，留空为长期有效）">
            <InputNumber min={1} max={365} style={{ width: '100%' }} placeholder="90" />
          </Form.Item>
          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn" onClick={() => setTokenModalOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn primary" disabled={tokenSaving}>
                {tokenSaving ? '创建中...' : '生成凭证'}
              </button>
            </div>
          </div>
        </Form>
      </Modal>

      <Modal
        title="请立即保存你的 CI 凭证"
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
            <button type="button" className="btn" onClick={() => void handleCopyPlaintext()}>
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

      <Modal
        title={hookInfo?.configured ? '更新 Webhook 通知' : '配置 Webhook 通知'}
        open={hookModalOpen}
        width={480}
        footer={null}
        destroyOnClose={false}
        onCancel={() => {
          if (!hookSaving) {
            setHookModalOpen(false);
            setHookError(null);
          }
        }}
      >
        {hookError ? (
          <Alert type="error" showIcon message={hookError} style={{ marginBottom: 14 }} />
        ) : null}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message="更新时请重新输入完整的 HTTPS 地址与签名密钥（至少 16 位）"
          description="通知投递失败仅记录在投递日志中，绝不会覆盖或篡改原始测试执行与门禁结果。"
        />
        <Form
          form={hookForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => void handleSaveWebhook(values)}
        >
          <Form.Item
            name="url"
            label="Webhook 地址（仅支持公网 HTTPS）"
            rules={[
              { required: true, whitespace: true, message: '请输入 Webhook 地址' },
              { pattern: /^https:\/\/.+/i, message: '必须以 https:// 开头' },
            ]}
          >
            <Input placeholder="https://hooks.example.com/aitp" autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="secret"
            label="签名密钥（16–256 位）"
            rules={[
              { required: true, message: '请输入签名密钥' },
              { min: 16, message: '签名密钥至少需要 16 个字符' },
              { max: 256, message: '签名密钥最多 256 个字符' },
            ]}
          >
            <Input.Password placeholder="输入至少 16 位的签名密钥" autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="enabled" label="启用通知推送" valuePropName="checked">
            <Switch />
          </Form.Item>
          <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={hookSaving}
                onClick={() => {
                  setHookModalOpen(false);
                  setHookError(null);
                }}
              >
                取消
              </button>
              <button type="submit" className="btn primary" disabled={hookSaving}>
                {hookSaving ? '保存中...' : '保存配置'}
              </button>
            </div>
          </div>
        </Form>
      </Modal>

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      <CreateProjectModal open={createProjOpen} onClose={() => setCreateProjOpen(false)} />
    </>
  );
}
