import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DashboardOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Button,
  Card,
  Drawer,
  Empty,
  Progress,
  Skeleton,
  Space,
  Switch,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { MetaList } from './ui';

type Health = ApiSchemas['Health'];
type Stats = ApiSchemas['Stats'];

export interface SystemStatsDrawerProps {
  open: boolean;
  onClose: () => void;
}

const monitorClient = createApiClient({
  silentStatuses: [401, 503],
});

const HEALTH_ITEMS: Array<{ key: keyof Health; label: string }> = [
  { key: 'db', label: 'PostgreSQL + pgvector' },
  { key: 'redis', label: 'Redis 7 (noeviction)' },
  { key: 'worker', label: 'ARQ + Playwright Worker' },
  { key: 'target', label: '示例被测应用 (Target)' },
];

function formatTokens(count: number): string {
  return count.toLocaleString('zh-CN');
}

function formatUpdatedAt(date: Date | null): string {
  if (!date) return '--';
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

function formatExpiry(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

export function SystemStatsDrawer({ open, onClose }: SystemStatsDrawerProps) {
  const { session } = useSession();
  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const hasSession = Boolean(session);

  const fetchMonitorData = useCallback(async () => {
    setLoading(true);
    try {
      const healthReq = monitorClient.GET('/api/v1/system/health');
      const statsReq = hasSession
        ? monitorClient.GET('/api/v1/system/stats')
        : Promise.resolve(null);

      const [healthRes, statsRes] = await Promise.all([healthReq, statsReq]);
      if (healthRes.data) {
        setHealth(healthRes.data);
      }
      if (statsRes?.response.ok && statsRes.data) {
        setStats(statsRes.data);
      } else if (!hasSession) {
        setStats(null);
      }
      setUpdatedAt(new Date());
    } catch {
      // Keep previous snapshot on transient failure
    } finally {
      setLoading(false);
    }
  }, [hasSession]);

  useEffect(() => {
    if (!open) return undefined;
    void fetchMonitorData();
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => {
      void fetchMonitorData();
    }, 10_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [open, autoRefresh, fetchMonitorData]);

  const uiPct =
    stats && stats.ui_concurrency > 0
      ? Math.min(100, Math.round((stats.ui_in_use / stats.ui_concurrency) * 100))
      : 0;
  const uiStrokeColor =
    uiPct >= 100
      ? 'var(--fail-fg)'
      : uiPct >= 50
        ? 'var(--heal-fg)'
        : 'var(--accent-indigo)';

  return (
    <Drawer
      title={
        <Space size={8}>
          <DashboardOutlined style={{ color: 'var(--accent-indigo)' }} />
          <span>系统运行状态监控</span>
        </Space>
      }
      open={open}
      onClose={onClose}
      width={460}
      destroyOnClose={false}
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div className="aitp-stats-toolbar">
          <Space size={8} wrap>
            <Switch
              size="small"
              checked={autoRefresh}
              onChange={(checked) => setAutoRefresh(checked)}
            />
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              每 10 秒自动刷新
            </span>
          </Space>
          <Space size={8}>
            <span
              className="font-mono tabular-nums"
              style={{ fontSize: 11.5, color: 'var(--text-muted)' }}
            >
              更新 {formatUpdatedAt(updatedAt)}
            </span>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void fetchMonitorData()}
            >
              刷新
            </Button>
          </Space>
        </div>

        <Card size="small" title="核心服务健康检查">
          {!health && loading ? (
            <Skeleton active paragraph={{ rows: 3 }} />
          ) : (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              {HEALTH_ITEMS.map((item) => {
                const value = health?.[item.key] ?? 'unknown';
                const ok = value === 'ok';
                return (
                  <div key={item.key} className="aitp-health-row">
                    <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                      {item.label}
                    </span>
                    <span className={ok ? 'pill-pass font-mono' : 'pill-fail font-mono'}>
                      {ok ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                      {value}
                    </span>
                  </div>
                );
              })}
            </Space>
          )}
        </Card>

        {session && !session.readonly ? (
          <Card size="small" title="当前项目与配额">
            <MetaList
              dense
              items={[
                {
                  label: '项目编号',
                  value: session.sandbox_id ? (
                    <span data-testid="sandbox-id">{session.sandbox_id}</span>
                  ) : null,
                  mono: true,
                },
                { label: 'AI 剩余次数', value: session.quota.ai_remaining },
                { label: '运行剩余次数', value: session.quota.runs_remaining },
                { label: '到期时间', value: formatExpiry(session.expires_at) },
              ]}
            />
          </Card>
        ) : null}

        {!session ? (
          <Card size="small" title="实时调度与配额监控">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="请先登录正式账号查看实时调度与配额"
            >
              <Button type="primary" href="/aitp?view=demo">
                查看 DevFlow 只读报告
              </Button>
            </Empty>
          </Card>
        ) : !stats && loading ? (
          <Card size="small">
            <Skeleton active paragraph={{ rows: 5 }} />
          </Card>
        ) : stats ? (
          <div className="aitp-stats-grid">
            <Card size="small" className="aitp-kpi-card">
              <div className="aitp-kpi-label">
                <span>队列长度</span>
                <span className={stats.queue_length > 0 ? 'pill-heal' : 'pill-pass'}>
                  {stats.queue_length > 0 ? '排队中' : '空闲'}
                </span>
              </div>
              <div className="kpi-value">{stats.queue_length}</div>
              <div className="aitp-kpi-foot">
                <span className="pill-info font-mono">arq:queue</span>
              </div>
            </Card>

            <Card
              size="small"
              className="aitp-kpi-card"
              style={{ gridColumn: '1 / -1' }}
            >
              <div className="aitp-kpi-label">
                <span>UI 浏览器信号量占用</span>
                <span className="pill-cyan font-mono tabular-nums">
                  {stats.ui_in_use} / {stats.ui_concurrency}
                </span>
              </div>
              <Progress
                percent={uiPct}
                strokeColor={uiStrokeColor}
                trailColor="var(--bg-elevated)"
                size="small"
              />
              <Typography.Paragraph
                style={{
                  marginTop: 6,
                  marginBottom: 0,
                  fontSize: 12,
                  color: 'var(--text-muted)',
                }}
              >
                浏览器单例 + Context 隔离 + Redis 双层信号量（2C4G 防 OOM 保护，超额任务排队不拒绝）。
              </Typography.Paragraph>
            </Card>

            <Card
              size="small"
              className="aitp-kpi-card"
              style={{ gridColumn: '1 / -1' }}
            >
              <div className="aitp-kpi-label">
                <span>今日全站 Token 用量</span>
                <span
                  className={
                    session.llm_mode === 'live' ? 'pill-pass' : 'pill-heal'
                  }
                >
                  {session.llm_mode === 'live' ? 'live' : 'cache_only'}
                </span>
              </div>
              <div className="kpi-value" style={{ fontSize: 26 }}>
                {formatTokens(stats.tokens_today)}
              </div>
              <div className="aitp-kpi-foot">
                <span className="pill-info">
                  达每日预算上限后自动切换为仅缓存回放模式
                </span>
              </div>
            </Card>
          </div>
        ) : (
          <Card size="small">
            <Empty description="暂未获取到系统监控指标" />
          </Card>
        )}
      </Space>
    </Drawer>
  );
}
