import { Input, Select } from 'antd';
import { CLEANUP_STATUS_TERMS, SYMBOL_KIND_TERMS, translateTerm } from '../../i18n/terms';
import { StudioIcon } from '../StudioIcon';
import { ActionButton } from '../ui';
import {
  toSingleLine,
  validatePlainLanguageIntent,
  type Entry,
  type ScenarioDesign,
  type ScenarioReuse,
} from './scenarioUtils';

export const EMPTY_MANUAL_DESIGN: ScenarioDesign = {
  goal: '',
  operation: '',
  condition: '',
  partition: '',
  preconditions: [],
  expectations: [{ expected: '', source: 'request' }],
  symbol_ids: [],
  cleanup: '',
  gaps: [],
};

type SymbolFields = 'sid' | 'name' | 'kind' | 'cleanup_status';
/** 知识库中的符号，或场景已记录的可复用封装 */
type SelectableSymbol = Pick<Entry, SymbolFields> | Pick<ScenarioReuse, SymbolFields>;

/** 去掉空行并逐项校验；返回第一处问题的说明。 */
export function finalizeManualDesign(
  draft: ScenarioDesign,
): { design: ScenarioDesign; error: null } | { design: null; error: string } {
  const lines = (values: string[]) => values.map(toSingleLine).filter(Boolean);
  const design: ScenarioDesign = {
    goal: toSingleLine(draft.goal),
    operation: toSingleLine(draft.operation),
    condition: toSingleLine(draft.condition),
    partition: toSingleLine(draft.partition),
    cleanup: toSingleLine(draft.cleanup),
    preconditions: lines(draft.preconditions),
    gaps: lines(draft.gaps),
    symbol_ids: draft.symbol_ids,
    expectations: draft.expectations
      .map((item) => ({ ...item, expected: toSingleLine(item.expected) }))
      .filter((item) => item.expected),
  };
  const checks: Array<[string, string]> = [
    ['测试目标', design.goal],
    ['操作', design.operation],
    ['条件', design.condition],
    ['输入', design.partition],
    ['清理方式', design.cleanup],
    ...design.preconditions.map((item): [string, string] => ['前置条件', item]),
    ...design.expectations.map((item): [string, string] => ['预期结果', item.expected]),
    ...design.gaps.map((item): [string, string] => ['还缺少', item]),
  ];
  for (const [label, value] of checks) {
    const error = validatePlainLanguageIntent(value);
    if (error) return { design: null, error: `「${label}」${error}` };
  }
  return { design, error: null };
}

function LineList({
  label,
  addLabel,
  placeholder,
  max,
  values,
  onChange,
}: {
  label: string;
  addLabel: string;
  placeholder: string;
  max: number;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="ds-field">
      <div className="ds-label">
        <span>{label}</span>
        <ActionButton size="small" disabled={values.length >= max} onClick={() => onChange([...values, ''])}>
          {addLabel}
        </ActionButton>
      </div>
      {values.map((value, index) => (
        <div key={index} className="ds-row" style={{ flexWrap: 'nowrap' }}>
          <Input
            aria-label={`${label} ${index + 1}`}
            value={value}
            placeholder={placeholder}
            onChange={(event) =>
              onChange(values.map((item, i) => (i === index ? event.target.value : item)))
            }
          />
          <ActionButton
            variant="icon"
            aria-label={`删除${label} ${index + 1}`}
            icon={<StudioIcon name="trash" size={14} />}
            onClick={() => onChange(values.filter((_, i) => i !== index))}
          />
        </div>
      ))}
    </div>
  );
}

export function ManualDesignFields({
  value,
  onChange,
  sources,
  symbols,
  loadingSymbols = false,
}: {
  value: ScenarioDesign;
  onChange: (next: ScenarioDesign) => void;
  /** 预期结果可以引用的依据 */
  sources: Array<{ value: string; label: string }>;
  symbols: ReadonlyArray<SelectableSymbol>;
  loadingSymbols?: boolean;
}) {
  const patch = (next: Partial<ScenarioDesign>) => onChange({ ...value, ...next });
  // 已选的封装可能在当前目录中不可用，提交前需要移除
  const missing = loadingSymbols
    ? []
    : value.symbol_ids.filter((sid) => !symbols.some((item) => item.sid === sid));
  const text = (key: 'goal' | 'operation' | 'condition' | 'partition' | 'cleanup', label: string, placeholder: string) => (
    <label className="ds-field">
      <span className="ds-label">{label}</span>
      <Input
        aria-label={label}
        value={value[key]}
        placeholder={placeholder}
        onChange={(event) => patch({ [key]: event.target.value })}
      />
    </label>
  );
  return (
    <div className="ds-card" data-testid="manual-design">
      {text('goal', '测试目标', '如：验证未登录用户不能发帖')}
      <div className="ds-grid">
        {text('operation', '操作', '如：发帖')}
        {text('condition', '条件', '如：未登录')}
        {text('partition', '输入', '如：普通标题')}
      </div>
      <div className="ds-field">
        <div className="ds-label">
          <span>预期结果与依据</span>
          <ActionButton
            size="small"
            disabled={value.expectations.length >= 12}
            onClick={() =>
              patch({ expectations: [...value.expectations, { expected: '', source: 'request' }] })
            }
          >
            添加预期
          </ActionButton>
        </div>
        {value.expectations.map((item, index) => {
          const update = (next: Partial<typeof item>) =>
            patch({
              expectations: value.expectations.map((row, i) => (i === index ? { ...row, ...next } : row)),
            });
          return (
            <div key={index} className="ds-row">
              <Input
                style={{ flex: '1 1 200px' }}
                aria-label={`预期结果 ${index + 1}`}
                placeholder="如：401（需能在依据原文中找到）"
                value={item.expected}
                onChange={(event) => update({ expected: event.target.value })}
              />
              <Select
                aria-label={`依据 ${index + 1}`}
                style={{ flex: '0 1 220px', minWidth: 160 }}
                value={item.source}
                options={
                  sources.some((source) => source.value === item.source)
                    ? sources
                    : [{ value: item.source, label: '原来的依据（当前不可用）' }, ...sources]
                }
                onChange={(source) => update({ source })}
              />
              <ActionButton
                variant="icon"
                aria-label={`删除预期结果 ${index + 1}`}
                disabled={value.expectations.length <= 1}
                icon={<StudioIcon name="trash" size={14} />}
                onClick={() => patch({ expectations: value.expectations.filter((_, i) => i !== index) })}
              />
            </div>
          );
        })}
      </div>
      {text('cleanup', '清理方式', '如：只读操作不产生数据，或由测试夹具清理')}
      <div className="ds-field">
        <span className="ds-label">复用的测试封装</span>
        <Select
          mode="multiple"
          allowClear
          aria-label="复用的测试封装"
          placeholder="选择测试夹具、接口客户端或页面对象"
          loading={loadingSymbols}
          value={value.symbol_ids}
          onChange={(ids: string[]) => patch({ symbol_ids: ids })}
          optionFilterProp="label"
          options={[
            ...missing.map((sid) => ({ value: sid, label: '不可用的封装' })),
            ...symbols.map((item) => ({
              value: item.sid,
              label: `${item.name} · ${translateTerm(SYMBOL_KIND_TERMS, item.kind)} · ${translateTerm(
                CLEANUP_STATUS_TERMS,
                item.cleanup_status ?? 'unknown',
              )}`,
            })),
          ]}
        />
        {missing.length > 0 ? (
          <p className="ds-error">
            有 {missing.length} 个封装不能在当前测试目录中使用。{' '}
            <button
              type="button"
              className="ds-text-button"
              onClick={() =>
                patch({ symbol_ids: value.symbol_ids.filter((sid) => !missing.includes(sid)) })
              }
            >
              移除
            </button>
          </p>
        ) : null}
      </div>
      <LineList
        label="前置条件"
        addLabel="添加条件"
        placeholder="如：已存在一个普通用户"
        max={12}
        values={value.preconditions}
        onChange={(preconditions) => patch({ preconditions })}
      />
      <LineList
        label="还缺少"
        addLabel="添加待补充项"
        placeholder="如：缺少登录夹具，需先补充"
        max={16}
        values={value.gaps}
        onChange={(gaps) => patch({ gaps })}
      />
    </div>
  );
}
