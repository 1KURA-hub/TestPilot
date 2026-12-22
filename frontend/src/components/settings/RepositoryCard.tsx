import { Popconfirm } from 'antd';
import { CLEANUP_STRATEGY_TERMS, formatTechTerm, FRAMEWORK_TERMS } from '../../i18n/terms';
import { formatDateTime } from '../symbolUtils';
import { ActionButton, MetaList, StatusBadge, TechDetails } from '../ui';
import {
  describeRepoStatus,
  FRAMEWORK_LABEL,
  hasCapabilityGap,
  ISSUE_LABEL,
  REPO_STATUS_VIEW,
  SOURCE_LABEL,
  type DetectedRoot,
  type RepositoryView,
} from './repoConfig';

type RepoIssue = RepositoryView['issues'][number];

function IssueList({ issues }: { issues: readonly RepoIssue[] | undefined }) {
  if (!issues?.length) return null;
  return (
    <ul className="set-issues ds-warn" aria-label="需要处理的问题">
      {issues.map((issue) => (
        <li key={issue}>{ISSUE_LABEL[issue] ?? '有内容没有识别成功'}</li>
      ))}
    </ul>
  );
}

function RootItem({ root }: { root: DetectedRoot }) {
  const gap = hasCapabilityGap(root);
  return (
    <li>
      <div className="ds-between">
        <div className="ds-field" style={{ gap: 4 }}>
          <span className="set-root">{root.root}</span>
          <div className="ds-list-sub">
            <span className={root.framework === 'unknown' ? 'ds-warn' : undefined}>
              {FRAMEWORK_LABEL[root.framework]}
            </span>
            {' · '}
            <span>{SOURCE_LABEL[root.source] ?? SOURCE_LABEL.detected}</span>
          </div>
        </div>
        <StatusBadge
          compact
          status={gap ? 'pending_review' : 'passed'}
          label={gap ? '需要补充配置' : '只读识别就绪'}
        />
      </div>
      <IssueList issues={root.issues} />
    </li>
  );
}

const joinPaths = (paths: readonly string[] | undefined) => paths?.join('、') || '未配置';

function RepositoryTechDetails({ repo }: { repo: RepositoryView }) {
  return (
    <TechDetails>
      <div className="set-tech">
        <MetaList
          dense
          items={[
            { label: '仓库编号', value: `#${repo.id}`, mono: true },
            { label: 'GitHub ID', value: repo.github_id, mono: true },
            { label: '识别的提交', value: repo.commit_sha, mono: true },
            { label: '同步用的工作流', value: repo.workflow, mono: true },
            { label: '已发现的工作流', value: repo.workflows.join('、'), mono: true },
            { label: '状态代码', value: [repo.status, ...repo.issues].join(' · '), mono: true },
          ]}
        />
        {repo.roots.map((root) => (
          <div key={root.root} className="ds-field">
            <div className="ds-label">{`测试目录 ${root.root}`}</div>
            <MetaList
              dense
              items={[
                {
                  label: '工作目录',
                  value: root.workdir === root.root ? '与测试目录相同' : root.workdir,
                  mono: true,
                },
                { label: '用例目录', value: joinPaths(root.case_paths), mono: true },
                { label: '公共代码目录', value: root.helper_paths?.join('、'), mono: true },
                { label: '用例文件名规则', value: joinPaths(root.discovery), mono: true },
                {
                  label: '报告',
                  value:
                    root.reports?.map(({ format, path }) => `${format}:${path}`).join('、') ||
                    '未检测到',
                  mono: true,
                },
                { label: '预览环境', value: root.preview_environment, mono: true },
                {
                  label: '清理策略',
                  value: formatTechTerm(CLEANUP_STRATEGY_TERMS, root.cleanup),
                },
                { label: '测试框架', value: formatTechTerm(FRAMEWORK_TERMS, root.framework) },
                {
                  label: '来源与问题代码',
                  value: [root.source, ...(root.issues ?? [])].join(' · '),
                  mono: true,
                },
              ]}
            />
          </div>
        ))}
      </div>
    </TechDetails>
  );
}

export interface RepositoryCardProps {
  repo: RepositoryView;
  isReadOnly: boolean;
  onShowSyncs: () => void;
  onShowGuide: () => void;
  onEdit: () => void;
  onConfigureJobs: () => void;
  onUnbind: () => Promise<void>;
}

export function RepositoryCard({
  repo,
  isReadOnly,
  onShowSyncs,
  onShowGuide,
  onEdit,
  onConfigureJobs,
  onUnbind,
}: RepositoryCardProps) {
  const status = REPO_STATUS_VIEW[repo.status];
  const description = describeRepoStatus(repo.status, isReadOnly);
  return (
    <section className="ds-card" aria-label={repo.full_name}>
      <div className="ds-between">
        <div className="ds-row">
          <h2 className="ds-heading">{repo.full_name}</h2>
          <StatusBadge status={status.kind} label={status.label} />
        </div>
        <div className="ds-row">
          <ActionButton size="small" onClick={onShowSyncs}>
            同步记录
          </ActionButton>
          {isReadOnly ? null : (
            <>
              <ActionButton size="small" onClick={onShowGuide}>
                CI 指引
              </ActionButton>
              <ActionButton size="small" onClick={onEdit}>
                编辑 / 校正
              </ActionButton>
              <ActionButton size="small" onClick={onConfigureJobs}>
                构建 Job 配置
              </ActionButton>
              <Popconfirm
                title={`解绑仓库「${repo.full_name}」？`}
                description="解绑后停止同步，并自动吊销这个仓库专用的 CI 凭证。历史报告会保留；重新接入时需要创建新的凭证。"
                okText="确认解绑"
                cancelText="取消"
                onConfirm={onUnbind}
              >
                <ActionButton size="small" aria-label={`解绑 ${repo.full_name}`}>
                  解绑
                </ActionButton>
              </Popconfirm>
            </>
          )}
        </div>
      </div>
      <MetaList
        dense
        items={[
          { label: '默认分支', value: repo.default_branch, mono: true },
          {
            label: '最近识别时间',
            value: repo.synced_at ? formatDateTime(repo.synced_at) : '还没有识别过',
          },
        ]}
      />
      {description ? <p className="ds-hint">{description}</p> : null}
      <IssueList issues={repo.issues} />
      {repo.roots.length > 0 ? (
        <div className="ds-field">
          <h3 className="ds-label">测试目录（{repo.roots.length} 个）</h3>
          <ul className="set-rows">
            {repo.roots.map((root) => (
              <RootItem key={root.root} root={root} />
            ))}
          </ul>
        </div>
      ) : null}
      <RepositoryTechDetails repo={repo} />
    </section>
  );
}
