import { Alert, Input, InputNumber, Modal, Radio, Select } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../../api/client';
import {
  validateTargetPath,
  type RepositoryView,
  type ScenarioDetail,
} from '../scenarios/scenarioUtils';
import { ActionButton } from '../ui';
import {
  extractScenarioApiError,
  isAbortError,
  validateNativeIntentArgKey,
  validateNativeIntentArgValue,
  type NativeIntent,
  type PlaywrightIntent,
} from './generationUtils';
import {
  ArgumentEditor,
  errorProps,
  Field,
  SelectField,
  VALUE_TYPE_OPTIONS,
  type ArgRow,
} from './view/IntentFields';

type Entry = ApiSchemas['Entry'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

/** 校验不通过的字段，错误显示在该字段下方 */
type FieldKey =
  | 'entry'
  | 'fixture'
  | 'page'
  | 'client'
  | 'method'
  | 'expected'
  | 'dataFixture'
  | 'track'
  | 'regression'
  | 'args';

/** 授权前需要在场景或仓库中解决的问题 */
interface Issue {
  title: string;
  detail: string;
  inspectSid?: string;
}

type SymbolRef = Pick<Entry, 'sid' | 'name' | 'path' | 'signature'>;

const withPath = (items: SymbolRef[]) =>
  items.map((item) => ({ label: `${item.name} · ${item.path}`, value: item.sid }));

const withSignature = (items: SymbolRef[]) =>
  items.map((item) => ({ label: `${item.name}${item.signature}`, value: item.sid }));

export interface NativeIntentModalProps {
  open: boolean;
  scenario: ScenarioDetail;
  activeRoot?: RepositoryView['roots'][number] | null;
  onClose: () => void;
  onConfirmed: (detail: ScenarioDetail) => void;
  onVersionConflictReload: () => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}

export function NativeIntentModal({
  open,
  scenario,
  activeRoot,
  onClose,
  onConfirmed,
  onVersionConflictReload,
  onInspectSymbol,
}: NativeIntentModalProps) {
  const { current, request } = scenario;
  const ev = current.evidence;
  const design = ev.design;
  const isPlaywright = request.framework === 'playwright';
  const requiresTracking = isPlaywright && Boolean(activeRoot && activeRoot.cleanup !== 'read_only');

  const [tests, setTests] = useState<Entry[]>([]);
  const [loadingTests, setLoadingTests] = useState(false);
  const [testsError, setTestsError] = useState<string | null>(null);

  // pytest state
  const [fixtureSid, setFixtureSid] = useState<string>('');
  const [clientSid, setClientSid] = useState<string>('');
  const [methodSid, setMethodSid] = useState<string>('');
  const [regressionSid, setRegressionSid] = useState<string>('');
  const [assertionSid, setAssertionSid] = useState<string>('');
  const [receiver, setReceiver] = useState<'fixture' | 'wrapper'>('fixture');
  const [expectedStatus, setExpectedStatus] = useState<number | null>(null);
  const [args, setArgs] = useState<ArgRow[]>([]);

  // playwright state
  const [pwEntrySid, setPwEntrySid] = useState<string>('');
  const [pwFixtureSid, setPwFixtureSid] = useState<string>('');
  const [pwPageSid, setPwPageSid] = useState<string>('');
  const [pwComponentPairKey, setPwComponentPairKey] = useState<string>('');
  const [pwMethodSid, setPwMethodSid] = useState<string>('');
  const [pwDataFixtureSid, setPwDataFixtureSid] = useState<string>('');
  const [pwTrackSid, setPwTrackSid] = useState<string>('');
  const [pwExpected, setPwExpected] = useState<string>('');
  const [pwExpectedType, setPwExpectedType] = useState<'string' | 'int'>('string');
  const [pwArgs, setPwArgs] = useState<ArgRow[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{ conflict: boolean; message: string } | null>(
    null,
  );
  const [validationError, setValidationError] = useState<{ field: FieldKey; message: string } | null>(
    null,
  );

  const testsAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  const designSymbolIds = useMemo(() => new Set(design?.symbol_ids ?? []), [design?.symbol_ids]);
  const symbolBySid = useMemo(
    () => new Map(ev.symbols.map((s) => [s.sid, s])),
    [ev.symbols],
  );

  // pytest derived options
  const fixtureOptions = useMemo(
    () =>
      ev.symbols.filter((s) => designSymbolIds.has(s.sid) && s.kind === 'fixture'),
    [ev.symbols, designSymbolIds],
  );

  const clientOptions = useMemo(
    () =>
      ev.symbols.filter(
        (s) => designSymbolIds.has(s.sid) && (s.kind === 'client' || s.kind === 'class'),
      ),
    [ev.symbols, designSymbolIds],
  );

  const selectedClient = useMemo(
    () => clientOptions.find((s) => s.sid === clientSid) ?? null,
    [clientOptions, clientSid],
  );

  const methodOptions = useMemo(() => {
    if (!selectedClient) return [];
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        s.kind === 'method' &&
        s.path === selectedClient.path &&
        s.name.startsWith(`${selectedClient.name}.`),
    );
  }, [ev.symbols, designSymbolIds, selectedClient]);

  const assertionOptions = useMemo(
    () =>
      ev.symbols.filter((s) => designSymbolIds.has(s.sid) && s.kind === 'function'),
    [ev.symbols, designSymbolIds],
  );

  // playwright derived options (mirrors backend/app/api/v1/scenarios.py:174-221)
  const pwEntryOptions = useMemo(
    () => ev.symbols.filter((s) => designSymbolIds.has(s.sid) && s.kind === 'custom_test'),
    [ev.symbols, designSymbolIds],
  );
  const selectedPwEntry = useMemo(
    () => pwEntryOptions.find((s) => s.sid === pwEntrySid) ?? null,
    [pwEntryOptions, pwEntrySid],
  );

  const pwFixtureOptions = useMemo(() => {
    if (!selectedPwEntry) return [];
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        s.kind === 'fixture' &&
        selectedPwEntry.dependency_ids.includes(s.sid),
    );
  }, [ev.symbols, designSymbolIds, selectedPwEntry]);
  const selectedPwFixture = useMemo(
    () => pwFixtureOptions.find((s) => s.sid === pwFixtureSid) ?? null,
    [pwFixtureOptions, pwFixtureSid],
  );

  const pwPageOptions = useMemo(() => {
    if (!selectedPwFixture) return [];
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        (s.kind === 'page' || s.kind === 'class') &&
        selectedPwFixture.dependency_ids.includes(s.sid),
    );
  }, [ev.symbols, designSymbolIds, selectedPwFixture]);
  const selectedPwPage = useMemo(
    () => pwPageOptions.find((s) => s.sid === pwPageSid) ?? null,
    [pwPageOptions, pwPageSid],
  );

  // 只有选中的页面对象重名才需要处理，其他页面对象重名不影响授权
  const pwAmbiguousPages = useMemo(() => {
    const sameName = pwPageOptions.filter((p) => p.name === selectedPwPage?.name);
    return sameName.length > 1 ? sameName : [];
  }, [pwPageOptions, selectedPwPage]);

  const pwComponentPairs = useMemo(() => {
    if (!selectedPwPage) return [] as Array<{ key: string; field: typeof ev.symbols[number]; component: typeof ev.symbols[number] }>;
    const pairs: Array<{ key: string; field: typeof ev.symbols[number]; component: typeof ev.symbols[number] }> = [];
    for (const depSid of selectedPwPage.dependency_ids) {
      const field = symbolBySid.get(depSid);
      if (!field || !designSymbolIds.has(field.sid) || field.kind !== 'locator') continue;
      for (const compSid of field.dependency_ids) {
        const comp = symbolBySid.get(compSid);
        if (!comp || !designSymbolIds.has(comp.sid) || (comp.kind !== 'component' && comp.kind !== 'class')) continue;
        pairs.push({ key: `${field.sid}::${comp.sid}`, field, component: comp });
      }
    }
    return pairs;
  }, [selectedPwPage, symbolBySid, designSymbolIds]);

  const selectedPwComponentPair = useMemo(
    () => pwComponentPairs.find((p) => p.key === pwComponentPairKey) ?? null,
    [pwComponentPairs, pwComponentPairKey],
  );

  const pwActionTarget = selectedPwComponentPair?.component ?? selectedPwPage;

  const pwMethodOptions = useMemo(() => {
    if (!pwActionTarget) return [];
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        s.kind === 'method' &&
        pwActionTarget.dependency_ids.includes(s.sid),
    );
  }, [ev.symbols, designSymbolIds, pwActionTarget]);

  const pwDataFixtureOptions = useMemo(() => {
    if (!selectedPwEntry) return [];
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        s.kind === 'fixture' &&
        selectedPwEntry.dependency_ids.includes(s.sid),
    );
  }, [ev.symbols, designSymbolIds, selectedPwEntry]);

  const selectedPwDataFixture = useMemo(
    () => pwDataFixtureOptions.find((s) => s.sid === pwDataFixtureSid) ?? null,
    [pwDataFixtureOptions, pwDataFixtureSid],
  );

  const pwTrackOptions = useMemo(() => {
    if (!selectedPwDataFixture) return [];
    const helperDeps = new Set<string>();
    for (const depSid of selectedPwDataFixture.dependency_ids) {
      const helper = symbolBySid.get(depSid);
      if (!helper) continue;
      for (const mSid of helper.dependency_ids) {
        helperDeps.add(mSid);
      }
    }
    return ev.symbols.filter(
      (s) =>
        designSymbolIds.has(s.sid) &&
        s.kind === 'method' &&
        helperDeps.has(s.sid),
    );
  }, [ev.symbols, designSymbolIds, selectedPwDataFixture, symbolBySid]);

  const regressionOptions = useMemo(() => {
    if (isPlaywright) {
      if (!pwEntrySid || !pwFixtureSid) return [];
      return tests.filter(
        (t) =>
          t.kind === 'test' &&
          !t.needs_review &&
          !t.parameterized &&
          t.dependency_ids.includes(pwEntrySid) &&
          t.dependency_ids.includes(pwFixtureSid),
      );
    }
    if (!fixtureSid) return [];
    return tests.filter(
      (t) =>
        t.kind === 'test' &&
        !t.needs_review &&
        !t.parameterized &&
        t.dependency_ids.includes(fixtureSid),
    );
  }, [tests, isPlaywright, fixtureSid, pwEntrySid, pwFixtureSid]);

  const designExpectedStatus = useMemo(() => {
    if (!design || design.expectations.length !== 1) return null;
    const raw = design.expectations[0]?.expected.trim() ?? '';
    if (!/^[1-5]\d{2}$/.test(raw)) return null;
    return Number(raw);
  }, [design]);

  const designSingleExpected = useMemo(() => {
    if (!design || design.expectations.length !== 1) return null;
    const raw = design.expectations[0]?.expected.trim() ?? '';
    return raw || null;
  }, [design]);

  // 场景创建后不能修改目标文件，路径不可用时只能重新设计
  const targetPathError = useMemo(() => {
    const problem = activeRoot
      ? validateTargetPath(request.target_path, request.framework, activeRoot)
      : null;
    if (problem) return `${problem}请重新设计并更换文件路径。`;
    const existing = [...tests, ...ev.symbols].find((s) => s.path === request.target_path);
    if (existing) {
      return `${request.target_path} 已存在。生成的测试只能写入新文件，请重新设计并更换文件路径。`;
    }
    return null;
  }, [request.target_path, request.framework, activeRoot, tests, ev.symbols]);

  const expectationMismatchWarning = isPlaywright
    ? !design || design.expectations.length !== 1 || !designSingleExpected
      ? '目前只支持一条预期结果（如「7」或「已发布」）。请先点击「编辑设计」调整。'
      : null
    : design && design.expectations.length > 0 && designExpectedStatus === null
      ? '目前只支持一条预期结果，且内容必须是 HTTP 状态码（如 404）。请先点击「编辑设计」调整。'
      : !design || design.expectations.length === 0
        ? '场景还没有预期结果，请先点击「编辑设计」补充。'
        : null;

  const loadTests = useCallback(async () => {
    testsAbortRef.current?.abort();
    const controller = new AbortController();
    testsAbortRef.current = controller;
    setLoadingTests(true);
    setTestsError(null);
    try {
      const { data, error: apiError, response } = await scopedClient.GET('/api/v1/repositories/{rid}/tests', {
        params: {
          path: { rid: scenario.repository_id },
          query: {
            root: request.root,
            commit_sha: request.commit_sha,
            framework: request.framework,
            pr_number: 0,
            limit: 100,
          },
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setTests(data);
      } else {
        setTests([]);
        setTestsError(
          extractScenarioApiError(apiError, '请稍后重试'),
        );
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setTests([]);
      setTestsError('网络异常，请稍后重试');
    } finally {
      if (!controller.signal.aborted) setLoadingTests(false);
    }
  }, [scenario.repository_id, request.root, request.commit_sha, request.framework]);

  useEffect(() => {
    if (!open) {
      testsAbortRef.current?.abort();
      submitAbortRef.current?.abort();
      return;
    }
    setSubmitError(null);
    setValidationError(null);
    setFixtureSid(fixtureOptions[0]?.sid ?? '');
    setClientSid(clientOptions[0]?.sid ?? '');
    setMethodSid('');
    setRegressionSid('');
    setAssertionSid('');
    setReceiver('fixture');
    setExpectedStatus(designExpectedStatus);
    setArgs([]);

    // Playwright defaults
    setPwEntrySid(pwEntryOptions[0]?.sid ?? '');
    setPwFixtureSid('');
    setPwPageSid('');
    setPwComponentPairKey('');
    setPwMethodSid('');
    setPwDataFixtureSid('');
    setPwTrackSid('');
    setPwExpected(designSingleExpected ?? '');
    setPwExpectedType(
      designSingleExpected && /^-?\d+$/.test(designSingleExpected) ? 'int' : 'string',
    );
    setPwArgs([]);
    void loadTests();
  }, [
    open,
    scenario.id,
    current.version,
    designExpectedStatus,
    designSingleExpected,
    fixtureOptions,
    clientOptions,
    pwEntryOptions,
    loadTests,
  ]);

  useEffect(() => {
    if (!open || isPlaywright) return;
    if (methodOptions.length > 0 && !methodOptions.some((m) => m.sid === methodSid)) {
      setMethodSid(methodOptions[0]!.sid);
    } else if (methodOptions.length === 0) {
      setMethodSid('');
    }
  }, [open, isPlaywright, methodOptions, methodSid]);

  useEffect(() => {
    if (!open || !isPlaywright) return;
    if (pwFixtureOptions.length > 0 && !pwFixtureOptions.some((f) => f.sid === pwFixtureSid)) {
      setPwFixtureSid(pwFixtureOptions[0]!.sid);
    } else if (pwFixtureOptions.length === 0) {
      setPwFixtureSid('');
    }
  }, [open, isPlaywright, pwFixtureOptions, pwFixtureSid]);

  useEffect(() => {
    if (!open || !isPlaywright) return;
    if (pwPageOptions.length > 0 && !pwPageOptions.some((p) => p.sid === pwPageSid)) {
      setPwPageSid(pwPageOptions[0]!.sid);
    } else if (pwPageOptions.length === 0) {
      setPwPageSid('');
    }
  }, [open, isPlaywright, pwPageOptions, pwPageSid]);

  useEffect(() => {
    if (!open || !isPlaywright) return;
    if (pwComponentPairKey && !pwComponentPairs.some((p) => p.key === pwComponentPairKey)) {
      setPwComponentPairKey('');
    }
  }, [open, isPlaywright, pwComponentPairs, pwComponentPairKey]);

  useEffect(() => {
    if (!open || !isPlaywright) return;
    if (pwMethodOptions.length > 0 && !pwMethodOptions.some((m) => m.sid === pwMethodSid)) {
      setPwMethodSid(pwMethodOptions[0]!.sid);
    } else if (pwMethodOptions.length === 0) {
      setPwMethodSid('');
    }
  }, [open, isPlaywright, pwMethodOptions, pwMethodSid]);

  useEffect(() => {
    if (!open || !isPlaywright) return;
    if (pwDataFixtureSid && !pwDataFixtureOptions.some((f) => f.sid === pwDataFixtureSid)) {
      setPwDataFixtureSid('');
      setPwTrackSid('');
    } else if (pwTrackOptions.length > 0 && pwDataFixtureSid && !pwTrackOptions.some((m) => m.sid === pwTrackSid)) {
      setPwTrackSid(pwTrackOptions[0]!.sid);
    } else if (!pwDataFixtureSid || pwTrackOptions.length === 0) {
      setPwTrackSid('');
    }
  }, [open, isPlaywright, pwDataFixtureSid, pwDataFixtureOptions, pwTrackOptions, pwTrackSid]);

  useEffect(() => {
    if (!open) return;
    if (regressionOptions.length > 0 && !regressionOptions.some((t) => t.sid === regressionSid)) {
      setRegressionSid(regressionOptions[0]!.sid);
    } else if (regressionOptions.length === 0) {
      setRegressionSid('');
    }
  }, [open, regressionOptions, regressionSid]);

  // 内容有改动后，上次的校验结果不再适用
  useEffect(() => {
    setValidationError(null);
  }, [
    fixtureSid,
    clientSid,
    methodSid,
    regressionSid,
    expectedStatus,
    args,
    pwEntrySid,
    pwFixtureSid,
    pwPageSid,
    pwMethodSid,
    pwDataFixtureSid,
    pwTrackSid,
    pwExpected,
    pwExpectedType,
    pwArgs,
  ]);

  const fail = (field: FieldKey, message: string): null => {
    setValidationError({ field, message });
    return null;
  };
  const errorOf = (field: FieldKey) =>
    validationError?.field === field ? validationError.message : undefined;

  const buildPlaywrightIntent = (): PlaywrightIntent | null => {
    if (!pwEntrySid) return fail('entry', '请选择测试入口');
    if (!pwFixtureSid) return fail('fixture', '请选择页面夹具');
    if (!pwPageSid) return fail('page', '请选择页面对象');
    if (!pwMethodSid) return fail('method', '请选择页面操作');
    const expected = validateNativeIntentArgValue(pwExpected, pwExpectedType);
    if (!expected.valid) return fail('expected', expected.error);
    if (String(expected.value).trim() === '') return fail('expected', '请填写预期结果');
    if (pwDataFixtureSid && !pwTrackSid) {
      return fail('track', '测试数据夹具和数据清理方法需要同时选择');
    }
    if (!pwDataFixtureSid && (pwTrackSid || requiresTracking)) {
      return fail('dataFixture', '这个测试目录会写入数据，请选择测试数据夹具和数据清理方法');
    }
    if (!regressionSid) return fail('regression', '请选择关联的已有 UI 测试');
    const values: Array<string | number> = [];
    for (const [index, row] of pwArgs.entries()) {
      const result = validateNativeIntentArgValue(row.value, row.valueType);
      if (!result.valid) return fail('args', `第 ${index + 1} 个参数：${result.error}`);
      values.push(result.value);
    }
    return {
      framework: 'playwright',
      entry: pwEntrySid,
      fixture: pwFixtureSid,
      page: pwPageSid,
      component: selectedPwComponentPair?.component.sid ?? null,
      field: selectedPwComponentPair?.field.sid ?? null,
      method: pwMethodSid,
      arguments: values,
      expected: expected.value,
      data_fixture: pwDataFixtureSid || null,
      track: pwTrackSid || null,
      regression: regressionSid,
    };
  };

  const buildPytestIntent = (): NativeIntent | null => {
    if (!fixtureSid) return fail('fixture', '请选择测试夹具');
    if (!clientSid) return fail('client', '请选择接口客户端');
    if (!methodSid) return fail('method', '请选择调用方法');
    if (!regressionSid) return fail('regression', '请选择关联的已有测试');
    if (expectedStatus === null || expectedStatus < 100 || expectedStatus > 599) {
      return fail('expected', '请填写 100–599 之间的状态码');
    }
    const values: Record<string, string | number> = {};
    for (const [index, row] of args.entries()) {
      const position = `第 ${index + 1} 个参数`;
      const key = row.key.trim();
      const keyError = validateNativeIntentArgKey(key);
      if (keyError) return fail('args', `${position}：${keyError}`);
      if (Object.hasOwn(values, key)) return fail('args', `${position}：参数名 ${key} 重复`);
      const result = validateNativeIntentArgValue(row.value, row.valueType);
      if (!result.valid) return fail('args', `${position}：${result.error}`);
      values[key] = result.value;
    }
    return {
      fixture: fixtureSid,
      client: clientSid,
      method: methodSid,
      regression: regressionSid,
      assertion: assertionSid || null,
      receiver,
      arguments: values,
      expected_status: expectedStatus,
    };
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitError(null);
    setValidationError(null);
    const nativePayload = isPlaywright ? buildPlaywrightIntent() : buildPytestIntent();
    if (!nativePayload) return;

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    setSubmitting(true);
    try {
      const { data, error: apiError, response } = await scopedClient.POST('/api/v1/scenarios/{id}/review', {
        params: { path: { id: scenario.id } },
        body: {
          version: current.version,
          action: 'confirm',
          native: nativePayload,
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onConfirmed(data);
        onClose();
      } else {
        const isConflict = response.status === 409;
        setSubmitError({
          conflict: isConflict,
          message: extractScenarioApiError(
            apiError,
            isConflict
              ? '场景已被修改，或所选内容与场景不一致，请刷新后重试。'
              : '请检查填写内容后重试。',
          ),
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setSubmitError({ conflict: false, message: '网络异常，请稍后重试。' });
    } finally {
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  const issues: Issue[] = [];
  if (expectationMismatchWarning) {
    issues.push({ title: '这项预期暂不支持自动生成', detail: expectationMismatchWarning });
  }
  if (targetPathError) issues.push({ title: '目标文件路径不可用', detail: targetPathError });
  if (
    !isPlaywright &&
    (fixtureOptions.length === 0 ||
      clientOptions.length === 0 ||
      (selectedClient && methodOptions.length === 0))
  ) {
    issues.push({
      title: '还缺少可复用的测试封装',
      detail: '生成接口测试需要选用 1 个测试夹具、1 个接口客户端和它的 1 个方法。请先点击「编辑设计」补充。',
    });
  }
  if (
    isPlaywright &&
    (pwEntryOptions.length === 0 || pwFixtureOptions.length === 0 || pwPageOptions.length === 0)
  ) {
    issues.push({
      title: '还缺少可复用的测试封装',
      detail:
        '生成 UI 测试需要选用互相关联的测试入口、页面夹具和页面对象。请先点击「编辑设计」补充，或在仓库中补充封装。',
    });
  }
  if (isPlaywright && pwAmbiguousPages.length > 0) {
    const hasOthers = pwPageOptions.length > pwAmbiguousPages.length;
    issues.push({
      title: `有多个同名的页面对象（${pwAmbiguousPages[0].name}）`,
      detail: `它们位于 ${pwAmbiguousPages.map((item) => item.path).join('、')}，无法确定使用哪一个。请先在仓库中改名并重新同步${hasOthers ? '，或改选其他页面对象' : ''}。`,
    });
  }
  if (isPlaywright && pwActionTarget && pwMethodOptions.length === 0) {
    issues.push({
      title: `「${pwActionTarget.name}」没有可用的页面操作`,
      detail: `场景没有选用 ${pwActionTarget.path} 中的方法。请点击「编辑设计」补充，或在仓库中为它增加公开方法。`,
      inspectSid: pwActionTarget.sid,
    });
  }

  const noRegression = !loadingTests && !testsError && regressionOptions.length === 0;

  const isOkDisabled = isPlaywright
    ? submitting ||
      Boolean(expectationMismatchWarning) ||
      Boolean(targetPathError) ||
      pwEntryOptions.length === 0 ||
      pwFixtureOptions.length === 0 ||
      pwPageOptions.length === 0 ||
      pwMethodOptions.length === 0 ||
      pwAmbiguousPages.length > 0 ||
      (requiresTracking && (!pwDataFixtureSid || !pwTrackSid)) ||
      regressionOptions.length === 0
    : submitting ||
      Boolean(expectationMismatchWarning) ||
      Boolean(targetPathError) ||
      fixtureOptions.length === 0 ||
      clientOptions.length === 0 ||
      methodOptions.length === 0 ||
      regressionOptions.length === 0;

  return (
    <Modal
      title={
        `确认并授权生成${isPlaywright ? ' UI 自动化测试' : '接口测试'} · 场景 #${scenario.id}`
      }
      open={open}
      onCancel={onClose}
      width={720}
      okText="确认并授权"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: isOkDisabled }}
      onOk={() => void handleSubmit()}
    >
      {/* 弹窗在应用根节点之外渲染，需要自带 .cx-app 才能使用站内按钮样式 */}
      <div className="cx-app ds-portal">
        <p className="ds-hint">
          仓库 CI 会按下面的选择新增测试文件 <code className="font-mono">{request.target_path}</code>
          {isPlaywright ? '，复用已有的页面对象和测试夹具' : ''}，不修改已有文件。
        </p>

        {issues.length > 0 ? (
          <section className="ds-issues" aria-label="授权前需要处理">
            <h3 className="ds-heading" style={{ fontSize: 15 }}>
              授权前需要处理（{issues.length}）
            </h3>
            {issues.map(({ title, detail, inspectSid }) => (
              <div key={title} className="ds-between">
                <div className="ds-list-main">
                  <div className="ds-issue-title">{title}</div>
                  <div className="ds-list-sub">{detail}</div>
                </div>
                {inspectSid && onInspectSymbol ? (
                  <ActionButton
                    size="small"
                    onClick={() => onInspectSymbol(scenario.repository_id, inspectSid)}
                  >
                    查看页面对象
                  </ActionButton>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}

        {testsError ? (
          <Alert
            type="error"
            showIcon
            message="加载已有测试失败"
            description={testsError}
            action={
              <ActionButton size="small" onClick={() => void loadTests()}>
                重试
              </ActionButton>
            }
          />
        ) : null}

        {submitError ? (
          <Alert
            type="error"
            showIcon
            message={submitError.conflict ? '场景状态已变化' : '授权失败'}
            description={submitError.message}
            action={
              submitError.conflict ? (
                <ActionButton
                  size="small"
                  onClick={() => {
                    onVersionConflictReload();
                    onClose();
                  }}
                >
                  刷新最新状态
                </ActionButton>
              ) : undefined
            }
          />
        ) : null}

        {isPlaywright ? (
          <>
            <div className="gv-form-grid">
              <SelectField
                id="pw-entry"
                label="测试入口（必填）"
                value={pwEntrySid}
                placeholder="选择测试入口"
                options={withPath(pwEntryOptions)}
                error={errorOf('entry')}
                onChange={setPwEntrySid}
              />
              <SelectField
                id="pw-fixture"
                label="页面夹具（必填）"
                value={pwFixtureSid}
                disabled={!selectedPwEntry}
                placeholder={selectedPwEntry ? '选择该入口使用的夹具' : '请先选择测试入口'}
                options={withPath(pwFixtureOptions)}
                error={errorOf('fixture')}
                onChange={setPwFixtureSid}
              />
              <SelectField
                id="pw-page"
                label="页面对象（必填）"
                value={pwPageSid}
                disabled={!selectedPwFixture}
                placeholder={selectedPwFixture ? '选择该夹具提供的页面对象' : '请先选择页面夹具'}
                options={withPath(pwPageOptions)}
                error={errorOf('page')}
                onChange={setPwPageSid}
              />
              <SelectField
                id="pw-component"
                label="页面组件（可选）"
                allowClear
                value={pwComponentPairKey}
                disabled={!selectedPwPage}
                placeholder="不选则直接使用页面对象的方法"
                options={pwComponentPairs.map((pair) => ({
                  label: `${pair.field.name} → ${pair.component.name} (${pair.component.path})`,
                  value: pair.key,
                }))}
                onChange={setPwComponentPairKey}
              />
              <SelectField
                id="pw-method"
                label="页面操作（必填）"
                value={pwMethodSid}
                disabled={!pwActionTarget}
                placeholder={
                  !pwActionTarget
                    ? '请先选择页面对象'
                    : pwMethodOptions.length === 0
                      ? '没有可用的页面操作'
                      : '选择页面对象或组件的方法'
                }
                options={withSignature(pwMethodOptions)}
                error={errorOf('method')}
                onChange={setPwMethodSid}
              />
              <Field id="pw-expected" label="预期结果（必填）" error={errorOf('expected')}>
                <div style={{ display: 'grid', gridTemplateColumns: '88px minmax(0, 1fr)', gap: 6 }}>
                  <Select
                    value={pwExpectedType}
                    onChange={setPwExpectedType}
                    options={VALUE_TYPE_OPTIONS}
                    aria-label="预期结果类型"
                  />
                  <Input
                    {...errorProps('pw-expected', errorOf('expected'))}
                    id="pw-expected"
                    value={pwExpected}
                    onChange={(event) => setPwExpected(event.target.value)}
                    placeholder="例如 7 或 已发布"
                  />
                </div>
              </Field>
              <SelectField
                id="pw-data-fixture"
                label={`测试数据夹具${requiresTracking ? '（必填）' : '（可选）'}`}
                allowClear={!requiresTracking}
                value={pwDataFixtureSid}
                disabled={!selectedPwEntry}
                placeholder="选择创建并清理数据的夹具"
                options={withPath(pwDataFixtureOptions)}
                error={errorOf('dataFixture')}
                onChange={setPwDataFixtureSid}
              />
              <SelectField
                id="pw-track"
                label={`数据清理方法${requiresTracking ? '（必填）' : '（可选）'}`}
                allowClear={!requiresTracking}
                value={pwTrackSid}
                disabled={!selectedPwDataFixture}
                placeholder={
                  !selectedPwDataFixture
                    ? '请先选择测试数据夹具'
                    : pwTrackOptions.length === 0
                      ? '没有找到关联的清理方法'
                      : '选择记录并清理数据的方法'
                }
                options={withSignature(pwTrackOptions)}
                error={errorOf('track')}
                onChange={setPwTrackSid}
              />
            </div>
            <SelectField
              id="pw-regression"
              label="关联的已有 UI 测试（必填，需使用所选入口和夹具）"
              value={regressionSid}
              loading={loadingTests}
              disabled={!pwEntrySid || !pwFixtureSid || loadingTests}
              placeholder={
                !pwEntrySid || !pwFixtureSid
                  ? '请先选择测试入口和页面夹具'
                  : loadingTests
                    ? '正在加载已有测试...'
                    : regressionOptions.length === 0
                      ? '没有找到符合条件的测试'
                      : '选择用于回归验证的已有测试'
              }
              options={withPath(regressionOptions)}
              error={errorOf('regression')}
              onChange={setRegressionSid}
            />
            {pwEntrySid && pwFixtureSid && noRegression ? (
              <p className="ds-warn">没有使用所选入口和夹具、且可以单独运行的已有测试，暂时不能授权。</p>
            ) : null}
            <ArgumentEditor
              label="操作参数"
              named={false}
              rows={pwArgs}
              error={errorOf('args')}
              onChange={setPwArgs}
            />
          </>
        ) : (
          <>
            <div className="gv-form-grid">
              <SelectField
                id="native-fixture"
                label="测试夹具（必填）"
                value={fixtureSid}
                placeholder="选择场景中选用的夹具"
                options={withPath(fixtureOptions)}
                error={errorOf('fixture')}
                onChange={setFixtureSid}
              />
              <SelectField
                id="native-client"
                label="接口客户端（必填）"
                value={clientSid}
                placeholder="选择接口客户端"
                options={withPath(clientOptions)}
                error={errorOf('client')}
                onChange={setClientSid}
              />
              <SelectField
                id="native-method"
                label="调用方法（必填）"
                value={methodSid}
                disabled={!selectedClient}
                placeholder={selectedClient ? '选择该客户端的方法' : '请先选择接口客户端'}
                options={withSignature(methodOptions)}
                error={errorOf('method')}
                onChange={setMethodSid}
              />
              <SelectField
                id="native-assertion"
                label="结果检查方法（可选）"
                allowClear
                value={assertionSid}
                placeholder="不选则只检查状态码"
                options={withSignature(assertionOptions)}
                onChange={setAssertionSid}
              />
              <Field id="native-status" label="预期 HTTP 状态码（必填）" error={errorOf('expected')}>
                <InputNumber
                  {...errorProps('native-status', errorOf('expected'))}
                  id="native-status"
                  min={100}
                  max={599}
                  style={{ width: '100%' }}
                  value={expectedStatus}
                  onChange={(value) => setExpectedStatus(typeof value === 'number' ? value : null)}
                  placeholder="例如 404"
                />
              </Field>
              <div className="ds-field">
                <span className="ds-label" id="native-receiver">
                  调用方式
                </span>
                <Radio.Group
                  aria-labelledby="native-receiver"
                  value={receiver}
                  onChange={(event) => setReceiver(event.target.value as 'fixture' | 'wrapper')}
                >
                  <Radio value="fixture">直接使用测试夹具</Radio>
                  <Radio value="wrapper">用客户端包装测试夹具</Radio>
                </Radio.Group>
              </div>
            </div>
            <SelectField
              id="native-regression"
              label="关联的已有测试（必填，需使用所选夹具）"
              value={regressionSid}
              loading={loadingTests}
              disabled={!fixtureSid || loadingTests}
              placeholder={
                !fixtureSid
                  ? '请先选择测试夹具'
                  : loadingTests
                    ? '正在加载已有测试...'
                    : regressionOptions.length === 0
                      ? '没有找到符合条件的测试'
                      : '选择用于回归验证的已有测试'
              }
              options={withPath(regressionOptions)}
              error={errorOf('regression')}
              onChange={setRegressionSid}
            />
            {fixtureSid && noRegression ? (
              <p className="ds-warn">没有使用所选夹具、且可以单独运行的已有测试，暂时不能授权。</p>
            ) : null}
            <ArgumentEditor
              label="调用参数"
              named
              rows={args}
              error={errorOf('args')}
              onChange={setArgs}
            />
          </>
        )}
      </div>
    </Modal>
  );
}
