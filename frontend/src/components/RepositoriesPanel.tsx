import { App as AntdApp } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Request } from '../api/useRequest';
import { useSession } from '../contexts/SessionContext';
import { RepoBuildConfigDrawer } from './RepoBuildConfigDrawer';
import { RepoSyncDrawer } from './RepoSyncDrawer';
import { BindRepositoryModal } from './settings/BindRepositoryModal';
import type { RepositoryView } from './settings/repoConfig';
import { RepositoryCard } from './settings/RepositoryCard';
import { RepositoryEditDrawer } from './settings/RepositoryEditDrawer';
import { REPOSITORY_ERRORS, send, settingsClient } from './settings/settingsApi';
import { ListTab } from './settings/SettingsTab';
import { SyncGuideModal } from './settings/SyncGuideModal';
import { StudioIcon } from './StudioIcon';
import { ActionButton, HelpTip } from './ui';

export interface RepositoriesPanelProps {
  pid: number;
  repos: Request<RepositoryView[]>;
  /** 签发或吊销仓库凭证后调用 */
  onTokensChanged: () => void;
}

export function RepositoriesPanel({ pid, repos, onTokensChanged }: RepositoriesPanelProps) {
  const { message } = AntdApp.useApp();
  const { isReadOnly } = useSession();
  const [binding, setBinding] = useState(false);
  const [guideRepo, setGuideRepo] = useState<RepositoryView | null>(null);
  const [editingRepo, setEditingRepo] = useState<RepositoryView | null>(null);
  const [jobsRepo, setJobsRepo] = useState<RepositoryView | null>(null);

  // 同步记录由地址栏参数控制，知识库和用例设计页可以直接链接过来
  const [params, setParams] = useSearchParams();
  const syncsRepoId = Number(params.get('syncs'));
  const syncsRepo = repos.data?.find((item) => item.id === syncsRepoId) ?? null;
  const showSyncs = (repoId: number | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (repoId === null) next.delete('syncs');
        else next.set('syncs', String(repoId));
        return next;
      },
      { replace: true },
    );

  const unbind = async (repo: RepositoryView) => {
    const { ok, error } = await send(
      settingsClient.DELETE('/api/v1/repositories/{rid}', { params: { path: { rid: repo.id } } }),
      '解绑失败，请稍后重试。',
      REPOSITORY_ERRORS,
    );
    if (ok) {
      void message.success(`已解绑仓库 ${repo.full_name}`);
      repos.reload();
      onTokensChanged();
    } else if (error) {
      void message.error(error);
    }
  };

  return (
    <>
      <ListTab
        intro={
          <>
            接入 GitHub 仓库后，由仓库的 CI 识别测试目录、测试框架和报告位置。
            <HelpTip>
              识别时只读取仓库内容，不会执行测试。状态为「已可用」表示配置完整，不代表测试已经通过。一个仓库可以包含多个测试目录。
            </HelpTip>
          </>
        }
        secondaryActions={
          <ActionButton
            icon={<StudioIcon name="refresh" size={14} />}
            loading={repos.loading}
            onClick={repos.reload}
          >
            刷新
          </ActionButton>
        }
        action={
          isReadOnly ? null : (
            <ActionButton
              variant="primary"
              icon={<StudioIcon name="plus" size={14} />}
              onClick={() => setBinding(true)}
            >
              接入仓库
            </ActionButton>
          )
        }
        request={repos}
        empty={{
          title: '还没有接入仓库',
          reason: '接入后，平台才能读取测试用例、分析代码变更和接收测试结果。',
          readOnlyHint: isReadOnly ? '项目成员接入仓库后，这里会显示识别结果。' : undefined,
        }}
      >
        {(items) =>
          items.map((repo) => (
            <RepositoryCard
              key={repo.id}
              repo={repo}
              isReadOnly={isReadOnly}
              onShowSyncs={() => showSyncs(repo.id)}
              onShowGuide={() => setGuideRepo(repo)}
              onEdit={() => setEditingRepo(repo)}
              onConfigureJobs={() => setJobsRepo(repo)}
              onUnbind={() => unbind(repo)}
            />
          ))
        }
      </ListTab>
      {isReadOnly ? null : (
        <>
          <BindRepositoryModal
            pid={pid}
            open={binding}
            onClose={() => setBinding(false)}
            onBound={(repo) => {
              setBinding(false);
              setGuideRepo(repo);
              void message.success(`已接入仓库 ${repo.full_name}，请按指引配置 CI`);
              repos.reload();
            }}
          />
          <SyncGuideModal
            pid={pid}
            repo={guideRepo}
            onClose={() => setGuideRepo(null)}
            onTokensChanged={onTokensChanged}
          />
          <RepositoryEditDrawer
            repo={editingRepo}
            onClose={() => setEditingRepo(null)}
            onSaved={() => {
              setEditingRepo(null);
              repos.reload();
            }}
          />
          <RepoBuildConfigDrawer repo={jobsRepo} onClose={() => setJobsRepo(null)} />
        </>
      )}
      <RepoSyncDrawer repo={syncsRepo} onClose={() => showSyncs(null)} />
    </>
  );
}
