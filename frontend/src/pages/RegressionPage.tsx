import { App as AntdApp } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { GitRegressionPanel } from '../components/regression/GitRegressionPanel';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type Spec = ApiSchemas['Spec'];
type Case = ApiSchemas['Case'];
type Selection = ApiSchemas['Selection-Output'];
type ContractChange = ApiSchemas['ContractChange'];
type EnvView = ApiSchemas['EnvView'];

type HeadOption = 'target_live' | number;

function isBreakingChange(change: ContractChange): boolean {
  return change.kind !== 'added' || change.required === true;
}

export function RegressionPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { message } = AntdApp.useApp();
  const {
    session,
    projectEpoch,
    loading: sessionLoading,
    creating,
    createGuestSession,
    refreshSession,
  } = useSession();

  const [specs, setSpecs] = useState<Spec[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [envs, setEnvs] = useState<EnvView[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<number | null>(null);
  const [baseSpecId, setBaseSpecId] = useState<number | undefined>(undefined);
  const [head, setHead] = useState<HeadOption>('target_live');
  const [changeSummary, setChangeSummary] = useState(
    '订单接口升级 v2：total_amount 改名 totalAmount，新增必填 currency',
  );
  const [budgetRatio, setBudgetRatio] = useState(0.4);
  const [selection, setSelection] = useState<Selection | null>(null);

  const [importing, setImporting] = useState(false);
  const [computing, setComputing] = useState(false);
  const [runningRegression, setRunningRegression] = useState(false);
  const loadSeqRef = useRef(0);

  const initialTab: 'contract' | 'git' =
    searchParams.get('tab') === 'git' || searchParams.has('repoId')
      ? 'git'
      : 'contract';
  const [activeTab, setActiveTab] = useState<'contract' | 'git'>(initialTab);
  const initialGitRepoId = useMemo(() => {
    const raw = Number(searchParams.get('repoId'));
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }, [searchParams]);

  useEffect(() => {
    const fromUrl: 'contract' | 'git' =
      searchParams.get('tab') === 'git' || searchParams.has('repoId')
        ? 'git'
        : 'contract';
    setActiveTab(fromUrl);
  }, [searchParams]);

  const switchTab = (next: 'contract' | 'git') => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'git') {
      params.set('tab', 'git');
      params.delete('selectionId');
    } else {
      params.delete('tab');
      params.delete('repoId');
    }
    setSearchParams(params);
  };

  const pid = session?.project_id ?? null;

  const loadSpecsAndCases = useCallback(async (projectId: number) => {
    const seq = ++loadSeqRef.current;
    const [specsRes, casesRes, envsRes] = await Promise.all([
      apiClient.GET('/api/v1/projects/{pid}/specs', { params: { path: { pid: projectId } } }),
      apiClient.GET('/api/v1/projects/{pid}/cases', { params: { path: { pid: projectId } } }),
      apiClient.GET('/api/v1/projects/{pid}/environments', { params: { path: { pid: projectId } } }),
    ]);
    if (seq !== loadSeqRef.current) return;
    if (specsRes.response.ok && specsRes.data) {
      setSpecs(specsRes.data);
      if (specsRes.data.length > 0) {
        const v1 = specsRes.data.find((s) => s.version.startsWith('1.'));
        setBaseSpecId((prev) => prev ?? (v1 ?? specsRes.data[0]).id);
      }
    }
    if (casesRes.response.ok && casesRes.data) setCases(casesRes.data);
    if (envsRes.response.ok && envsRes.data) {
      setEnvs(envsRes.data);
      const def = envsRes.data.find((e) => e.is_default) ?? envsRes.data[0] ?? null;
      setSelectedEnvId((prev) =>
        prev !== null && envsRes.data!.some((e) => e.id === prev) ? prev : (def ? def.id : null),
      );
    }
  }, []);

  useEffect(() => {
    loadSeqRef.current += 1;
    setSpecs([]);
    setCases([]);
    setEnvs([]);
    setSelectedEnvId(null);
    setBaseSpecId(undefined);
    setSelection(null);
    if (pid === null) return;
    const seq = loadSeqRef.current;
    void loadSpecsAndCases(pid);
    const selId = Number(searchParams.get('selectionId'));
    if (Number.isInteger(selId) && selId > 0) {
      void (async () => {
        const { data, response } = await apiClient.GET('/api/v1/selections/{id}', {
          params: { path: { id: selId } },
        });
        if (seq === loadSeqRef.current && response.ok && data) {
          setSelection(data);
          setBaseSpecId(data.base_spec_id);
          setChangeSummary(data.change_summary);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, projectEpoch, loadSpecsAndCases]);

  const caseById = useMemo(() => {
    const map = new Map<number, Case>();
    for (const item of cases) map.set(item.id, item);
    return map;
  }, [cases]);

  const handleImportLiveSpec = async () => {
    if (pid === null) return;
    setImporting(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/specs/import', {
        params: { path: { pid } },
        body: { source: 'target_live' },
      });
      if (response.ok && data) {
        await loadSpecsAndCases(pid);
        setBaseSpecId((prev) => prev ?? data.spec_id);
        void message.success(data.is_new ? `已导入 v${data.version}` : `v${data.version} 已存在`);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleComputeSelection = async () => {
    if (pid === null || !baseSpecId) return;
    setComputing(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/selections', {
        params: { path: { pid } },
        body: {
          base_spec_id: baseSpecId,
          head,
          change_summary: changeSummary.trim(),
          budget_ratio: budgetRatio,
        },
      });
      if (response.ok && data) {
        setSelection(data);
        setSearchParams({ selectionId: String(data.id) });
        void loadSpecsAndCases(pid);
        void message.success(
          `选集完成：选中 ${data.selected_count} / ${data.total_count}`,
        );
      }
    } finally {
      setComputing(false);
    }
  };

  const handleRunRegression = async () => {
    if (pid === null || !selection || selection.selected_count === 0) return;
    setRunningRegression(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/runs', {
        params: { path: { pid } },
        body: {
          selection_id: selection.id,
          environment_id: selectedEnvId,
          options: { heal_enabled: true, use_datasets: true },
        },
      });
      if (response.ok && data) {
        void refreshSession();
        void message.success(`已发起精准回归运行 #${data.run_id}`);
        navigate(`/runs?runId=${data.run_id}`);
      }
    } finally {
      setRunningRegression(false);
    }
  };

  const groupedChanges = useMemo(() => {
    const groups = new Map<string, ContractChange[]>();
    for (const change of selection?.contract_diff.changes ?? []) {
      const list = groups.get(change.endpoint) ?? [];
      list.push(change);
      groups.set(change.endpoint, list);
    }
    return Array.from(groups.entries());
  }, [selection]);

  const breakingCount = useMemo(() => {
    if (!selection) return 0;
    return selection.contract_diff.changes.filter(isBreakingChange).length;
  }, [selection]);

  if (sessionLoading) {
    return (
      <>
        <div className="intro"><div><h1>变更回归</h1></div></div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (!session && activeTab === 'contract') {
    return (
      <>
        <div className="intro">
          <div>
            <h1>变更回归</h1>
            <div className="lead">对比接口文档变更或 Git 仓库变更，按影响范围精准筛选测试用例</div>
          </div>
        </div>
        <div className="empty">
          <div className="mb">正在加载接口文档快照...</div>
          <button type="button" className="btn primary" disabled={creating} onClick={() => void createGuestSession()}>
            <StudioIcon name="play" size={15} />
            初始化示例数据
          </button>
        </div>
      </>
    );
  }

  const totalTicks = selection ? Math.max(1, Math.min(24, selection.total_count)) : 24;
  const litTicks = selection
    ? Math.round((selection.selected_count / Math.max(1, selection.total_count)) * totalTicks)
    : Math.round(budgetRatio * totalTicks);

  return (
    <>
      <div className="intro">
        <div>
          <h1>变更回归</h1>
          <div className="lead">
            {activeTab === 'git'
              ? '基于 Git Diff 与反向依赖图定位受影响测试，并调度受信 CI 回归'
              : '对比接口文档变更，按影响范围精准筛选测试用例'}
          </div>
        </div>
        <div className="group">
          <div className="seg" role="tablist" aria-label="回归模式切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'contract'}
              className={activeTab === 'contract' ? 'active' : ''}
              onClick={() => switchTab('contract')}
            >
              OpenAPI 契约回归
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'git'}
              className={activeTab === 'git' ? 'active' : ''}
              onClick={() => switchTab('git')}
            >
              Git 仓库变更回归
            </button>
          </div>
          {activeTab === 'contract' ? (
            <>
              {envs.length > 0 ? (
                <select
                  className="cx-select"
                  aria-label="回归目标环境"
                  value={selectedEnvId ?? ''}
                  onChange={(e) => setSelectedEnvId(e.target.value ? Number(e.target.value) : null)}
                  style={{ maxWidth: 180 }}
                >
                  {envs.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                      {env.is_default ? '（默认）' : ''}
                    </option>
                  ))}
                </select>
              ) : null}
              <button type="button" className="btn" disabled={importing} onClick={() => void handleImportLiveSpec()}>
                同步线上接口
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={computing || !baseSpecId}
                onClick={() => void handleComputeSelection()}
              >
                计算精准选集
              </button>
              <button
                type="button"
                className="btn strong"
                disabled={!selection || selection.selected_count === 0 || runningRegression}
                onClick={() => void handleRunRegression()}
              >
                <StudioIcon name="play" size={15} />
                运行选中回归集{selection ? `（${selection.selected_count}）` : ''}
              </button>
            </>
          ) : null}
        </div>
      </div>

      {activeTab === 'git' ? (
        <GitRegressionPanel initialRepoId={initialGitRepoId} />
      ) : (
        <>

      {/* Compact hairline spec selectors */}
      <div className="row wrap mb" style={{ gap: 10 }}>
        <select
          className="cx-select"
          aria-label="变更前版本"
          value={baseSpecId ?? ''}
          onChange={(e) => setBaseSpecId(Number(e.target.value))}
        >
          {specs.map((s) => (
            <option key={s.id} value={s.id}>
              变更前 v{s.version}（{s.source}）
            </option>
          ))}
        </select>
        <StudioIcon name="arrow" size={15} />
        <select
          className="cx-select"
          aria-label="变更后版本"
          value={String(head)}
          onChange={(e) =>
            setHead(e.target.value === 'target_live' ? 'target_live' : Number(e.target.value))
          }
        >
          <option value="target_live">线上最新接口</option>
          {specs.map((s) => (
            <option key={s.id} value={String(s.id)}>
              v{s.version}（{s.source}）
            </option>
          ))}
        </select>
        <label className="input grow" style={{ minWidth: 220 }}>
          <input
            aria-label="变更摘要"
            value={changeSummary}
            placeholder="变更说明"
            onChange={(e) => setChangeSummary(e.target.value)}
          />
        </label>
      </div>

      <div className="cols regress">
        <div>
          <section>
            <div className="head">
              <h2>
                <StudioIcon name="filter" size={18} />
                调整回归范围
              </h2>
              <div className="meta">预算 {Math.round(budgetRatio * 100)}%</div>
            </div>

            <div className="aitp-kpi-card mt">
              <div className="between">
                <span>压缩比</span>
                <b>{selection ? `${selection.selected_count} / ${selection.total_count} 条` : '--'}</b>
              </div>
              <div className="num kpi-value">
                {selection ? (
                  <>
                    {(selection.compression_ratio * 100).toFixed(1)}
                    <span>%</span>
                  </>
                ) : (
                  '--'
                )}
              </div>
              <div className="sub sm">
                {selection
                  ? `跳过 ${Math.max(0, selection.total_count - selection.selected_count)} 条低风险用例`
                  : '调整预算后点击「计算精准选集」'}
              </div>
              <div className="ticks">
                {Array.from({ length: totalTicks }, (_, i) => (
                  <i key={i} className={i < litTicks ? 'lit' : undefined} />
                ))}
              </div>
            </div>

            <input
              type="range"
              className="cx-range"
              aria-label="回归预算"
              min="0.1"
              max="1"
              step="0.05"
              value={budgetRatio}
              onChange={(e) => setBudgetRatio(Number(e.target.value))}
            />
            <div className="between hint" style={{ marginTop: 6 }}>
              <span>10% 冒烟</span>
              <span>100% 全量</span>
            </div>
          </section>

          <section>
            <div className="head">
              <h2>
                <StudioIcon name="branch" size={18} />
                接口变更对比
              </h2>
              <div className="meta mono">OpenAPI</div>
            </div>

            {!selection ? (
              <div className="empty">点击「计算精准选集」对比接口变更</div>
            ) : (
              <>
                <div className="versionpair">
                  <div>
                    <small>变更前版本</small>
                    <h2>v{selection.contract_diff.base}</h2>
                  </div>
                  <StudioIcon name="arrow" size={22} />
                  <div>
                    <small>目标版本</small>
                    <h2>v{selection.contract_diff.head}</h2>
                  </div>
                  <span className={`pill ${breakingCount > 0 ? 'warn' : 'ok'}`}>
                    {breakingCount > 0 ? `${breakingCount} 项不兼容变更` : '完全兼容'}
                  </span>
                </div>

                {groupedChanges.map(([ep, changes]) => (
                  <div key={ep} className="changeblock">
                    <div className="row mono" style={{ gap: 8, marginBottom: 8 }}>
                      <span className={`pill ${changes.some(isBreakingChange) ? 'warn' : 'ok'}`}>
                        {ep.split(' ')[0]}
                      </span>
                      <span>{ep.split(' ').slice(1).join(' ')}</span>
                    </div>
                    {changes.map((c, idx) => (
                      <div key={idx} className="mt8">
                        <div className="row" style={{ gap: 10 }}>
                          <span className={`mono ${isBreakingChange(c) ? 'warn' : 'ok'}`} style={{ fontSize: 11.5 }}>
                            {c.kind === 'rename' ? 'RENAME' : c.required ? 'REQUIRED' : c.kind.toUpperCase()}
                          </span>
                          <span className="muted mono" style={{ fontSize: 11.5 }}>{c.loc}</span>
                        </div>
                        {c.kind === 'rename' && c.rename_of ? (
                          <div className="diff">
                            <div className="del">−　{c.rename_of}</div>
                            <div className="add">+　{c.path}</div>
                          </div>
                        ) : (
                          <div className="diff">
                            <div className={c.kind === 'removed' ? 'del' : 'add'}>
                              {c.kind === 'removed' ? '−' : '+'}　{c.path}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </>
            )}
          </section>
        </div>

        <div>
          <div className="head">
            <h2>
              <StudioIcon name="list" size={18} />
              用例优先顺序
            </h2>
            <div className="meta">
              {selection ? `已选 ${selection.selected_count} 条` : ''}
            </div>
          </div>

          <div id="scores">
            {!selection ? (
              <div className="empty">尚未计算选集</div>
            ) : (
              selection.items.map((item, j) => {
                const testCase = caseById.get(item.case_id);
                const topReason = item.reasons.find((r) => r.weight > 0)?.detail ?? '基础优先级';
                return (
                  <div key={item.case_id} className="listrow">
                    <span className="mono muted">{String(j + 1).padStart(2, '0')}</span>
                    <span className="grow min">
                      <span className="block truncate">{testCase?.title ?? `用例 #${item.case_id}`}</span>
                      <small className="block truncate">{topReason}</small>
                    </span>
                    <span className="mono muted">{item.score.toFixed(2)}</span>
                    <span className={`pill ${item.selected ? 'accent' : ''}`}>
                      {item.selected ? '选中' : '跳过'}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
        </>
      )}
    </>
  );
}
