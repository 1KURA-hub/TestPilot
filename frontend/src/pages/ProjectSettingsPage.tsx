import { Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { unwrap } from '../api/requestErrors';
import { useRequest } from '../api/useRequest';
import { CreateProjectModal } from '../components/AuthProjectModals';
import { FlakyPanel } from '../components/FlakyPanel';
import { LoginPrompt } from '../components/LoginPrompt';
import { RepositoriesPanel } from '../components/RepositoriesPanel';
import { EnvironmentsTab } from '../components/settings/EnvironmentsTab';
import { ProjectsTab } from '../components/settings/ProjectsTab';
import '../components/settings/settings.css';
import { settingsClient } from '../components/settings/settingsApi';
import { NoProject } from '../components/settings/SettingsTab';
import { TokensTab } from '../components/settings/TokensTab';
import { WebhookTab } from '../components/settings/WebhookTab';
import { SystemStats } from '../components/SystemStats';
import { PageHeader } from '../components/ui';
import { useSession } from '../contexts/SessionContext';

const SETTINGS_TABS = [
  'projects',
  'repositories',
  'environments',
  'tokens',
  'webhook',
  'flaky',
  'stats',
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

/** 访客只能查看这些内容，其余标签页的接口需要登录 */
const VISITOR_TABS: readonly SettingsTab[] = ['repositories', 'flaky', 'stats'];

export function ProjectSettingsPage() {
  const { session, isReadOnly, projectEpoch, loading } = useSession();
  const [creating, setCreating] = useState(false);

  const header = (
    <PageHeader
      title="项目设置"
      description={
        isReadOnly
          ? '查看仓库接入情况、不稳定用例和系统运行状态。'
          : '管理项目、仓库接入、测试环境和 CI 凭证。'
      }
    />
  );

  // 未登录时由 AppLayout 引导登录，不会显示到这里
  if (loading || !session) {
    return (
      <>
        {header}
        <p className="ds-hint" role="status">
          正在加载项目设置…
        </p>
      </>
    );
  }
  return (
    <div className="ds-page">
      {header}
      {isReadOnly ? (
        <LoginPrompt>登录后可以管理测试环境、CI 凭证和通知配置。</LoginPrompt>
      ) : null}
      {/* 切换项目或登录后重新加载全部内容，并关闭已打开的弹窗 */}
      <SettingsTabs
        key={`${projectEpoch}-${session.project_id}`}
        pid={session.project_id}
        onCreateProject={() => setCreating(true)}
      />
      <CreateProjectModal open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function SettingsTabs({
  pid,
  onCreateProject,
}: {
  pid: number | null;
  onCreateProject: () => void;
}) {
  const { projects, isReadOnly } = useSession();
  const [params, setParams] = useSearchParams();
  // 访客打开需要登录的标签页时显示默认页；保留地址，登录后直接回到原来的标签页
  const visible: readonly SettingsTab[] = isReadOnly ? VISITOR_TABS : SETTINGS_TABS;
  const tab = visible.find((item) => item === params.get('tab')) ?? visible[0];

  const repos = useRequest(pid === null ? null : `repositories-${pid}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid: pid! } },
        signal,
      }),
      '仓库加载失败，请稍后重试。',
    ),
  );
  const managedPid = isReadOnly ? null : pid;
  const envs = useRequest(managedPid === null ? null : `environments-${managedPid}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/projects/{pid}/environments', {
        params: { path: { pid: managedPid! } },
        signal,
      }),
      '测试环境加载失败，请稍后重试。',
    ),
  );
  const tokens = useRequest(managedPid === null ? null : `tokens-${managedPid}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid: managedPid! } },
        signal,
      }),
      'CI 凭证加载失败，请稍后重试。',
    ),
  );

  const count = (items: readonly unknown[] | null) => (items ? ` (${items.length})` : '');
  const labels: Record<SettingsTab, string> = {
    projects: `项目列表 (${projects.length})`,
    repositories: `仓库接入${count(repos.data)}`,
    environments: `测试环境${count(envs.data)}`,
    tokens: `CI 凭证${count(tokens.data)}`,
    webhook: '通知配置',
    flaky: 'Flaky 治理',
    stats: '系统统计',
  };

  const renderTab = (key: SettingsTab) => {
    if (key === 'projects') return <ProjectsTab pid={pid} onCreate={onCreateProject} />;
    if (pid === null) return key === 'stats' ? <SystemStats /> : <NoProject />;
    switch (key) {
      case 'repositories':
        return <RepositoriesPanel pid={pid} repos={repos} onTokensChanged={tokens.reload} />;
      case 'environments':
        return <EnvironmentsTab pid={pid} envs={envs} />;
      case 'tokens':
        return <TokensTab pid={pid} tokens={tokens} repos={repos} />;
      case 'webhook':
        return <WebhookTab pid={pid} />;
      case 'flaky':
        return <FlakyPanel />;
      case 'stats':
        return <SystemStats repositories={repos} />;
    }
  };

  return (
    <Tabs
      activeKey={tab}
      onChange={(key) => setParams(key === 'projects' ? {} : { tab: key }, { replace: true })}
      destroyOnHidden
      items={visible.map((key) => ({ key, label: labels[key], children: renderTab(key) }))}
    />
  );
}
