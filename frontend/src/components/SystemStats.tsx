import { Switch } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiSchemas } from '../api/client';
import type { Request } from '../api/useRequest';
import { LATEST_REPORT_PATH } from '../config/routes';
import { useSession } from '../contexts/SessionContext';
import type { RepositoryView } from './settings/repoConfig';
import { settingsClient } from './settings/settingsApi';
import './settings/settings.css';
import { SyncOverview } from './settings/SyncOverview';
import { StudioIcon } from './StudioIcon';
import { ActionButton, HelpTip, MetaList, StatusBadge, TechDetails } from './ui';

type Health = ApiSchemas['Health'];
type Stats = ApiSchemas['Stats'];

const REFRESH_MS = 10_000;

const SERVICES: Array<{ key: keyof Health; name: string; tech?: string }> = [
  { key: 'db', name: '数据库', tech: 'PostgreSQL + pgvector' },
  { key: 'redis', name: '任务队列', tech: 'Redis 7 (noeviction)' },
  { key: 'worker', name: '执行服务', tech: 'ARQ + Playwright Worker' },
  { key: 'target', name: '示例被测应用' },
];

async function fetchHealth(signal: AbortSignal): Promise<Health | null> {
  const { data, error } = await settingsClient.GET('/api/v1/system/health', { signal });
  // 有服务异常时接口返回 503，内容仍是各项服务的状态；网关返回的错误页不包含这些字段
  const body: unknown = data ?? error;
  return typeof body === 'object' && body !== null && 'db' in body ? (body as Health) : null;
}

async function fetchStats(signal: AbortSignal): Promise<Stats | null> {
  const { data } = await settingsClient.GET('/api/v1/system/stats', { signal });
  return data ?? null;
}

interface Snapshot {
  health: Health | null;
  stats: Stats | null;
  updatedAt: Date | null;
  /** 最近一次刷新是否有内容没有取到；此时保留上一次的结果 */
  failed: boolean;
}

function useSystemStats(autoRefresh: boolean) {
  // 运行数据需要登录或只读身份才能读取
  const hasSession = Boolean(useSession().session);
  const [snapshot, setSnapshot] = useState<Snapshot>({
    health: null,
    stats: null,
    updatedAt: null,
    failed: false,
  });
  const [loading, setLoading] = useState(true);
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    const [health, stats] = await Promise.all([
      fetchHealth(controller.signal).catch(() => null),
      hasSession ? fetchStats(controller.signal).catch(() => null) : null,
    ]);
    if (controller.signal.aborted) return;
    const failed = health === null || (hasSession && stats === null);
    setSnapshot((prev) => ({
      health: health ?? prev.health,
      stats: stats ?? prev.stats,
      updatedAt: failed ? prev.updatedAt : new Date(),
      failed,
    }));
    setLoading(false);
  }, [hasSession]);

  useEffect(() => {
    void refresh();
    return () => controllerRef.current?.abort();
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, refresh]);

  return { ...snapshot, loading, refresh, hasSession };
}

function formatExpiry(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

/** 服务状态、配额与用量。账号菜单的抽屉和「项目设置 → 系统统计」共用。 */
export function SystemStats({
  repositories,
  onNavigate,
}: {
  /** 传入时显示各仓库自动化资源的同步情况 */
  repositories?: Request<RepositoryView[]>;
  /** 点击链接离开当前页面时调用 */
  onNavigate?: () => void;
}) {
  const { session, refreshSession } = useSession();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [syncVersion, setSyncVersion] = useState(0);
  const { health, stats, updatedAt, failed, loading, refresh, hasSession } =
    useSystemStats(autoRefresh);
  // 只读身份的配额和 AI 模式是占位值，不展示
  const account = session && !session.readonly ? session : null;
  const firstLoad = loading && !health && !stats;

  // 自动刷新只更新服务状态和用量；配额、AI 模式和各仓库的同步记录变化较慢，手动刷新时才重新读取
  const refreshAll = () => {
    void refresh();
    void refreshSession();
    repositories?.reload();
    setSyncVersion((version) => version + 1);
  };

  return (
    <div className="ds-page">
      <div className="ds-between">
        <label className="ds-row ds-hint">
          <Switch
            size="small"
            aria-label="每 10 秒自动刷新"
            checked={autoRefresh}
            onChange={setAutoRefresh}
          />
          每 10 秒自动刷新
        </label>
        <div className="ds-row">
          {updatedAt ? (
            <span className="ds-count">
              更新 {updatedAt.toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          ) : null}
          <ActionButton
            size="small"
            icon={<StudioIcon name="refresh" size={13} />}
            onClick={refreshAll}
          >
            刷新
          </ActionButton>
        </div>
      </div>
      {failed ? (
        <p className="ds-error" role="alert">
          {updatedAt
            ? '有内容没有刷新成功，下面可能是较早的结果。'
            : '有内容没有加载成功，请稍后刷新。'}
        </p>
      ) : null}

      <section className="ds-field">
        <h2 className="ds-heading">服务状态</h2>
        <ul className="ds-list" aria-label="服务状态">
          {SERVICES.map(({ key, name, tech }) => {
            const value = health?.[key];
            return (
              <li key={key} className="ds-list-item">
                <div className="ds-list-main">
                  <div className="ds-list-title">{name}</div>
                  {tech ? <div className="ds-list-sub">{tech}</div> : null}
                </div>
                {value ? (
                  <StatusBadge
                    status={value === 'ok' ? 'passed' : 'failed'}
                    label={value === 'ok' ? '正常' : '异常'}
                  />
                ) : (
                  <StatusBadge status="neutral" label={firstLoad ? '正在检查' : '未获取到'} />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {account ? (
        <section className="ds-field">
          <h2 className="ds-heading">当前项目与配额</h2>
          <MetaList
            dense
            items={[
              {
                label: '项目编号',
                value: account.sandbox_id ? (
                  <span data-testid="sandbox-id">{account.sandbox_id}</span>
                ) : null,
                mono: true,
              },
              { label: 'AI 剩余次数', value: account.quota.ai_remaining },
              { label: '运行剩余次数', value: account.quota.runs_remaining },
              { label: '到期时间', value: formatExpiry(account.expires_at) },
            ]}
          />
        </section>
      ) : null}

      <section className="ds-field">
        <div className="ds-row">
          <h2 className="ds-heading">运行与 AI 用量</h2>
          <HelpTip>
            Token 用量统计的是整个平台，每天北京时间 8:00 重新计算。达到每日上限后，AI
            只能返回已缓存的结果。
          </HelpTip>
        </div>
        {stats ? (
          <MetaList
            dense
            items={[
              { label: '排队任务', value: stats.queue_length },
              { label: '正在使用的浏览器', value: `${stats.ui_in_use} / ${stats.ui_concurrency}` },
              {
                label: '今日 Token 用量（全站）',
                value: stats.tokens_today.toLocaleString('zh-CN'),
              },
              {
                label: 'AI 模式',
                value: account
                  ? account.llm_mode === 'live'
                    ? '实时调用'
                    : '仅使用缓存结果'
                  : null,
              },
            ]}
          />
        ) : (
          <p className="ds-hint">
            {!hasSession
              ? '登录后可以查看排队任务和 AI 用量。'
              : loading
                ? '正在加载…'
                : '暂未获取到系统监控指标'}
          </p>
        )}
        {hasSession ? (
          <p className="ds-hint">
            单次测试的模型调用次数和缓存命中率，见
            <Link to={LATEST_REPORT_PATH} onClick={onNavigate}>
              测试报告
            </Link>
            底部。
          </p>
        ) : null}
      </section>

      {repositories ? (
        <SyncOverview repositories={repositories} version={syncVersion} />
      ) : null}

      <TechDetails>
        <MetaList
          dense
          columns={1}
          items={[
            {
              label: '健康检查',
              value: health
                ? SERVICES.map(({ key }) => `${key}=${health[key]}`).join(' · ')
                : null,
              mono: true,
            },
            { label: '队列名称', value: 'arq:queue', mono: true },
            { label: 'AI 模式', value: account?.llm_mode, mono: true },
            {
              label: '浏览器并发控制',
              value:
                '浏览器单例 + Context 隔离 + Redis 双层信号量（2C4G 防 OOM 保护，超额任务排队不拒绝）。',
            },
          ]}
        />
      </TechDetails>
    </div>
  );
}
