import { DevFlowRunPanel } from '../components/DevFlowRunPanel';
import { ExclamationCircleOutlined } from '@ant-design/icons';
import { Input, Modal, Popconfirm, Popover, Tooltip } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { silentApiClient } from '../api/client';
import { CreateProjectModal, LoginModal } from '../components/AuthProjectModals';
import { StudioIcon, StudioLogo, type StudioIconName } from '../components/StudioIcon';
import { SystemStatsDrawer } from '../components/SystemStatsDrawer';
import { useSession } from '../contexts/SessionContext';
import { HOME_PATH } from '../config/routes';
import { useThemeMode, type AccentTone } from '../contexts/ThemeContext';

const REPORT_PATH_REGEX = /^\/runs\/([^/]+)\/report$/;
const BUILD_GROUP_PATH_REGEX = /^\/build-groups\/([^/]+)$/;
const SCENARIO_PATH_REGEX = /^\/scenarios\/([^/]+)$/;
const GENERATION_PATH_REGEX = /^\/generations\/([^/]+)$/;

interface NavEntry {
  key: string;
  label: string;
  icon: StudioIconName;
  showCount?: boolean;
}

const NAV_GROUPS: Array<{ title: string; items: NavEntry[] }> = [
  {
    title: '工作空间',
    items: [
      { key: HOME_PATH, label: '项目总览', icon: 'home' },
      { key: '/runs', label: '执行中心', icon: 'runs' },
      { key: '/build-groups', label: '构建报告', icon: 'layers' },
      { key: '/runs/latest/report', label: '测试报告', icon: 'report' },
    ],
  },
  {
    title: '测试管理',
    items: [
      { key: '/cases', label: '测试用例', icon: 'cases', showCount: true },
      { key: '/scenarios', label: '增量测试设计', icon: 'spark' },
      { key: '/knowledge', label: 'RAG 知识库', icon: 'book' },
    ],
  },
  {
    title: '质量工具',
    items: [
      { key: '/regression', label: '变更回归', icon: 'branch' },
      { key: '/target', label: '故障模拟', icon: 'zap' },
      { key: '/settings', label: '项目设置', icon: 'settings' },
    ],
  },
];

const ALL_NAV_ITEMS: NavEntry[] = NAV_GROUPS.flatMap((g) => g.items);

const PAGE_LABELS: Record<string, string> = {
  '/': '项目总览',
  [HOME_PATH]: '项目总览',
  '/runs': '执行中心',
  '/build-groups': '构建报告',
  '/runs/latest/report': '测试报告',
  '/cases': '测试用例',
  '/scenarios': '增量测试设计',
  '/knowledge': 'RAG 知识库',
  '/regression': '变更回归',
  '/target': '故障模拟',
  '/settings': '项目设置',
};

const TONE_OPTIONS: Array<{ key: AccentTone; label: string; cssVar: string }> = [
  { key: 'sea', label: '海蓝', cssVar: 'var(--sea)' },
  { key: 'petrol', label: '深青', cssVar: 'var(--petrol)' },
  { key: 'graphite', label: '石墨灰', cssVar: 'var(--graphite)' },
];

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function AppLayout() {
  const [compact, setCompact] = useState(false);
  const [openMenu, setOpenMenu] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [caseCount, setCaseCount] = useState<number | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [createProjOpen, setCreateProjOpen] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const {
    session,
    projects,
    currentProject,
    isGuest,
    needsProject,
    projectEpoch,
    loading,
    creating,
    createGuestSession,
    selectProject,
    logout,
  } = useSession();
  const { isDark, tone, setTone, toggleTheme } = useThemeMode();

  const pid = session?.project_id ?? null;

  useEffect(() => {
    if (pid === null || !isGuest) {
      setCaseCount(null);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, response } = await silentApiClient.GET(
          '/api/v1/projects/{pid}/cases',
          { params: { path: { pid } } },
        );
        if (!cancelled && response.ok && data) {
          setCaseCount(data.length);
        }
      } catch {
        // Non-fatal sidebar count
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pid, projectEpoch, location.pathname, isGuest]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuickOpen(true);
        setQuickQuery('');
      }
      if (event.key === 'Escape') {
        setOpenMenu(false);
        setSwitcherOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const reportMatch = useMemo(
    () => REPORT_PATH_REGEX.exec(location.pathname),
    [location.pathname],
  );
  const buildGroupMatch = useMemo(
    () => BUILD_GROUP_PATH_REGEX.exec(location.pathname),
    [location.pathname],
  );
  const scenarioMatch = useMemo(
    () => SCENARIO_PATH_REGEX.exec(location.pathname),
    [location.pathname],
  );
  const generationMatch = useMemo(
    () => GENERATION_PATH_REGEX.exec(location.pathname),
    [location.pathname],
  );

  const activeKey = useMemo(() => {
    if (location.pathname === '/' || location.pathname === '/aitp') return HOME_PATH;
    if (reportMatch) return '/runs/latest/report';
    if (buildGroupMatch) return '/build-groups';
    if (scenarioMatch || generationMatch) return '/scenarios';
    return location.pathname;
  }, [location.pathname, reportMatch, buildGroupMatch, scenarioMatch, generationMatch]);

  const pageLabel = PAGE_LABELS[activeKey] ?? '项目总览';
  const reportRunLabel =
    reportMatch && reportMatch[1] && reportMatch[1] !== 'latest'
      ? `Run #${reportMatch[1]}`
      : buildGroupMatch && buildGroupMatch[1]
        ? `Build #${buildGroupMatch[1]}`
        : scenarioMatch && scenarioMatch[1]
          ? `Scenario #${scenarioMatch[1]}`
          : generationMatch && generationMatch[1]
            ? `Generation #${generationMatch[1]}`
            : null;

  const projectDisplayName =
    currentProject?.name ??
    (needsProject ? '尚未创建项目' : session ? '示例项目' : '未登录');

  const filteredQuickItems = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    return ALL_NAV_ITEMS.filter((item) =>
      (isGuest || !session || !['/target', '/runs'].includes(item.key)) &&
      item.label.toLowerCase().includes(q));
  }, [quickQuery, isGuest, session]);

  const handleNavigate = (path: string) => {
    setOpenMenu(false);
    setQuickOpen(false);
    navigate(path);
  };

  const handleRunSuiteClick = async () => {
    if (!session) {
      const created = await createGuestSession({ silent: true });
      if (!created) return;
    }
    if (session && !isGuest) return navigate('/regression');
    if (location.pathname === '/runs') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigate('/runs');
  };

  const switcherContent = (
    <div style={{ width: 240 }}>
      <div
        style={{
          fontSize: 11.5,
          color: 'var(--text-muted)',
          padding: '2px 8px 6px',
        }}
      >
        {isGuest ? '当前项目（免登录模式）' : '切换项目'}
      </div>
      {projects.length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '8px' }}>
          暂无项目
        </div>
      ) : (
        projects.map((p) => {
          const active = p.id === pid;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setSwitcherOpen(false);
                if (!active && !isGuest) {
                  void selectProject(p.id);
                }
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '7px 8px',
                borderRadius: 6,
                border: 'none',
                background: active ? 'var(--bg-elevated)' : 'transparent',
                color: 'var(--text-primary)',
                cursor: active || isGuest ? 'default' : 'pointer',
                fontSize: 13,
                textAlign: 'left',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.name}
              </span>
              {active ? <StudioIcon name="check" size={14} /> : null}
            </button>
          );
        })
      )}
      <div
        style={{
          height: 1,
          background: 'var(--border-subtle)',
          margin: '6px 0',
        }}
      />
      {!isGuest && session ? (
        <button
          type="button"
          onClick={() => {
            setSwitcherOpen(false);
            setCreateProjOpen(true);
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 8px',
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          <StudioIcon name="plus" size={14} />
          <span>新建项目</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            setSwitcherOpen(false);
            setLoginOpen(true);
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 8px',
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: 'var(--accent)',
            cursor: 'pointer',
            fontSize: 12.5,
          }}
        >
          <StudioIcon name="user" size={14} />
          <span>登录正式账号管理多项目</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setSwitcherOpen(false);
          handleNavigate('/settings');
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 8px',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          color: 'var(--text-muted)',
          cursor: 'pointer',
          fontSize: 12.5,
        }}
      >
        <StudioIcon name="settings" size={14} />
        <span>项目设置</span>
      </button>
    </div>
  );

  const userMenuContent = (
    <div style={{ width: 200 }}>
      <button
        type="button"
        onClick={() => {
          setUserMenuOpen(false);
          setLoginOpen(true);
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 8px',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          color: 'var(--text-primary)',
          cursor: 'pointer',
          fontSize: 13,
        }}
      >
        <StudioIcon name="user" size={14} />
        <span>{session && !isGuest ? '切换账号' : '登录正式账号'}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setUserMenuOpen(false);
          setStatsOpen(true);
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 8px',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          color: 'var(--text-primary)',
          cursor: 'pointer',
          fontSize: 13,
        }}
      >
        <StudioIcon name="pulse" size={14} />
        <span>服务状态与配额</span>
      </button>
      {session ? (
        <>
          <div style={{ height: 1, background: 'var(--border-subtle)', margin: '6px 0' }} />
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen(false);
              void logout();
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 8px',
              borderRadius: 6,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            <StudioIcon name="logout" size={14} />
            <span>退出登录</span>
          </button>
        </>
      ) : null}
    </div>
  );

  const shellClass = [
    'cx-app',
    compact ? 'compact' : '',
    openMenu ? 'openmenu' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const isSettingsRoute = location.pathname === '/settings';
  const showLoggedOutGate = !loading && !creating && !session && !isSettingsRoute;
  const showEmptyProjectGate = !loading && needsProject && !isSettingsRoute;

  return (
    <div className={shellClass}>
      <aside className="cx-aside" aria-label="主导航">
        <div className="brand">
          <StudioLogo onClick={() => handleNavigate(HOME_PATH)} />
          <button
            type="button"
            className="icon"
            aria-label="收起导航"
            title="收起导航"
            onClick={() => setCompact(true)}
          >
            <StudioIcon name="collapse" size={17} />
          </button>
        </div>

        <Popover
          open={switcherOpen}
          onOpenChange={setSwitcherOpen}
          trigger="click"
          placement="bottomLeft"
          content={switcherContent}
        >
          <button
            type="button"
            className="workspace"
            title={projectDisplayName}
            aria-label="切换项目"
          >
            <span className="cube">
              <StudioIcon name="cube" size={18} />
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {projectDisplayName}
            </span>
            <StudioIcon name="down" size={14} />
          </button>
        </Popover>

        <nav>
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="navtitle">{group.title}</div>
              {group.items.map((item) => {
                if (session && !isGuest && ['/target', '/runs'].includes(item.key)) return null;
                const active = activeKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`navitem${active ? ' active' : ''}`}
                    onClick={() => handleNavigate(item.key)}
                  >
                    <StudioIcon name={item.icon} size={17} />
                    <span>{item.label}</span>
                    {item.showCount && caseCount !== null ? (
                      <span className="ncount">{caseCount}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebarend">
          <button
            type="button"
            className="navitem wide"
            title="快速跳转"
            onClick={() => {
              setQuickQuery('');
              setQuickOpen(true);
            }}
          >
            <StudioIcon name="search" size={17} />
            <span>快速跳转</span>
            <span className="ncount">⌘ K</span>
          </button>

          <Popover
            open={userMenuOpen}
            onOpenChange={setUserMenuOpen}
            trigger="click"
            placement="topLeft"
            content={userMenuContent}
          >
            <button
              type="button"
              className="user row"
              aria-label="账号与服务"
            >
              <span className={`avatar${session ? ' online' : ''}`}>
                {session ? session.user.username.slice(0, 1).toUpperCase() : '?'}
              </span>
              <span style={{ overflow: 'hidden' }}>
                <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {session ? session.user.username : '未登录'}
                </span>
                <span className="mono">
                  {session ? (isGuest ? '免登录模式' : `${projects.length} 个项目`) : '点击登录'}
                </span>
              </span>
            </button>
          </Popover>
        </div>
      </aside>

      <div className="shade" onClick={() => setOpenMenu(false)} />

      <div id="frame">
        <header className="top">
          <div className="row crumb">
            <div className="mobile">
              <button
                type="button"
                className="icon"
                aria-label="打开导航"
                onClick={() => setOpenMenu(true)}
              >
                <StudioIcon name="menu" size={17} />
              </button>
            </div>
            <div className="reopen">
              <button
                type="button"
                className="icon"
                aria-label="展开导航"
                title="展开导航"
                onClick={() => setCompact(false)}
              >
                <StudioIcon name="collapse" size={17} />
              </button>
            </div>
            <button
              type="button"
              className="quiet crumbname"
              onClick={() => handleNavigate(HOME_PATH)}
            >
              {projectDisplayName}
            </button>
            <span className="sep crumbname crumb-sep-parent">/</span>
            <b>{pageLabel}</b>
            {reportRunLabel ? (
              <>
                <span className="sep aitp-hide-sm">/</span>
                <span className="mono aitp-hide-sm">{reportRunLabel}</span>
              </>
            ) : null}
          </div>

          <div className="tool">
            {loading || creating ? (
              <span className="aitp-sandbox-pill quiet sm sub">
                <i className="dot" />
                <span>准备数据中...</span>
              </span>
            ) : session ? (
              <span className="aitp-sandbox-pill row gap6" style={{ gap: 6 }}>
                <Tooltip
                  title={`项目编号：${session.sandbox_id ?? '—'} · AI 剩余 ${session.quota.ai_remaining} · 运行剩余 ${session.quota.runs_remaining}${session.expires_at ? ` · 到期：${formatDateTime(session.expires_at)}` : ''}`}
                >
                  <button
                    type="button"
                    className="quiet sm sub"
                    onClick={() => setStatsOpen(true)}
                  >
                    <i className="dot ok" />
                    <span>{isGuest ? '演示数据' : '已连接'}</span>
                    {session.sandbox_id ? (
                      <span
                        className="font-mono aitp-hide-md"
                        style={{ color: 'var(--mut)', fontSize: 11.5 }}
                      >
                        {session.sandbox_id}
                      </span>
                    ) : null}
                  </button>
                </Tooltip>
                {isGuest ? (
                  <Popconfirm
                    title="重置演示数据？"
                    description="将重新初始化一组干净的示例用例与运行记录，当前修改与故障开关会清空。"
                    okText="确认重置"
                    cancelText="取消"
                    onConfirm={() => void createGuestSession()}
                  >
                    <Tooltip title="重置演示数据">
                      <button
                        type="button"
                        className="icon"
                        aria-label="重置演示数据"
                        style={{ width: 24, height: 24 }}
                      >
                        <StudioIcon name="refresh" size={13} />
                      </button>
                    </Tooltip>
                  </Popconfirm>
                ) : null}
              </span>
            ) : (
              <button
                type="button"
                className="aitp-sandbox-pill quiet sm sub"
                onClick={() => setLoginOpen(true)}
              >
                <StudioIcon name="user" size={13} />
                <span>登录账号</span>
              </button>
            )}

            <div className="vline" />

            <div className="tones" role="group" aria-label="重点色">
              {TONE_OPTIONS.map((item) => (
                <Tooltip key={item.key} title={item.label}>
                  <button
                    type="button"
                    aria-label={item.label}
                    aria-pressed={tone === item.key}
                    style={{ color: item.cssVar }}
                    onClick={() => setTone(item.key)}
                  />
                </Tooltip>
              ))}
            </div>

            <Tooltip title={isDark ? '切换浅色' : '切换深色'}>
              <button
                type="button"
                className="icon"
                aria-label={isDark ? '切换浅色主题' : '切换深色主题'}
                onClick={toggleTheme}
              >
                <StudioIcon name={isDark ? 'sun' : 'moon'} size={17} />
              </button>
            </Tooltip>

            <button
              type="button"
              className="btn primary"
              disabled={creating || needsProject}
              onClick={() => void handleRunSuiteClick()}
            >
              <StudioIcon name="play" size={15} />
              {isGuest || !session ? '运行示例' : '运行回归'}
            </button>
          </div>
        </header>

        {session?.llm_mode === 'cache_only' ? (
          <div className="aitp-cache-only-banner" role="status">
            <ExclamationCircleOutlined />
            <span>
              今日全站 Token 预算已达上限，当前已自动切换为仅缓存回放模式（命中缓存的请求仍可正常使用）。
            </span>
          </div>
        ) : null}

        <main className="cx-main">
          {['/', '/aitp'].includes(location.pathname) && <DevFlowRunPanel />}
          {showLoggedOutGate ? (
            <div className="empty" style={{ paddingTop: 96, paddingBottom: 96 }}>
              <h2 style={{ marginBottom: 8 }}>欢迎使用 TestPilot AI</h2>
              <div className="mb">登录正式账号管理多个项目，或直接进入示例项目查看完整数据。</div>
              <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setLoginOpen(true)}
                >
                  <StudioIcon name="user" size={15} />
                  登录账号
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={creating}
                  onClick={() => void createGuestSession({ silent: true })}
                >
                  <StudioIcon name="play" size={14} />
                  进入示例项目
                </button>
              </div>
            </div>
          ) : showEmptyProjectGate ? (
            <div className="empty" style={{ paddingTop: 96, paddingBottom: 96 }}>
              <h2 style={{ marginBottom: 8 }}>还没有任何项目</h2>
              <div className="mb">创建项目并接入 Git 仓库，开始接口与页面自动化测试。</div>
              <button
                type="button"
                className="btn primary"
                onClick={() => setCreateProjOpen(true)}
              >
                <StudioIcon name="plus" size={15} />
                创建第一个项目
              </button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <Modal
        title="快速跳转"
        open={quickOpen}
        footer={null}
        width={420}
        onCancel={() => setQuickOpen(false)}
      >
        <Input
          autoFocus
          allowClear
          size="large"
          placeholder="输入页面名称"
          value={quickQuery}
          onChange={(e) => setQuickQuery(e.target.value)}
          onPressEnter={() => {
            if (filteredQuickItems.length > 0) {
              handleNavigate(filteredQuickItems[0].key);
            }
          }}
          style={{ marginBottom: 10 }}
        />
        <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
          {filteredQuickItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className="listrow"
              onClick={() => handleNavigate(item.key)}
            >
              <span className="row" style={{ gap: 10 }}>
                <StudioIcon name={item.icon} size={16} />
                <span>{item.label}</span>
              </span>
              <StudioIcon name="right" size={14} />
            </button>
          ))}
        </div>
      </Modal>

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      <CreateProjectModal open={createProjOpen} onClose={() => setCreateProjOpen(false)} />
      <SystemStatsDrawer open={statsOpen} onClose={() => setStatsOpen(false)} />
    </div>
  );
}
