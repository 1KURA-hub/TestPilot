import { Alert, Input } from 'antd';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient } from '../../api/client';
import { repoSyncsPath } from '../../config/routes';
import { SCENARIO_KIND_TERMS, translateTerm } from '../../i18n/terms';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, MetaList, TechDetails } from '../ui';
import { AdvancedSettings } from './AdvancedSettings';
import './design.css';
import {
  EMPTY_MANUAL_DESIGN,
  finalizeManualDesign,
  ManualDesignFields,
} from './ManualDesignFields';
import { ModelConsent } from './ModelConsent';
import {
  MAX_REFERENCES,
  noteToReference,
  ReferencePicker,
  UNSENDABLE_REASON,
  type SelectedReference,
} from './ReferencePicker';
import {
  canSendToModel,
  extractScenarioApiError,
  formatSnapshotLabel,
  isAbortError,
  readApiErrorMessage,
  TEST_TYPE_LABEL,
  toSingleLine,
  validatePlainLanguageIntent,
  type RecentScenarioEntry,
  type RepositoryView,
  type ScenarioCreate,
  type ScenarioDesign,
  type ScenarioDetail,
  type ScenarioInput,
  type TestFramework,
} from './scenarioUtils';
import { useDesignTarget } from './useDesignTarget';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioPrefill extends Partial<Omit<ScenarioInput, 'approved_refs'>> {
  repositoryId?: number;
  references?: SelectedReference[];
}

const KINDS: ScenarioInput['kind'][] = ['requirement', 'api', 'change'];
const FRAMEWORKS: TestFramework[] = ['pytest', 'playwright'];

const PLACEHOLDER: Record<TestFramework, Record<ScenarioInput['kind'], string>> = {
  pytest: {
    requirement: '例如：未登录用户发帖应返回 401，并且不会产生新帖子',
    api: '例如：POST /posts 缺少标题时应返回 422',
    change: '例如：发帖接口新增了长度限制，标题超过 100 字应返回 422',
  },
  playwright: {
    requirement: '例如：用户提交空白帖子时，页面提示「请输入内容」',
    api: '例如：发帖接口返回 500 时，页面提示「发布失败，请重试」',
    change: '例如：发布按钮改名为「确认发布」后，发帖流程仍能完成',
  },
};

export function ScenarioDesignForm({
  repos,
  recent,
  initialPrefill,
  onCreated,
}: {
  repos: RepositoryView[];
  recent: readonly RecentScenarioEntry[];
  initialPrefill?: ScenarioPrefill | null;
  onCreated: (detail: ScenarioDetail) => void;
}) {
  const navigate = useNavigate();
  const target = useDesignTarget(repos, initialPrefill, recent);
  const { root, framework, repo, commitSha } = target;

  const [kind, setKind] = useState<ScenarioInput['kind']>('requirement');
  const [requirement, setRequirement] = useState('');
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [manual, setManual] = useState<ScenarioDesign>(EMPTY_MANUAL_DESIGN);
  const [consent, setConsent] = useState(false);
  // 每次需要主动展开「高级设置」时加一，使折叠区按新的默认状态重新挂载
  const [advanced, setAdvanced] = useState({ open: false, key: 0 });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const reasonId = useId();
  const requirementNoteId = useId();

  useEffect(() => () => submitAbortRef.current?.abort(), []);

  useEffect(() => {
    setKind(initialPrefill?.kind ?? 'requirement');
    setRequirement(initialPrefill?.requirement ?? '');
    setReferences(initialPrefill?.references ?? []);
    setManualMode(false);
    setManual(EMPTY_MANUAL_DESIGN);
    setSubmitError(null);
  }, [initialPrefill]);

  // 发送范围变化后，之前的同意不再有效
  const consentScope = [repo?.id, root?.root, root?.framework, ...references.map((r) => r.ref)].join('|');
  useEffect(() => setConsent(false), [consentScope]);

  const openAdvanced = () => setAdvanced((prev) => ({ open: true, key: prev.key + 1 }));

  const requirementText = toSingleLine(requirement);
  const requirementError = requirementText ? validatePlainLanguageIntent(requirementText) : null;
  const availableFrameworks = new Set(target.roots.map((item) => item.framework));
  const otherRepoHasUi = repos.some((item) => item.roots.some((r) => r.framework === 'playwright'));

  // 约定属于某个知识版本；列表有数量上限，达到上限时不能据此判断约定已失效
  const notesComplete =
    Boolean(commitSha) && !target.loadingKnowledge && !target.knowledgeFailed && target.notes.length < 100;
  const referenceProblem = (item: SelectedReference): string | null => {
    if (
      item.ref.startsWith('note:') &&
      notesComplete &&
      !target.notes.some((note) => `note:${note.id}` === item.ref)
    ) {
      return '不适用于当前的测试目录或知识版本，请移除';
    }
    return !manualMode && !canSendToModel(item.snippet) ? UNSENDABLE_REASON : null;
  };
  const hasReferenceProblem = references.some((item) => referenceProblem(item) !== null);

  const sources = useMemo(() => {
    // 只有挂在可复用封装上的约定才能作为依据，已有用例上的约定会被后端拒绝
    const testIds = new Set(target.symbols.filter((item) => item.kind === 'test').map((item) => item.sid));
    const caseNotes = new Set(
      target.notes.filter((note) => testIds.has(note.sid)).map((note) => `note:${note.id}`),
    );
    const extra = target.notes
      .map(noteToReference)
      .filter((item) => !references.some((row) => row.ref === item.ref));
    return [
      { value: 'request', label: '需求描述' },
      ...[...references, ...extra]
        .filter((item) => !caseNotes.has(item.ref))
        .map((item) => ({ value: item.ref, label: `${item.title}（${item.typeLabel}）` })),
    ];
  }, [references, target.notes, target.symbols]);

  // 换了知识版本或目录后，之前选的封装和依据可能不再适用
  const manualOutdated =
    manualMode &&
    !target.knowledgeFailed &&
    (manual.symbol_ids.some(
      (sid) => !target.symbols.some((item) => item.sid === sid && item.kind !== 'test'),
    ) ||
      manual.expectations.some(
        (item) => item.expected.trim() && !sources.some((source) => source.value === item.source),
      ));

  const blockedReason = !root
    ? '当前仓库没有可用的测试目录'
    : target.loadingSyncs
      ? '正在加载知识版本…'
      : !commitSha
        ? '当前测试目录没有可用的知识版本'
        : target.loadingKnowledge
          ? '正在检查已有的测试文件…'
          : target.pathError || target.pathExists
            ? '目标文件路径需要修改'
            : !requirementText
              ? '请先填写想测试的内容'
              : requirementError
                ? '描述中有不支持的内容'
                : hasReferenceProblem
                  ? '有参考资料不能使用，请先移除'
                  : manualOutdated
                    ? '有测试封装或依据不适用于当前版本，请重新选择'
                    : !manualMode && !consent
                      ? '请先同意将内容发送给 AI 模型'
                      : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (blockedReason || submitting || !repo || !root || !framework) return;
    setSubmitError(null);

    const body: ScenarioCreate = {
      root: root.root,
      framework,
      commit_sha: commitSha,
      target_path: target.path.trim(),
      kind,
      requirement: requirementText,
      approved_refs: references.map((item) => item.ref),
    };
    if (manualMode) {
      const result = finalizeManualDesign(manual);
      if (result.error !== null) {
        setSubmitError(result.error);
        return;
      }
      body.design = result.design;
    }

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    setSubmitting(true);
    try {
      const { data, error: apiError, response } = await scopedClient.POST('/api/v1/repositories/{rid}/scenarios', {
        params: { path: { rid: repo.id } },
        body,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onCreated(data);
        return;
      }
      if (response.status === 409) {
        if (/test location/i.test(readApiErrorMessage(apiError) ?? '')) {
          setSubmitError('目标文件不在允许的测试目录内，请在「高级设置」中修改。');
          return;
        }
        // 只重新加载版本，已填写的内容全部保留
        target.reloadSyncs();
        setSubmitError('知识版本刚刚更新过，已换成最新版本。填写的内容还在，请核对后再提交一次。');
        return;
      }
      setSubmitError(
        extractScenarioApiError(
          apiError,
          response.status === 403
            ? '当前账号没有权限设计用例。'
            : response.status === 422
              ? '提交内容未通过检查，请核对填写的内容。'
              : '生成失败，请稍后重试。',
        ),
      );
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setSubmitError('网络异常，请稍后重试。');
    } finally {
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  const latestSha = target.syncs[0]?.commit_sha;
  const advancedSummary = [
    repo?.full_name,
    root?.root,
    target.sync ? formatSnapshotLabel(target.sync, target.sync.commit_sha === latestSha) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <form className="ds-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2 className="ds-heading">描述需求</h2>

      <div className="ds-field">
        <span className="ds-label">设计来源</span>
        <div className="seg" role="group" aria-label="设计来源" style={{ justifySelf: 'start' }}>
          {KINDS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={kind === item}
              className={kind === item ? 'active' : undefined}
              onClick={() => setKind(item)}
            >
              {translateTerm(SCENARIO_KIND_TERMS, item)}
            </button>
          ))}
        </div>
      </div>

      <label className="ds-field">
        <span className="ds-label">
          <span>你想测试什么？</span>
          <span className="ds-count">{requirement.length} / 500</span>
        </span>
        <Input.TextArea
          rows={4}
          maxLength={500}
          aria-label="你想测试什么？"
          aria-describedby={requirementNoteId}
          aria-invalid={Boolean(requirementError)}
          value={requirement}
          status={requirementError ? 'error' : undefined}
          placeholder={PLACEHOLDER[framework ?? 'pytest'][kind]}
          onChange={(event) => setRequirement(event.target.value)}
        />
        {requirementError ? (
          <span id={requirementNoteId} className="ds-error">
            {requirementError}
          </span>
        ) : (
          <span id={requirementNoteId} className="ds-hint">
            用自然语言描述操作和预期结果，不要粘贴代码、密钥或邮箱。
          </span>
        )}
      </label>

      <div className="ds-field">
        <span className="ds-label">测试类型</span>
        <div className="seg" role="group" aria-label="测试类型" style={{ justifySelf: 'start' }}>
          {FRAMEWORKS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={framework === item}
              className={framework === item ? 'active' : undefined}
              disabled={!availableFrameworks.has(item)}
              onClick={() => target.selectFramework(item)}
            >
              {TEST_TYPE_LABEL[item]}
            </button>
          ))}
        </div>
        {root && !availableFrameworks.has('playwright') ? (
          <p className="ds-hint" data-testid="pure-api-ui-notice">
            {otherRepoHasUi
              ? '当前仓库只有接口测试目录。要设计 UI 测试，请切换到其他仓库。'
              : '当前项目没有 UI 测试目录，只能设计接口测试。'}{' '}
            <button
              type="button"
              className="ds-text-button"
              onClick={otherRepoHasUi ? openAdvanced : () => navigate('/settings')}
            >
              {otherRepoHasUi ? '切换仓库' : '前往接入仓库'}
            </button>
          </p>
        ) : null}
        {root && target.matchingRoots.length > 1 ? (
          <p className="ds-hint" data-testid="ambiguous-root-hint">
            有 {target.matchingRoots.length} 个目录支持「{TEST_TYPE_LABEL[framework!]}」，当前使用 {root.root}。{' '}
            <button type="button" className="ds-text-button" onClick={openAdvanced}>
              选择其他目录
            </button>
          </p>
        ) : null}
      </div>

      {repo && !root ? (
        <Alert
          type="warning"
          showIcon
          message="当前仓库没有可用的测试目录"
          description="目前支持 pytest 和 Playwright。请在高级设置中切换仓库，或在项目设置中检查仓库接入。"
          action={<ActionButton onClick={openAdvanced}>切换仓库</ActionButton>}
        />
      ) : target.syncsError ? (
        <Alert
          type="error"
          showIcon
          message={target.syncsError}
          action={<ActionButton onClick={target.reloadSyncs}>重试</ActionButton>}
        />
      ) : root && !target.loadingSyncs && target.syncs.length === 0 ? (
        <Alert
          type="warning"
          showIcon
          message="还没有可用的知识版本"
          description="需要先在仓库 CI 中完成一次同步，才能设计用例。"
          action={<ActionButton onClick={() => navigate(repoSyncsPath(repo?.id))}>查看同步状态</ActionButton>}
        />
      ) : target.sync && target.sync.issues.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          message={`所选知识版本有 ${target.sync.issues.length} 项解析问题，生成的场景只能保存为草稿`}
        />
      ) : null}

      <div className="ds-field">
        <span className="ds-label">参考资料（可选）</span>
        {references.length > 0 ? (
          <ul className="ds-list" aria-label="已选参考资料">
            {references.map((item) => {
              const problem = referenceProblem(item);
              return (
                <li key={item.ref} className="ds-list-item">
                  <div className="ds-list-main">
                    <div className="ds-list-title">{item.title}</div>
                    <div className="ds-list-sub ds-snippet">
                      {item.typeLabel}
                      {item.snippet ? ` · ${item.snippet}` : ''}
                    </div>
                    {problem ? <div className="ds-error">{problem}</div> : null}
                  </div>
                  <ActionButton
                    variant="icon"
                    aria-label={`移除 ${item.title}`}
                    icon={<StudioIcon name="close" size={14} />}
                    onClick={() => setReferences((prev) => prev.filter((row) => row.ref !== item.ref))}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="ds-hint">添加需求、接口文档或团队约定，生成的场景会更准确。</p>
        )}
        <div>
          <ActionButton
            icon={<StudioIcon name="plus" size={14} />}
            disabled={!commitSha || references.length >= MAX_REFERENCES}
            onClick={() => setPickerOpen(true)}
          >
            添加参考资料
          </ActionButton>
        </div>
        {target.knowledgeFailed ? (
          <p className="ds-warn">
            团队约定和测试封装加载失败，也无法检查目标文件是否已存在。{' '}
            <button type="button" className="ds-text-button" onClick={target.reloadSyncs}>
              重新加载
            </button>
          </p>
        ) : null}
      </div>

      {manualMode ? (
        <div className="ds-field">
          <div className="ds-label">
            <span>手工填写场景</span>
            <button type="button" className="ds-text-button" onClick={() => setManualMode(false)}>
              改用 AI 生成
            </button>
          </div>
          <ManualDesignFields
            value={manual}
            onChange={setManual}
            sources={sources}
            symbols={target.symbols.filter((item) => item.kind !== 'test')}
            loadingSymbols={target.loadingKnowledge}
          />
        </div>
      ) : null}

      <div className="ds-folds">
        <TechDetails
          key={`advanced-${advanced.key}`}
          title="高级设置"
          summary={advancedSummary}
          defaultOpen={advanced.open}
        >
          <AdvancedSettings
            repos={repos}
            target={target}
            manualMode={manualMode}
            onManualModeChange={(next) => {
              setManualMode(next);
              if (next && !manual.goal) {
                setManual((prev) => ({ ...prev, goal: requirementText.slice(0, 120) }));
              }
            }}
          />
        </TechDetails>
        {references.length > 0 ? (
          <TechDetails>
            <MetaList
              dense
              columns={1}
              items={[
                {
                  label: '参考资料编号',
                  value: references.map((item) => item.ref).join('、'),
                  mono: true,
                },
              ]}
            />
          </TechDetails>
        ) : null}
      </div>

      {manualMode ? (
        <p className="ds-hint">手工填写的场景不会发送给 AI 模型，只做规则检查。</p>
      ) : (
        <ModelConsent
          checked={consent}
          onChange={setConsent}
          requirement={requirementText}
          kind={kind}
          references={references}
          root={root}
          path={target.path}
          commitSha={commitSha}
        />
      )}

      {submitError ? (
        <Alert
          type="error"
          showIcon
          closable
          message="提交失败"
          description={submitError}
          onClose={() => setSubmitError(null)}
        />
      ) : null}

      <div className="ds-actions">
        {blockedReason ? (
          <span id={reasonId} className="ds-hint">
            {blockedReason}
            {(target.pathError || target.pathExists) && root && commitSha ? (
              <>
                {' '}
                <button type="button" className="ds-text-button" onClick={openAdvanced}>
                  去修改
                </button>
              </>
            ) : null}
          </span>
        ) : null}
        <button
          type="submit"
          className="btn primary"
          disabled={Boolean(blockedReason) || submitting}
          aria-describedby={blockedReason ? reasonId : undefined}
        >
          <StudioIcon name={manualMode ? 'check' : 'spark'} size={15} />
          {submitting
            ? manualMode
              ? '正在检查…'
              : '正在生成…'
            : manualMode
              ? '保存并检查'
              : '生成测试场景'}
        </button>
      </div>

      <ReferencePicker
        open={pickerOpen}
        kind={kind}
        target={
          repo && root && commitSha
            ? { repoId: repo.id, root: root.root, framework: root.framework, commitSha }
            : null
        }
        notes={target.notes}
        forModel={!manualMode}
        selected={references}
        onChange={setReferences}
        onClose={() => setPickerOpen(false)}
      />
    </form>
  );
}
