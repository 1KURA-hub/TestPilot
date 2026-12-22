import { Alert, Collapse, Input, Select, Switch } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import {
  buildDefaultTargetPath,
  CLEANUP_STATUS_META,
  extractScenarioApiError,
  formatShortSha,
  isAbortError,
  KIND_LABEL,
  matchesDiscoveryPattern,
  SYMBOL_KIND_LABEL,
  validatePlainLanguageIntent,
  validateRelativeTargetPath,
  type Annotation,
  type Entry,
  type Progress,
  type RepositoryView,
  type ScenarioCreate,
  type ScenarioDetail,
  type ScenarioExpectation,
  type ScenarioInput,
} from './scenarioUtils';
import { analyzePlaywrightSymbols } from '../generations/generationUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioPrefill extends Partial<ScenarioInput> {
  repositoryId?: number;
}

export interface ScenarioDesignFormProps {
  projectId: number;
  repos: RepositoryView[];
  initialPrefill?: ScenarioPrefill | null;
  onCreated: (detail: ScenarioDetail) => void;
  onCancel?: () => void;
}

function isSupportedFramework(fw: string): fw is ScenarioInput['framework'] {
  return fw === 'pytest' || fw === 'playwright';
}

function makeRootKey(root: string, framework: string): string {
  return `${framework}::${root}`;
}

export function ScenarioDesignForm({
  projectId,
  repos,
  initialPrefill,
  onCreated,
  onCancel,
}: ScenarioDesignFormProps) {
  const navigate = useNavigate();
  const { isReadOnly } = useSession();

  const [repoId, setRepoId] = useState<number | null>(() => {
    if (initialPrefill?.repositoryId && repos.some((r) => r.id === initialPrefill.repositoryId)) {
      return initialPrefill.repositoryId;
    }
    return repos[0]?.id ?? null;
  });

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === repoId) ?? null,
    [repos, repoId],
  );

  const rootOptions = useMemo(() => activeRepo?.roots ?? [], [activeRepo]);
  const supportedRoots = useMemo(
    () => rootOptions.filter((r) => isSupportedFramework(r.framework)),
    [rootOptions],
  );
  const projectHasPlaywright = useMemo(
    () => repos.some((r) => r.roots.some((rt) => rt.framework === 'playwright')),
    [repos],
  );
  const repoHasPlaywright = useMemo(
    () => supportedRoots.some((r) => r.framework === 'playwright'),
    [supportedRoots],
  );
  const isPureApiRepo = supportedRoots.length > 0 && !repoHasPlaywright;
  const isMultiRootRepo = supportedRoots.length > 1;

  const [rootKey, setRootKey] = useState<string>('');
  const activeRoot = useMemo(() => {
    if (!supportedRoots.length) return null;
    return (
      supportedRoots.find((r) => makeRootKey(r.root, r.framework) === rootKey) ??
      supportedRoots[0]
    );
  }, [supportedRoots, rootKey]);
  const activeFramework: ScenarioInput['framework'] | null =
    activeRoot && isSupportedFramework(activeRoot.framework)
      ? activeRoot.framework
      : null;

  const [syncs, setSyncs] = useState<Progress[]>([]);
  const [loadingSyncs, setLoadingSyncs] = useState(false);
  const [syncsError, setSyncsError] = useState<string | null>(null);
  const [commitSha, setCommitSha] = useState('');

  const [symbols, setSymbols] = useState<Entry[]>([]);
  const [notes, setNotes] = useState<Annotation[]>([]);
  const [loadingKnowledge, setLoadingKnowledge] = useState(false);

  const [targetPath, setTargetPath] = useState('');
  const [kind, setKind] = useState<ScenarioInput['kind']>(initialPrefill?.kind ?? 'requirement');
  const [requirement, setRequirement] = useState(initialPrefill?.requirement ?? '');
  const [approvedRefs, setApprovedRefs] = useState<string[]>(initialPrefill?.approved_refs ?? []);
  const [customChunkInput, setCustomChunkInput] = useState('');

  // Optional manual draft mode
  const [manualMode, setManualMode] = useState(false);
  const [goal, setGoal] = useState('');
  const [operation, setOperation] = useState('');
  const [condition, setCondition] = useState('');
  const [partition, setPartition] = useState('');
  const [preconditions, setPreconditions] = useState<string[]>([]);
  const [expectations, setExpectations] = useState<ScenarioExpectation[]>([
    { expected: '', source: 'request' },
  ]);
  const [symbolIds, setSymbolIds] = useState<string[]>([]);
  const [cleanup, setCleanup] = useState('');
  const [gaps, setGaps] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const syncsSeqRef = useRef(0);
  const syncsAbortRef = useRef<AbortController | null>(null);
  const knowSeqRef = useRef(0);
  const knowAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  const cancelAll = useCallback(() => {
    syncsAbortRef.current?.abort();
    syncsAbortRef.current = null;
    knowAbortRef.current?.abort();
    knowAbortRef.current = null;
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
  }, []);

  useEffect(() => () => cancelAll(), [cancelAll]);

  // Apply projectId / repos / prefill changes
  useEffect(() => {
    const nextRepoId =
      initialPrefill?.repositoryId && repos.some((r) => r.id === initialPrefill.repositoryId)
        ? initialPrefill.repositoryId
        : repos[0]?.id ?? null;
    setRepoId(nextRepoId);
    const repo = repos.find((r) => r.id === nextRepoId);
    const repoSupportedRoots = (repo?.roots ?? []).filter((r) =>
      isSupportedFramework(r.framework),
    );
    const matchedRoot =
      repoSupportedRoots.find(
        (r) =>
          (!initialPrefill?.root || r.root === initialPrefill.root) &&
          (!initialPrefill?.framework || r.framework === initialPrefill.framework),
      ) ?? repoSupportedRoots[0];
    setRootKey(matchedRoot ? makeRootKey(matchedRoot.root, matchedRoot.framework) : '');
    setKind(initialPrefill?.kind ?? 'requirement');
    setRequirement(initialPrefill?.requirement ?? '');
    setApprovedRefs(initialPrefill?.approved_refs ?? []);
    setTargetPath(initialPrefill?.target_path ?? '');
    setSubmitError(null);
    setManualMode(false);
  }, [projectId, repos, initialPrefill]);

  // Sync rootKey when repo changes manually
  useEffect(() => {
    if (!supportedRoots.length) {
      setRootKey('');
      return;
    }
    if (!supportedRoots.some((r) => makeRootKey(r.root, r.framework) === rootKey)) {
      setRootKey(makeRootKey(supportedRoots[0].root, supportedRoots[0].framework));
    }
  }, [supportedRoots, rootKey]);

  // Keep targetPath valid when root changes
  useEffect(() => {
    if (!activeRoot || !activeFramework) return;
    setTargetPath((prev) => {
      if (
        prev &&
        !validateRelativeTargetPath(prev, activeFramework, activeRoot.case_paths) &&
        matchesDiscoveryPattern(prev, activeRoot.discovery)
      ) {
        return prev;
      }
      return buildDefaultTargetPath(activeRoot.case_paths, activeFramework, activeRoot.discovery);
    });
  }, [activeRoot, activeFramework]);

  // Load published snapshots for selected repo + root + framework
  const loadSyncs = useCallback(
    async (rid: number, root: string, framework: ScenarioInput['framework']) => {
      const seq = ++syncsSeqRef.current;
      syncsAbortRef.current?.abort();
      const controller = new AbortController();
      syncsAbortRef.current = controller;
      setLoadingSyncs(true);
      setSyncsError(null);
      setSyncs([]);
      setCommitSha('');
      try {
        const { data, response } = await scopedClient.GET(
          '/api/v1/repositories/{rid}/syncs',
          {
            params: {
              path: { rid },
              query: { root, framework, limit: 30 },
            },
            signal: controller.signal,
          },
        );
        if (seq !== syncsSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          const published = data.filter((item) => item.status === 'published');
          setSyncs(published);
          setCommitSha((prev) => {
            if (prev && published.some((s) => s.commit_sha === prev)) return prev;
            if (
              initialPrefill?.commit_sha &&
              published.some((s) => s.commit_sha === initialPrefill.commit_sha)
            ) {
              return initialPrefill.commit_sha;
            }
            return published[0]?.commit_sha ?? '';
          });
        } else {
          setSyncsError(
            await extractScenarioApiError(response, '加载已发布知识快照失败，请稍后重试'),
          );
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        if (seq === syncsSeqRef.current) {
          setSyncsError('网络异常，无法加载快照列表');
        }
      } finally {
        if (seq === syncsSeqRef.current) setLoadingSyncs(false);
      }
    },
    [initialPrefill?.commit_sha],
  );

  useEffect(() => {
    syncsSeqRef.current += 1;
    knowSeqRef.current += 1;
    syncsAbortRef.current?.abort();
    knowAbortRef.current?.abort();
    setSymbols([]);
    setNotes([]);
    setSymbolIds([]);
    if (repoId === null || !activeRoot || !activeFramework) {
      setSyncs([]);
      setCommitSha('');
      return;
    }
    void loadSyncs(repoId, activeRoot.root, activeFramework);
  }, [repoId, activeRoot, activeFramework, loadSyncs]);

  // Load knowledge for selected snapshot (notes for approved_refs, test paths, symbols for manual draft)
  const loadKnowledge = useCallback(
    async (
      rid: number,
      root: string,
      framework: ScenarioInput['framework'],
      sha: string,
    ) => {
      const seq = ++knowSeqRef.current;
      knowAbortRef.current?.abort();
      const controller = new AbortController();
      knowAbortRef.current = controller;
      setLoadingKnowledge(true);
      try {
        const { data, response } = await scopedClient.GET(
          '/api/v1/repositories/{rid}/knowledge',
          {
            params: {
              path: { rid },
              query: { root, framework, commit_sha: sha, limit: 100 },
            },
            signal: controller.signal,
          },
        );
        if (seq !== knowSeqRef.current || controller.signal.aborted) return;
        if (response.ok && data) {
          setSymbols(data.symbols);
          setNotes(data.notes);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
      } finally {
        if (seq === knowSeqRef.current) setLoadingKnowledge(false);
      }
    },
    [],
  );

  useEffect(() => {
    knowSeqRef.current += 1;
    knowAbortRef.current?.abort();
    setSymbols([]);
    setNotes([]);
    if (repoId === null || !activeRoot || !activeFramework || !commitSha) return;
    void loadKnowledge(repoId, activeRoot.root, activeFramework, commitSha);
  }, [repoId, activeRoot, activeFramework, commitSha, loadKnowledge]);

  const selectedSync = useMemo(
    () => syncs.find((s) => s.commit_sha === commitSha) ?? null,
    [syncs, commitSha],
  );

  const testFilePaths = useMemo(() => {
    const set = new Set<string>();
    for (const s of symbols) {
      if (s.kind === 'test') set.add(s.path);
    }
    return Array.from(set).sort();
  }, [symbols]);

  const helperSymbols = useMemo(
    () => symbols.filter((s) => s.kind !== 'test'),
    [symbols],
  );

  const playwrightCapability = useMemo(() => {
    if (activeFramework !== 'playwright' || !commitSha || loadingKnowledge) return null;
    return analyzePlaywrightSymbols(
      helperSymbols.map((s) => ({
        sid: s.sid,
        name: s.name,
        kind: s.kind,
        path: s.path,
        signature: s.signature,
        scope: s.scope,
        source_url: s.source_url,
        dependency_ids: s.dependency_ids ?? [],
        cleanup: s.cleanup ?? [],
        cleanup_status: s.cleanup_status,
        unresolved: s.unresolved ?? [],
      })),
      undefined,
      activeRoot?.cleanup,
    );
  }, [activeFramework, commitSha, loadingKnowledge, helperSymbols, activeRoot?.cleanup]);

  const requirementError = requirement.trim()
    ? validatePlainLanguageIntent(requirement)
    : null;
  const pathError =
    activeRoot && activeFramework
      ? validateRelativeTargetPath(targetPath, activeFramework, activeRoot.case_paths)
      : null;
  const discoveryMismatch = Boolean(
    activeRoot &&
      activeFramework &&
      !pathError &&
      targetPath.trim() &&
      !matchesDiscoveryPattern(targetPath, activeRoot.discovery),
  );
  const duplicatesExistingFile = Boolean(
    targetPath.trim() && testFilePaths.includes(targetPath.trim()),
  );

  const toggleApprovedNote = (noteId: number) => {
    const ref = `note:${noteId}`;
    setApprovedRefs((prev) => {
      if (prev.includes(ref)) return prev.filter((item) => item !== ref);
      if (prev.length >= 10) return prev;
      return [...prev, ref];
    });
  };

  const addChunkRef = () => {
    const raw = customChunkInput.trim();
    const ref = raw.startsWith('chunk:') ? raw : `chunk:${raw}`;
    if (!/^chunk:[0-9]{1,19}$/.test(ref)) return;
    setApprovedRefs((prev) => {
      if (prev.includes(ref) || prev.length >= 10) return prev;
      return [...prev, ref];
    });
    setCustomChunkInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (repoId === null || !activeRoot || !activeFramework) {
      setSubmitError('请先选择支持的目标仓库与测试根（pytest / playwright）');
      return;
    }
    if (!commitSha) {
      setSubmitError('当前测试根尚无已发布知识快照，请先在 CI 同步快照');
      return;
    }
    const pErr = validateRelativeTargetPath(
      targetPath,
      activeFramework,
      activeRoot.case_paths,
    );
    if (pErr) {
      setSubmitError(pErr);
      return;
    }
    const reqErr = validatePlainLanguageIntent(requirement);
    if (reqErr) {
      setSubmitError(`需求描述校验未通过：${reqErr}`);
      return;
    }

    const body: ScenarioCreate = {
      root: activeRoot.root,
      framework: activeFramework,
      commit_sha: commitSha,
      target_path: targetPath.trim(),
      kind,
      requirement: requirement.trim(),
      approved_refs: approvedRefs,
    };

    if (manualMode) {
      const checks: Array<[string, string]> = [
        ['测试目标', goal],
        ['操作', operation],
        ['业务条件', condition],
        ['输入分区', partition],
        ['清理方案', cleanup],
      ];
      for (const [label, val] of checks) {
        const err = validatePlainLanguageIntent(val);
        if (err) {
          setSubmitError(`手工设计「${label}」：${err}`);
          return;
        }
      }
      const cleanPre = preconditions.map((s) => s.trim()).filter(Boolean);
      for (const item of cleanPre) {
        const err = validatePlainLanguageIntent(item);
        if (err) {
          setSubmitError(`前置数据校验未通过：${err}`);
          return;
        }
      }
      const cleanGaps = gaps.map((s) => s.trim()).filter(Boolean);
      for (const item of cleanGaps) {
        const err = validatePlainLanguageIntent(item);
        if (err) {
          setSubmitError(`缺失项校验未通过：${err}`);
          return;
        }
      }
      const cleanExp = expectations
        .map((x) => ({ expected: x.expected.trim(), source: x.source.trim() }))
        .filter((x) => x.expected.length > 0);
      for (const item of cleanExp) {
        const err = validatePlainLanguageIntent(item.expected);
        if (err) {
          setSubmitError(`期望内容校验未通过：${err}`);
          return;
        }
        if (!/^(request|chunk:[0-9]+|note:[0-9]+)$/.test(item.source)) {
          setSubmitError(`期望来源格式无效：${item.source}（需为 request、chunk:<id> 或 note:<id>）`);
          return;
        }
      }
      body.design = {
        goal: goal.trim(),
        operation: operation.trim(),
        condition: condition.trim(),
        partition: partition.trim(),
        preconditions: cleanPre,
        expectations: cleanExp,
        symbol_ids: symbolIds,
        cleanup: cleanup.trim(),
        gaps: cleanGaps,
      };
    }

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    setSubmitting(true);
    try {
      const { data, response } = await scopedClient.POST(
        '/api/v1/repositories/{rid}/scenarios',
        {
          params: { path: { rid: repoId } },
          body,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onCreated(data);
      } else {
        const fallback =
          response.status === 409
            ? '知识快照已过期或目标测试路径不合法，请刷新快照后重试'
            : response.status === 403
              ? '无权限发起 AI 用例设计（仅正式账号可访问外部仓库）'
              : response.status === 422
                ? '提交内容未通过安全或字段校验，请检查是否包含代码或敏感信息'
                : '发起 AI 用例设计失败，请稍后重试';
        setSubmitError(await extractScenarioApiError(response, fallback));
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setSubmitError('网络异常，无法提交 AI 用例设计请求');
    } finally {
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  return (
    <form className="stack gap16" onSubmit={(e) => void handleSubmit(e)}>
      <div className="between wrap" style={{ gap: 10 }}>
        <div>
          <h2>发起 AI 用例设计</h2>
          <div className="hint" style={{ marginTop: 4 }}>
            基于当前仓库已发布的工程知识快照检索已有覆盖与可复用封装，生成可审核的测试意图（不直接写入用例库或生成可执行脚本）。
          </div>
        </div>
        {onCancel ? (
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
        ) : null}
      </div>

      {submitError ? (
        <Alert
          type="error"
          showIcon
          message="提交失败"
          description={submitError}
          closable
          onClose={() => setSubmitError(null)}
        />
      ) : null}

      <div
        className="card"
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 12,
          padding: 18,
          display: 'grid',
          gap: 16,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 14,
          }}
        >
          <label className="stack gap6">
            <span className="sm bold">目标仓库</span>
            <Select
              value={repoId ?? undefined}
              onChange={(val) => setRepoId(val)}
              placeholder="选择已接入仓库"
              aria-label="目标仓库"
              options={repos.map((r) => ({
                value: r.id,
                label: r.full_name,
              }))}
            />
            {activeRepo ? (
              <span className="tiny muted font-mono truncate">
                默认分支 {activeRepo.default_branch} · {activeRepo.workflow}
              </span>
            ) : null}
          </label>

          <label className="stack gap6">
            <div className="between">
              <span className="sm bold">测试根 / 测试层</span>
              {isMultiRootRepo ? (
                <span className="pill ok tiny font-mono">多工程根 · {supportedRoots.length}</span>
              ) : isPureApiRepo ? (
                <span className="pill tiny font-mono">仅 API · pytest</span>
              ) : null}
            </div>
            <Select
              value={activeRoot ? makeRootKey(activeRoot.root, activeRoot.framework) : undefined}
              onChange={(val) => setRootKey(val)}
              placeholder="选择测试根"
              aria-label="测试根"
              disabled={!rootOptions.length}
              options={rootOptions.map((r) => {
                const supported = isSupportedFramework(r.framework);
                return {
                  value: makeRootKey(r.root, r.framework),
                  label: supported
                    ? `${r.root} (${r.framework}) · ${r.discovery.join(', ') || r.cleanup}`
                    : `${r.root} (${r.framework}) · 暂不支持（能力缺口）`,
                  disabled: !supported,
                };
              })}
            />
            {activeRoot ? (
              <span className="tiny muted">
                清理策略：<code className="mono">{activeRoot.cleanup}</code>
                {activeRoot.discovery.length > 0 ? (
                  <>
                    {' · '}发现规则：<code className="mono">{activeRoot.discovery.join(', ')}</code>
                  </>
                ) : null}
              </span>
            ) : null}
          </label>

          <label className="stack gap6">
            <span className="sm bold">知识快照版本（Commit SHA）</span>
            <Select
              value={commitSha || undefined}
              onChange={(val) => setCommitSha(val)}
              loading={loadingSyncs}
              placeholder={loadingSyncs ? '加载快照中...' : '选择已发布快照'}
              aria-label="知识快照版本"
              disabled={loadingSyncs || syncs.length === 0}
              options={syncs.map((s) => ({
                value: s.commit_sha,
                label: `${formatShortSha(s.commit_sha)} · run #${s.run_number}${
                  s.issues.length ? `（${s.issues.length} 个问题）` : ''
                }`,
              }))}
            />
            {selectedSync ? (
              <span className="tiny muted font-mono">
                run #{selectedSync.run_number} · {formatShortSha(selectedSync.commit_sha)} · 批次 {selectedSync.received}/{selectedSync.total}
              </span>
            ) : null}
          </label>
        </div>

        {activeRepo && supportedRoots.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="当前仓库没有受支持的测试根"
            description="V4-4 目前仅支持 pytest 与 playwright 测试根。检测到该仓库的测试根框架暂不支持，存在能力缺口，无法发起 AI 用例设计。"
          />
        ) : syncsError ? (
          <Alert
            type="error"
            showIcon
            message={syncsError}
            action={
              repoId !== null && activeRoot && activeFramework ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => void loadSyncs(repoId, activeRoot.root, activeFramework)}
                >
                  重试
                </button>
              ) : undefined
            }
          />
        ) : !loadingSyncs && activeRoot && syncs.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="当前测试根尚无已发布知识快照"
            description="AI 用例设计需要绑定默认分支上已发布的工程快照。请先在仓库 CI 中触发一次同步，再回到此处发起设计。"
            action={
              <button
                type="button"
                className="btn sm"
                onClick={() => navigate('/knowledge')}
              >
                查看同步快照
              </button>
            }
          />
        ) : selectedSync && selectedSync.issues.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            message="所选快照存在解析问题"
            description={`该快照记录了 ${selectedSync.issues.length} 项警告（${selectedSync.issues.slice(0, 3).join('、')}），发起设计后会被标记为 incomplete_snapshot，仅可保留草稿。`}
          />
        ) : null}

        {isPureApiRepo ? (
          <Alert
            type="info"
            showIcon
            data-testid="pure-api-ui-notice"
            message={
              projectHasPlaywright
                ? '当前仓库仅接入 API（pytest）测试根，UI 生成能力已隐藏'
                : '当前项目为纯 API 项目，Playwright UI 原生测试生成不可用'
            }
            description="未检测到 Playwright TS 测试根配置，因此不提供 UI 测试生成选项。若需为 UI 场景生成复用自定义 Fixture 与 Page Object 的测试，请在项目设置中接入包含 Playwright 测试根的仓库并同步知识快照。"
            action={
              <button
                type="button"
                className="btn sm"
                onClick={() => navigate('/settings')}
              >
                前往仓库接入
              </button>
            }
          />
        ) : null}

        {playwrightCapability ? (
          <div
            data-testid="playwright-capability-preview"
            style={{
              background: 'var(--bg-inset)',
              border: `1px solid ${playwrightCapability.gaps.length > 0 ? 'var(--heal-border)' : 'var(--border-subtle)'}`,
              borderRadius: 10,
              padding: 12,
              display: 'grid',
              gap: 10,
            }}
          >
            <div className="between wrap" style={{ gap: 8 }}>
              <div className="row wrap gap6">
                <span className="sm bold">Playwright 工程能力概览</span>
                <span className="pill font-mono tiny">
                  入口 {playwrightCapability.entries.length}
                </span>
                <span className="pill font-mono tiny">
                  Fixture {playwrightCapability.fixtures.length}
                </span>
                <span className="pill font-mono tiny">
                  PO {playwrightCapability.pages.length}
                </span>
                <span className="pill font-mono tiny">
                  组件 {playwrightCapability.components.length}
                </span>
                <span className="pill font-mono tiny">
                  动作 {playwrightCapability.methods.length}
                </span>
              </div>
              <span className="tiny muted font-mono">
                {activeRoot?.root} · {formatShortSha(commitSha)}
              </span>
            </div>
            {playwrightCapability.gaps.length > 0 ? (
              <div className="stack gap6">
                <div className="tiny bold" style={{ color: 'var(--heal-fg)' }}>
                  检测到 {playwrightCapability.gaps.length} 项能力缺口（首版不自动新增公共 PO，无需手写代码或定位器）：
                </div>
                {playwrightCapability.gaps.map((gap, idx) => (
                  <div
                    key={`${gap.code}-${idx}`}
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--heal-border)',
                      borderRadius: 8,
                      padding: '8px 10px',
                      display: 'grid',
                      gap: 2,
                    }}
                  >
                    <div className="row wrap gap6">
                      <span className="tiny bold">{gap.title}</span>
                      {gap.sourcePath ? (
                        <code className="tiny muted font-mono">{gap.sourcePath}</code>
                      ) : null}
                    </div>
                    <div className="tiny muted">{gap.detail}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="tiny muted">
                已识别自定义 test 入口、Fixture、页面对象 PO 与公开页面动作；提交设计后可在审核确认时按调用链完成冻结授权。
              </div>
            )}
          </div>
        ) : null}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(220px, 1fr) auto',
            gap: 14,
            alignItems: 'start',
          }}
        >
          <label className="stack gap6">
            <span className="sm bold">目标测试文件相对路径</span>
            <Input
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              placeholder={
                activeRoot && activeFramework
                  ? buildDefaultTargetPath(
                      activeRoot.case_paths,
                      activeFramework,
                      activeRoot.discovery,
                    )
                  : 'tests/api/test_new_scenario.py'
              }
              className="font-mono"
              aria-label="目标测试文件路径"
            />
            {pathError ? (
              <span className="tiny bad">{pathError}</span>
            ) : (
              <div className="stack gap4">
                {duplicatesExistingFile ? (
                  <span className="tiny warn">
                    该路径已存在存量测试文件。原生生成仅用于新增独立测试文件，不会修改既有脚本；若需修复失败脚本，请前往测试任务的 CI 自动修复。
                  </span>
                ) : null}
                {discoveryMismatch && activeRoot ? (
                  <span className="tiny warn">
                    文件名不匹配当前测试根的发现规则（{activeRoot.discovery.join(', ')}），建议修改后缀以避免收集失败。
                  </span>
                ) : null}
                {activeRoot ? (
                  <div className="row wrap gap6 tiny muted">
                    <span>
                      允许目录：{activeRoot.case_paths.join('、') || '—'}
                    </span>
                    {testFilePaths.length > 0 ? (
                      <Select
                        size="small"
                        style={{ minWidth: 200 }}
                        placeholder="快捷选择已有文件"
                        value={testFilePaths.includes(targetPath) ? targetPath : undefined}
                        onChange={(val) => setTargetPath(val)}
                        options={testFilePaths.map((p) => ({ value: p, label: p }))}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </label>

          <div className="stack gap6">
            <span className="sm bold">设计来源</span>
            <div className="seg" role="group" aria-label="设计来源">
              {(['requirement', 'api', 'change'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={kind === item ? 'active' : undefined}
                  onClick={() => setKind(item)}
                >
                  {KIND_LABEL[item]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="stack gap6">
          <div className="between">
            <span className="sm bold">需求 / 接口 / 变更描述</span>
            <span className="tiny muted tabular-nums">{requirement.length} / 500</span>
          </div>
          <Input.TextArea
            rows={4}
            maxLength={500}
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
            placeholder={
              activeFramework === 'playwright'
                ? '例如：使用库存页面检查可用数量为 7 时显示正确结果，验证后无服务端残留'
                : '例如：未登录用户调用发帖接口应返回 401，并校验未写入业务数据'
            }
            aria-label="需求描述"
          />
          {requirementError ? (
            <span className="tiny bad">{requirementError}</span>
          ) : (
            <span className="tiny muted">
              仅输入自然语言业务意图与预期，禁止粘贴代码片段、命令、令牌或邮箱。
            </span>
          )}
        </label>

        <Collapse
          ghost
          items={[
            {
              key: 'refs',
              label: (
                <span className="sm">
                  授权外发模型的上下文摘要（可选，已选 {approvedRefs.length} / 10）
                </span>
              ),
              children: (
                <div className="stack gap12">
                  <div className="hint">
                    默认只向模型提供符号元数据与本次需求描述。仅当您在此明确勾选或添加条目时，脱敏后的摘要文本才会作为 <code>approved_refs</code> 提供给模型引用。
                  </div>
                  {loadingKnowledge ? (
                    <div className="hint">正在读取当前快照的团队备注...</div>
                  ) : notes.length === 0 ? (
                    <div className="hint">当前快照暂无可勾选的团队备注。</div>
                  ) : (
                    <div className="stack gap6" style={{ maxHeight: 200, overflowY: 'auto' }}>
                      {notes.map((n) => {
                        const ref = `note:${n.id}`;
                        const checked = approvedRefs.includes(ref);
                        return (
                          <button
                            key={n.id}
                            type="button"
                            className="listrow"
                            style={{
                              padding: '8px 10px',
                              borderRadius: 8,
                              border: `1px solid ${checked ? 'var(--accent-indigo-border)' : 'var(--border-subtle)'}`,
                              background: checked ? 'var(--accent-indigo-soft)' : 'var(--bg-inset)',
                              justifyContent: 'space-between',
                              textAlign: 'left',
                            }}
                            onClick={() => toggleApprovedNote(n.id)}
                          >
                            <span className="min grow">
                              <span className="pill font-mono tiny" style={{ marginRight: 8 }}>
                                {ref}
                              </span>
                              <span className="sm">{n.content}</span>
                            </span>
                            <span className={checked ? 'pill ok tiny' : 'pill tiny'}>
                              {checked ? '已授权' : '未选'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="row gap6 wrap">
                    <Input
                      style={{ width: 220 }}
                      size="small"
                      placeholder="添加知识块编号，如 chunk:12"
                      value={customChunkInput}
                      onChange={(e) => setCustomChunkInput(e.target.value)}
                      onPressEnter={(e) => {
                        e.preventDefault();
                        addChunkRef();
                      }}
                    />
                    <button
                      type="button"
                      className="btn sm"
                      onClick={addChunkRef}
                      disabled={approvedRefs.length >= 10}
                    >
                      添加引用
                    </button>
                    {approvedRefs.map((ref) => (
                      <button
                        key={ref}
                        type="button"
                        className="pill ok font-mono tiny"
                        onClick={() =>
                          setApprovedRefs((prev) => prev.filter((item) => item !== ref))
                        }
                        title="点击移除"
                      >
                        {ref} ×
                      </button>
                    ))}
                  </div>
                </div>
              ),
            },
          ]}
        />

        <div
          style={{
            borderTop: '1px solid var(--border-subtle)',
            paddingTop: 14,
            display: 'grid',
            gap: 12,
          }}
        >
          <div className="between wrap" style={{ gap: 10 }}>
            <div className="row gap6">
              <Switch
                size="small"
                checked={manualMode}
                onChange={(checked) => {
                  setManualMode(checked);
                  if (checked && !goal && requirement.trim()) {
                    setGoal(requirement.trim().slice(0, 120));
                  }
                }}
                aria-label="手工起草模式"
              />
              <span className="sm bold">跳过 AI，直接手工起草场景设计</span>
            </div>
            <span className="tiny muted">
              在无模型密钥或需要直接提交已确定结构时使用
            </span>
          </div>

          {manualMode ? (
            <div
              className="stack gap12"
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                padding: 14,
              }}
            >
              <label className="stack gap4">
                <span className="tiny bold">测试目标 (goal)</span>
                <Input
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="如：验证未登录用户发帖被拒绝"
                />
              </label>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 10,
                }}
              >
                <label className="stack gap4">
                  <span className="tiny bold">操作 (operation)</span>
                  <Input
                    value={operation}
                    onChange={(e) => setOperation(e.target.value)}
                    placeholder="如：发帖"
                  />
                </label>
                <label className="stack gap4">
                  <span className="tiny bold">业务条件 (condition)</span>
                  <Input
                    value={condition}
                    onChange={(e) => setCondition(e.target.value)}
                    placeholder="如：未登录"
                  />
                </label>
                <label className="stack gap4">
                  <span className="tiny bold">输入分区 (partition)</span>
                  <Input
                    value={partition}
                    onChange={(e) => setPartition(e.target.value)}
                    placeholder="如：普通标题"
                  />
                </label>
              </div>

              <div className="stack gap6">
                <div className="between">
                  <span className="tiny bold">独立期望与来源依据 (expectations)</span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      setExpectations((prev) => [...prev, { expected: '', source: 'request' }])
                    }
                    disabled={expectations.length >= 12}
                  >
                    添加期望
                  </button>
                </div>
                {expectations.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 160px auto',
                      gap: 8,
                    }}
                  >
                    <Input
                      placeholder="期望结果，如：401"
                      value={item.expected}
                      onChange={(e) =>
                        setExpectations((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, expected: e.target.value } : row,
                          ),
                        )
                      }
                    />
                    <Input
                      placeholder="request / note:1"
                      value={item.source}
                      className="font-mono"
                      onChange={(e) =>
                        setExpectations((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, source: e.target.value } : row,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label="移除期望"
                      disabled={expectations.length <= 1}
                      onClick={() =>
                        setExpectations((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <StudioIcon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <label className="stack gap4">
                <span className="tiny bold">复用封装符号 (symbol_ids)</span>
                <Select
                  mode="multiple"
                  allowClear
                  value={symbolIds}
                  onChange={(vals) => setSymbolIds(vals)}
                  placeholder="从当前快照选择 Fixture / Client / PO"
                  loading={loadingKnowledge}
                  options={helperSymbols.map((s) => ({
                    value: s.sid,
                    label: `${s.name} · ${SYMBOL_KIND_LABEL[s.kind]} · ${
                      CLEANUP_STATUS_META[s.cleanup_status ?? 'unknown'].label
                    }`,
                  }))}
                />
              </label>

              <label className="stack gap4">
                <span className="tiny bold">清理方案 (cleanup)</span>
                <Input
                  value={cleanup}
                  onChange={(e) => setCleanup(e.target.value)}
                  placeholder="如：只读操作无写入，或复用已验证清理的 Fixture"
                />
              </label>

              <div className="stack gap6">
                <div className="between">
                  <span className="tiny bold">前置数据（可选）</span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => setPreconditions((prev) => [...prev, ''])}
                    disabled={preconditions.length >= 12}
                  >
                    添加前置
                  </button>
                </div>
                {preconditions.map((item, idx) => (
                  <div key={idx} className="row gap6">
                    <Input
                      value={item}
                      placeholder="前置条件或数据准备意图"
                      onChange={(e) =>
                        setPreconditions((prev) =>
                          prev.map((row, i) => (i === idx ? e.target.value : row)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label="移除前置"
                      onClick={() =>
                        setPreconditions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <StudioIcon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="stack gap6">
                <div className="between">
                  <span className="tiny bold">已知缺失项（可选）</span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => setGaps((prev) => [...prev, ''])}
                    disabled={gaps.length >= 16}
                  >
                    添加缺失项
                  </button>
                </div>
                {gaps.map((item, idx) => (
                  <div key={idx} className="row gap6">
                    <Input
                      value={item}
                      placeholder="仍待人工澄清的依据或清理缺口"
                      onChange={(e) =>
                        setGaps((prev) =>
                          prev.map((row, i) => (i === idx ? e.target.value : row)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label="移除缺失项"
                      onClick={() =>
                        setGaps((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <StudioIcon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="between wrap" style={{ gap: 10 }}>
          <span className="tiny muted">
            提示：场景仅作为人工审核记录保存，确认后仍需后续受信 CI 流程验证与 PR 合并。
          </span>
          <button
            type="submit"
            className="btn primary"
            disabled={
              isReadOnly ||
              submitting ||
              !activeFramework ||
              !commitSha ||
              Boolean(pathError) ||
              Boolean(requirementError)
            }
          >
            <StudioIcon name="spark" size={15} />
            {submitting
              ? '正在分析覆盖与依赖...'
              : manualMode
                ? '提交手工设计并校验'
                : '发起 AI 用例设计'}
          </button>
        </div>
      </div>
    </form>
  );
}
