import { Link } from 'react-router-dom';
import {
  CASES_PATH,
  DESIGN_PATH,
  DEVFLOW_REPORT_URL,
  LATEST_REPORT_PATH,
  REGRESSION_PATH,
} from '../../config/routes';
import { StudioIcon, type StudioIconName } from '../StudioIcon';

interface QuickAction {
  to: string;
  icon: StudioIconName;
  title: string;
  detail: string;
}

const DESIGN: QuickAction = {
  to: DESIGN_PATH,
  icon: 'spark',
  title: 'AI 设计用例',
  detail: '描述需求，生成并审核测试场景',
};
/** 访客不能提交需求，只能查看 */
const VIEW_DESIGN: QuickAction = {
  ...DESIGN,
  title: '查看设计案例',
  detail: '已有的测试场景和审核过程',
};
const ACTIONS: QuickAction[] = [
  { to: CASES_PATH, icon: 'cases', title: '查看测试用例', detail: '浏览仓库中的用例和源码' },
  { to: REGRESSION_PATH, icon: 'branch', title: '智能回归', detail: '根据代码变更推荐要执行的用例' },
  { to: LATEST_REPORT_PATH, icon: 'report', title: '查看报告', detail: '打开最近一份测试报告' },
];

export function QuickActions({ isReadOnly }: { isReadOnly: boolean }) {
  return (
    <nav className="ds-field" aria-labelledby="wb-quick">
      <h2 id="wb-quick" className="ds-heading">
        快捷操作
      </h2>
      <ul className="wb-quick">
        {[isReadOnly ? VIEW_DESIGN : DESIGN, ...ACTIONS].map((action) => (
          <li key={action.to}>
            <Link to={action.to} className="wb-quick-link">
              <StudioIcon name={action.icon} size={18} />
              <span>
                <span className="ds-list-title">{action.title}</span>
                <span className="ds-list-sub">{action.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="ds-hint">
        想先看示例？
        <a href={DEVFLOW_REPORT_URL}>打开 DevFlow 示例项目的评测报告</a>
      </p>
    </nav>
  );
}
