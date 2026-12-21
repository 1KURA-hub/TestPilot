import { App as AntdApp, Checkbox } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { AiMetaBadges } from '../components/AiMetaBadges';
import { needsRepair } from '../components/cases/caseConstants';
import {
  CaseEditorDrawer,
  type CaseEditorTab,
} from '../components/cases/CaseEditorDrawer';
import { GenerateCasesDrawer } from '../components/cases/GenerateCasesDrawer';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type Case = ApiSchemas['Case'];
type Spec = ApiSchemas['Spec'];
type AiMeta = ApiSchemas['AiMeta'];
type GeneratedCases = ApiSchemas['GeneratedCases'];

type CaseTabKey = 'all' | 'api' | 'ui' | 'draft';

function PriorityBars({ priority }: { priority: number }) {
  const cls = priority <= 0 ? 'bad' : priority === 1 ? 'warn' : 'muted';
  const lit = priority <= 0 ? 3 : priority === 1 ? 2 : 1;
  return (
    <span className={`bars ${cls}`}>
      {[1, 2, 3].map((n) => (
        <i key={n} style={{ height: `${3 * n + 2}px`, opacity: n > lit ? 0.2 : 1 }} />
      ))}
    </span>
  );
}

export function CasesPage() {
  const { message } = AntdApp.useApp();
  const [searchParams] = useSearchParams();
  const { session, projectEpoch, loading: sessionLoading, creating, createGuestSession } = useSession();

  const [cases, setCases] = useState<Case[]>([]);
  const [specs, setSpecs] = useState<Spec[]>([]);
  const [loadingCases, setLoadingCases] = useState(false);
  const [importingSpec, setImportingSpec] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const [tab, setTab] = useState<CaseTabKey>('all');
  const [keyword, setKeyword] = useState('');
  const [selectedDraftIds, setSelectedDraftIds] = useState<number[]>([]);
  const [lastGenMeta, setLastGenMeta] = useState<AiMeta | null>(null);
  const [lastGenCount, setLastGenCount] = useState(0);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorCaseId, setEditorCaseId] = useState<number | null>(null);
  const [editorTab, setEditorTab] = useState<CaseEditorTab>('edit');
  const [genOpen, setGenOpen] = useState(false);
  const [presetEndpoint, setPresetEndpoint] = useState<string | undefined>(undefined);
  const handledActionRef = useRef<string | null>(null);
  const casesSeqRef = useRef(0);
  const specsSeqRef = useRef(0);

  const pid = session?.project_id ?? null;

  const loadCases = useCallback(async (projectId: number) => {
    const seq = ++casesSeqRef.current;
    setLoadingCases(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/cases', {
        params: { path: { pid: projectId } },
      });
      if (seq === casesSeqRef.current && response.ok && data) setCases(data);
    } finally {
      if (seq === casesSeqRef.current) setLoadingCases(false);
    }
  }, []);

  const loadSpecs = useCallback(async (projectId: number) => {
    const seq = ++specsSeqRef.current;
    const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/specs', {
      params: { path: { pid: projectId } },
    });
    if (seq === specsSeqRef.current && response.ok && data) setSpecs(data);
  }, []);

  useEffect(() => {
    casesSeqRef.current += 1;
    specsSeqRef.current += 1;
    handledActionRef.current = null;
    setCases([]);
    setSpecs([]);
    setSelectedDraftIds([]);
    setLastGenMeta(null);
    setLastGenCount(0);
    setEditorOpen(false);
    setEditorCaseId(null);
    setGenOpen(false);
    if (pid === null) return;
    void loadCases(pid);
    void loadSpecs(pid);
  }, [pid, projectEpoch, loadCases, loadSpecs]);

  useEffect(() => {
    if (pid === null) return;
    const action = searchParams.get('action');
    const endpointParam = searchParams.get('endpoint')?.trim() || undefined;
    const key = `${action ?? ''}:${endpointParam ?? ''}`;
    if (!action || handledActionRef.current === key) return;

    if (action === 'generate') {
      handledActionRef.current = key;
      setPresetEndpoint(endpointParam ?? 'POST /api/orders');
      setGenOpen(true);
    } else if (action === 'datasets' && cases.length > 0) {
      const orderCase =
        cases.find(
          (item) =>
            item.case_type === 'api' &&
            item.endpoint_refs.some((ref) => ref.includes('/api/orders')),
        ) ?? cases[0];
      handledActionRef.current = key;
      setEditorCaseId(orderCase.id);
      setEditorTab('datasets');
      setEditorOpen(true);
    }
  }, [pid, searchParams, cases]);

  const counts = useMemo(
    () => ({
      all: cases.length,
      active: cases.filter((c) => c.status === 'active').length,
      api: cases.filter((c) => c.case_type === 'api').length,
      ui: cases.filter((c) => c.case_type === 'ui').length,
      draft: cases.filter((c) => c.status === 'draft').length,
    }),
    [cases],
  );

  const filteredCases = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return cases.filter((item) => {
      if (tab === 'api' && item.case_type !== 'api') return false;
      if (tab === 'ui' && item.case_type !== 'ui') return false;
      if (tab === 'draft' && item.status !== 'draft') return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.endpoint_refs.some((ep) => ep.toLowerCase().includes(q)) ||
        `tc-${item.id}`.includes(q) ||
        `#${item.id}`.includes(q)
      );
    });
  }, [cases, tab, keyword]);

  const existingEndpoints = useMemo(() => {
    const set = new Set<string>();
    for (const item of cases) {
      for (const ep of item.endpoint_refs) set.add(ep);
    }
    return Array.from(set);
  }, [cases]);

  const handleImportLiveSpec = useCallback(async (): Promise<number | null> => {
    if (pid === null) return null;
    setImportingSpec(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/projects/{pid}/specs/import', {
        params: { path: { pid } },
        body: { source: 'target_live' },
      });
      if (response.ok && data) {
        await loadSpecs(pid);
        void message.success(
          data.is_new
            ? `已同步线上接口 v${data.version}`
            : `接口文档 v${data.version} 已存在`,
        );
        return data.spec_id;
      }
      return null;
    } finally {
      setImportingSpec(false);
    }
  }, [pid, loadSpecs, message]);

  const handleOpenEditor = (caseId: number, initialTab: CaseEditorTab) => {
    setEditorCaseId(caseId);
    setEditorTab(initialTab);
    setEditorOpen(true);
  };

  const handleSaved = (updated: Case) => {
    setCases((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (updated.status !== 'draft') {
      setSelectedDraftIds((prev) => prev.filter((id) => id !== updated.id));
    }
  };

  const handleGenerated = (payload: GeneratedCases) => {
    setLastGenMeta(payload.meta);
    setLastGenCount(payload.cases.length);
    if (pid !== null) void loadCases(pid);
  };

  const handleBatchConfirm = async () => {
    if (selectedDraftIds.length === 0) return;
    setConfirming(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/cases/confirm', {
        body: { case_ids: selectedDraftIds },
      });
      if (response.ok && data) {
        setSelectedDraftIds([]);
        void message.success(`已确认入库 ${data.length} 条用例`);
        if (pid !== null) void loadCases(pid);
      }
    } finally {
      setConfirming(false);
    }
  };

  const toggleDraft = (id: number) => {
    setSelectedDraftIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  if (sessionLoading) {
    return (
      <>
        <div className="intro"><div><h1>测试用例</h1></div></div>
        <div className="empty">正在加载用例库...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>测试用例</h1>
            <div className="lead">管理 API / UI 测试用例、修订历史与边界测试数据</div>
          </div>
        </div>
        <div className="empty">
          <div className="mb">正在加载示例用例库...</div>
          <button
            type="button"
            className="btn primary"
            disabled={creating}
            onClick={() => void createGuestSession()}
          >
            <StudioIcon name="play" size={15} />
            一键开始体验
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="intro">
        <div>
          <div className="row wrap">
            <h1>测试用例</h1>
          </div>
          <div className="lead row wrap">
            {counts.active} 条已启用　·　{counts.api} 条接口用例　·　{counts.ui} 条页面用例
          </div>
        </div>
        <div className="group">
          {selectedDraftIds.length > 0 ? (
            <button
              type="button"
              className="btn primary"
              disabled={confirming}
              onClick={() => void handleBatchConfirm()}
            >
              <StudioIcon name="check" size={15} />
              批量确认入库 ({selectedDraftIds.length})
            </button>
          ) : null}
          <button
            type="button"
            className="btn"
            disabled={importingSpec}
            onClick={() => void handleImportLiveSpec()}
          >
            <StudioIcon name="cases" size={16} />
            同步线上接口
          </button>
          <button
            type="button"
            className="btn strong"
            onClick={() => setGenOpen(true)}
          >
            <StudioIcon name="spark" size={16} />
            AI 生成用例
          </button>
        </div>
      </div>

      {lastGenMeta ? (
        <div className="between wrap mb" style={{ background: 'var(--inset)', border: '1px solid var(--rule)', borderRadius: 7, padding: '10px 14px', gap: 10 }}>
          <div className="row wrap gap16">
            <b>最近生成：{lastGenCount} 条草稿</b>
            <AiMetaBadges meta={lastGenMeta} />
          </div>
          <button type="button" className="link accent" onClick={() => setTab(tab === 'draft' ? 'all' : 'draft')}>
            {tab === 'draft' ? '查看全部' : '仅看草稿'}
          </button>
        </div>
      ) : null}

      <div className="between casefilter wrap">
        <div className="tabs" role="tablist">
          {(
            [
              ['all', `全部 ${counts.all}`],
              ['api', `接口 ${counts.api}`],
              ['ui', `页面 ${counts.ui}`],
              ['draft', `草稿 ${counts.draft}`],
            ] as Array<[CaseTabKey, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={tab === key ? 'active' : ''}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="input">
          <StudioIcon name="search" size={15} />
          <input
            aria-label="搜索用例"
            placeholder="搜索用例、编号或接口"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </label>
      </div>

      <div className="casegrid tablehead">
        <span>编号</span>
        <span>用例名称</span>
        <span>类型</span>
        <span>关联路径</span>
        <span>优先级</span>
        <span>状态</span>
        <span />
      </div>

      {loadingCases && cases.length === 0 ? (
        <div className="empty">正在加载...</div>
      ) : filteredCases.length === 0 ? (
        <div className="empty">没有匹配的用例</div>
      ) : (
        <table className="cx-grid-table">
          <tbody className="ant-table-tbody">
            {filteredCases.map((item) => {
              const isDraft = item.status === 'draft';
              const flagged = needsRepair(item);
              const endpoint = item.endpoint_refs[0] ?? (item.case_type === 'ui' ? '/checkout' : '--');
              return (
                <tr
                  key={item.id}
                  className="listrow casegrid"
                  onClick={() => handleOpenEditor(item.id, 'edit')}
                >
                  <td className="mono muted">TC-{String(item.id).padStart(2, '0')}</td>
                  <td className="row min" style={{ gap: 8 }}>
                    {isDraft && !flagged ? (
                      <span onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedDraftIds.includes(item.id)}
                          onChange={() => toggleDraft(item.id)}
                        />
                      </span>
                    ) : null}
                    <b className="truncate">{item.title}</b>
                    {flagged ? <span className="pill bad">需修正</span> : null}
                  </td>
                  <td>
                    <span className={`pill ${item.case_type === 'api' ? 'blue' : 'accent'}`}>
                      {item.case_type.toUpperCase()}
                    </span>
                  </td>
                  <td className="truncate">
                    <code>{endpoint}</code>
                  </td>
                  <td className="row mono gap6">
                    <PriorityBars priority={item.priority} />
                    <span>P{item.priority}</span>
                  </td>
                  <td className="row sm">
                    {isDraft ? (
                      <span className="pill warn">草稿</span>
                    ) : item.status === 'active' ? (
                      <>
                        <i className="dot ok" />
                        <span>已启用</span>
                      </>
                    ) : (
                      <span className="muted">已弃用</span>
                    )}
                  </td>
                  <td>
                    <StudioIcon name="right" size={14} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <CaseEditorDrawer
        caseId={editorCaseId}
        open={editorOpen}
        initialTab={editorTab}
        onClose={() => setEditorOpen(false)}
        onSaved={handleSaved}
      />

      <GenerateCasesDrawer
        open={genOpen}
        projectId={session.project_id ?? 0}
        specs={specs}
        existingEndpoints={existingEndpoints}
        initialEndpoint={presetEndpoint}
        onClose={() => setGenOpen(false)}
        onImportLiveSpec={handleImportLiveSpec}
        onGenerated={handleGenerated}
      />
    </>
  );
}
