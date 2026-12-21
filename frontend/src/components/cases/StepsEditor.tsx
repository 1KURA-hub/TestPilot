import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  FormatPainterOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  Button,
  Col,
  Divider,
  Input,
  InputNumber,
  Row,
  Segmented,
  Select,
  Space,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import { validateCaseSteps } from './caseConstants';

type Case = ApiSchemas['Case'];
type CaseType = Case['case_type'];
type HttpStep = ApiSchemas['HttpStep'];
type HttpMethod = HttpStep['request']['method'];
type HttpAssert = HttpStep['assert'][number];
type HttpExtract = NonNullable<HttpStep['extract']>[number];
type Locator = ApiSchemas['Locator'];
type UiStep = Extract<Case['steps'][number], { kind: 'goto' | 'fill' | 'click' | 'expect_text' | 'expect_visible' }>;

export interface StepsEditorProps {
  caseType: CaseType;
  value: Case['steps'];
  onChange: (nextSteps: Case['steps']) => void;
  onModeErrorChange?: (error: string | null) => void;
}

type EditorMode = 'form' | 'json';

const HTTP_METHOD_OPTIONS: Array<{ value: HttpMethod; label: string }> = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
].map((method) => ({ value: method as HttpMethod, label: method }));

const LOCATOR_STRATEGY_OPTIONS: Array<{ value: Locator['strategy']; label: string }> = [
  { value: 'css', label: 'css' },
  { value: 'testid', label: 'testid' },
  { value: 'role', label: 'role' },
  { value: 'text', label: 'text' },
];

const UI_KIND_OPTIONS: Array<{ value: UiStep['kind']; label: string }> = [
  { value: 'goto', label: 'goto (跳转)' },
  { value: 'fill', label: 'fill (输入)' },
  { value: 'click', label: 'click (点击)' },
  { value: 'expect_text', label: 'expect_text (文本断言)' },
  { value: 'expect_visible', label: 'expect_visible (可见断言)' },
];

const ASSERT_TYPE_OPTIONS: Array<{ value: HttpAssert['type']; label: string }> = [
  { value: 'status', label: 'status' },
  { value: 'jsonpath', label: 'jsonpath' },
  { value: 'schema', label: 'schema' },
  { value: 'latency_ms', label: 'latency_ms' },
];

const JSONPATH_OP_OPTIONS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'].map(
  (op) => ({ value: op, label: op }),
);

const LATENCY_OP_OPTIONS = ['lt', 'lte', 'gt', 'gte'].map((op) => ({
  value: op,
  label: op,
}));

function makeDefaultHttpStep(index: number): HttpStep {
  return {
    id: `s${index + 1}`,
    kind: 'http',
    name: `步骤 ${index + 1}`,
    request: {
      method: 'GET',
      path: '/api/products',
      headers: {},
      json: null,
    },
    extract: [],
    assert: [{ type: 'status', eq: 200 }],
  };
}

function makeDefaultUiStep(kind: UiStep['kind']): UiStep {
  switch (kind) {
    case 'goto':
      return { kind: 'goto', url: '{{env.target_base}}/checkout' };
    case 'fill':
      return {
        kind: 'fill',
        locator: { strategy: 'css', value: '#qty' },
        value: '1',
        intent: '输入框',
      };
    case 'click':
      return {
        kind: 'click',
        locator: { strategy: 'css', value: '#submit-order' },
        intent: '提交按钮',
      };
    case 'expect_text':
      return {
        kind: 'expect_text',
        locator: { strategy: 'css', value: '.result-msg' },
        contains: '下单成功',
      };
    case 'expect_visible':
      return {
        kind: 'expect_visible',
        locator: { strategy: 'css', value: '.result-msg' },
      };
  }
}

function parseJsonValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function JsonObjectField({
  label,
  value,
  placeholder,
  requireObject,
  onCommit,
}: {
  label: string;
  value: unknown;
  placeholder: string;
  requireObject?: boolean;
  onCommit: (next: unknown) => void;
}) {
  const [draft, setDraft] = useState(() =>
    value === undefined || value === null ? '' : JSON.stringify(value, null, 2),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(
      value === undefined || value === null ? '' : JSON.stringify(value, null, 2),
    );
    setError(null);
  }, [value]);

  const commit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError(null);
      onCommit(requireObject ? {} : null);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        requireObject &&
        (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      ) {
        setError('需为 JSON 对象 {}');
        return;
      }
      setError(null);
      onCommit(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'JSON 格式不正确');
    }
  };

  return (
    <div>
      <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
        {label}
      </Typography.Text>
      <Input.TextArea
        className="aitp-inline-json"
        value={draft}
        placeholder={placeholder}
        autoSize={{ minRows: 2, maxRows: 6 }}
        status={error ? 'error' : undefined}
        style={{ marginTop: 4 }}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error) {
            setError(null);
          }
        }}
        onBlur={() => commit(draft)}
      />
      {error ? (
        <div style={{ fontSize: 11.5, color: 'var(--fail-fg)', marginTop: 2 }}>
          {error}
        </div>
      ) : null}
    </div>
  );
}

export function StepsEditor({
  caseType,
  value,
  onChange,
  onModeErrorChange,
}: StepsEditorProps) {
  const [mode, setMode] = useState<EditorMode>('form');
  const [jsonText, setJsonText] = useState<string>(() => JSON.stringify(value, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'form') {
      setJsonText(JSON.stringify(value, null, 2));
      setJsonError(null);
    }
  }, [value, mode]);

  useEffect(() => {
    onModeErrorChange?.(mode === 'json' ? jsonError : null);
  }, [mode, jsonError, onModeErrorChange]);

  const handleModeChange = (nextMode: EditorMode) => {
    if (nextMode === mode) {
      return;
    }
    if (nextMode === 'json') {
      setJsonText(JSON.stringify(value, null, 2));
      setJsonError(null);
      setMode('json');
      return;
    }

    try {
      const parsed: unknown = JSON.parse(jsonText);
      const err = validateCaseSteps(caseType, parsed);
      if (err) {
        setJsonError(err);
        return;
      }
      setJsonError(null);
      onChange(parsed as Case['steps']);
      setMode('form');
    } catch (err) {
      setJsonError(err instanceof Error ? `JSON 解析失败：${err.message}` : 'JSON 格式不正确');
    }
  };

  const handleJsonChange = (text: string) => {
    setJsonText(text);
    try {
      const parsed: unknown = JSON.parse(text);
      const err = validateCaseSteps(caseType, parsed);
      if (err) {
        setJsonError(err);
        return;
      }
      setJsonError(null);
      onChange(parsed as Case['steps']);
    } catch (err) {
      setJsonError(err instanceof Error ? `JSON 解析失败：${err.message}` : 'JSON 格式不正确');
    }
  };

  const handleFormatJson = () => {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      setJsonText(JSON.stringify(parsed, null, 2));
      const err = validateCaseSteps(caseType, parsed);
      setJsonError(err);
      if (!err) {
        onChange(parsed as Case['steps']);
      }
    } catch (err) {
      setJsonError(err instanceof Error ? `JSON 解析失败：${err.message}` : 'JSON 格式不正确');
    }
  };

  const updateStep = (index: number, nextStep: Case['steps'][number]) => {
    const next = [...value] as Case['steps'];
    next[index] = nextStep as never;
    onChange(next);
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= value.length) {
      return;
    }
    if (caseType === 'api') {
      const next = [...(value as HttpStep[])];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      onChange(next);
    } else {
      const next = [...(value as UiStep[])];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      onChange(next);
    }
  };

  const removeStep = (index: number) => {
    if (value.length <= 1) {
      return;
    }
    const next = value.filter((_, i) => i !== index) as Case['steps'];
    onChange(next);
  };

  const addStep = () => {
    if (caseType === 'api') {
      const next = [...(value as HttpStep[]), makeDefaultHttpStep(value.length)];
      onChange(next);
    } else {
      const next = [...(value as UiStep[]), makeDefaultUiStep('click')];
      onChange(next);
    }
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <Space size={10} wrap>
          <Typography.Text strong style={{ color: 'var(--text-primary)' }}>
            执行步骤（{value.length}）
          </Typography.Text>
          <Segmented<EditorMode>
            size="small"
            value={mode}
            options={[
              { value: 'form', label: '表单模式' },
              { value: 'json', label: 'JSON 模式' },
            ]}
            onChange={handleModeChange}
          />
        </Space>

        {mode === 'form' ? (
          <Button size="small" icon={<PlusOutlined />} onClick={addStep}>
            添加步骤
          </Button>
        ) : (
          <Button size="small" icon={<FormatPainterOutlined />} onClick={handleFormatJson}>
            格式化 JSON
          </Button>
        )}
      </div>

      {mode === 'json' ? (
        <div>
          <Input.TextArea
            className="aitp-inline-json"
            value={jsonText}
            autoSize={{ minRows: 12, maxRows: 24 }}
            status={jsonError ? 'error' : undefined}
            onChange={(e) => handleJsonChange(e.target.value)}
            aria-label="步骤 JSON 编辑器"
          />
          {jsonError ? (
            <div className="aitp-alert-error" style={{ marginTop: 8 }}>
              <div className="aitp-alert-error-title">
                <ExclamationCircleOutlined />
                <span>步骤校验未通过</span>
              </div>
              <div className="aitp-alert-error-desc font-mono">{jsonError}</div>
            </div>
          ) : (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--pass-fg)' }}>
              JSON 格式与 DSL 结构校验通过
            </div>
          )}
        </div>
      ) : caseType === 'api' ? (
        <div>
          {(value as HttpStep[]).map((step, index) => {
            const extracts = step.extract ?? [];
            const asserts = step.assert ?? [];

            const setHttpField = (patch: Partial<HttpStep>) => {
              updateStep(index, { ...step, ...patch });
            };

            const setRequestField = (patch: Partial<HttpStep['request']>) => {
              setHttpField({ request: { ...step.request, ...patch } });
            };

            return (
              <div key={`${step.id}-${index}`} className="aitp-step-card-box">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <Space size={8} wrap>
                    <span className="pill-indigo font-mono tabular-nums">
                      Step #{index + 1}
                    </span>
                    <span className="pill-cyan font-mono">{step.request.method}</span>
                    <Typography.Text
                      style={{ fontSize: 12.5, color: 'var(--text-primary)' }}
                      strong
                    >
                      {step.name || step.id}
                    </Typography.Text>
                  </Space>
                  <Space size={4}>
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUpOutlined />}
                      disabled={index === 0}
                      aria-label="上移步骤"
                      onClick={() => moveStep(index, -1)}
                    />
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDownOutlined />}
                      disabled={index === value.length - 1}
                      aria-label="下移步骤"
                      onClick={() => moveStep(index, 1)}
                    />
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={value.length <= 1}
                      aria-label="删除步骤"
                      onClick={() => removeStep(index)}
                    />
                  </Space>
                </div>

                <Row gutter={[10, 10]}>
                  <Col xs={24} sm={8}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      步骤 ID
                    </Typography.Text>
                    <Input
                      className="font-mono"
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.id}
                      onChange={(e) => setHttpField({ id: e.target.value })}
                    />
                  </Col>
                  <Col xs={24} sm={16}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      步骤名称
                    </Typography.Text>
                    <Input
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.name}
                      onChange={(e) => setHttpField({ name: e.target.value })}
                    />
                  </Col>
                  <Col xs={24} sm={7}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Method
                    </Typography.Text>
                    <Select<HttpMethod>
                      size="small"
                      style={{ width: '100%', marginTop: 4 }}
                      value={step.request.method}
                      options={HTTP_METHOD_OPTIONS}
                      onChange={(method) => setRequestField({ method })}
                    />
                  </Col>
                  <Col xs={24} sm={17}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Path
                    </Typography.Text>
                    <Input
                      className="font-mono"
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.request.path}
                      placeholder="/api/orders"
                      onChange={(e) => setRequestField({ path: e.target.value })}
                    />
                  </Col>
                  <Col xs={24} sm={12}>
                    <JsonObjectField
                      label="Headers (JSON)"
                      value={step.request.headers ?? {}}
                      placeholder='{"Authorization": "Bearer {{token}}"}'
                      requireObject
                      onCommit={(next) =>
                        setRequestField({
                          headers: (next ?? {}) as Record<string, string>,
                        })
                      }
                    />
                  </Col>
                  <Col xs={24} sm={12}>
                    <JsonObjectField
                      label="JSON Body"
                      value={step.request.json ?? null}
                      placeholder='{"sku_id": 1, "quantity": 1}'
                      onCommit={(next) => setRequestField({ json: next })}
                    />
                  </Col>
                </Row>

                <Divider plain orientation="left" style={{ margin: '12px 0 8px', fontSize: 12 }}>
                  提取变量（{extracts.length}）
                </Divider>
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {extracts.map((ext, extIdx) => (
                    <Row key={extIdx} gutter={6} align="middle">
                      <Col span={7}>
                        <Input
                          size="small"
                          className="font-mono"
                          placeholder="var"
                          value={ext.var}
                          onChange={(e) => {
                            const next = [...extracts];
                            next[extIdx] = { ...ext, var: e.target.value };
                            setHttpField({ extract: next });
                          }}
                        />
                      </Col>
                      <Col span={5}>
                        <Select<HttpExtract['from']>
                          size="small"
                          style={{ width: '100%' }}
                          value={ext.from}
                          options={[
                            { value: 'body', label: 'body' },
                            { value: 'header', label: 'header' },
                          ]}
                          onChange={(from) => {
                            const next = [...extracts];
                            next[extIdx] = { ...ext, from };
                            setHttpField({ extract: next });
                          }}
                        />
                      </Col>
                      <Col span={10}>
                        <Input
                          size="small"
                          className="font-mono"
                          placeholder="$.token"
                          value={ext.expr}
                          onChange={(e) => {
                            const next = [...extracts];
                            next[extIdx] = { ...ext, expr: e.target.value };
                            setHttpField({ extract: next });
                          }}
                        />
                      </Col>
                      <Col span={2} style={{ textAlign: 'right' }}>
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => {
                            setHttpField({
                              extract: extracts.filter((_, i) => i !== extIdx),
                            });
                          }}
                        />
                      </Col>
                    </Row>
                  ))}
                  <Button
                    size="small"
                    type="dashed"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setHttpField({
                        extract: [
                          ...extracts,
                          { var: 'token', from: 'body', expr: '$.token' },
                        ],
                      });
                    }}
                  >
                    添加提取
                  </Button>
                </Space>

                <Divider plain orientation="left" style={{ margin: '12px 0 8px', fontSize: 12 }}>
                  断言（{asserts.length}）
                </Divider>
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {asserts.map((ast, astIdx) => {
                    const replaceAssert = (nextAssert: HttpAssert) => {
                      const next = [...asserts];
                      next[astIdx] = nextAssert;
                      setHttpField({ assert: next });
                    };

                    return (
                      <Row key={astIdx} gutter={6} align="middle">
                        <Col xs={8} sm={5}>
                          <Select<HttpAssert['type']>
                            size="small"
                            style={{ width: '100%' }}
                            value={ast.type}
                            options={ASSERT_TYPE_OPTIONS}
                            onChange={(type) => {
                              if (type === 'status') {
                                replaceAssert({ type: 'status', eq: 200 });
                              } else if (type === 'jsonpath') {
                                replaceAssert({
                                  type: 'jsonpath',
                                  expr: '$.data.order_id',
                                  op: 'ne',
                                  value: null,
                                });
                              } else if (type === 'schema') {
                                replaceAssert({
                                  type: 'schema',
                                  ref: '#/components/schemas/OrderResp',
                                });
                              } else {
                                replaceAssert({
                                  type: 'latency_ms',
                                  op: 'lt',
                                  value: 3000,
                                });
                              }
                            }}
                          />
                        </Col>

                        {ast.type === 'status' ? (
                          <Col xs={14} sm={17}>
                            <Input
                              size="small"
                              className="font-mono"
                              placeholder="200 或 {{expect.status|201}}"
                              value={String(ast.eq)}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                const num = Number(raw);
                                const eq =
                                  /^\d+$/.test(raw) && Number.isInteger(num)
                                    ? num
                                    : e.target.value;
                                replaceAssert({ type: 'status', eq });
                              }}
                            />
                          </Col>
                        ) : ast.type === 'jsonpath' ? (
                          <>
                            <Col xs={16} sm={8}>
                              <Input
                                size="small"
                                className="font-mono"
                                placeholder="$.data.total_amount"
                                value={ast.expr}
                                onChange={(e) =>
                                  replaceAssert({ ...ast, expr: e.target.value })
                                }
                              />
                            </Col>
                            <Col xs={8} sm={4}>
                              <Select
                                size="small"
                                style={{ width: '100%' }}
                                value={ast.op}
                                options={JSONPATH_OP_OPTIONS}
                                onChange={(op) =>
                                  replaceAssert({ ...ast, op: op as typeof ast.op })
                                }
                              />
                            </Col>
                            <Col xs={14} sm={5}>
                              <Input
                                size="small"
                                className="font-mono"
                                placeholder="期望值"
                                value={
                                  typeof ast.value === 'string'
                                    ? ast.value
                                    : JSON.stringify(ast.value)
                                }
                                onChange={(e) =>
                                  replaceAssert({
                                    ...ast,
                                    value: parseJsonValue(e.target.value),
                                  })
                                }
                              />
                            </Col>
                          </>
                        ) : ast.type === 'schema' ? (
                          <Col xs={14} sm={17}>
                            <Input
                              size="small"
                              className="font-mono"
                              placeholder="#/components/schemas/OrderResp"
                              value={ast.ref}
                              onChange={(e) =>
                                replaceAssert({ type: 'schema', ref: e.target.value })
                              }
                            />
                          </Col>
                        ) : (
                          <>
                            <Col xs={6} sm={5}>
                              <Select
                                size="small"
                                style={{ width: '100%' }}
                                value={ast.op}
                                options={LATENCY_OP_OPTIONS}
                                onChange={(op) =>
                                  replaceAssert({ ...ast, op: op as typeof ast.op })
                                }
                              />
                            </Col>
                            <Col xs={8} sm={12}>
                              <InputNumber
                                size="small"
                                className="font-mono tabular-nums"
                                min={0}
                                style={{ width: '100%' }}
                                value={ast.value}
                                onChange={(val) =>
                                  replaceAssert({
                                    ...ast,
                                    value: typeof val === 'number' ? val : 0,
                                  })
                                }
                              />
                            </Col>
                          </>
                        )}

                        <Col span={2} style={{ textAlign: 'right' }}>
                          <Button
                            size="small"
                            type="text"
                            danger
                            disabled={asserts.length <= 1}
                            icon={<DeleteOutlined />}
                            onClick={() => {
                              setHttpField({
                                assert: asserts.filter((_, i) => i !== astIdx),
                              });
                            }}
                          />
                        </Col>
                      </Row>
                    );
                  })}
                  <Button
                    size="small"
                    type="dashed"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setHttpField({
                        assert: [...asserts, { type: 'status', eq: 200 }],
                      });
                    }}
                  >
                    添加断言
                  </Button>
                </Space>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          {(value as UiStep[]).map((step, index) => (
            <div key={`${step.kind}-${index}`} className="aitp-step-card-box">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  marginBottom: 10,
                }}
              >
                <Space size={8} wrap>
                  <span className="pill-indigo font-mono tabular-nums">
                    Step #{index + 1}
                  </span>
                  <span className="pill-cyan font-mono">{step.kind}</span>
                </Space>
                <Space size={4}>
                  <Button
                    size="small"
                    type="text"
                    icon={<ArrowUpOutlined />}
                    disabled={index === 0}
                    aria-label="上移步骤"
                    onClick={() => moveStep(index, -1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    icon={<ArrowDownOutlined />}
                    disabled={index === value.length - 1}
                    aria-label="下移步骤"
                    onClick={() => moveStep(index, 1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={value.length <= 1}
                    aria-label="删除步骤"
                    onClick={() => removeStep(index)}
                  />
                </Space>
              </div>

              <Row gutter={[10, 10]}>
                <Col xs={24} sm={9}>
                  <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    动作类型 (kind)
                  </Typography.Text>
                  <Select<UiStep['kind']>
                    size="small"
                    style={{ width: '100%', marginTop: 4 }}
                    value={step.kind}
                    options={UI_KIND_OPTIONS}
                    onChange={(kind) => updateStep(index, makeDefaultUiStep(kind))}
                  />
                </Col>

                {step.kind === 'goto' ? (
                  <Col xs={24} sm={15}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      目标地址 (url)
                    </Typography.Text>
                    <Input
                      className="font-mono"
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.url}
                      placeholder="{{env.target_base}}/checkout"
                      onChange={(e) => updateStep(index, { ...step, url: e.target.value })}
                    />
                  </Col>
                ) : (
                  <>
                    <Col xs={24} sm={6}>
                      <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        定位策略
                      </Typography.Text>
                      <Select<Locator['strategy']>
                        size="small"
                        style={{ width: '100%', marginTop: 4 }}
                        value={step.locator.strategy}
                        options={LOCATOR_STRATEGY_OPTIONS}
                        onChange={(strategy) =>
                          updateStep(index, {
                            ...step,
                            locator: { ...step.locator, strategy },
                          })
                        }
                      />
                    </Col>
                    <Col xs={24} sm={9}>
                      <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        定位值 (locator.value)
                      </Typography.Text>
                      <Input
                        className="font-mono"
                        size="small"
                        style={{ marginTop: 4 }}
                        value={step.locator.value}
                        placeholder="#submit-order"
                        onChange={(e) =>
                          updateStep(index, {
                            ...step,
                            locator: { ...step.locator, value: e.target.value },
                          })
                        }
                      />
                    </Col>
                  </>
                )}

                {step.kind === 'fill' ? (
                  <>
                    <Col xs={24} sm={12}>
                      <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        填充值 (value)
                      </Typography.Text>
                      <Input
                        className="font-mono"
                        size="small"
                        style={{ marginTop: 4 }}
                        value={step.value}
                        onChange={(e) =>
                          updateStep(index, { ...step, value: e.target.value })
                        }
                      />
                    </Col>
                    <Col xs={24} sm={12}>
                      <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        语义意图 (intent · 自愈锚点)
                      </Typography.Text>
                      <Input
                        size="small"
                        style={{ marginTop: 4 }}
                        value={step.intent}
                        onChange={(e) =>
                          updateStep(index, { ...step, intent: e.target.value })
                        }
                      />
                    </Col>
                  </>
                ) : null}

                {step.kind === 'click' ? (
                  <Col xs={24}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      语义意图 (intent · 自愈锚点)
                    </Typography.Text>
                    <Input
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.intent}
                      onChange={(e) =>
                        updateStep(index, { ...step, intent: e.target.value })
                      }
                    />
                  </Col>
                ) : null}

                {step.kind === 'expect_text' ? (
                  <Col xs={24}>
                    <Typography.Text style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      包含文本 (contains)
                    </Typography.Text>
                    <Input
                      size="small"
                      style={{ marginTop: 4 }}
                      value={step.contains}
                      onChange={(e) =>
                        updateStep(index, { ...step, contains: e.target.value })
                      }
                    />
                  </Col>
                ) : null}
              </Row>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
