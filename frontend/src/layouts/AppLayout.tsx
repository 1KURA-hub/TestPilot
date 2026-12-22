import { Input, Modal, Popover, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { CreateProjectModal, LoginModal } from '../components/AuthProjectModals';
import { PreferencesModal } from '../components/PreferencesModal';
import { StudioIcon, StudioLogo, type StudioIconName } from '../components/StudioIcon';
import { SystemStatsDrawer } from '../components/SystemStatsDrawer';
import { ActionButton, StatusBadge } from '../components/ui';
import { useSession } from '../contexts/SessionContext';
import {
  CASES_PATH,
  DESIGN_PATH,
  DEVFLOW_REPORT_URL,
  HOME_PATH,
  KNOWLEDGE_PATH,
  LATEST_REPORT_PATH,
  REGRESSION_PATH,
  TASKS_PATH,
} from '../config/routes';
import { useThemeMode } from '../contexts/ThemeContext';

const REPORT_PATH_REGEX = /^\/runs\/([^/]+)\/report$/;
const TASK_PATH_REGEX = /^\/tasks\/([^/]+)$/;
const DESIGN_PATH_REGEX = /^\/design\/([^/]+)$/;
const GENERATION_PATH_REGEX = /^\/generations\/([^/]+)$/;
const SETTINGS_PATH = '/settings';

interface NavEntry {
  key: string;
  label: string;
  icon: StudioIconName;
}

const NAV_GROUPS: Array<{ title: string | null; items: NavEntry[] }> = [
  {
    title: null,
    items: [{ key: HOME_PATH, label: '工作台', icon: 'home' }],
  },
  {
    title: '测试管理',
    items: [
      { key: CASES_PATH, label: '测试用例', icon: 'cases' },
      { key: DESIGN_PATH, label: 'AI 用例设计', icon: 'spark' },
      { key: KNOWLEDGE_PATH, label: '知识库', icon: 'book' },
    ],
  },
  {
    title: '测试执行',
    items: [
      { key: TASKS_PATH, label: '测试任务', icon: 'runs' },
      { key: REGRESSION_PATH, label: '智能回归', icon: 'branch' },
    ],
  },
  {
    title: '质量分析',
    items: [{ key: LATEST_REPORT_PATH, label: '测试报告', icon: 'report' }],
  },
  {
    title: null,
    items: [{ key: SETTINGS_PATH, label: '项目设置', icon: 'settings' }],
  },
];
const ALL_NAV_ITEMS: NavEntry[] = NAV_GROUPS.flatMap((g) => g.items);
/** 面包屑与菜单共用同一份名称 */
const PAGE_LABELS = new Map(ALL_NAV_ITEMS.map((item) => [item.key, item.label]));

/** 项目菜单与账号菜单中的一项 */
function MenuItem({
  icon,
  tone,
  current = false,
  onClick,
  children,
}: {
  icon?: StudioIconName;
  tone?: 'accent' | 'muted';
  current?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      className={tone ? `shell-menu-item shell-menu-item--${tone}` : 'shell-menu-item'}
      aria-current={current || undefined}
      onClick={onClick}
    >
      {icon ? <StudioIcon name={icon} size={14} /> : null}
      <span>{children}</span>
      {current ? <StudioIcon name="check" size={14} /> : null}
    </button>
  );
}

/** 侧栏的菜单渲染在页面末尾，按 Tab 到不了，打开后直接把焦点移到第一项 */
function focusFirstItem(menu: HTMLElement | null) {
  menu?.querySelector('button')?.focus();
}

/** 登录或创建项目之前，代替页面内容的引导 */
function Gate({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="shell-gate">
      <h1>{title}</h1>
      <p>{description}</p>
      <div className="ds-row">{children}</div>
    </div>
  );
}

export function AppLayout() {
  const [compact, setCompact] = useState(false);
  const [openMenu, setOpenMenu] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState<'top' | 'side' | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const navTriggerRef = useRef<HTMLButtonElement>(null);
  /** 最近一次打开项目菜单或账号菜单的按钮 */
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const switcherMenuRef = useRef<HTMLDivElement>(null);
  const sideMenuRef = useRef<HTMLDivElement>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [createProjOpen, setCreateProjOpen] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const {
    session,
    projects,
    currentProject,
    isReadOnly,
    needsProject,
    loading,
    selectProject,
    logout,
  } = useSession();
  const { isDark, toggleTheme } = useThemeMode();

  const pid = session?.project_id ?? null;

  // 菜单项随菜单一起隐藏，先把焦点还给菜单按钮，随后打开的弹层关闭时才能正确归还焦点。
  const closeMenu = () => {
    setSwitcherOpen(false);
    setUserMenuOpen(null);
    menuTriggerRef.current?.focus();
  };

  const menuOpen = switcherOpen || userMenuOpen !== null;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuickOpen(true);
        setQuickQuery('');
      }
      if (event.key !== 'Escape') return;
      // 菜单可能从手机导航中打开，先关闭最上面的一层
      if (menuOpen) closeMenu();
      else setOpenMenu(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  // 手机导航盖住整个页面：打开后焦点进入导航，关闭后回到「打开导航」
  useEffect(() => {
    if (!openMenu) return undefined;
    const aside = asideRef.current;
    const trigger = navTriggerRef.current;
    // 窗口变宽后导航固定显示在左侧，不再是浮层
    const narrow = window.matchMedia('(max-width: 960px)');
    const close = () => setOpenMenu(false);
    narrow.addEventListener('change', close);
    aside?.querySelector<HTMLElement>('nav button')?.focus();
    return () => {
      narrow.removeEventListener('change', close);
      const active = document.activeElement;
      if (active === document.body || aside?.contains(active)) trigger?.focus();
    };
  }, [openMenu]);

  // 从弹层中的链接离开时，手机导航也要关闭
  useEffect(() => setOpenMenu(false), [location.pathname]);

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
    if (reportMatch) return LATEST_REPORT_PATH;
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
          ? `场景 #${scenarioMatch[1]}`
          : generationMatch && generationMatch[1]
            ? `生成任务 #${generationMatch[1]}`
            : null;

  const projectDisplayName =
    currentProject?.name ??
    (needsProject ? '尚未创建项目' : session ? '当前项目' : loading ? '加载中…' : '未登录');

  const filteredQuickItems = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    return ALL_NAV_ITEMS.filter((item) => item.label.toLowerCase().includes(q));
  }, [quickQuery]);

  const handleNavigate = (path: string) => {
    setOpenMenu(false);
    setQuickOpen(false);
    navigate(path);
  };

  const signedIn = Boolean(session) && !isReadOnly;

  const switcherContent = (
    <div ref={switcherMenuRef} className="shell-menu" style={{ width: 240 }}>
      <div className="shell-menu-label">切换项目</div>
      {session && projects.length === 0 ? <div className="shell-menu-label">暂无项目</div> : null}
      {projects.map((project) => (
        <MenuItem
          key={project.id}
          current={project.id === pid}
          onClick={() => {
            closeMenu();
            if (project.id !== pid) void selectProject(project.id);
          }}
        >
          {project.name}
        </MenuItem>
      ))}
      <div className="shell-menu-rule" />
      {session ? (
        <>
          <MenuItem
            icon="plus"
            onClick={() => {
              closeMenu();
              setCreateProjOpen(true);
            }}
          >
            新建项目
          </MenuItem>
          <MenuItem
            icon="settings"
            tone="muted"
            onClick={() => {
              closeMenu();
              handleNavigate(SETTINGS_PATH);
            }}
          >
            项目设置
          </MenuItem>
        </>
      ) : (
        <MenuItem
          icon="user"
          tone="accent"
          onClick={() => {
            closeMenu();
            setLoginOpen(true);
          }}
        >
          登录正式账号管理多项目
        </MenuItem>
      )}
    </div>
  );

  const userMenuContent = (
    <div className="shell-menu" style={{ width: 200 }}>
      <MenuItem
        icon="user"
        onClick={() => {
          closeMenu();
          setLoginOpen(true);
        }}
      >
        {signedIn ? '切换账号' : '登录正式账号'}
      </MenuItem>
      <MenuItem
        icon="pulse"
        onClick={() => {
          closeMenu();
          setStatsOpen(true);
        }}
      >
        服务状态与配额
      </MenuItem>
      <MenuItem
        icon="settings"
        onClick={() => {
          closeMenu();
          setPrefsOpen(true);
        }}
      >
        偏好设置
      </MenuItem>
      {signedIn ? (
        <>
          <div className="shell-menu-rule" />
          <MenuItem
            icon="logout"
            tone="muted"
            onClick={() => {
              closeMenu();
              void logout();
            }}
          >
            退出登录
          </MenuItem>
        </>
      ) : null}
    </div>
  );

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

  const showLoggedOutGate = !loading && !session;
  // 没有项目时仍可以打开项目设置
  const showEmptyProjectGate = !loading && needsProject && pathname !== SETTINGS_PATH;

  const projectName = (
    <>
      <span className="cube">
        <StudioIcon name="cube" size={18} />
      </span>
      <span className="truncate">{projectDisplayName}</span>
    </>
  );

  return (
    <div className={shellClass}>
      <aside ref={asideRef} className="cx-aside" aria-label="主导航">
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

        {isReadOnly ? (
          // 访客只能查看公开的项目，没有可切换的内容
          <div className="workspace workspace--static" title={projectDisplayName}>
            {projectName}
          </div>
        ) : (
          <Popover
            open={switcherOpen}
            onOpenChange={setSwitcherOpen}
            afterOpenChange={(open) => open && focusFirstItem(switcherMenuRef.current)}
            trigger="click"
            placement="bottomLeft"
            content={switcherContent}
          >
            <button
              type="button"
              className="workspace"
              title={projectDisplayName}
              aria-label="切换项目"
              aria-haspopup="true"
              aria-expanded={switcherOpen}
              onClick={(event) => {
                menuTriggerRef.current = event.currentTarget;
              }}
            >
              {projectName}
              <StudioIcon name="down" size={14} />
            </button>
          </Popover>
        )}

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
              setOpenMenu(false);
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
            afterOpenChange={(open) => open && focusFirstItem(sideMenuRef.current)}
            trigger="click"
            placement="topLeft"
            content={<div ref={sideMenuRef}>{userMenuContent}</div>}
          >
            <button
              type="button"
              className="user row"
              aria-label="账号与服务"
              aria-haspopup="true"
              aria-expanded={userMenuOpen === 'side'}
              onClick={(event) => {
                menuTriggerRef.current = event.currentTarget;
              }}
            >
              <span className={`avatar${signedIn ? ' online' : ''}`}>{identityInitial}</span>
              <span className="truncate">{identityName}</span>
            </button>
          </Popover>
        </div>
      </aside>

      <div className="shade" onClick={() => setOpenMenu(false)} />

      {/* 手机导航打开时，被盖住的页面不能获得焦点。React 18 还不支持布尔形式的 inert */}
      <div id="frame" {...(openMenu ? { inert: '' } : {})}>
        <header className="top">
          <div className="row crumb">
            <div className="mobile">
              <button
                ref={navTriggerRef}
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
                    menuTriggerRef.current = event.currentTarget;
                  }}
                >
                  <StudioIcon name="user" size={17} />
                </button>
              </Popover>
            ) : loading ? null : (
              <ActionButton onClick={() => setLoginOpen(true)}>登录</ActionButton>
            )}
          </div>
        </header>

        {session?.llm_mode === 'cache_only' ? (
          <div className="aitp-cache-only-banner" role="status">
            <StudioIcon name="info" size={15} />
            <span>
              AI 服务目前只能返回已缓存的结果（今日额度已用完，或服务器还没有配置 AI 服务）。
            </span>
          </div>
        ) : null}

        <main className="cx-main">
          {showLoggedOutGate ? (
            <Gate
              title="欢迎使用 TestPilot AI"
              description="登录后可以管理测试用例、执行测试和查看报告，也可以先看示例项目的报告。"
            >
              <ActionButton
                variant="primary"
                icon={<StudioIcon name="user" size={15} />}
                onClick={() => setLoginOpen(true)}
              >
                登录账号
              </ActionButton>
              <a className="btn" href={DEVFLOW_REPORT_URL}>
                <StudioIcon name="report" size={14} />
                查看 DevFlow 只读报告
              </a>
            </Gate>
          ) : showEmptyProjectGate ? (
            <Gate
              title="还没有任何项目"
              description="创建项目并接入 Git 仓库，开始接口与页面自动化测试。"
            >
              <ActionButton
                variant="primary"
                icon={<StudioIcon name="plus" size={15} />}
                onClick={() => setCreateProjOpen(true)}
              >
                创建第一个项目
              </ActionButton>
            </Gate>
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
        <div className="cx-app ds-portal">
          {filteredQuickItems.length === 0 ? (
            <p className="ds-hint">没有匹配的页面</p>
          ) : (
            <div>
              {filteredQuickItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="listrow"
                  onClick={() => handleNavigate(item.key)}
                >
                  <span className="row">
                    <StudioIcon name={item.icon} size={16} />
                    <span>{item.label}</span>
                  </span>
                  <StudioIcon name="right" size={14} />
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      <CreateProjectModal open={createProjOpen} onClose={() => setCreateProjOpen(false)} />
      <SystemStatsDrawer open={statsOpen} onClose={() => setStatsOpen(false)} />
      <PreferencesModal open={prefsOpen} onClose={() => setPrefsOpen(false)} />
    </div>
  );
}
