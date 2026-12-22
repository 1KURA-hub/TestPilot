import type { CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../../config/routes';
import { ActionButton, HelpTip, StatusBadge } from '../../ui';
import { formatShortSha } from '../generationUtils';
import {
  ANCESTRY_LABEL,
  buildGithubActionsRunUrl,
  describeRegression,
  PULL_EVENT_STATUS,
  REGRESSION_OUTCOME_KIND,
  type Publication,
  type PublicationRegression,
} from '../publicationUtils';

// 列表已经在卡片内，只保留分割线；负边距让文字与卡片内其他内容对齐
const FLAT_LIST: CSSProperties = { border: 0, margin: '0 -14px' };
const ROW: CSSProperties = { flexWrap: 'wrap' };
// 窄屏时操作换到下一行，不挤压说明文字
const ROW_MAIN: CSSProperties = { flex: '1 1 240px' };

/** 合并后在默认分支上的回归结果，最近的在前 */
export function RegressionRecords({ items }: { items: PublicationRegression[] }) {
  const navigate = useNavigate();
  const records = items
    .map((item, index) => ({ item, index, ...describeRegression(items, index) }))
    .reverse();
  return (
    <div className="ds-field" data-testid="publication-regressions">
      <div className="ds-row">
        <h4 className="ds-heading" style={{ fontSize: 14 }}>
          默认分支回归记录（{records.length}）
        </h4>
        <HelpTip label="回归记录说明">只统计合并之后的完整回归，跳过或未执行不算入库。</HelpTip>
      </div>
      {records.length === 0 ? (
        <p className="ds-hint">还没有回归记录。PR 合并并在默认分支执行回归后，会自动显示在这里。</p>
      ) : (
        <ul className="ds-list" style={FLAT_LIST} aria-label="默认分支回归记录">
          {records.map(({ item, index, label, detail }) => (
            <li key={index} className="ds-list-item" style={ROW}>
              <div className="ds-list-main" style={ROW_MAIN}>
                <StatusBadge compact status={REGRESSION_OUTCOME_KIND[item.outcome]} label={label} />
                <div className="ds-list-sub">{detail}</div>
              </div>
              <div className="ds-row">
                <ActionButton size="small" onClick={() => navigate(`${TASKS_PATH}/${item.group_id}`)}>
                  测试任务 #{item.group_id}
                </ActionButton>
                {item.run_id ? (
                  <ActionButton size="small" onClick={() => navigate(`/runs/${item.run_id}/report`)}>
                    报告 #{item.run_id}
                  </ActionButton>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 仓库 CI 回传的 PR 状态变化，按接收顺序排列。属于技术信息，编号与提交原样显示。 */
export function PullEventRecords({ publication }: { publication: Publication }) {
  const navigate = useNavigate();
  const events = publication.events ?? [];
  return (
    <div className="ds-field" data-testid="publication-events">
      <div className="ds-row">
        <h4 className="ds-heading" style={{ fontSize: 14 }}>
          PR 事件（{events.length}）
        </h4>
        <HelpTip label="PR 事件说明">
          由仓库 CI 校验来源后按顺序回传，重复回传不会产生新记录。
        </HelpTip>
      </div>
      {events.length === 0 ? (
        <p className="ds-hint">还没有收到仓库 CI 回传的 PR 事件。</p>
      ) : (
        <ul className="ds-list" style={FLAT_LIST} aria-label="PR 事件">
          {events.map((event, index) => {
            const { kind, label } = PULL_EVENT_STATUS[event.state];
            const runUrl = buildGithubActionsRunUrl(publication.repo, event.run_id);
            const run = `run #${event.run_number} · attempt ${event.attempt}`;
            return (
              <li
                key={`${event.run_id}-${event.run_number}-${event.attempt}-${index}`}
                className="ds-list-item"
                style={ROW}
              >
                <div className="ds-list-main" style={ROW_MAIN}>
                  <StatusBadge compact status={kind} label={label} />
                  <div className="ds-list-sub font-mono">
                    #{index + 1} · {event.action} · {event.event} · PR #{event.number} ·{' '}
                    <span title={event.head_sha}>head {formatShortSha(event.head_sha)}</span>
                    {event.merge_sha ? (
                      <>
                        {' · '}
                        <span title={event.merge_sha}>merge {formatShortSha(event.merge_sha)}</span>
                      </>
                    ) : null}
                    {event.ancestry ? ` · ${ANCESTRY_LABEL[event.ancestry]}` : ''}
                  </div>
                  {event.full_regression ? <div className="ds-list-sub">常规全量回归</div> : null}
                </div>
                <div className="ds-row ds-list-sub">
                  {event.group_id ? (
                    <button
                      type="button"
                      className="ds-text-button"
                      onClick={() => navigate(`${TASKS_PATH}/${event.group_id}`)}
                    >
                      测试任务 #{event.group_id}
                    </button>
                  ) : null}
                  {runUrl ? (
                    <a href={runUrl} target="_blank" rel="noopener noreferrer" className="font-mono">
                      {run}
                    </a>
                  ) : (
                    <span className="font-mono">{run}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
