import { Checkbox } from 'antd';
import { TechDetails } from '../ui';
import { CLEANUP_STRATEGY_TERMS, SCENARIO_KIND_TERMS, translateTerm } from '../../i18n/terms';
import type { SelectedReference } from './ReferencePicker';
import {
  isSupportedFramework,
  MODEL_EXCERPT_CHARS,
  TEST_TYPE_LABEL,
  type ScenarioInput,
  type TestRoot,
} from './scenarioUtils';

/** 模型外发授权：范围与后端 Context.generate() 发送的内容一致，勾选后才能提交。 */
export function ModelConsent({
  checked,
  onChange,
  requirement,
  kind,
  references,
  root,
  path,
  commitSha,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  requirement: string;
  kind: ScenarioInput['kind'];
  references: SelectedReference[];
  root: TestRoot | null;
  path: string;
  commitSha: string;
}) {
  const testType = root && isSupportedFramework(root.framework) ? TEST_TYPE_LABEL[root.framework] : null;
  return (
    <div className="ds-consent" data-testid="model-consent">
      <Checkbox checked={checked} onChange={(event) => onChange(event.target.checked)}>
        <span style={{ color: 'var(--text-primary)' }}>同意将以下内容发送给 AI 模型</span>
      </Checkbox>
      <ul>
        <li>需求描述、设计来源、测试类型、测试目录、目标文件路径和清理策略</li>
        <li>
          {references.length > 0
            ? `已选的 ${references.length} 条参考资料（每条最多 ${MODEL_EXCERPT_CHARS} 字）`
            : '没有选择参考资料，不会发送资料内容'}
        </li>
        <li>相关测试和测试封装的名称、类型、依赖关系与清理状态，不包含源码</li>
        <li>知识版本，以及项目、仓库和相关资料的内部编号</li>
      </ul>
      <TechDetails title="预览将发送的内容" defaultOpen={false}>
        <div className="ds-preview">
          <div>
            <b>需求描述（{translateTerm(SCENARIO_KIND_TERMS, kind)}）</b>
            {'\n'}
            {requirement || '尚未填写'}
          </div>
          {references.map((item) => (
            <div key={item.ref}>
              <b>
                {item.title}（{item.typeLabel}，标题仅供辨认，不会发送）
              </b>
              {'\n'}
              {item.snippet.slice(0, MODEL_EXCERPT_CHARS)}
            </div>
          ))}
          <div>
            <b>目标位置</b>
            {'\n'}
            {[testType, root?.root, path].filter(Boolean).join(' · ')}
            {root ? `\n清理策略：${translateTerm(CLEANUP_STRATEGY_TERMS, root.cleanup)}` : ''}
            {commitSha ? `\n知识版本 ${commitSha}` : ''}
          </div>
          <div>
            <b>相关测试与测试封装</b>
            {'\n'}
            提交时由服务端按需求描述挑选，只发送名称、类型、依赖关系与清理状态。相关资料只发送编号，不发送没有选择的内容。
          </div>
        </div>
      </TechDetails>
    </div>
  );
}
