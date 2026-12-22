import { Input, Select } from 'antd';
import type { ReactNode } from 'react';
import { StudioIcon } from '../../StudioIcon';
import { ActionButton } from '../../ui';
import './generationView.css';

export interface ArgRow {
  id: number;
  key: string;
  valueType: 'string' | 'int';
  value: string;
}

const MAX_ARGS = 12;

export const VALUE_TYPE_OPTIONS: Array<{ label: string; value: ArgRow['valueType'] }> = [
  { label: '文本', value: 'string' },
  { label: '整数', value: 'int' },
];

/** 错误说明紧跟在出错的字段下方；errorId 供控件的 aria-describedby 引用 */
export function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="ds-field">
      <label htmlFor={id} className="ds-label">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="ds-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function errorProps(id: string, error: string | undefined) {
  return error
    ? { status: 'error' as const, 'aria-invalid': true, 'aria-describedby': `${id}-error` }
    : {};
}

export interface SelectFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  options: Array<{ label: string; value: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
  allowClear?: boolean;
  loading?: boolean;
  error?: string;
}

export function SelectField({ id, label, value, onChange, error, ...rest }: SelectFieldProps) {
  return (
    <Field id={id} label={label} error={error}>
      <Select
        {...rest}
        {...errorProps(id, error)}
        id={id}
        value={value || undefined}
        onChange={(next?: string) => onChange(next ?? '')}
      />
    </Field>
  );
}

/** 接口测试按参数名传参（named），UI 测试按位置传参 */
export function ArgumentEditor({
  label,
  named,
  rows,
  error,
  onChange,
}: {
  label: string;
  named: boolean;
  rows: ArgRow[];
  error?: string;
  onChange: (rows: ArgRow[]) => void;
}) {
  const update = (id: number, patch: Partial<ArgRow>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const add = () =>
    onChange([
      ...rows,
      { id: Math.max(0, ...rows.map((row) => row.id)) + 1, key: '', valueType: 'string', value: '' },
    ]);
  return (
    <div className="ds-field">
      <div className="ds-between" style={{ alignItems: 'center' }}>
        <span className="ds-label">
          {label}（最多 {MAX_ARGS} 个，只能是文本或整数）
        </span>
        <ActionButton
          size="small"
          icon={<StudioIcon name="plus" size={13} />}
          disabled={rows.length >= MAX_ARGS}
          onClick={add}
        >
          添加参数
        </ActionButton>
      </div>
      {rows.length === 0 ? <p className="ds-hint">没有参数。</p> : null}
      {rows.map((row, index) => (
        <div key={row.id} className={`gv-args gv-args--${named ? 'named' : 'positional'}`}>
          {named ? (
            <Input
              size="small"
              placeholder="参数名，如 material"
              value={row.key}
              onChange={(event) => update(row.id, { key: event.target.value })}
              aria-label="参数名"
            />
          ) : (
            <span className="gv-mono">#{index + 1}</span>
          )}
          <Select
            size="small"
            value={row.valueType}
            onChange={(valueType) => update(row.id, { valueType })}
            options={VALUE_TYPE_OPTIONS}
            aria-label={named ? '参数类型' : `参数 ${index + 1} 类型`}
          />
          <Input
            size="small"
            placeholder={row.valueType === 'int' ? '例如 42' : '例如 silver'}
            value={row.value}
            onChange={(event) => update(row.id, { value: event.target.value })}
            aria-label={named ? '参数值' : `参数 ${index + 1} 值`}
          />
          <ActionButton
            variant="icon"
            icon={<StudioIcon name="trash" size={13} />}
            aria-label={`删除第 ${index + 1} 个参数`}
            onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
          />
        </div>
      ))}
      {error ? (
        <p className="ds-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
