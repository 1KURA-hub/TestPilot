import type { ApiSchemas } from '../api/client';
import { formatLocator } from './resultDetail/resultDetailUtils';
import { StatusBadge } from './ui';

type ReportHeal = ApiSchemas['ReportHeal'];

const HEAL_TYPE_LABEL: Record<ReportHeal['heal_type'], string> = {
  locator: '页面元素定位',
  field_drift: '接口字段',
};

const DECISION_LABEL: Record<ReportHeal['decision'], string> = {
  pending: '没有写回用例',
  applied: '已写回用例',
  rejected: '已驳回，用例保持原样',
};

/** 平台执行过程中的自动修复记录。写回与驳回接口已停用，这里只展示历史结果。 */
export function HealDiffList({ heals }: { heals: readonly ReportHeal[] }) {
  return (
    <div data-testid="report-heals">
      {heals.map((heal) => {
        const passed = heal.verify_status === 'passed';
        return (
          <article key={heal.id} className="fix">
            <div className="ds-between">
              <div className="ds-list-main">
                <div className="ds-list-title">{heal.case_title}</div>
                <div className="ds-list-sub">
                  第 {heal.step_index} 步 · {HEAL_TYPE_LABEL[heal.heal_type]} ·{' '}
                  {DECISION_LABEL[heal.decision]}
                </div>
              </div>
              <StatusBadge
                status={passed ? 'passed' : 'failed'}
                label={passed ? '验证通过' : '验证未通过'}
              />
            </div>
            <div className="diff">
              <div className="del">−　{formatLocator(heal.before)}</div>
              <div className="add">+　{formatLocator(heal.after)}</div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
