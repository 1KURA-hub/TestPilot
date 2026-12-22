import { MetaList, TechDetails } from '../../ui';
import { safeGithubUrl } from '../generationUtils';
import { buildGithubCommitUrl, getPrNumber, type Publication } from '../publicationUtils';
import { PullEventRecords } from './PublicationRecords';

function CommitLink({ repo, sha }: { repo: string; sha: string }) {
  const url = buildGithubCommitUrl(repo, sha);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {sha}
    </a>
  ) : (
    <>{sha}</>
  );
}

/** 分支、提交、摘要与 PR 事件等完整记录 */
export function PublicationTechInfo({ publication: pub }: { publication: Publication }) {
  const prUrl = safeGithubUrl(pub.pr_url);
  const prNumber = getPrNumber(pub);
  return (
    <TechDetails title="发布技术信息" summary={`${pub.events?.length ?? 0} 条 PR 事件`}>
      <div className="ds-field" style={{ gap: 18 }}>
        <MetaList
          dense
          columns={2}
          items={[
            { label: 'PR 分支', value: pub.head_branch, mono: true },
            { label: '目标分支与基线提交', value: `${pub.branch} · ${pub.baseline}`, mono: true },
            {
              label: 'PR',
              value: prUrl ? (
                <a href={prUrl} target="_blank" rel="noopener noreferrer">
                  {prNumber ? `#${prNumber}` : '查看 PR'}
                </a>
              ) : (
                '还没有创建'
              ),
            },
            {
              label: '合并提交',
              value: pub.merge_sha ? <CommitLink repo={pub.repo} sha={pub.merge_sha} /> : '还没有合并',
              mono: Boolean(pub.merge_sha),
            },
            { label: '测试文件', value: pub.path, mono: true },
            { label: '测试目录与名称', value: `${pub.root} · ${pub.name}`, mono: true },
            { label: 'candidate_sha256', value: pub.candidate_sha256, mono: true },
            { label: 'artifact_sha256', value: pub.artifact_sha256, mono: true },
            { label: 'approval_digest', value: pub.approval_digest, mono: true },
            ...(pub.regressions ?? []).map((item, index) => ({
              key: `regression-${index}`,
              label: `测试任务 #${item.group_id} 的回归提交`,
              value: (
                <>
                  <CommitLink repo={pub.repo} sha={item.commit_sha} />
                  {item.result_id ? ` · result #${item.result_id}` : ''}
                </>
              ),
              mono: true,
            })),
          ]}
        />
        <PullEventRecords publication={pub} />
      </div>
    </TechDetails>
  );
}
