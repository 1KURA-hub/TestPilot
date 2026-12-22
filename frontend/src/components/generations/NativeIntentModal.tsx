import { Alert, Input, InputNumber, Modal, Radio, Select } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../../api/client';
import { StudioIcon } from '../StudioIcon';
import type { ScenarioDetail } from '../scenarios/scenarioUtils';
import {
  extractScenarioApiError,
  isAbortError,
  validateNativeIntentArgKey,
  validateNativeIntentArgValue,
  type NativeIntent,
  type PlaywrightIntent,
} from './generationUtils';
import { validateTargetPath, type RepositoryView } from '../scenarios/scenarioUtils';

type Entry = ApiSchemas['Entry'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

interface ArgRow {
  id: number;
  key: string;
  valueType: 'string' | 'int';
  value: string;
}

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
  const [validationError, setValidationError] = useState<string | null>(null);

  const nextArgIdRef = useRef(1);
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

  const pwAmbiguousPages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of pwPageOptions) {
      counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    }
    return pwPageOptions.filter((p) => (counts.get(p.name) ?? 0) > 1);
  }, [pwPageOptions]);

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

  const handleAddArg = () => {
    if (isPlaywright) {
      if (pwArgs.length >= 12) return;
      const id = nextArgIdRef.current++;
      setPwArgs((prev) => [...prev, { id, key: '', valueType: 'string', value: '' }]);
      return;
    }
    if (args.length >= 12) return;
    const id = nextArgIdRef.current++;
    setArgs((prev) => [...prev, { id, key: '', valueType: 'string', value: '' }]);
  };

  const handleRemoveArg = (id: number) => {
    if (isPlaywright) {
      setPwArgs((prev) => prev.filter((item) => item.id !== id));
      return;
    }
    setArgs((prev) => prev.filter((item) => item.id !== id));
  };

  const handleUpdateArg = (id: number, patch: Partial<Omit<ArgRow, 'id'>>) => {
    if (isPlaywright) {
      setPwArgs((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      return;
    }
    setArgs((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitError(null);
    setValidationError(null);

    let nativePayload: NativeIntent | PlaywrightIntent;

    if (isPlaywright) {
      if (targetPathError) {
        setValidationError(targetPathError);
        return;
      }
      if (!pwEntrySid) {
        setValidationError('请选择测试入口');
        return;
      }
      if (!pwFixtureSid) {
        setValidationError('请选择页面夹具');
        return;
      }
      if (!pwPageSid) {
        setValidationError('请选择页面对象');
        return;
      }
      if (pwAmbiguousPages.some((p) => p.sid === pwPageSid)) {
        setValidationError('有多个同名的页面对象，请先在仓库中改名');
        return;
      }
      if (!pwMethodSid) {
        setValidationError('请选择页面操作');
        return;
      }
      if (Boolean(pwDataFixtureSid) !== Boolean(pwTrackSid)) {
        setValidationError('测试数据夹具和数据清理方法需要同时选择');
        return;
      }
      if (requiresTracking && (!pwDataFixtureSid || !pwTrackSid)) {
        setValidationError(
          '这个测试目录会写入数据，必须选择测试数据夹具和数据清理方法',
        );
        return;
      }
      if (!regressionSid) {
        setValidationError('请选择关联的已有 UI 测试');
        return;
      }
      const expResult = validateNativeIntentArgValue(pwExpected, pwExpectedType);
      if (!expResult.valid || String(expResult.value).trim() === '') {
        setValidationError(expResult.valid ? '预期结果不能为空' : `预期结果：${expResult.error}`);
        return;
      }
      const parsedPosArgs: Array<string | number> = [];
      for (let i = 0; i < pwArgs.length; i += 1) {
        const row = pwArgs[i]!;
        const valResult = validateNativeIntentArgValue(row.value, row.valueType);
        if (!valResult.valid) {
          setValidationError(`第 ${i + 1} 个参数：${valResult.error}`);
          return;
        }
        parsedPosArgs.push(valResult.value);
      }
      nativePayload = {
        framework: 'playwright',
        entry: pwEntrySid,
        fixture: pwFixtureSid,
        page: pwPageSid,
        component: selectedPwComponentPair?.component.sid ?? null,
        field: selectedPwComponentPair?.field.sid ?? null,
        method: pwMethodSid,
        arguments: parsedPosArgs,
        expected: expResult.value,
        data_fixture: pwDataFixtureSid || null,
        track: pwTrackSid || null,
        regression: regressionSid,
      };
    } else {
      if (!fixtureSid) {
        setValidationError('请选择测试夹具');
        return;
      }
      if (!clientSid) {
        setValidationError('请选择接口客户端');
        return;
      }
      if (!methodSid) {
        setValidationError('请选择调用方法');
        return;
      }
      if (!regressionSid) {
        setValidationError('请选择关联的已有测试');
        return;
      }
      if (expectedStatus === null || expectedStatus < 100 || expectedStatus > 599) {
        setValidationError('请填写有效的 HTTP 预期状态码（100–599）');
        return;
      }

      const parsedArgs: Record<string, string | number> = {};
      const seenKeys = new Set<string>();
      for (let i = 0; i < args.length; i += 1) {
        const row = args[i]!;
        const keyErr = validateNativeIntentArgKey(row.key);
        if (keyErr) {
          setValidationError(`第 ${i + 1} 个参数：${keyErr}`);
          return;
        }
        const trimmedKey = row.key.trim();
        if (seenKeys.has(trimmedKey)) {
          setValidationError(`参数名 "${trimmedKey}" 重复`);
          return;
        }
        seenKeys.add(trimmedKey);
        const valResult = validateNativeIntentArgValue(row.value, row.valueType);
        if (!valResult.valid) {
          setValidationError(`参数 "${trimmedKey}"：${valResult.error}`);
          return;
        }
        parsedArgs[trimmedKey] = valResult.value;
      }

      nativePayload = {
        fixture: fixtureSid,
        client: clientSid,
        method: methodSid,
        regression: regressionSid,
        assertion: assertionSid || null,
        receiver,
        arguments: parsedArgs,
        expected_status: expectedStatus,
      };
    }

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

  const pwMissingActionGap =
    isPlaywright && pwActionTarget && pwMethodOptions.length === 0;

  const isOkDisabled = isPlaywright
    ? submitting ||
      Boolean(expectationMismatchWarning) ||
      Boolean(targetPathError) ||
      pwEntryOptions.length === 0 ||
      pwFixtureOptions.length === 0 ||
      pwPageOptions.length === 0 ||
      pwMethodOptions.length === 0 ||
      pwAmbiguousPages.some((p) => p.sid === pwPageSid) ||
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
      <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
        <div className="stack gap12">
          <div className="hint">
            {isPlaywright ? (
              <>
                仓库 CI 会按下面的选择新增测试文件{' '}
                <code className="font-mono">{request.target_path}</code>
                ，复用已有的页面对象和测试夹具，不修改已有文件。
              </>
            ) : (
              <>
                仓库 CI 会按下面的选择新增测试文件{' '}
                <code className="font-mono">{request.target_path}</code>
                ，不修改已有文件。平台不接收源码，也不执行测试。
              </>
            )}
          </div>

          {expectationMismatchWarning ? (
            <Alert type="warning" showIcon message="这项预期暂不支持自动生成" description={expectationMismatchWarning} />
          ) : null}

          {targetPathError ? (
            <Alert type="error" showIcon message="目标文件路径不可用" description={targetPathError} />
          ) : null}

          {!isPlaywright &&
          (fixtureOptions.length === 0 ||
            clientOptions.length === 0 ||
            (selectedClient && methodOptions.length === 0)) ? (
            <Alert
              type="warning"
              showIcon
              message="还缺少可复用的测试封装"
              description="生成接口测试需要选用 1 个测试夹具、1 个接口客户端和它的 1 个方法。请先点击「编辑设计」补充。"
            />
          ) : null}

          {isPlaywright && (pwEntryOptions.length === 0 || pwFixtureOptions.length === 0 || pwPageOptions.length === 0) ? (
            <Alert
              type="warning"
              showIcon
              message="还缺少可复用的测试封装"
              description="生成 UI 测试需要选用互相关联的测试入口、页面夹具和页面对象。请先点击「编辑设计」补充，或在仓库中补充封装。"
            />
          ) : null}

          {isPlaywright && pwAmbiguousPages.length > 0 ? (
            <Alert
              type="error"
              showIcon
              message={`有多个同名的页面对象（${pwAmbiguousPages.map((p) => p.name).join('、')}）`}
              description={`它们位于 ${pwAmbiguousPages.map((p) => p.path).join('、')}，无法确定使用哪一个。请先在仓库中改名并重新同步。`}
            />
          ) : null}

          {pwMissingActionGap && pwActionTarget ? (
            <Alert
              type="warning"
              showIcon
              message={`「${pwActionTarget.name}」没有可用的页面操作`}
              description={`场景没有选用 ${pwActionTarget.path} 中的方法。请点击「编辑设计」补充，或在仓库中为它增加公开方法。`}
              action={
                onInspectSymbol ? (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => onInspectSymbol(scenario.repository_id, pwActionTarget.sid)}
                  >
                    查看页面对象
                  </button>
                ) : undefined
              }
            />
          ) : null}

          {testsError ? (
            <Alert
              type="error"
              showIcon
              message="加载已有测试失败"
              description={testsError}
              action={
                <button type="button" className="btn sm" onClick={() => void loadTests()}>
                  重试
                </button>
              }
            />
          ) : null}

          {validationError ? (
            <Alert type="error" showIcon message="请检查填写内容" description={validationError} />
          ) : null}

          {submitError ? (
            <Alert
              type="error"
              showIcon
              message={submitError.conflict ? '场景状态已变化' : '授权失败'}
              description={submitError.message}
              action={
                submitError.conflict ? (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      onVersionConflictReload();
                      onClose();
                    }}
                  >
                    刷新最新状态
                  </button>
                ) : undefined
              }
            />
          ) : null}

          {isPlaywright ? (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 12,
                }}
              >
                <div className="stack gap4">
                  <label htmlFor="pw-entry" className="tiny bold muted">
                    测试入口（必填）
                  </label>
                  <Select
                    id="pw-entry"
                    value={pwEntrySid || undefined}
                    placeholder="选择测试入口"
                    onChange={(val) => setPwEntrySid(val)}
                    options={pwEntryOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-fixture" className="tiny bold muted">
                    页面夹具（必填）
                  </label>
                  <Select
                    id="pw-fixture"
                    value={pwFixtureSid || undefined}
                    disabled={!selectedPwEntry}
                    placeholder={selectedPwEntry ? '选择该入口使用的夹具' : '请先选择测试入口'}
                    onChange={(val) => setPwFixtureSid(val)}
                    options={pwFixtureOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-page" className="tiny bold muted">
                    页面对象（必填）
                  </label>
                  <Select
                    id="pw-page"
                    value={pwPageSid || undefined}
                    disabled={!selectedPwFixture}
                    placeholder={selectedPwFixture ? '选择该夹具提供的页面对象' : '请先选择页面夹具'}
                    onChange={(val) => setPwPageSid(val)}
                    options={pwPageOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-component" className="tiny bold muted">
                    页面组件（可选）
                  </label>
                  <Select
                    id="pw-component"
                    allowClear
                    value={pwComponentPairKey || undefined}
                    disabled={!selectedPwPage}
                    placeholder="不选则直接使用页面对象的方法"
                    onChange={(val) => setPwComponentPairKey(val ?? '')}
                    options={pwComponentPairs.map((pair) => ({
                      label: `${pair.field.name} → ${pair.component.name} (${pair.component.path})`,
                      value: pair.key,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-method" className="tiny bold muted">
                    页面操作（必填）
                  </label>
                  <Select
                    id="pw-method"
                    value={pwMethodSid || undefined}
                    disabled={!pwActionTarget}
                    placeholder={
                      !pwActionTarget
                        ? '请先选择页面对象'
                        : pwMethodOptions.length === 0
                          ? '没有可用的页面操作'
                          : '选择页面对象或组件的方法'
                    }
                    onChange={(val) => setPwMethodSid(val)}
                    options={pwMethodOptions.map((s) => ({
                      label: `${s.name}${s.signature}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-expected" className="tiny bold muted">
                    预期结果（必填）
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '88px minmax(0, 1fr)', gap: 6 }}>
                    <Select
                      value={pwExpectedType}
                      onChange={(val) => setPwExpectedType(val)}
                      options={[
                        { label: '文本', value: 'string' },
                        { label: '整数', value: 'int' },
                      ]}
                      aria-label="预期结果类型"
                    />
                    <Input
                      id="pw-expected"
                      value={pwExpected}
                      onChange={(e) => setPwExpected(e.target.value)}
                      placeholder="例如 7 或 已发布"
                    />
                  </div>
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-data-fixture" className="tiny bold muted">
                    测试数据夹具{requiresTracking ? '（必填）' : '（可选）'}
                  </label>
                  <Select
                    id="pw-data-fixture"
                    allowClear={!requiresTracking}
                    value={pwDataFixtureSid || undefined}
                    disabled={!selectedPwEntry}
                    placeholder="选择创建并清理数据的夹具"
                    onChange={(val) => setPwDataFixtureSid(val ?? '')}
                    options={pwDataFixtureOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="pw-track" className="tiny bold muted">
                    数据清理方法{requiresTracking ? '（必填）' : '（可选）'}
                  </label>
                  <Select
                    id="pw-track"
                    allowClear={!requiresTracking}
                    value={pwTrackSid || undefined}
                    disabled={!selectedPwDataFixture}
                    placeholder={
                      !selectedPwDataFixture
                        ? '请先选择测试数据夹具'
                        : pwTrackOptions.length === 0
                          ? '没有找到关联的清理方法'
                          : '选择记录并清理数据的方法'
                    }
                    onChange={(val) => setPwTrackSid(val ?? '')}
                    options={pwTrackOptions.map((s) => ({
                      label: `${s.name}${s.signature}`,
                      value: s.sid,
                    }))}
                  />
                </div>
              </div>

              <div className="stack gap4">
                <label htmlFor="pw-regression" className="tiny bold muted">
                  关联的已有 UI 测试（必填，需使用所选入口和夹具）
                </label>
                <Select
                  id="pw-regression"
                  loading={loadingTests}
                  value={regressionSid || undefined}
                  placeholder={
                    !pwEntrySid || !pwFixtureSid
                      ? '请先选择测试入口和页面夹具'
                      : loadingTests
                        ? '正在加载已有测试...'
                        : regressionOptions.length === 0
                          ? '没有找到符合条件的测试'
                          : '选择用于回归验证的已有测试'
                  }
                  disabled={!pwEntrySid || !pwFixtureSid || loadingTests}
                  onChange={(val) => setRegressionSid(val)}
                  options={regressionOptions.map((t) => ({
                    label: `${t.name} · ${t.path}`,
                    value: t.sid,
                  }))}
                />
              </div>

              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: 12,
                  background: 'var(--bg-inset)',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div className="between">
                  <span className="tiny bold muted">
                    操作参数（最多 12 个，只能是文本或整数）
                  </span>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={pwArgs.length >= 12}
                    onClick={handleAddArg}
                  >
                    <StudioIcon name="plus" size={13} />
                    添加参数
                  </button>
                </div>
                {pwArgs.length === 0 ? (
                  <div className="tiny muted">没有参数。</div>
                ) : (
                  <div className="stack gap6">
                    {pwArgs.map((row, idx) => (
                      <div
                        key={row.id}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '28px 76px minmax(0, 1fr) auto',
                          gap: 8,
                          alignItems: 'center',
                        }}
                      >
                        <span className="tiny muted font-mono">#{idx + 1}</span>
                        <Select
                          size="small"
                          value={row.valueType}
                          onChange={(val) => handleUpdateArg(row.id, { valueType: val })}
                          options={[
                            { label: '文本', value: 'string' },
                            { label: '整数', value: 'int' },
                          ]}
                          aria-label={`参数 ${idx + 1} 类型`}
                        />
                        <Input
                          size="small"
                          placeholder={row.valueType === 'int' ? '例如 7' : '例如 draft'}
                          value={row.value}
                          onChange={(e) => handleUpdateArg(row.id, { value: e.target.value })}
                          aria-label={`参数 ${idx + 1} 值`}
                        />
                        <button
                          type="button"
                          className="icon"
                          style={{ width: 26, height: 26 }}
                          aria-label="删除参数"
                          onClick={() => handleRemoveArg(row.id)}
                        >
                          <StudioIcon name="trash" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 12,
                }}
              >
                <div className="stack gap4">
                  <label htmlFor="native-fixture" className="tiny bold muted">
                    测试夹具（必填）
                  </label>
                  <Select
                    id="native-fixture"
                    value={fixtureSid || undefined}
                    placeholder="选择场景中选用的夹具"
                    onChange={(val) => setFixtureSid(val)}
                    options={fixtureOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="native-client" className="tiny bold muted">
                    接口客户端（必填）
                  </label>
                  <Select
                    id="native-client"
                    value={clientSid || undefined}
                    placeholder="选择接口客户端"
                    onChange={(val) => setClientSid(val)}
                    options={clientOptions.map((s) => ({
                      label: `${s.name} · ${s.path}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="native-method" className="tiny bold muted">
                    调用方法（必填）
                  </label>
                  <Select
                    id="native-method"
                    value={methodSid || undefined}
                    placeholder={selectedClient ? '选择该客户端的方法' : '请先选择接口客户端'}
                    disabled={!selectedClient}
                    onChange={(val) => setMethodSid(val)}
                    options={methodOptions.map((s) => ({
                      label: `${s.name}${s.signature}`,
                      value: s.sid,
                    }))}
                  />
                </div>

                <div className="stack gap4">
                  <label htmlFor="native-assertion" className="tiny bold muted">
                    结果检查方法（可选）
                  </label>
                  <Select
                    id="native-assertion"
                    allowClear
                    value={assertionSid || undefined}
                    placeholder="不选则只检查状态码"
                    onChange={(val) => setAssertionSid(val ?? '')}
                    options={assertionOptions.map((s) => ({
                      label: `${s.name}${s.signature}`,
                      value: s.sid,
                    }))}
                  />
                </div>
              </div>

              <div className="stack gap4">
                <label htmlFor="native-regression" className="tiny bold muted">
                  关联的已有测试（必填，需使用所选夹具）
                </label>
                <Select
                  id="native-regression"
                  loading={loadingTests}
                  value={regressionSid || undefined}
                  placeholder={
                    !fixtureSid
                      ? '请先选择测试夹具'
                      : loadingTests
                        ? '正在加载已有测试...'
                        : regressionOptions.length === 0
                          ? '没有找到符合条件的测试'
                          : '选择用于回归验证的已有测试'
                  }
                  disabled={!fixtureSid || loadingTests}
                  onChange={(val) => setRegressionSid(val)}
                  options={regressionOptions.map((t) => ({
                    label: `${t.name} · ${t.path}`,
                    value: t.sid,
                  }))}
                />
                {fixtureSid && !loadingTests && !testsError && regressionOptions.length === 0 ? (
                  <div className="tiny warn">
                    没有使用所选夹具、且可以单独运行的已有测试，暂时不能授权。
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 160px',
                  gap: 12,
                  alignItems: 'start',
                }}
              >
                <div className="stack gap4">
                  <span className="tiny bold muted">调用方式</span>
                  <Radio.Group
                    value={receiver}
                    onChange={(e) => setReceiver(e.target.value as 'fixture' | 'wrapper')}
                  >
                    <Radio value="fixture">直接使用测试夹具</Radio>
                    <Radio value="wrapper">用客户端包装测试夹具</Radio>
                  </Radio.Group>
                </div>

                <div className="stack gap4">
                  <label htmlFor="native-status" className="tiny bold muted">
                    预期 HTTP 状态码
                  </label>
                  <InputNumber
                    id="native-status"
                    min={100}
                    max={599}
                    style={{ width: '100%' }}
                    value={expectedStatus}
                    onChange={(v) => setExpectedStatus(typeof v === 'number' ? v : null)}
                    placeholder="例如 404"
                  />
                </div>
              </div>

              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: 12,
                  background: 'var(--bg-inset)',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div className="between">
                  <span className="tiny bold muted">
                    调用参数（最多 12 个，只能是文本或整数）
                  </span>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={args.length >= 12}
                    onClick={handleAddArg}
                  >
                    <StudioIcon name="plus" size={13} />
                    添加参数
                  </button>
                </div>
                {args.length === 0 ? (
                  <div className="tiny muted">没有参数。</div>
                ) : (
                  <div className="stack gap6">
                    {args.map((row) => (
                      <div
                        key={row.id}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'minmax(0, 1fr) 76px minmax(0, 1.2fr) auto',
                          gap: 8,
                          alignItems: 'center',
                        }}
                      >
                        <Input
                          size="small"
                          placeholder="参数名，如 material"
                          value={row.key}
                          onChange={(e) => handleUpdateArg(row.id, { key: e.target.value })}
                          aria-label="参数名"
                        />
                        <Select
                          size="small"
                          value={row.valueType}
                          onChange={(val) => handleUpdateArg(row.id, { valueType: val })}
                          options={[
                            { label: '文本', value: 'string' },
                            { label: '整数', value: 'int' },
                          ]}
                          aria-label="参数类型"
                        />
                        <Input
                          size="small"
                          placeholder={row.valueType === 'int' ? '例如 42' : '例如 silver'}
                          value={row.value}
                          onChange={(e) => handleUpdateArg(row.id, { value: e.target.value })}
                          aria-label="参数值"
                        />
                        <button
                          type="button"
                          className="icon"
                          style={{ width: 26, height: 26 }}
                          aria-label="删除参数"
                          onClick={() => handleRemoveArg(row.id)}
                        >
                          <StudioIcon name="trash" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
