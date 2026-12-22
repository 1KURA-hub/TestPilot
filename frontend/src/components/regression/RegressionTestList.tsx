import { Checkbox, Input, Tabs } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DESIGN_PATH } from '../../config/routes';
import { isSupportedFramework, TEST_TYPE_LABEL } from '../scenarios/scenarioUtils';
import { ActionButton, EmptyState } from '../ui';
import {
  countCatalogTests,
  parseSelectedReason,
  symbolKey,
  type GitImpact,
  type ImpactConclusion,
} from './gitRegressionUtils';
import type { Regression } from './useRegression';

/** 一次最多渲染的条数，其余点击「显示更多」或通过搜索查看 */
const PAGE_SIZE = 50;

interface TestRow {
  sid: string;
  testId: string | null;
  name: string;
  path: string;
  line: number;
  instances: number;
  /** 接口没有给出原因时为空，界面不显示「查看原因」 */
  reasons: string[];
  recommended: boolean;
  /** CI 没有收集到实例的用例无法执行，不能补选 */
  runnable: boolean;
}

function TestRows({
  rows,
  type,
  empty,
  showPath = false,
  selection,
  onInspect,
}: {
  rows: TestRow[];
  type: string;
  empty: string;
  /** 不同文件中可能有同名用例，从全部用例中挑选时需要显示文件 */
  showPath?: boolean;
  /** 提供时显示复选框，用于手动补选 */
  selection?: { ids: string[]; onToggle: (id: string, checked: boolean) => void };
  onInspect: (sid: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [openSid, setOpenSid] = useState<string | null>(null);

  if (rows.length === 0) return <EmptyState compact title={empty} />;
  const keyword = query.trim().toLowerCase();
  const matched = keyword
    ? rows.filter((row) => `${row.name}\n${row.path}`.toLowerCase().includes(keyword))
    : rows;

  return (
    <div className="ds-field">
      {rows.length > 10 || query !== '' ? (
        <Input
          allowClear
          aria-label="搜索用例"
          placeholder="搜索用例名称或文件"
          style={{ maxWidth: 320 }}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE_SIZE);
          }}
        />
      ) : null}
      {matched.length === 0 ? <p className="ds-hint">没有匹配的用例。</p> : null}
      {matched.length > 0 ? (
        <ul className="ds-list">
          {matched.slice(0, limit).map((row) => {
            const open = openSid === row.sid;
            const extra = row.testId !== null && Boolean(selection?.ids.includes(row.testId));
            const title = (
              <>
                <div className="ds-list-title">{row.name}</div>
                <div className="ds-list-sub">
                  {type}
                  {selection && row.recommended ? ' · 已推荐' : ''}
                  {extra ? ' · 手动补选' : ''}
                  {selection && !row.recommended && !row.runnable ? ' · CI 没有识别到可执行的用例' : ''}
                </div>
                {showPath ? (
                  <div className="rg-path">
                    {row.path}:{row.line}
                  </div>
                ) : null}
              </>
            );
            return (
              <li key={row.sid} className="ds-list-item rg-row">
                {selection ? (
                  <Checkbox
                    className="ds-list-main"
                    checked={row.recommended || extra}
                    // 推荐的用例不能取消，只能追加
                    disabled={row.recommended || !row.runnable || row.testId === null}
                    onChange={(event) => row.testId && selection.onToggle(row.testId, event.target.checked)}
                  >
                    {title}
                  </Checkbox>
                ) : (
                  <div className="ds-list-main">{title}</div>
                )}
                <div className="ds-row">
                  {row.reasons.length > 0 ? (
                    <ActionButton
                      size="small"
                      aria-expanded={open}
                      onClick={() => setOpenSid(open ? null : row.sid)}
                    >
                      {open ? '收起原因' : '查看原因'}
                    </ActionButton>
                  ) : null}
                  <ActionButton size="small" onClick={() => onInspect(row.sid)}>
                    源码与依赖
                  </ActionButton>
                </div>
                {open ? (
                  <ul className="rg-reasons" aria-label={`${row.name} 的入选原因`}>
                    {row.reasons.map(parseSelectedReason).map((reason, index) => (
                      <li key={index}>
                        <div className="ds-list-title">{reason.label}</div>
                        <div className="rg-path">{reason.detail}</div>
                      </li>
                    ))}
                    <li className="ds-list-sub">
                      用例位置：{row.path}:{row.line} · {row.instances} 个执行实例
                    </li>
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {matched.length > limit ? (
        <div className="ds-row">
          <ActionButton size="small" onClick={() => setLimit((prev) => prev + PAGE_SIZE)}>
            显示更多
          </ActionButton>
          <span className="ds-hint">
            已显示 {limit} / {matched.length} 条
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** 用例列表：推荐执行、建议补测、全部用例 */
export function RegressionTestList({
  regression,
  impact,
  conclusion,
  onInspect,
}: {
  regression: Regression;
  impact: GitImpact;
  conclusion: ImpactConclusion;
  onInspect: (sid: string) => void;
}) {
  const navigate = useNavigate();
  const { isReadOnly, analysis, catalog, extraIds, repo, root } = regression;
  const [tab, setTab] = useState('recommended');
  const type = isSupportedFramework(impact.framework) ? TEST_TYPE_LABEL[impact.framework] : '测试用例';

  const recommended = useMemo<TestRow[]>(
    () =>
      impact.tests.map((test) => ({
        sid: test.sid,
        testId: test.test_id,
        name: test.name,
        path: test.path,
        line: test.line,
        instances: test.instances.length,
        reasons: test.reasons,
        recommended: true,
        runnable: true,
      })),
    [impact],
  );
  const all = useMemo<TestRow[]>(() => {
    const seen = new Set(recommended.map((row) => symbolKey(row.sid)));
    const others = (catalog?.tests ?? [])
      .filter((entry) => entry.kind === 'test' && !seen.has(symbolKey(entry.sid)))
      .map((entry) => ({
        sid: entry.sid,
        testId: entry.test_id ?? null,
        name: entry.name,
        path: entry.path,
        line: entry.line,
        instances: entry.instances?.length ?? 0,
        reasons: [],
        recommended: false,
        runnable: !(entry.collected && (entry.instances ?? []).length === 0),
      }));
    return [...recommended, ...others];
  }, [recommended, catalog]);

  const extras = all.filter((row) => row.testId !== null && extraIds.includes(row.testId));
  const canAdd = !isReadOnly && analysis?.taskId === null && !impact.full;
  const total = catalog?.complete ? countCatalogTests(impact, catalog.tests) : null;
  const supplementCount =
    impact.candidates.length > 0 || conclusion.supplement === 'covered' ? impact.candidates.length : '—';

  const designSupplement = (path: string) => {
    const params = new URLSearchParams({
      repoId: String(repo?.id ?? ''),
      root,
      commitSha: impact.commit_sha,
      change: path,
    });
    navigate(`${DESIGN_PATH}?${params.toString()}`);
  };

  return (
    <section aria-label="用例列表">
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'recommended',
            label: `推荐执行 ${recommended.length + extraIds.length}`,
            children: (
              <div className="ds-field">
                <TestRows
                  rows={[...recommended, ...extras.map((row) => ({ ...row, reasons: ['manual'] }))]}
                  type={type}
                  empty={
                    conclusion.kind === 'conservative_full'
                      ? '当前版本没有测试用例'
                      : conclusion.kind === 'no_change'
                        ? '没有代码变更，不需要执行用例'
                        : '本次变更没有关联到现有用例'
                  }
                  onInspect={onInspect}
                />
                {catalog && extras.length < extraIds.length ? (
                  <p className="ds-warn">
                    另有 {extraIds.length - extras.length} 条手动补选的用例暂时无法列出，提交时仍会包含。{' '}
                    <button type="button" className="ds-text-button" onClick={regression.reloadCatalog}>
                      重新加载用例列表
                    </button>
                  </p>
                ) : null}
                {canAdd ? (
                  <p className="ds-hint">
                    需要多执行一些用例？
                    <button type="button" className="ds-text-button" onClick={() => setTab('all')}>
                      从全部用例中补选
                    </button>
                  </p>
                ) : null}
              </div>
            ),
          },
          ...(conclusion.supplement === 'hidden'
            ? []
            : [
                {
                  key: 'supplement',
                  label: `建议补测 ${supplementCount}`,
                  children: (
                    <div data-testid="git-impact-supplement">
                      {impact.candidates.length === 0 ? (
                        <EmptyState
                          compact
                          title={
                            conclusion.supplement === 'covered'
                              ? '变更文件都已关联到现有用例'
                              : '暂时无法判断是否需要补测'
                          }
                        />
                      ) : (
                        <ul className="ds-list">
                          {impact.candidates.map((path) => (
                            <li key={path} className="ds-list-item">
                              <div className="ds-list-main">
                                <div className="rg-path" style={{ color: 'var(--text-primary)' }}>
                                  {path}
                                </div>
                                <div className="ds-list-sub">没有找到与这个文件关联的用例</div>
                              </div>
                              {isReadOnly ? null : (
                                <ActionButton size="small" onClick={() => designSupplement(path)}>
                                  去设计补测
                                </ActionButton>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ),
                },
              ]),
          {
            key: 'all',
            label: `全部用例 ${total ?? '—'}`,
            children: (
              <div className="ds-field">
                {canAdd ? (
                  <div className="ds-row">
                    <span className="ds-hint">勾选后加入本次回归。推荐的用例不能取消。</span>
                    {extraIds.length > 0 ? (
                      <button type="button" className="ds-text-button" onClick={regression.clearExtras}>
                        清空补选（{extraIds.length}）
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {catalog && !catalog.complete ? (
                  <div className="ds-row" data-testid="git-catalog-partial">
                    <span className="ds-warn">
                      用例列表没有完整加载，
                      {canAdd
                        ? `当前只能从已加载的 ${catalog.tests.length} 条中补选。`
                        : `当前只显示已加载的 ${all.length} 条。`}
                    </span>
                    <ActionButton size="small" onClick={regression.reloadCatalog}>
                      重新加载
                    </ActionButton>
                  </div>
                ) : null}
                {catalog ? (
                  <TestRows
                    rows={all}
                    type={type}
                    empty="当前版本没有测试用例"
                    showPath
                    selection={canAdd ? { ids: extraIds, onToggle: regression.toggleExtra } : undefined}
                    onInspect={onInspect}
                  />
                ) : (
                  <p className="ds-hint">正在加载全部用例…</p>
                )}
              </div>
            ),
          },
        ]}
      />
    </section>
  );
}
