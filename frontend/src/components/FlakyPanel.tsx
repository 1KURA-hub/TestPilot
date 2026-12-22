import { App as AntdApp, Popconfirm, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { StudioIcon } from './StudioIcon';

type FlakyItem = ApiSchemas['Item'];
type FlakyFilter = 'all' | 'quarantined' | 'active' | 'risk';

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function shortKey(key: string): string {
  if (key.length <= 18) return key;
  return `${key.slice(0, 10)}…${key.slice(-6)}`;
}

function recentDotMeta(entry: Record<string, unknown>): { cls: string; title: string } {
  const status = String(entry.status ?? 'unknown');
  const retries = typeof entry.retry_count === 'number' ? entry.retry_count : 0;
  const created = typeof entry.created_at === 'string' ? entry.created_at : '';
  if (status === 'passed' && retries > 0) {
    return { cls: 'warn', title: `重试 ${retries} 次后通过${created ? ` · ${created}` : ''}` };
  }
  if (status === 'passed') {
    return { cls: 'ok', title: `首次通过${created ? ` · ${created}` : ''}` };
  }
  if (status === 'failed' || status === 'error') {
    return { cls: 'bad', title: `失败（${status}）${retries ? `，重试 ${retries} 次` : ''}${created ? ` · ${created}` : ''}` };
  }
  return { cls: 'muted', title: `${status}${created ? ` · ${created}` : ''}` };
}

export function FlakyPanel() {
  const { message } = AntdApp.useApp();
  const { session, isGuest, isReadOnly, projectEpoch } = useSession();
  const readOnly = isGuest || isReadOnly;

  const [items, setItems] = useState<FlakyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<FlakyFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [actingKey, setActingKey] = useState<string | null>(null);

  const seqRef = useRef(0);
  const pid = session?.project_id ?? null;

  const loadFlaky = useCallback(async (projectId: number) => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const { data, response } = await apiClient.GET('/api/v1/projects/{pid}/flaky', {
        params: { path: { pid: projectId } },
      });
      if (seq === seqRef.current && response.ok && data) {
        setItems(data);
      }
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    seqRef.current += 1;
    setItems([]);
    setActingKey(null);
    if (pid === null) return;
    void loadFlaky(pid);
  }, [pid, projectEpoch, loadFlaky]);

  const counts = useMemo(() => {
    let quarantined = 0;
    let risk = 0;
    for (const item of items) {
      if (item.quarantined) quarantined += 1;
      if (!item.quarantined && item.score >= 0.3) risk += 1;
    }
    return {
      all: items.length,
      quarantined,
      active: items.length - quarantined,
      risk,
    };
  }, [items]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'quarantined' && !item.quarantined) return false;
      if (filter === 'active' && item.quarantined) return false;
      if (filter === 'risk' && (item.quarantined || item.score < 0.3)) return false;
      if (!q) return true;
      return item.title.toLowerCase().includes(q) || item.test_key.toLowerCase().includes(q);
    });
  }, [items, filter, keyword]);

  const handleQuarantine = async (testKey: string) => {
    if (pid === null || readOnly || actingKey !== null) return;
    setActingKey(testKey);
    try {
      const { response } = await apiClient.POST('/api/v1/projects/{pid}/flaky/quarantine', {
        params: { path: { pid } },
        body: { test_key: testKey },
      });
      if (response.ok) {
        void message.success('已隔离该用例：后续仍会执行，单独失败不阻断门禁');
        await loadFlaky(pid);
      }
    } finally {
      setActingKey(null);
    }
  };

  const handleRelease = async (testKey: string) => {
    if (pid === null || readOnly || actingKey !== null) return;
    setActingKey(testKey);
    try {
      const { response } = await apiClient.POST('/api/v1/projects/{pid}/flaky/release', {
        params: { path: { pid } },
        body: { test_key: testKey },
      });
      if (response.ok) {
        void message.success('已释放隔离：统计窗口已重置，失败将重新参与门禁');
        await loadFlaky(pid);
      }
    } finally {
      setActingKey(null);
    }
  };

  if (pid === null) {
    return <div className="empty">请先创建或选择一个项目</div>;
  }

  return (
    <div>
      <div className="between wrap mb" style={{ gap: 10 }}>
        <div className="seg" role="group" aria-label="Flaky 状态筛选">
          {(
            [
              ['all', `全部 ${counts.all}`],
              ['quarantined', `已隔离 ${counts.quarantined}`],
              ['risk', `高风险 ${counts.risk}`],
              ['active', `观察中 ${counts.active}`],
            ] as Array<[FlakyFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              className={filter === key ? 'active' : ''}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <input
            type="text"
            className="input"
            aria-label="搜索测试名称或 test_key"
            placeholder="搜索标题或 test_key"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            style={{ width: 220 }}
          />
          <button
            type="button"
            className="btn mini"
            disabled={loading}
            onClick={() => void loadFlaky(pid)}
          >
            <StudioIcon name="refresh" size={13} />
            刷新
          </button>
        </div>
      </div>

      <div className="sm sub mb">
        按 <code>test_key</code> 唯一区分同名测试。隔离后用例仍会执行并保留历史状态，仅其自身失败不阻断 CI 门禁、不触发自动修复；其他未隔离失败仍会阻断。自动隔离在连续 10 次首次通过后可自动释放，手动隔离需人工释放。
        {readOnly ? '（当前为只读模式，仅支持查看）' : ''}
      </div>

      {loading && items.length === 0 ? (
        <div className="empty">正在加载 Flaky 统计...</div>
      ) : filtered.length === 0 ? (
        <div className="empty">
          {items.length === 0 ? '暂无不稳定测试统计记录' : '当前筛选条件下无匹配测试'}
        </div>
      ) : (
        filtered.map((item) => {
          const isAuto = item.source === 'auto';
          const busy = actingKey === item.test_key;
          return (
            <div
              key={item.test_key}
              className="listrow between wrap"
              style={{ padding: '16px 4px', cursor: 'default', gap: 14, alignItems: 'flex-start' }}
            >
              <div style={{ minWidth: 260, flex: 1 }}>
                <div className="row wrap" style={{ gap: 8, marginBottom: 4 }}>
                  <b>{item.title}</b>
                  {item.quarantined ? (
                    <span className="pill warn">
                      已隔离 · {isAuto ? '自动隔离' : '手动隔离'}
                    </span>
                  ) : item.score >= 0.3 ? (
                    <span className="pill bad">高风险</span>
                  ) : (
                    <span className="pill">观察中</span>
                  )}
                  <Tooltip title={item.test_key}>
                    <span className="mono muted" style={{ fontSize: 11.5 }}>
                      {shortKey(item.test_key)}
                    </span>
                  </Tooltip>
                </div>

                <div className="row wrap sm sub" style={{ gap: 14, marginTop: 6 }}>
                  <span>
                    样本量 <b className="mono">{item.sample_size}</b>
                  </span>
                  <span>
                    翻转率 <b className="mono">{formatPct(item.flip_rate)}</b>
                  </span>
                  <span>
                    重试通过率 <b className="mono">{formatPct(item.retry_pass_rate)}</b>
                  </span>
                  <span>
                    综合分 <b className="mono">{item.score.toFixed(2)}</b>
                  </span>
                  <span>
                    连续首次通过{' '}
                    <b className="mono">
                      {item.quarantined && isAuto
                        ? `${item.consecutive_passes} / 10`
                        : item.consecutive_passes}
                    </b>
                  </span>
                </div>

                <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                  <span className="sm muted">近期执行：</span>
                  {item.recent && item.recent.length > 0 ? (
                    [...item.recent].reverse().map((r, idx) => {
                      const meta = recentDotMeta(r);
                      return (
                        <Tooltip key={idx} title={meta.title}>
                          <span
                            className={`dot ${meta.cls}`}
                            style={{ width: 9, height: 9, display: 'inline-block', borderRadius: '50%' }}
                          />
                        </Tooltip>
                      );
                    })
                  ) : (
                    <span className="sm muted">无记录</span>
                  )}
                </div>
              </div>

              <div className="row" style={{ gap: 8, alignSelf: 'center' }}>
                {readOnly ? null : item.quarantined ? (
                  <Popconfirm
                    title="释放该用例的隔离状态？"
                    description={
                      isAuto
                        ? '释放后将重置 Flaky 统计窗口，后续失败将重新阻断 CI 门禁（自动隔离也会在连续 10 次首次通过后自动释放）。'
                        : '该用例为手动隔离，需人工确认释放。释放后统计窗口重置，后续失败将重新阻断 CI 门禁。'
                    }
                    okText="确认释放"
                    cancelText="取消"
                    onConfirm={() => void handleRelease(item.test_key)}
                  >
                    <button type="button" className="btn mini" disabled={busy}>
                      {busy ? '处理中...' : '释放隔离'}
                    </button>
                  </Popconfirm>
                ) : (
                  <Popconfirm
                    title="隔离该不稳定用例？"
                    description="隔离后用例仍会执行并保留真实失败状态，但单独失败不再阻断 CI 门禁、不触发自动修复；其他未隔离失败仍会阻断。手动隔离需人工释放。"
                    okText="确认隔离"
                    cancelText="取消"
                    onConfirm={() => void handleQuarantine(item.test_key)}
                  >
                    <button type="button" className="btn mini" disabled={busy}>
                      {busy ? '处理中...' : '隔离观察'}
                    </button>
                  </Popconfirm>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
