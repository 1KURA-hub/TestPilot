import { Input, Select } from 'antd';
import { ActionButton } from '../ui';
import { Field } from './FormParts';
import {
  CLEANUP_OPTIONS,
  FRAMEWORK_OPTIONS,
  REPORT_FORMAT_OPTIONS,
  type EditableRoot,
} from './repoConfig';

type TextField =
  | 'root'
  | 'workdir'
  | 'casePaths'
  | 'helperPaths'
  | 'discovery'
  | 'previewEnvironment';

function RootFields({
  index,
  value,
  onChange,
  onRemove,
}: {
  index: number;
  value: EditableRoot;
  onChange: (change: Partial<EditableRoot>) => void;
  onRemove: () => void;
}) {
  const textField = (name: TextField, label: string, placeholder: string) => (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          className="font-mono"
          placeholder={placeholder}
          value={value[name]}
          onChange={(event) => onChange({ [name]: event.target.value })}
        />
      )}
    </Field>
  );
  const patchReport = (at: number, change: Partial<EditableRoot['reports'][number]>) =>
    onChange({
      reports: value.reports.map((item, i) => (i === at ? { ...item, ...change } : item)),
    });

  return (
    <li>
      <div className="ds-label">
        测试根 {index + 1}
        <ActionButton size="small" aria-label={`移除测试根 ${index + 1}`} onClick={onRemove}>
          移除
        </ActionButton>
      </div>
      <div className="ds-grid">
        {textField('root', '目录', 'tests/api')}
        {textField('workdir', '工作目录', 'tests/api')}
        <Field label="测试框架">
          {(id) => (
            <Select
              id={id}
              value={value.framework}
              options={FRAMEWORK_OPTIONS}
              onChange={(framework) => onChange({ framework })}
            />
          )}
        </Field>
        {textField('casePaths', '用例目录（用逗号分隔）', 'tests/api/tests')}
        {textField('helperPaths', '公共代码目录（可选）', 'tests/api/clients')}
        {textField('discovery', '用例文件名规则', 'test_*.py')}
        <Field label="清理策略">
          {(id) => (
            <Select
              id={id}
              value={value.cleanup}
              options={CLEANUP_OPTIONS}
              onChange={(cleanup) => onChange({ cleanup })}
            />
          )}
        </Field>
        {textField('previewEnvironment', '预览环境（可选）', 'staging')}
      </div>
      <div className="ds-field">
        <div className="ds-between">
          <span className="ds-hint">报告位置</span>
          <ActionButton
            size="small"
            onClick={() => onChange({ reports: [...value.reports, { format: 'allure', path: '' }] })}
          >
            + 添加报告
          </ActionButton>
        </div>
        {value.reports.map((report, at) => (
          <div key={at} className="set-report-row">
            <Select
              aria-label={`报告 ${at + 1} 的格式`}
              value={report.format}
              options={REPORT_FORMAT_OPTIONS}
              onChange={(format) => patchReport(at, { format })}
            />
            <Input
              aria-label={`报告 ${at + 1} 的路径`}
              className="font-mono"
              placeholder="allure-results 或 aitp-report.json"
              value={report.path}
              onChange={(event) => patchReport(at, { path: event.target.value })}
            />
            <ActionButton
              size="small"
              aria-label={`移除报告 ${at + 1}`}
              onClick={() => onChange({ reports: value.reports.filter((_, i) => i !== at) })}
            >
              移除
            </ActionButton>
          </div>
        ))}
      </div>
    </li>
  );
}

/** 人工校正的测试根列表 */
export function RootsEditor({
  roots,
  onChange,
}: {
  roots: EditableRoot[];
  onChange: (roots: EditableRoot[]) => void;
}) {
  return (
    <ul className="set-rows" aria-label="测试根">
      {roots.map((root, index) => (
        <RootFields
          key={index}
          index={index}
          value={root}
          onChange={(change) =>
            onChange(roots.map((item, i) => (i === index ? { ...item, ...change } : item)))
          }
          onRemove={() => onChange(roots.filter((_, i) => i !== index))}
        />
      ))}
    </ul>
  );
}
