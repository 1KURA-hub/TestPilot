import { useEffect, useState, type FormEvent } from 'react';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, EmptyState, MetaList, TechDetails } from '../ui';
import { TabIntro } from './SettingsTab';

export function ProjectsTab({ pid, onCreate }: { pid: number | null; onCreate: () => void }) {
  const { projects, currentProject, switching, selectProject, renameProject, refreshProjects } =
    useSession();
  const currentName = currentProject?.name ?? '';
  const [name, setName] = useState(currentName);
  const [renaming, setRenaming] = useState(false);

  useEffect(() => setName(currentName), [currentName]);

  const nextName = name.trim();
  const submitName = async (event: FormEvent) => {
    event.preventDefault();
    if (pid === null || !nextName || nextName === currentName) return;
    setRenaming(true);
    try {
      await renameProject(pid, nextName);
    } catch {
      // 网络错误已由接口层统一提示
    } finally {
      setRenaming(false);
    }
  };

  const createButton = (
    <ActionButton
      variant="primary"
      icon={<StudioIcon name="plus" size={15} />}
      onClick={onCreate}
    >
      新建项目
    </ActionButton>
  );

  if (projects.length === 0 && pid === null) {
    return (
      <EmptyState
        title="还没有项目"
        reason="创建项目后，就可以接入仓库、配置测试环境。"
        action={createButton}
      />
    );
  }

  return (
    <div className="ds-page">
      <TabIntro actions={createButton}>
        仓库、测试环境、CI 凭证和测试结果都属于各自的项目，互不影响。
      </TabIntro>
      {currentProject ? (
        <form className="ds-row" onSubmit={(event) => void submitName(event)}>
          <label className="ds-hint" htmlFor="settings-project-name">
            当前项目名称
          </label>
          <input
            id="settings-project-name"
            type="text"
            className="input"
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            style={{ width: 260 }}
          />
          <ActionButton
            type="submit"
            loading={renaming}
            disabled={!nextName || nextName === currentName}
          >
            保存名称
          </ActionButton>
        </form>
      ) : null}
      {projects.length === 0 ? (
        <div className="ds-row">
          <span className="ds-hint">项目列表还没有加载出来。</span>
          <ActionButton size="small" onClick={() => void refreshProjects()}>
            重新加载
          </ActionButton>
        </div>
      ) : (
        <>
          <ul className="ds-list set-list" aria-label="项目列表">
            {projects.map((project) => (
              <li key={project.id} className="ds-list-item listrow">
                <span className="ds-list-title">{project.name}</span>
                {project.id === pid ? (
                  <span className="ds-list-sub">当前项目</span>
                ) : (
                  <ActionButton
                    size="small"
                    disabled={switching}
                    onClick={() => void selectProject(project.id)}
                  >
                    切换至此项目
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
          <TechDetails>
            <MetaList
              dense
              columns={1}
              items={projects.map((project) => ({
                key: String(project.id),
                label: project.name,
                value: `#${project.id} · ${project.sandbox_id}`,
                mono: true,
              }))}
            />
          </TechDetails>
        </>
      )}
    </div>
  );
}
