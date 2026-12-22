import { ExclamationCircleOutlined } from '@ant-design/icons';
import { Input, Modal, Popover, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { CreateProjectModal, LoginModal } from '../components/AuthProjectModals';
import { PreferencesModal } from '../components/PreferencesModal';
import { StudioIcon, StudioLogo, type StudioIconName } from '../components/StudioIcon';
import { SystemStatsDrawer } from '../components/SystemStatsDrawer';
import { StatusBadge } from '../components/ui';
import { useSession } from '../contexts/SessionContext';
import { DESIGN_PATH, HOME_PATH, TASKS_PATH } from '../config/routes';
import { useThemeMode } from '../contexts/ThemeContext';

const REPORT_PATH_REGEX = /^\/runs\/([^/]+)\/report$/;
const TASK_PATH_REGEX = /^\/tasks\/([^/]+)$/;
const DESIGN_PATH_REGEX = /^\/design\/([^/]+)$/;
const GENERATION_PATH_REGEX = /^\/generations\/([^/]+)$/;

interface NavEntry {
  key: string;
  label: string;
  icon: StudioIconName;
  showCount?: boolean;
}

const NAV_GROUPS: Array<{ title: string | null; items: NavEntry[] }> = [
  {
    title: null,
    items: [{ key: HOME_PATH, label: '工作台', icon: 'home' }],
  },
  {
    title: '测试管理',
    items: [
      { key: '/cases', label: '测试用例', icon: 'cases' },
      { key: DESIGN_PATH, label: 'AI 用例设计', icon: 'spark' },
      { key: '/knowledge', label: '知识库', icon: 'book' },
    ],
  },
  {
    title: '测试执行',
    items: [
      { key: TASKS_PATH, label: '测试任务', icon: 'runs' },
      { key: '/regression', label: '智能回归', icon: 'branch' },
    ],
  },
  {
    title: '质量分析',
    items: [{ key: '/runs/latest/report', label: '测试报告', icon: 'report' }],
  },
  {
    title: null,
    items: [{ key: '/settings', label: '项目设置', icon: 'settings' }],
  },
];
const ALL_NAV_ITEMS: NavEntry[] = NAV_GROUPS.flatMap((g) => g.items);
/** 面包屑与菜单共用同一份名称 */
const PAGE_LABELS = new Map(ALL_NAV_ITEMS.map((item) => [item.key, item.label]));

export function AppLayout() {
  const [compact, setCompact] = useState(false);
  const [openMenu, setOpenMenu] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState<'top' | 'side' | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const userMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [createProjOpen, setCreateProjOpen] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const {
    session,
    projects,
    currentProject,
    isGuest,
    isReadOnly,
    needsProject,
    loading,
    creating,
    selectProject,
    logout,
  } = useSession();
  const { isDark, toggleTheme } = useThemeMode();

  const pid = session?.project_id ?? null;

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
        setUserMenuOpen(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 路由匹配会忽略末尾斜杠，面包屑与菜单高亮需要保持一致
  const pathname = location.pathname.replace(/\/+$/, '') || '/';

  const reportMatch = useMemo(
    () => REPORT_PATH_REGEX.exec(pathname),
    [pathname],
  );
  const taskMatch = useMemo(
    () => TASK_PATH_REGEX.exec(pathname),
    [pathname],
  );
  const scenarioMatch = useMemo(
    () => DESIGN_PATH_REGEX.exec(pathname),
    [pathname],
  );
  const generationMatch = useMemo(
    () => GENERATION_PATH_REGEX.exec(pathname),
    [pathname],
  );

  const activeKey = useMemo(() => {
    if (pathname === '/' || pathname === '/aitp') return HOME_PATH;
    if (reportMatch) return '/runs/latest/report';
    if (taskMatch) return TASKS_PATH;
    if (scenarioMatch || generationMatch) return DESIGN_PATH;
    return pathname;
  }, [pathname, reportMatch, taskMatch, scenarioMatch, generationMatch]);

  const pageLabel = PAGE_LABELS.get(activeKey) ?? '页面不存在';
  const reportRunLabel =
    reportMatch && reportMatch[1] && reportMatch[1] !== 'latest'
      ? `Run #${reportMatch[1]}`
      : taskMatch && taskMatch[1]
        ? `#${taskMatch[1]}`
        : scenarioMatch && scenarioMatch[1]
          ? `Scenario #${scenarioMatch[1]}`
          : generationMatch && generationMatch[1]
            ? `Generation #${generationMatch[1]}`
            : null;

  const projectDisplayName =
    currentProject?.name ??
    (needsProject ? '尚未创建项目' : session ? '项目工作台' : loading ? '加载中…' : '未登录');

  const filteredQuickItems = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    return ALL_NAV_ITEMS.filter((item) => item.label.toLowerCase().includes(q));
  }, [quickQuery]);

  const handleNavigate = (path: string) => {
    setOpenMenu(false);
    setQuickOpen(false);
    navigate(path);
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
        {isReadOnly ? '当前项目（只读展示）' : isGuest ? '当前项目（免登录模式）' : '切换项目'}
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
                if (!active && !isGuest && !isReadOnly) {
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
                cursor: active || isGuest || isReadOnly ? 'default' : 'pointer',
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
      {!isGuest && !isReadOnly && session ? (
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

  // 菜单项随菜单一起隐藏，先把焦点还给菜单按钮，随后打开的弹层关闭时才能正确归还焦点。
  const closeUserMenu = () => {
    setUserMenuOpen(null);
    userMenuTriggerRef.current?.focus();
  };

  const userMenuContent = (
    <div style={{ width: 200 }}>
      <button
        type="button"
        onClick={() => {
          closeUserMenu();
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
        <span>{session && !isGuest && !isReadOnly ? '切换账号' : '登录正式账号'}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          closeUserMenu();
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
      <button
        type="button"
        onClick={() => {
          closeUserMenu();
          setPrefsOpen(true);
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
        <StudioIcon name="settings" size={14} />
        <span>偏好设置</span>
      </button>
      {session && !isReadOnly ? (
        <>
          <div style={{ height: 1, background: 'var(--border-subtle)', margin: '6px 0' }} />
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen(null);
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

  const signedIn = Boolean(session) && !isReadOnly;
  const identityName = isReadOnly
    ? '只读访客'
    : session
      ? session.user.username
      : loading
        ? '加载中…'
        : '未登录';
  const identityInitial = isReadOnly
    ? '访'
    : session
      ? session.user.username.slice(0, 1).toUpperCase()
      : loading
        ? '…'
        : '?';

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
          {NAV_GROUPS.map((group, index) => (
            <div key={group.items[0].key}>
              {group.title ? (
                <div className="navtitle">{group.title}</div>
              ) : index > 0 ? (
                <div className="navrule" />
              ) : null}
              {group.items.map((item) => {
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
            open={userMenuOpen === 'side'}
            onOpenChange={(open) => setUserMenuOpen(open ? 'side' : null)}
            trigger="click"
            placement="topLeft"
            content={userMenuContent}
          >
            <button
              type="button"
              className="user row"
              aria-label="账号与服务"
              aria-haspopup="true"
              aria-expanded={userMenuOpen === 'side'}
              onClick={(event) => {
                userMenuTriggerRef.current = event.currentTarget;
              }}
            >
              <span className={`avatar${signedIn ? ' online' : ''}`}>{identityInitial}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {identityName}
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
            {isReadOnly ? <StatusBadge compact status="neutral" label="只读模式" /> : null}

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

            {signedIn ? (
              <Popover
                open={userMenuOpen === 'top'}
                onOpenChange={(open) => setUserMenuOpen(open ? 'top' : null)}
                trigger="click"
                placement="bottomRight"
                content={userMenuContent}
                getPopupContainer={(node) => node.parentElement ?? document.body}
              >
                <button
                  type="button"
                  className="icon"
                  aria-label="账号菜单"
                  aria-haspopup="true"
                  aria-expanded={userMenuOpen === 'top'}
                  title={identityName}
                  onClick={(event) => {
                    userMenuTriggerRef.current = event.currentTarget;
                  }}
                >
                  <StudioIcon name="user" size={17} />
                </button>
              </Popover>
            ) : loading || creating ? null : (
              <button type="button" className="btn" onClick={() => setLoginOpen(true)}>
                登录
              </button>
            )}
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
          {showLoggedOutGate ? (
            <div className="empty" style={{ paddingTop: 96, paddingBottom: 96 }}>
              <h2 style={{ marginBottom: 8 }}>欢迎使用 TestPilot AI</h2>
              <div className="mb">查看 DevFlow 真实云端评测报告，或登录账号管理 Git 仓库回归与自愈任务。</div>
              <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setLoginOpen(true)}
                >
                  <StudioIcon name="user" size={15} />
                  登录账号
                </button>
                <a className="btn" href="/aitp?view=demo">
                  <StudioIcon name="report" size={14} />
                  查看 DevFlow 只读报告
                </a>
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
          {filteredQuickItems.length === 0 ? (
            <div className="empty">没有匹配的页面</div>
          ) : null}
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
      <PreferencesModal open={prefsOpen} onClose={() => setPrefsOpen(false)} />
    </div>
  );
}
