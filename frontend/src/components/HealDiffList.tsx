import { App as AntdApp, Popconfirm } from 'antd';
import { useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';

type Heal = ApiSchemas['Heal'];
type ReportHeal = ApiSchemas['ReportHeal'];

export type HealItem = ReportHeal &
  Partial<
    Pick<Heal, 'run_result_id' | 'run_id' | 'candidates' | 'reasoning' | 'decided_at'>
  >;

export interface HealDiffListProps {
  heals: HealItem[];
  readOnly?: boolean;
  loading?: boolean;
  onDecision?: (updatedHeal: Heal) => void;
}

function formatLine(healType: HealItem['heal_type'], payload: Record<string, unknown>): string {
  if (healType === 'locator') {
    const strategy = typeof payload.strategy === 'string' ? payload.strategy : '';
    const value = typeof payload.value === 'string' ? payload.value : '';
    if (strategy && value) return `${strategy}=${value}`;
    if (value) return value;
  }
  if (healType === 'field_drift') {
    const expr = typeof payload.expr === 'string' ? payload.expr : '';
    if (expr) return expr;
  }
  return JSON.stringify(payload);
}

export function HealDiffList({
  heals,
  readOnly = false,
  loading = false,
  onDecision,
}: HealDiffListProps) {
  const { message } = AntdApp.useApp();
  const [busyMap, setBusyMap] = useState<Record<number, 'apply' | 'reject' | undefined>>({});

  const handleDecision = async (healId: number, action: 'apply' | 'reject') => {
    setBusyMap((prev) => ({ ...prev, [healId]: action }));
    try {
      const endpoint =
        action === 'apply'
          ? '/api/v1/heals/{id}/apply'
          : '/api/v1/heals/{id}/reject';
      const { data, response } = await apiClient.POST(endpoint, {
        params: { path: { id: healId } },
      });
      if (response.ok && data) {
        void message.success(action === 'apply' ? '已回写用例库' : '已驳回该自愈建议');
        onDecision?.(data);
      }
    } finally {
      setBusyMap((prev) => ({ ...prev, [healId]: undefined }));
    }
  };

  if (loading && heals.length === 0) {
    return <div className="empty">加载自愈记录...</div>;
  }

  if (heals.length === 0) {
    return <div className="empty">本次运行未触发脚本自愈</div>;
  }

  return (
    <div>
      {heals.map((heal) => {
        const beforeText = formatLine(heal.heal_type, heal.before);
        const afterText = formatLine(heal.heal_type, heal.after);
        const busyAction = busyMap[heal.id];
        const canApply = heal.verify_status === 'passed';
        const kindLabel = heal.heal_type === 'locator' ? '定位器' : '接口字段';

        return (
          <article key={heal.id} className="fix">
            <div className="between wrap" style={{ gap: 8 }}>
              <div className="row gap6">
                <b>{heal.case_title}</b>
                <small>{kindLabel}</small>
              </div>

              {readOnly ? (
                <span className={`pill ${canApply ? 'ok' : 'bad'}`}>
                  {canApply ? '已验证' : '验证失败'}
                </span>
              ) : heal.decision === 'pending' ? (
                <div className="row gap6">
                  <Popconfirm
                    title="驳回该自愈建议？"
                    okText="确认驳回"
                    cancelText="取消"
                    onConfirm={() => void handleDecision(heal.id, 'reject')}
                  >
                    <button
                      type="button"
                      className="btn mini"
                      disabled={busyAction === 'apply'}
                    >
                      驳回
                    </button>
                  </Popconfirm>
                  <Popconfirm
                    title="一键回写用例库？"
                    okText="确认回写"
                    cancelText="取消"
                    onConfirm={() => void handleDecision(heal.id, 'apply')}
                    disabled={!canApply}
                  >
                    <button
                      type="button"
                      className="btn mini primary"
                      disabled={!canApply || busyAction === 'reject'}
                    >
                      一键回写用例库
                    </button>
                  </Popconfirm>
                </div>
              ) : (
                <span className={`pill ${heal.decision === 'applied' ? 'ok' : ''}`}>
                  {heal.decision === 'applied' ? '已回写' : '已驳回'}
                </span>
              )}
            </div>

            <div className="diff">
              <div className="del">−　{beforeText}</div>
              <div className="add">+　{afterText}</div>
            </div>

            {heal.reasoning ? (
              <p className="hint" style={{ marginTop: 8 }}>
                {heal.reasoning}
              </p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
