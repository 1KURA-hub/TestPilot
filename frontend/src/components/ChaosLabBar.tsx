import { App as AntdApp } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient, silentApiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { StudioIcon } from './StudioIcon';

type Faults = ApiSchemas['Faults'];
type ChaosFaultKey = 'order_500' | 'contract_v2' | 'ui_v2';

const DEFAULT_FAULTS: Faults = {
  order_500: false,
  boundary_bug: false,
  latency_ms: 0,
  contract_v2: false,
  ui_v2: false,
};

const CHAOS_ITEMS: Array<{ key: ChaosFaultKey; label: string }> = [
  { key: 'order_500', label: '创建订单异常' },
  { key: 'contract_v2', label: '接口字段变更 (v2)' },
  { key: 'ui_v2', label: '页面定位变化' },
];

export function ChaosLabBar() {
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const { session } = useSession();

  const [faults, setFaults] = useState<Faults>(DEFAULT_FAULTS);
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<ChaosFaultKey | null>(null);

  const pid = session?.project_id ?? null;

  useEffect(() => {
    if (pid === null) {
      setFaults(DEFAULT_FAULTS);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const { data, response } = await silentApiClient.GET(
          '/api/v1/projects/{pid}/target/faults',
          { params: { path: { pid } } },
        );
        if (!cancelled && response.ok && data) {
          setFaults({
            order_500: Boolean(data.order_500),
            boundary_bug: Boolean(data.boundary_bug),
            latency_ms: data.latency_ms ?? 0,
            contract_v2: Boolean(data.contract_v2),
            ui_v2: Boolean(data.ui_v2),
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pid]);

  const handleToggle = useCallback(
    async (key: ChaosFaultKey) => {
      if (pid === null) return;
      const checked = !faults[key];
      const label = CHAOS_ITEMS.find((item) => item.key === key)?.label ?? key;
      setSavingKey(key);
      try {
        const { data, response } = await apiClient.PUT(
          '/api/v1/projects/{pid}/target/faults',
          {
            params: { path: { pid } },
            body: { ...faults, [key]: checked },
          },
        );
        if (response.ok && data) {
          setFaults({
            order_500: Boolean(data.order_500),
            boundary_bug: Boolean(data.boundary_bug),
            latency_ms: data.latency_ms ?? 0,
            contract_v2: Boolean(data.contract_v2),
            ui_v2: Boolean(data.ui_v2),
          });
          void message.success(`「${label}」已${checked ? '开启' : '关闭'}`);
        }
      } finally {
        setSavingKey(null);
      }
    },
    [pid, faults, message],
  );

  return (
    <div className="lab between wrap" aria-label="故障模拟快捷开关">
      <button type="button" className="link lab-title" onClick={() => navigate('/target')}>
        <StudioIcon name="zap" size={16} />
        故障模拟
        <StudioIcon name="right" size={13} />
      </button>
      <div className="row wrap gap24">
        {CHAOS_ITEMS.map((item) => {
          const checked = Boolean(faults[item.key]);
          return (
            <div key={item.key} className="row sub sm">
              <span>{item.label}</span>
              <button
                type="button"
                role="switch"
                aria-label={item.label}
                aria-checked={checked}
                className="switch"
                disabled={!session || loading || (savingKey !== null && savingKey !== item.key)}
                onClick={() => void handleToggle(item.key)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
