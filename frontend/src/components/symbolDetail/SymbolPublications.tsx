import { useNavigate } from 'react-router-dom';
import { DESIGN_PATH, TASKS_PATH } from '../../config/routes';
import {
  buildGithubCommitUrl,
  describeRegression,
  getPrNumber,
  PUBLICATION_STATUS_KIND,
  PUBLICATION_STATUS_META,
  REGRESSION_OUTCOME_KIND,
  type Publication,
} from '../generations/publicationUtils';
import { formatShortSha, safeGithubUrl } from '../symbolUtils';
import { ActionButton, MetaList, StatusBadge, TechDetails } from '../ui';

/** 由平台生成的用例：来自哪个场景、PR 状态与合入后的回归记录 */
export function SymbolPublications({
  publications,
  onLeave,
}: {
  publications: Publication[];
  /** 跳转到其他页面前关闭抽屉 */
  onLeave: () => void;
}) {
  const navigate = useNavigate();
  const go = (path: string) => {
    onLeave();
    navigate(path);
  };
  if (publications.length === 0) return null;
  return (
    <section className="kb-section" aria-label="用例来源" data-testid="symbol-publications-card">
      <h3>用例来源</h3>
      {publications.map((pub) => {
        const prNumber = getPrNumber(pub);
        const prUrl = safeGithubUrl(pub.pr_url);
        const sourceUrl = safeGithubUrl(pub.source_url);
        const mergeUrl = buildGithubCommitUrl(pub.repo, pub.merge_sha);
        const regressions = (pub.regressions ?? [])
          .map((item, index, items) => ({ ...item, label: describeRegression(items, index).label }))
          .reverse();
        const latest = regressions.at(0);
        return (
          <div
            key={`${pub.generation_id}-${pub.candidate_sha256}`}
            className="ds-field"
            style={{ gap: 12 }}
            data-testid={`symbol-pub-${pub.generation_id}`}
          >
            <div className="ds-row">
              <StatusBadge
                status={PUBLICATION_STATUS_KIND[pub.status]}
                label={PUBLICATION_STATUS_META[pub.status].label}
              />
              {latest ? (
                <StatusBadge
                  compact
                  status={REGRESSION_OUTCOME_KIND[latest.outcome]}
                  label={latest.label}
                />
              ) : null}
            </div>
            <div className="ds-row">
              <ActionButton size="small" onClick={() => go(`${DESIGN_PATH}/${pub.scenario_id}`)}>
                追溯场景 #{pub.scenario_id}
              </ActionButton>
              <ActionButton size="small" onClick={() => go(`/generations/${pub.generation_id}`)}>
                查看生成任务 #{pub.generation_id}
              </ActionButton>
              {prUrl ? (
                <a href={prUrl} target="_blank" rel="noopener noreferrer">
                  {prNumber ? `查看 PR #${prNumber}` : '查看 PR'}
                </a>
              ) : null}
              {sourceUrl ? (
                <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                  默认分支源码
                </a>
              ) : null}
            </div>
            {regressions.length > 0 ? (
              <ul className="ds-list" aria-label="回归记录">
                {regressions.map((item, index) => (
                  <li key={`${item.group_id}-${item.commit_sha}-${index}`} className="ds-list-item">
                    <StatusBadge
                      compact
                      status={REGRESSION_OUTCOME_KIND[item.outcome]}
                      label={item.label}
                    />
                    <div className="ds-row">
                      <ActionButton size="small" onClick={() => go(`${TASKS_PATH}/${item.group_id}`)}>
                        测试任务 #{item.group_id}
                      </ActionButton>
                      {item.run_id ? (
                        <ActionButton size="small" onClick={() => go(`/runs/${item.run_id}/report`)}>
                          报告 #{item.run_id}
                        </ActionButton>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            <TechDetails title="发布技术信息">
              <MetaList
                dense
                columns={1}
                items={[
                  { label: '场景版本', value: `v${pub.version}`, mono: true },
                  { label: '用例', value: `${pub.path} · ${pub.name}`, mono: true },
                  { label: '分支', value: pub.head_branch, mono: true },
                  {
                    label: '合并提交',
                    value: pub.merge_sha ? (
                      mergeUrl ? (
                        <a href={mergeUrl} target="_blank" rel="noopener noreferrer">
                          {pub.merge_sha}
                        </a>
                      ) : (
                        pub.merge_sha
                      )
                    ) : null,
                    mono: true,
                  },
                  {
                    label: '回归版本',
                    value: regressions
                      .map((item) => `#${item.group_id} ${formatShortSha(item.commit_sha)}`)
                      .join('、'),
                    mono: true,
                  },
                ]}
              />
            </TechDetails>
          </div>
        );
      })}
    </section>
  );
}
