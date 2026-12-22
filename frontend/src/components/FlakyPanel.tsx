import { Alert, App as AntdApp, Popconfirm, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../api/client';
import { RequestError, unwrap, type ErrorMessages } from '../api/requestErrors';
import { useSession } from '../contexts/SessionContext';
import { RESULT_STATUS_TERMS, translateTerm } from '../i18n/terms';
import { StudioIcon } from './StudioIcon';
import { formatDateTime } from './symbolUtils';
import { ActionButton, EmptyState, HelpTip, StatusBadge, type StatusView } from './ui';

type FlakyItem = ApiSchemas['Item'];
type FlakyFilter = 'all' | 'quarantined' | 'active' | 'risk';

/** 失败原因在面板内说明，这些状态码不再弹出全局提示 */
const flakyClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 422, 429, 500, 502, 503, 504],
});

const ERROR_MESSAGES: ErrorMessages = [
  [/Unknown test identity/i, '没有找到这条用例，请刷新后重试。'],
];

const RISK_SCORE = 0.3;
/** 自动隔离的用例连续这么多次首次通过后自动恢复，与后端规则一致 */
const AUTO_RELEASE_PASSES = 10;

const isRisky = (item: FlakyItem) => !item.quarantined && item.score >= RISK_SCORE;

function describeItem(item: FlakyItem): StatusView {
  if (item.quarantined) {
    return {
      kind: 'pending_review',
      label: `已隔离 · ${item.source === 'auto' ? '自动隔离' : '手动隔离'}`,
    };
  }
  return isRisky(item)
    ? { kind: 'flaky_passed', label: '高风险' }
    : { kind: 'neutral', label: '观察中' };
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function shortKey(key: string): string {
  if (key.length <= 18) return key;
  return `${key.slice(0, 10)}…${key.slice(-6)}`;
}

/** 一次执行的颜色和说明；说明同时用于气泡和读屏 */
function describeRun(entry: Record<string, unknown>): { cls: string; title: string } {
  const status = typeof entry.status === 'string' ? entry.status : '';
  const retries = typeof entry.retry_count === 'number' ? entry.retry_count : 0;
  const time = typeof entry.created_at === 'string' ? ` · ${formatDateTime(entry.created_at)}` : '';
  if (status === 'passed') {
    return retries > 0
      ? { cls: 'warn', title: `重试 ${retries} 次后通过${time}` }
      : { cls: 'ok', title: `首次通过${time}` };
  }
  const label = translateTerm(RESULT_STATUS_TERMS, status, '结果未知');
  const failed = status === 'failed' || status === 'error';
  return {
    cls: failed ? 'bad' : status === 'healed' ? 'ok' : 'muted',
    title: `${label}${failed && retries > 0 ? `，重试 ${retries} 次` : ''}${time}`,
  };
}

function RecentRuns({ item }: { item: FlakyItem }) {
  if (item.recent.length === 0) return null;
  return (
    <div className="ds-row" style={{ gap: 6, marginTop: 8 }}>
      <span className="ds-list-sub">近期执行（从旧到新）</span>
      {[...item.recent].reverse().map((entry, index) => {
        const run = describeRun(entry);
        return (
          <Tooltip key={index} title={run.title}>
            <span
              role="img"
              aria-label={run.title}
              className={`dot ${run.cls}`}
              style={{ width: 9, height: 9 }}
            />
          </Tooltip>
        );
      })}
    </div>
  );
}

function Metrics({ item }: { item: FlakyItem }) {
  // 释放隔离后会重新统计；没有样本时各项都是 0，不能当作稳定
  if (item.sample_size === 0) return <div className="ds-list-sub">还没有可统计的执行结果</div>;
  const passes =
    item.quarantined && item.source === 'auto'
      ? `${item.consecutive_passes} / ${AUTO_RELEASE_PASSES} 次`
      : `${item.consecutive_passes} 次`;
  return (
    <div className="ds-row ds-list-sub tabular-nums" style={{ gap: '4px 16px' }}>
      <span>统计 {item.sample_size} 次执行</span>
      <span>重试后通过 {formatPct(item.retry_pass_rate)}</span>
      <span>同一提交结果不一致 {formatPct(item.flip_rate)}</span>
      <span>不稳定程度 {item.score.toFixed(2)}</span>
      <span>连续首次通过 {passes}</span>
    </div>
  );
}

export function FlakyPanel() {
  const { message } = AntdApp.useApp();
  const { session, isReadOnly, projectEpoch } = useSession();

  /** 还没有加载成功时为 null，与「没有记录」区分 */
  const [items, setItems] = useState<FlakyItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FlakyFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [actingKey, setActingKey] = useState<string | null>(null);

  const seqRef = useRef(0);
  /** 切换项目后加一，用来丢弃上一个项目还没有完成的操作 */
  const scopeRef = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const pid = session?.project_id ?? null;

  const loadFlaky = useCallback(async (projectId: number) => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const data = await unwrap(
        flakyClient.GET('/api/v1/projects/{pid}/flaky', { params: { path: { pid: projectId } } }),
        '不稳定用例加载失败，请稍后重试。',
      );
      if (seq !== seqRef.current) return;
      setItems(data);
      setError(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err instanceof RequestError ? err.message : '网络异常，请稍后重试。');
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItems(null);
    setError(null);
    setActingKey(null);
    if (pid !== null) void loadFlaky(pid);
    // 切换项目或离开页面后，丢弃还没有完成的请求和操作
    return () => {
      seqRef.current += 1;
      scopeRef.current += 1;
    };
  }, [pid, projectEpoch, loadFlaky]);

  const counts = useMemo(() => {
    const list = items ?? [];
    const quarantined = list.filter((item) => item.quarantined).length;
    return {
      all: list.length,
      quarantined,
      active: list.length - quarantined,
      risk: list.filter(isRisky).length,
    };
  }, [items]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (filter === 'quarantined' && !item.quarantined) return false;
      if (filter === 'active' && item.quarantined) return false;
      if (filter === 'risk' && !isRisky(item)) return false;
      return !q || item.title.toLowerCase().includes(q) || item.test_key.toLowerCase().includes(q);
    });
  }, [items, filter, keyword]);

  const toggleQuarantine = async (item: FlakyItem) => {
    if (pid === null || isReadOnly || actingKey !== null) return;
    const scope = scopeRef.current;
    const options = { params: { path: { pid } }, body: { test_key: item.test_key } };
    setActingKey(item.test_key);
    try {
      await (item.quarantined
        ? unwrap(
            flakyClient.POST('/api/v1/projects/{pid}/flaky/release', options),
            '释放隔离失败，请稍后重试。',
            ERROR_MESSAGES,
          )
        : unwrap(
            flakyClient.POST('/api/v1/projects/{pid}/flaky/quarantine', options),
            '隔离失败，请稍后重试。',
            ERROR_MESSAGES,
          ));
      if (scope !== scopeRef.current) return;
      void message.success(
        item.quarantined
          ? '已释放隔离，稳定性重新开始统计，之后的失败会阻断 CI。'
          : '已隔离，之后的失败不再计入门禁。执行异常或测试命令非零退出时，CI 仍会阻断。',
      );
      await loadFlaky(pid);
    } catch (err) {
      // 网络错误由请求客户端统一提示
      if (scope === scopeRef.current && err instanceof RequestError) void message.error(err.message);
    } finally {
      if (scope === scopeRef.current) setActingKey(null);
    }
  };

  const clearFilters = () => {
    setFilter('all');
    setKeyword('');
    searchRef.current?.focus();
  };

  if (pid === null) {
    return <EmptyState title="还没有选择项目" reason="请先创建或选择一个项目。" />;
  }

  return (
    <div className="ds-page" style={{ gap: 16 }}>
      <div className="ds-between" style={{ alignItems: 'center' }}>
        <div className="ds-row">
          <h2 className="ds-heading">不稳定用例</h2>
          <HelpTip label="隔离规则说明">
            隔离后的用例仍会执行并保留结果，它的失败不再计入门禁，也不会触发自动修复。但出现执行异常、数据清理失败，或测试命令非零退出时，CI
            仍会阻断。自动隔离的用例连续{' '}
            {AUTO_RELEASE_PASSES} 次首次通过后自动恢复，手动隔离的需要人工释放。重试后才通过、同一提交结果不一致的次数越多，不稳定程度越高。
          </HelpTip>
        </div>
        <ActionButton
          size="small"
          icon={<StudioIcon name="refresh" size={13} />}
          loading={loading}
          onClick={() => void loadFlaky(pid)}
        >
          刷新
        </ActionButton>
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <ActionButton size="small" loading={loading} onClick={() => void loadFlaky(pid)}>
              重试
            </ActionButton>
          }
        />
      ) : null}

      {items === null ? (
        error ? null : (
          <p className="ds-hint">正在加载不稳定用例…</p>
        )
      ) : items.length === 0 ? (
        <EmptyState
          title="还没有稳定性统计"
          reason="CI 上报测试结果后，这里会列出每条用例的重试和失败情况。"
        />
      ) : (
        <>
          <div className="ds-between" style={{ alignItems: 'center' }}>
            <div className="seg wrap" role="group" aria-label="按状态筛选">
              {(
                [
                  ['all', `全部 ${counts.all}`],
                  ['quarantined', `已隔离 ${counts.quarantined}`],
                  ['risk', `高风险 ${counts.risk}`],
                  ['active', `未隔离 ${counts.active}`],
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
            <input
              ref={searchRef}
              type="search"
              className="input"
              aria-label="搜索用例名称或标识"
              placeholder="搜索用例名称或标识"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              style={{ width: 240, maxWidth: '100%' }}
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              compact
              title="没有符合条件的用例"
              action={<ActionButton onClick={clearFilters}>清除筛选</ActionButton>}
            />
          ) : (
            <div>
              {filtered.map((item) => {
                const status = describeItem(item);
                const acting = actingKey === item.test_key;
                return (
                  <div
                    key={item.test_key}
                    className="listrow wrap"
                    style={{ alignItems: 'flex-start' }}
                  >
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <div className="ds-row" style={{ marginBottom: 4 }}>
                        <b className="ds-list-title">{item.title}</b>
                        <StatusBadge status={status.kind} label={status.label} />
                      </div>
                      <Metrics item={item} />
                      <RecentRuns item={item} />
                      <div style={{ marginTop: 6 }}>
                        <Tooltip title={item.test_key}>
                          <span className="mono muted">{shortKey(item.test_key)}</span>
                        </Tooltip>
                      </div>
                    </div>

                    {isReadOnly ? null : (
                      <Popconfirm
                        title={item.quarantined ? '释放这条用例的隔离？' : '隔离这条用例？'}
                        description={
                          <div style={{ maxWidth: 280 }}>
                            {item.quarantined
                              ? `释放后重新统计稳定性，之后的失败会阻断 CI。${
                                  item.source === 'auto'
                                    ? `不手动释放时，连续 ${AUTO_RELEASE_PASSES} 次首次通过后也会自动释放。`
                                    : ''
                                }`
                              : '隔离后用例仍会执行，失败不再计入门禁，也不会触发自动修复。执行异常、数据清理失败或测试命令非零退出时，CI 仍会阻断。手动隔离需要人工释放。'}
                          </div>
                        }
                        okText={item.quarantined ? '确认释放' : '确认隔离'}
                        cancelText="取消"
                        onConfirm={() => void toggleQuarantine(item)}
                      >
                        <ActionButton
                          size="small"
                          loading={acting}
                          disabled={actingKey !== null && !acting}
                        >
                          {item.quarantined ? '释放隔离' : '隔离观察'}
                        </ActionButton>
                      </Popconfirm>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
