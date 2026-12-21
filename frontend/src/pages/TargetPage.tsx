import { App as AntdApp } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { StudioIcon } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type Faults = ApiSchemas['Faults'];
type BooleanFaultKey = 'order_500' | 'boundary_bug' | 'contract_v2' | 'ui_v2';

const DEFAULT_FAULTS: Faults = {
  order_500: false,
  boundary_bug: false,
  latency_ms: 0,
  contract_v2: false,
  ui_v2: false,
};

const BOOLEAN_FAULT_ITEMS: Array<{
  key: BooleanFaultKey;
  title: string;
  desc: string;
}> = [
  {
    key: 'order_500',
    title: '创建订单异常',
    desc: '订单计算时返回 500，后续查单和支付受阻',
  },
  {
    key: 'boundary_bug',
    title: '数量上限错误',
    desc: '购买 99 件时错误返回 422',
  },
  {
    key: 'contract_v2',
    title: '接口字段变更 (v2)',
    desc: '切换至 v2，新增币种并调整金额字段名',
  },
  {
    key: 'ui_v2',
    title: '页面定位变化',
    desc: '替换提交按钮和优惠券输入框的定位方式',
  },
];

export function TargetPage() {
  const { message } = AntdApp.useApp();
  const { session, projectEpoch, loading: sessionLoading, creating, createGuestSession } = useSession();

  const [faults, setFaults] = useState<Faults>(DEFAULT_FAULTS);
  const [latencyDraft, setLatencyDraft] = useState(0);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [iframeNonce, setIframeNonce] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const faultsSeqRef = useRef(0);

  const pid = session?.project_id ?? null;
  const publicTargetBase = session?.settings
    ? session.settings.public_target_base.replace(/\/$/, '')
    : '';

  const loadFaults = useCallback(async (projectId: number) => {
    const seq = ++faultsSeqRef.current;
    const { data, response } = await apiClient.GET(
      '/api/v1/projects/{pid}/target/faults',
      { params: { path: { pid: projectId } } },
    );
    if (seq === faultsSeqRef.current && response.ok && data) {
      const normalized: Faults = {
        order_500: Boolean(data.order_500),
        boundary_bug: Boolean(data.boundary_bug),
        latency_ms: data.latency_ms ?? 0,
        contract_v2: Boolean(data.contract_v2),
        ui_v2: Boolean(data.ui_v2),
      };
      setFaults(normalized);
      setLatencyDraft(normalized.latency_ms ?? 0);
    }
  }, []);

  useEffect(() => {
    faultsSeqRef.current += 1;
    setFaults(DEFAULT_FAULTS);
    setLatencyDraft(0);
    if (pid === null) return;
    void loadFaults(pid);
    setIframeNonce((prev) => prev + 1);
  }, [pid, projectEpoch, loadFaults]);

  const saveFaults = useCallback(
    async (nextFaults: Faults) => {
      if (pid === null) return;
      setSaving(true);
      try {
        const { data, response } = await apiClient.PUT(
          '/api/v1/projects/{pid}/target/faults',
          { params: { path: { pid } }, body: nextFaults },
        );
        if (response.ok && data) {
          const normalized: Faults = {
            order_500: Boolean(data.order_500),
            boundary_bug: Boolean(data.boundary_bug),
            latency_ms: data.latency_ms ?? 0,
            contract_v2: Boolean(data.contract_v2),
            ui_v2: Boolean(data.ui_v2),
          };
          setFaults(normalized);
          setLatencyDraft(normalized.latency_ms ?? 0);
          setIframeNonce((prev) => prev + 1);
          void message.success('故障开关已更新，右侧预览已刷新');
        }
      } finally {
        setSaving(false);
      }
    },
    [pid, message],
  );

  const handleEnableDemoFour = () => {
    void saveFaults({
      order_500: true,
      boundary_bug: true,
      contract_v2: true,
      ui_v2: true,
      latency_ms: faults.latency_ms ?? 0,
    });
  };

  const handleReset = async () => {
    if (pid === null) return;
    setResetting(true);
    try {
      const { response } = await apiClient.POST(
        '/api/v1/projects/{pid}/target/reset',
        { params: { path: { pid } } },
      );
      if (response.ok) {
        await loadFaults(pid);
        setIframeNonce((prev) => prev + 1);
        void message.success('已恢复全部故障开关为正常状态');
      }
    } finally {
      setResetting(false);
    }
  };

  if (sessionLoading) {
    return (
      <>
        <div className="intro"><div><h1>故障模拟</h1></div></div>
        <div className="empty">正在加载...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>故障模拟</h1>
            <div className="lead">在示例被测应用中模拟异常，验证精准回归与 AI 自愈</div>
          </div>
        </div>
        <div className="empty">
          <div className="mb">正在加载示例被测应用...</div>
          <button type="button" className="btn primary" disabled={creating} onClick={() => void createGuestSession()}>
            <StudioIcon name="play" size={15} />
            初始化示例数据
          </button>
        </div>
      </>
    );
  }

  const checkoutUrl = `${publicTargetBase}/checkout?_t=${iframeNonce}`;
  const openapiUrl = `${publicTargetBase}/openapi.json`;
  const currentLatency = faults.latency_ms ?? 0;
  const activeCount =
    BOOLEAN_FAULT_ITEMS.filter((item) => Boolean(faults[item.key])).length +
    (currentLatency > 0 ? 1 : 0);

  return (
    <>
      <div className="intro">
        <div>
          <h1>故障模拟</h1>
          <div className="lead">
            示例被测应用　·　已开启 {activeCount} / 5 项故障
          </div>
        </div>
        <div className="group">
          <button
            type="button"
            className="btn"
            disabled={saving || resetting}
            onClick={() => void handleReset()}
          >
            <StudioIcon name="refresh" size={15} />
            恢复正常
          </button>
          <button
            type="button"
            className="btn strong"
            disabled={saving || resetting}
            onClick={handleEnableDemoFour}
          >
            <StudioIcon name="zap" size={15} />
            一键开启演示 4 故障
          </button>
        </div>
      </div>

      <div className="cols faults">
        <section>
          <div className="head">
            <h2>
              <StudioIcon name="zap" size={18} />
              故障开关
            </h2>
            <div className="meta">仅影响当前沙箱</div>
          </div>

          {BOOLEAN_FAULT_ITEMS.map((item, i) => {
            const enabled = Boolean(faults[item.key]);
            return (
              <div key={item.key} className="listrow flag">
                <span className="mono muted">0{i + 1}</span>
                <div className="grow">
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label={item.title}
                  aria-checked={enabled}
                  className="switch"
                  disabled={saving || resetting}
                  onClick={() => void saveFaults({ ...faults, [item.key]: !enabled })}
                />
              </div>
            );
          })}

          <div className="listrow flag">
            <span className="mono muted">05</span>
            <div className="grow">
              <div className="between">
                <h3>响应延迟</h3>
                <span className="mono muted">{currentLatency} ms</span>
              </div>
              <p>模拟接口等待耗时，观察超时处理</p>
              <div className="row mt8" style={{ gap: 10 }}>
                <input
                  type="range"
                  className="cx-range"
                  min="0"
                  max="6000"
                  step="500"
                  aria-label="响应延迟"
                  value={Math.min(latencyDraft, 6000)}
                  onChange={(e) => setLatencyDraft(Number(e.target.value))}
                />
                <button
                  type="button"
                  className="btn mini"
                  disabled={saving || resetting}
                  onClick={() => void saveFaults({ ...faults, latency_ms: latencyDraft })}
                >
                  应用
                </button>
              </div>
            </div>
          </div>

          <div className="quote">
            切换开关后，可在右侧结算页试下单。数量上限故障可用 99 件复现。
          </div>
        </section>

        <section>
          <div className="head">
            <h2>
              <StudioIcon name="monitor" size={18} />
              结算页预览
            </h2>
            <div className="meta">
              <span className="mono">
                API {faults.contract_v2 ? 'v2.0' : 'v1.0'} · UI {faults.ui_v2 ? 'v2' : 'v1'}
              </span>
              <a className="link" href={openapiUrl} target="_blank" rel="noreferrer">
                接口文档
                <StudioIcon name="out" size={13} />
              </a>
            </div>
          </div>

          <div className="browser">
            <div className="address row">
              <i />
              <i />
              <i />
              <code>{publicTargetBase}/checkout</code>
              <button
                type="button"
                className="icon"
                aria-label="刷新预览"
                style={{ marginLeft: 'auto', width: 24, height: 24 }}
                onClick={() => setIframeNonce((prev) => prev + 1)}
              >
                <StudioIcon name="refresh" size={13} />
              </button>
            </div>
            <iframe
              ref={iframeRef}
              key={iframeNonce}
              src={checkoutUrl}
              title="模拟商店结算页实时预览"
              className="aitp-browser-iframe"
            />
          </div>
        </section>
      </div>
    </>
  );
}
