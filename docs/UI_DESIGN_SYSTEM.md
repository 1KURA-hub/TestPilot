# AITP 视觉设计规范（双主题开发者控制台：Dark 默认 + Light 精致浅色）

> **唯一视觉参考**：[docs/ui-reference.jpg](./ui-reference.jpg)（Linear / Vercel / PulseQA 风格）。
> **双主题原则**：默认 **Dark 黑曜石暗黑主题**（对齐参考图），顶部栏提供紧凑的 **Sun / Moon 切换按钮**一键切换 **Light 精致浅色主题**（Linear / Vercel / Stripe 克制白灰 + Indigo 风格，**不是**默认高饱和 `#1677FF` Ant Design 白盒子）；偏好持久化在 `localStorage['aitp-theme']`，并同步到 `<html data-theme="dark | light">`。

---

## 1. 核心设计原则

1. **微弱亮度分层 + 极细描边**：无论深浅，都靠背景层级（Canvas → Surface → Card → Inset）与 `1px` 细描边建立秩序，不用厚重投影。
2. **克制的 Indigo 重点色**：暗色主色 `#6366F1`（带微光），浅色主色 `#4F46E5`；只用于主操作按钮（如 `Run Suite`）、激活导航与焦点态。
3. **半透明语义胶囊（Translucent Pills）**：所有状态标签一律采用「高对比文字 + 同色低透明底 + 同色细描边」，禁止刺眼的 AntD 默认纯色 Tag。
4. **开发者优先的排版**：ID、定位器、日志、Diff、HTTP Trace、耗时和 KPI 指标全部等宽或启用 `tabular-nums`，少写营销废话。
5. **严禁写死单主题色值**：组件内背景、文字、边框必须全部引用 CSS 变量（`var(--bg-card)` 等）或 `.pill-*` 工具类，保证切换主题时零残留色块。

---

## 2. 双主题色彩 Tokens（CSS Variables）

```css
/* 默认：Dark 黑曜石暗黑主题（对齐 docs/ui-reference.jpg） */
:root,
:root[data-theme="dark"] {
  color-scheme: dark;

  /* Backgrounds */
  --bg-canvas: #0b0d14;
  --bg-surface: #0f121b;
  --bg-card: #121521;
  --bg-inset: #0c0f18;
  --bg-hover: #181c2c;
  --bg-elevated: #161a29;

  /* Borders */
  --border-subtle: #1f2436;
  --border-strong: #2d354f;

  /* Text */
  --text-primary: #f1f5f9;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;

  /* Brand & Accents */
  --accent-indigo: #6366f1;
  --accent-indigo-hover: #7c7fff;
  --accent-indigo-soft: rgba(99, 102, 241, 0.14);
  --accent-indigo-border: rgba(129, 140, 248, 0.28);
  --accent-indigo-text: #c7d2fe;
  --accent-indigo-glow: 0 0 20px rgba(99, 102, 241, 0.35);
  --accent-cyan: #22d3ee;

  /* Semantic Pills */
  --pass-fg: #34d399;
  --pass-bg: rgba(16, 185, 129, 0.14);
  --pass-border: rgba(52, 211, 153, 0.25);

  --heal-fg: #fbbf24;
  --heal-bg: rgba(245, 158, 11, 0.14);
  --heal-border: rgba(251, 191, 36, 0.28);

  --fail-fg: #fb7185;
  --fail-bg: rgba(244, 63, 94, 0.12);
  --fail-border: rgba(244, 63, 94, 0.35);

  --info-fg: #94a3b8;
  --info-bg: rgba(148, 163, 184, 0.12);
  --info-border: rgba(148, 163, 184, 0.2);

  /* Diff Highlight */
  --diff-del-bg: rgba(244, 63, 94, 0.16);
  --diff-del-fg: #fda4af;
  --diff-add-bg: rgba(16, 185, 129, 0.16);
  --diff-add-fg: #6ee7b7;

  /* Chart helpers */
  --chart-grid: rgba(255, 255, 255, 0.06);
  --tooltip-bg: rgba(15, 18, 27, 0.94);
}

/* Light 精致浅色主题（Linear / Vercel / Stripe 克制白灰风） */
:root[data-theme="light"] {
  color-scheme: light;

  /* Backgrounds */
  --bg-canvas: #f8fafc;
  --bg-surface: #ffffff;
  --bg-card: #ffffff;
  --bg-inset: #f1f5f9;
  --bg-hover: #f1f5f9;
  --bg-elevated: #ffffff;

  /* Borders */
  --border-subtle: #e2e8f0;
  --border-strong: #cbd5e1;

  /* Text */
  --text-primary: #0f172a;
  --text-secondary: #475569;
  --text-muted: #64748b;

  /* Brand & Accents */
  --accent-indigo: #4f46e5;
  --accent-indigo-hover: #4338ca;
  --accent-indigo-soft: rgba(79, 70, 229, 0.10);
  --accent-indigo-border: rgba(79, 70, 229, 0.24);
  --accent-indigo-text: #3730a3;
  --accent-indigo-glow: 0 2px 12px rgba(79, 70, 229, 0.22);
  --accent-cyan: #0891b2;

  /* Semantic Pills */
  --pass-fg: #059669;
  --pass-bg: rgba(16, 185, 129, 0.10);
  --pass-border: rgba(5, 150, 105, 0.24);

  --heal-fg: #d97706;
  --heal-bg: rgba(245, 158, 11, 0.12);
  --heal-border: rgba(217, 119, 6, 0.28);

  --fail-fg: #e11d48;
  --fail-bg: rgba(244, 63, 94, 0.10);
  --fail-border: rgba(225, 29, 72, 0.25);

  --info-fg: #475569;
  --info-bg: rgba(100, 116, 139, 0.10);
  --info-border: rgba(100, 116, 139, 0.22);

  /* Diff Highlight */
  --diff-del-bg: rgba(244, 63, 94, 0.10);
  --diff-del-fg: #be123c;
  --diff-add-bg: rgba(16, 185, 129, 0.12);
  --diff-add-fg: #047857;

  /* Chart helpers */
  --chart-grid: rgba(15, 23, 42, 0.08);
  --tooltip-bg: rgba(255, 255, 255, 0.96);
}
```

---

## 3. Ant Design 5 双主题配置（`src/theme/themes.ts`）

```ts
import { theme, type ThemeConfig } from 'antd';

export type ThemeMode = 'dark' | 'light';

const SHARED_FONT = {
  fontFamily:
    "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
  fontFamilyCode:
    "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  borderRadius: 10,
  borderRadiusLG: 12,
};

export const aitpDarkTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...SHARED_FONT,
    colorPrimary: '#6366f1',
    colorPrimaryHover: '#7c7fff',
    colorInfo: '#6366f1',
    colorSuccess: '#34d399',
    colorWarning: '#fbbf24',
    colorError: '#fb7185',
    colorBgBase: '#0b0d14',
    colorBgContainer: '#121521',
    colorBgElevated: '#161a29',
    colorBgLayout: '#0b0d14',
    colorBorder: '#1f2436',
    colorBorderSecondary: '#1a1e2e',
    colorText: '#f1f5f9',
    colorTextSecondary: '#94a3b8',
    colorTextTertiary: '#64748b',
  },
  components: {
    Layout: { bodyBg: '#0b0d14', siderBg: '#0f121b', headerBg: '#0f121b' },
    Menu: {
      darkItemBg: 'transparent',
      darkItemColor: '#94a3b8',
      darkItemHoverColor: '#f1f5f9',
      darkItemHoverBg: 'rgba(255, 255, 255, 0.04)',
      darkItemSelectedBg: 'rgba(99, 102, 241, 0.14)',
      darkItemSelectedColor: '#c7d2fe',
      itemBorderRadius: 8,
      itemMarginInline: 10,
    },
    Card: { colorBgContainer: '#121521', colorBorderSecondary: '#1f2436', paddingLG: 20 },
    Table: {
      colorBgContainer: '#121521',
      headerBg: '#0f121b',
      headerColor: '#94a3b8',
      rowHoverBg: '#181c2c',
      borderColor: '#1f2436',
    },
    Button: {
      primaryShadow: '0 0 20px rgba(99, 102, 241, 0.35)',
      defaultBg: '#161a29',
      defaultBorderColor: '#252b41',
      defaultColor: '#e2e8f0',
    },
    Switch: { colorPrimary: '#6366f1', colorPrimaryHover: '#7c7fff', colorTextQuaternary: '#2d354f' },
    Drawer: { colorBgElevated: '#0f121b' },
    Modal: { contentBg: '#121521', headerBg: '#121521' },
    Input: { colorBgContainer: '#0c0f18', activeBorderColor: '#6366f1' },
    Select: { colorBgContainer: '#0c0f18' },
    Tag: { borderRadiusSM: 999 },
  },
};

export const aitpLightTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...SHARED_FONT,
    colorPrimary: '#4f46e5',
    colorPrimaryHover: '#4338ca',
    colorInfo: '#4f46e5',
    colorSuccess: '#059669',
    colorWarning: '#d97706',
    colorError: '#e11d48',
    colorBgBase: '#f8fafc',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorBgLayout: '#f8fafc',
    colorBorder: '#e2e8f0',
    colorBorderSecondary: '#e2e8f0',
    colorText: '#0f172a',
    colorTextSecondary: '#475569',
    colorTextTertiary: '#64748b',
  },
  components: {
    Layout: { bodyBg: '#f8fafc', siderBg: '#ffffff', headerBg: '#ffffff' },
    Menu: {
      itemBg: 'transparent',
      itemColor: '#475569',
      itemHoverColor: '#0f172a',
      itemHoverBg: '#f1f5f9',
      itemSelectedBg: 'rgba(79, 70, 229, 0.10)',
      itemSelectedColor: '#3730a3',
      itemBorderRadius: 8,
      itemMarginInline: 10,
    },
    Card: { colorBgContainer: '#ffffff', colorBorderSecondary: '#e2e8f0', paddingLG: 20 },
    Table: {
      colorBgContainer: '#ffffff',
      headerBg: '#f8fafc',
      headerColor: '#475569',
      rowHoverBg: '#f1f5f9',
      borderColor: '#e2e8f0',
    },
    Button: {
      primaryShadow: '0 2px 12px rgba(79, 70, 229, 0.22)',
      defaultBg: '#ffffff',
      defaultBorderColor: '#cbd5e1',
      defaultColor: '#0f172a',
    },
    Switch: { colorPrimary: '#4f46e5', colorPrimaryHover: '#4338ca', colorTextQuaternary: '#cbd5e1' },
    Drawer: { colorBgElevated: '#ffffff' },
    Modal: { contentBg: '#ffffff', headerBg: '#ffffff' },
    Input: { colorBgContainer: '#ffffff', activeBorderColor: '#4f46e5' },
    Select: { colorBgContainer: '#ffffff' },
    Tag: { borderRadiusSM: 999 },
  },
};

export function getAitpTheme(mode: ThemeMode): ThemeConfig {
  return mode === 'light' ? aitpLightTheme : aitpDarkTheme;
}
```

---

## 4. 字体与防闪烁规则

- **UI 字体**：`Inter` + `PingFang SC` / 系统无衬线；日志、Diff、定位器、API 路径、沙箱 ID 强制使用等宽字体（`JetBrains Mono` / 系统 monospace）。
- **KPI 数字**：`font-size: 28px–32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.02em;`。
- **零白屏/黑屏闪烁**：在 `frontend/index.html` 的 `<head>` 中加入极短同步脚本，在 React 挂载前读取 `localStorage.getItem('aitp-theme') || 'dark'` 并设置 `document.documentElement.dataset.theme`。

---

## 5. 布局与双主题组件规范

1. **左侧导航（220px，`var(--bg-surface)`，右边框 `1px solid var(--border-subtle)`）**
   - 顶部品牌区：Indigo 脉冲折线 SVG 图标 + `AITP AI` 字标。
   - `Menu` 的 `theme` 随当前模式联动（`theme={mode}`），激活态均为半透明 Indigo 胶囊，不用实心亮蓝块。
   - 底部固定游客身份栏：图标 + `guest@aitp.ai` / 当前 `sandbox_id`。

2. **顶部栏（56px，`var(--bg-surface)`，底边框 `1px solid var(--border-subtle)`）**
   - 左侧：收起按钮 + 项目/沙箱选择胶囊（`var(--bg-elevated)` 底 + `var(--border-subtle)` 描边，等宽显示 `sandbox_id`）。
   - 右侧：`● Guest Demo Mode` 状态圆点胶囊 + 精简配额胶囊 + **紧凑的 Sun / Moon 主题切换按钮** + Indigo 主按钮 `▷ Run Suite`。

3. **底部常驻快捷条：`ChaosLabBar`**
   - 在 `/`（首页总览）和 `/runs`（执行中心）底部停靠一条全宽卡片条：左侧 `⚡ Chaos Lab`，右侧 3 个紧凑 Switch 实时同步靶场接口（`Inject 500 Error` → `order_500`、`Schema Drift` → `contract_v2`、`UI Locator Change` → `ui_v2`）。

4. **Live Logs（SSE 实时终端）**
   - 使用 `var(--bg-inset)` 背景 + `1px solid var(--border-subtle)` 边框，固定宽度半透明语义胶囊（`.pill-pass` / `.pill-heal` / `.pill-fail` / `.pill-info`），等宽 `12.5px` 行高 `1.7`。

5. **AI Root Cause & Self-Healing 卡片**
   - 根因告警框：`var(--fail-bg)` 底 + `1px solid var(--fail-border)` 描边。
   - 自愈 Diff 框：`var(--bg-inset)` 底 + 删除行 `--diff-del-bg`/`--diff-del-fg` + 新增行 `--diff-add-bg`/`--diff-add-fg`；使用 `react-diff-viewer-continued` 时必须传入 `useDarkTheme={mode === 'dark'}`。

6. **ECharts 双主题规范**
   - 从 `useThemeMode()` 读取当前模式：`backgroundColor: 'transparent'`，网格线用 `--chart-grid`，轴标签用 `--text-muted`，Tooltip 使用 `--tooltip-bg` + `--border-strong`。

---

## 6. 反模式清单（禁止出现）

- ❌ 在 TSX inline style 里写死 `#fff`、`#000`、`#0b0d14`、`#f5f7fa` 等单主题颜色（导致切换主题后文字看不清或出现大色块）。
- ❌ 使用默认亮蓝色 `#1677FF` 实心按钮/高亮菜单。
- ❌ 高饱和实心红/绿/橙 AntD Tag（一律改用半透明描边胶囊）。
- ❌ 切换主题后忘记同步 ECharts / Diff Viewer / 滚动条 / `<html data-theme>`。
