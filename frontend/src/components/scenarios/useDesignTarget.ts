import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import {
  extractScenarioApiError,
  isAbortError,
  isSupportedFramework,
  NEW_FILE_STEM,
  pickDefaultRepo,
  recommendTargetPath,
  validateTargetPath,
  type Annotation,
  type Entry,
  type Progress,
  type RecentScenarioEntry,
  type RepositoryView,
  type ScenarioInput,
  type TestFramework,
  type TestRoot,
} from './scenarioUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

const EMPTY_PATHS: ReadonlySet<string> = new Set();

export interface TargetPrefill {
  repositoryId?: number;
  root?: ScenarioInput['root'];
  framework?: TestFramework;
  commit_sha?: string;
  target_path?: string;
}

export interface DesignTarget {
  repo: RepositoryView | null;
  setRepoId: (id: number) => void;
  /** 当前仓库中受支持的测试目录 */
  roots: TestRoot[];
  root: TestRoot | null;
  framework: TestFramework | null;
  selectRoot: (root: TestRoot) => void;
  selectFramework: (framework: TestFramework) => void;
  /** 与当前测试类型匹配的目录；多于一个时需要用户留意 */
  matchingRoots: TestRoot[];
  syncs: Progress[];
  sync: Progress | null;
  loadingSyncs: boolean;
  syncsError: string | null;
  reloadSyncs: () => void;
  commitSha: string;
  setCommitSha: (sha: string) => void;
  symbols: Entry[];
  notes: Annotation[];
  loadingKnowledge: boolean;
  knowledgeFailed: boolean;
  path: string;
  setPath: (path: string) => void;
  resetPath: () => void;
  pathIsCustom: boolean;
  pathError: string | null;
  pathExists: boolean;
}

export const rootKeyOf = (root: TestRoot) => `${root.framework}::${root.root}`;

function supportedRoots(repo: RepositoryView | null): TestRoot[] {
  return (repo?.roots ?? []).filter((item) => isSupportedFramework(item.framework));
}

/** 目标仓库、测试目录、知识版本与文件路径：默认自动选择，都可以在「高级设置」中修改。 */
export function useDesignTarget(
  repos: RepositoryView[],
  prefill: TargetPrefill | null | undefined,
  recent: readonly RecentScenarioEntry[],
): DesignTarget {
  const [repoId, setRepoId] = useState<number | null>(null);
  const [rootKey, setRootKey] = useState('');
  const [syncs, setSyncs] = useState<Progress[]>([]);
  const [loadingSyncs, setLoadingSyncs] = useState(false);
  const [syncsError, setSyncsError] = useState<string | null>(null);
  const [commitSha, setCommitSha] = useState('');
  const [symbols, setSymbols] = useState<Entry[]>([]);
  const [notes, setNotes] = useState<Annotation[]>([]);
  // 已加载完成的范围；与当前范围不同就视为加载中，避免版本刚切换的瞬间误判为已就绪
  const [knowledgeScope, setKnowledgeScope] = useState<string | null>(null);
  const [knowledgeFailed, setKnowledgeFailed] = useState(false);
  const [takenPaths, setTakenPaths] = useState<ReadonlySet<string>>(EMPTY_PATHS);
  const [customPath, setCustomPath] = useState<string | null>(null);

  // 只在首次进入时参考最近记录，避免打开其他场景后改动正在填写的表单
  const recentRef = useRef(recent);

  useEffect(() => {
    const target =
      repos.find((item) => item.id === prefill?.repositoryId) ??
      pickDefaultRepo(repos, recentRef.current);
    const options = supportedRoots(target);
    const matched =
      options.find(
        (item) =>
          (!prefill?.root || item.root === prefill.root) &&
          (!prefill?.framework || item.framework === prefill.framework),
      ) ?? options[0];
    setRepoId(target?.id ?? null);
    setRootKey(matched ? rootKeyOf(matched) : '');
    setCustomPath(prefill?.target_path ?? null);
  }, [repos, prefill]);

  const repo = useMemo(() => repos.find((item) => item.id === repoId) ?? null, [repos, repoId]);
  const roots = useMemo(() => supportedRoots(repo), [repo]);
  const root = useMemo(
    () => roots.find((item) => rootKeyOf(item) === rootKey) ?? roots[0] ?? null,
    [roots, rootKey],
  );
  const framework = root && isSupportedFramework(root.framework) ? root.framework : null;
  const matchingRoots = useMemo(
    () => roots.filter((item) => item.framework === framework),
    [roots, framework],
  );

  const rootName = root?.root ?? null;
  const prefillSha = prefill?.commit_sha;
  const [reloadKey, setReloadKey] = useState(0);

  // 默认分支上已发布的知识版本
  useEffect(() => {
    setSyncs([]);
    setSyncsError(null);
    setCommitSha('');
    if (repoId === null || rootName === null || framework === null) {
      setLoadingSyncs(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoadingSyncs(true);
    void (async () => {
      try {
        const { data, error: apiError, response } = await scopedClient.GET('/api/v1/repositories/{rid}/syncs', {
          params: { path: { rid: repoId }, query: { root: rootName, framework, limit: 30 } },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.ok && data) {
          const published = data.filter((item) => item.status === 'published' && !item.pr_number);
          setSyncs(published);
          setCommitSha(
            (published.find((item) => item.commit_sha === prefillSha) ?? published[0])?.commit_sha ??
              '',
          );
        } else {
          const message = extractScenarioApiError(apiError, '加载知识版本失败，请稍后重试');
          setSyncsError(message);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setSyncsError('网络异常，无法加载知识版本');
      } finally {
        if (!controller.signal.aborted) setLoadingSyncs(false);
      }
    })();
    return () => controller.abort();
  }, [repoId, rootName, framework, prefillSha, reloadKey]);

  const scope = [repoId, rootName, framework, commitSha].join('|');
  const loadingKnowledge = Boolean(commitSha) && knowledgeScope !== scope;

  // 所选版本中的团队约定与测试封装
  useEffect(() => {
    setSymbols([]);
    setNotes([]);
    setTakenPaths(EMPTY_PATHS);
    setKnowledgeFailed(false);
    setKnowledgeScope(null);
    if (repoId === null || rootName === null || framework === null || !commitSha) return undefined;
    const controller = new AbortController();
    const load = (query: { q?: string; limit: number }) =>
      scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
        params: {
          path: { rid: repoId },
          query: { root: rootName, framework, commit_sha: commitSha, ...query },
        },
        signal: controller.signal,
      });
    void (async () => {
      try {
        // 列表有数量上限，与推荐文件名重名的内容单独查询
        const [all, sameName] = await Promise.all([
          load({ limit: 100 }),
          load({ q: NEW_FILE_STEM, limit: 200 }),
        ]);
        if (controller.signal.aborted) return;
        if (all.response.ok && all.data) {
          setSymbols(all.data.symbols);
          setNotes(all.data.notes);
        } else {
          setKnowledgeFailed(true);
        }
        // 只含夹具或辅助函数的文件也算已存在，后端同样会拒绝
        setTakenPaths(
          new Set(
            [...(all.data?.symbols ?? []), ...(sameName.data?.symbols ?? [])].map((item) => item.path),
          ),
        );
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setKnowledgeFailed(true);
      } finally {
        if (!controller.signal.aborted) setKnowledgeScope(scope);
      }
    })();
    return () => controller.abort();
  }, [repoId, rootName, framework, commitSha, scope]);

  // 换目录后，原来手动填写的路径不再适用时恢复为推荐路径
  useEffect(() => {
    if (!root || !framework) return;
    setCustomPath((prev) =>
      prev !== null && validateTargetPath(prev, framework, root) !== null ? null : prev,
    );
  }, [root, framework]);

  const selectRoot = useCallback((next: TestRoot) => setRootKey(rootKeyOf(next)), []);
  const selectFramework = useCallback(
    (next: TestFramework) => {
      // 重复点击当前类型时保留用户选择的目录
      if (next === framework) return;
      const match = roots.find((item) => item.framework === next);
      if (match) setRootKey(rootKeyOf(match));
    },
    [roots, framework],
  );

  // 其他场景的目标文件可能还没有合入仓库，推荐时一并避开，防止两个 PR 新增同一个文件
  const recommendedPath = useMemo(() => {
    if (!root || !framework) return '';
    const reserved = recent
      .filter((item) => item.repository_id === repoId)
      .flatMap((item) => (item.target_path ? [item.target_path] : []));
    return recommendTargetPath(root, framework, new Set([...takenPaths, ...reserved]));
  }, [root, framework, takenPaths, recent, repoId]);
  const path = customPath ?? recommendedPath;
  const pathError = root && framework ? validateTargetPath(path, framework, root) : null;

  return {
    repo,
    setRepoId,
    roots,
    root,
    framework,
    selectRoot,
    selectFramework,
    matchingRoots,
    syncs,
    sync: syncs.find((item) => item.commit_sha === commitSha) ?? null,
    loadingSyncs,
    syncsError,
    reloadSyncs: useCallback(() => setReloadKey((key) => key + 1), []),
    commitSha,
    setCommitSha,
    symbols,
    notes,
    loadingKnowledge,
    knowledgeFailed,
    path,
    setPath: setCustomPath,
    resetPath: useCallback(() => setCustomPath(null), []),
    pathIsCustom: customPath !== null,
    pathError,
    pathExists: takenPaths.has(path.trim()),
  };
}
