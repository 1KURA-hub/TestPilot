# AITP / TestPilot AI 视觉与交互设计规范（双主题：Dark 默认 + Light 精致浅色）

> **唯一视觉参考**：[docs/ui-reference.jpg](./ui-reference.jpg)（Linear / Vercel / Stripe 克制白灰与黑曜石 + Indigo 风格）。
> **双主题原则**：默认 **Dark 黑曜石暗黑主题**，顶部栏提供紧凑的 **Sun / Moon 切换按钮**一键切换 **Light 精致浅色主题**（不是默认高饱和 `#1677FF` Ant Design 白盒子）。偏好持久化在 `localStorage['aitp-theme']`（明暗）与 `localStorage['aitp-tone']`（重点色，位于偏好设置），并同步到 `<html data-theme="dark | light" data-tone="indigo | sea | petrol | graphite">`。

---

## 1. 核心设计原则

1. **微弱亮度分层 + 极细描边**：无论深浅，都靠背景层级（Canvas → Surface → Card → Inset）与 `1px` 细描边建立秩序，不用厚重投影。
2. **克制的 Indigo 重点色**：默认主色为 Indigo（Dark `#6366F1`、Light `#4F46E5`）；仅用于唯一主操作按钮、激活导航与键盘焦点态。其他重点色（海蓝 / 深青 / 石墨灰）仅作为偏好设置可选项。
3. **克制的状态表达（状态点 + 文字）**：仅核心执行状态使用「语义状态点 + 文字」（`StatusBadge`）。每行列表默认最多 **1 个主状态**，确有必要时增加 **1 个辅助状态**。框架、来源、路径、SHA、推断方式等普通属性改用普通文字或弱化等宽文字，不再使用带边框彩色胶囊。
4. **三层信息架构（L1 / L2 / L3）**：
   - **L1（始终展示）**：测试任务、执行结果、失败原因、下一步操作。
   - **L2（点击展开）**：用例源码、执行详情、依赖关系、修复差异。
   - **L3（「技术信息」折叠区 `TechDetails`）**：SHA、Runner、快照、内部 ID、原始日志、诊断枚举（`full`、`missing_baseline`、`fingerprint`、`sid`、`chunk:*` 等）；在「显示技术细节」偏好开启后默认展开。
5. **克制的提示框、卡片与按钮**：
   - `Alert` 仅用于需要用户关注或处理的信息；机制与原理说明移入标题旁 `?` 帮助气泡或折叠区。
   - 卡片最多一层嵌套，优先使用留白与细分割线建立层次。
   - 每个操作区域只有一个 Primary 按钮。
6. **严禁写死单主题色值**：组件内背景、文字、边框必须全部引用 CSS 变量（`var(--bg-card)` 等），保证切换主题时零残留色块。

---

## 2. 双主题色彩 Tokens（CSS Variables）

```css
/* 默认：Dark 黑曜石暗黑主题 */
:root,
:root[data-theme="dark"] {
  color-scheme: dark;

  /* Backgrounds */
  --bg-canvas: #0d0f16;
  --bg-surface: #11141d;
  --bg-card: #191c27;
  --bg-inset: #141722;
  --bg-hover: #1b1f2d;
  --bg-elevated: #191c27;

  /* Borders */
  --border-subtle: #262b39;
  --border-strong: #373c4b;

  /* Text */
  --text-primary: #f2f4fa;
  --text-secondary: #b0b5c5;
  --text-muted: #8991a6;

  /* Brand & Default Accent (Indigo) */
  --indigo: #6366f1;
  --accent-indigo: #6366f1;
  --accent-indigo-hover: #818cf8;
  --accent-indigo-soft: rgba(99, 102, 241, 0.14);
  --accent-indigo-border: rgba(129, 140, 248, 0.28);
  --accent-indigo-text: #c7d2fe;
  --focus-ring: color-mix(in srgb, var(--brand) 75%, transparent);

  /* Semantic Status Dots */
  --status-pass: #51d9b4;
  --status-fail: #ff8d88;
  --status-running: #6366f1;
  --status-pending: #f4b663;
  --status-healed: #2dd4bf;
  --status-skipped: #8991a6;
  --status-flaky: #f4b663;

  /* Semantic Surfaces (for Alert / Log / Diff only) */
  --pass-fg: var(--status-pass);
  --pass-bg: rgba(54, 199, 152, 0.102);
  --heal-fg: var(--status-pending);
  --heal-bg: rgba(240, 159, 62, 0.115);
  --fail-fg: var(--status-fail);
  --fail-bg: rgba(248, 99, 96, 0.101);
  --info-fg: var(--text-secondary);
  --info-bg: rgba(130, 140, 164, 0.1);

  /* Diff Highlight */
  --diff-del-bg: var(--fail-bg);
  --diff-del-fg: var(--fail-fg);
  --diff-add-bg: var(--pass-bg);
  --diff-add-fg: var(--pass-fg);

  /* Chart helpers */
  --chart-grid: rgba(255, 255, 255, 0.06);
  --tooltip-bg: var(--bg-elevated);
}

/* Light 精致浅色主题 */
:root[data-theme="light"] {
  color-scheme: light;

  /* Backgrounds */
  --bg-canvas: #ffffff;
  --bg-surface: #f7f8fa;
  --bg-card: #ffffff;
  --bg-inset: #f6f7fa;
  --bg-hover: #f3f4f8;
  --bg-elevated: #ffffff;

  /* Borders */
  --border-subtle: #e7e8ed;
  --border-strong: #d8dbe3;

  /* Text */
  --text-primary: #171923;
  --text-secondary: #505665;
  --text-muted: #64748b;

  /* Brand & Default Accent (Indigo) */
  --indigo: #4f46e5;
  --accent-indigo: #4f46e5;
  --accent-indigo-hover: #4338ca;
  --accent-indigo-soft: rgba(79, 70, 229, 0.10);
  --accent-indigo-border: rgba(79, 70, 229, 0.24);
  --accent-indigo-text: #3730a3;
  --focus-ring: color-mix(in srgb, var(--brand) 65%, transparent);

  /* Semantic Status Dots */
  --status-pass: #087960;
  --status-fail: #ae3925;
  --status-running: #4f46e5;
  --status-pending: #9c5c08;
  --status-healed: #0d9488;
  --status-skipped: #64748b;
  --status-flaky: #b45309;

  /* Semantic Surfaces */
  --pass-fg: var(--status-pass);
  --pass-bg: #e8f8f2;
  --heal-fg: var(--status-pending);
  --heal-bg: #fff5df;
  --fail-fg: var(--status-fail);
  --fail-bg: #fff2ed;
  --info-fg: var(--text-secondary);
  --info-bg: #eef0f4;

  /* Diff Highlight */
  --diff-del-bg: var(--fail-bg);
  --diff-del-fg: var(--fail-fg);
  --diff-add-bg: var(--pass-bg);
  --diff-add-fg: var(--pass-fg);

  /* Chart helpers */
  --chart-grid: rgba(15, 23, 42, 0.08);
  --tooltip-bg: rgba(255, 255, 255, 0.96);
}
```

> 说明：现有样式表中同时保留 `--bg`/`--ink`/`--sub`/`--mut`/`--rule`/`--line`/`--action`/`--brand` 等基础变量，`--bg-canvas` 等语义别名均映射到基础变量，确保全站组件与新基础组件一致联动。

---

## 3. Ant Design 5 双主题配置（`src/theme/themes.ts`）

- 统一通过 `getAitpTheme(mode: ThemeMode, tone: AccentTone = 'indigo')` 生成主题配置，默认 `tone = 'indigo'`。
- Dark 默认：`colorPrimary: '#6366f1'`、`colorPrimaryHover: '#818cf8'`、`colorPrimaryActive: '#4f46e5'`。
- Light 默认：`colorPrimary: '#4f46e5'`、`colorPrimaryHover: '#4338ca'`、`colorPrimaryActive: '#3730a3'`。
- 其他重点色（`sea`、`petrol`、`graphite`）仅在「偏好设置」中切换，不再置于顶部栏。
- `aitpDarkTheme` 与 `aitpLightTheme` 均默认使用 `'indigo'`。

---

## 4. 字体、字号层级、焦点与防闪烁规则

- **字号层级**：
  - 页面标题（`h1` / `PageHeader`）：`22–24px`，`font-weight: 600`，行高 `1.35`。
  - 区块标题（`h2`）：`16–18px`，`font-weight: 600`，行高 `1.4`。
  - 正文：`14px`，行高 `1.6`。
  - 辅助文字：`12–13px`，对比度 ≥ `4.5:1`。
  - 列表行高：`44–52px`。
- **等宽与数值对齐**：代码、定位器、日志、Diff、HTTP Trace、SHA 与统计数值统一使用等宽字体（`JetBrains Mono` / 系统 monospace）与 `tabular-nums`。
- **键盘焦点**：所有可交互元素必须保留清晰克制的 `:focus-visible` 焦点环（`outline: 2px solid var(--focus-ring); outline-offset: 2px;`），禁止无替代地 `outline: none`。
- **零闪烁**：在 `frontend/index.html` 的 `<head>` 同步脚本中，React 挂载前读取 `localStorage['aitp-theme']`（默认 `dark`）与 `localStorage['aitp-tone']`（默认 `indigo`），写入 `document.documentElement.dataset.theme` 与 `dataset.tone`。

---

## 5. 布局与双主题组件规范

1. **左侧导航（`var(--bg-surface)`，右边框 `1px solid var(--border-subtle)`）**
   - 以测试人员工作流分组：工作台 / 测试管理（测试用例、AI 用例设计、知识库）/ 测试执行（测试任务、智能回归）/ 质量分析（测试报告）/ 项目设置。
   - 激活态使用克制的 Indigo 浅底，不使用实心亮蓝块。
   - 底部仅保留一处简洁的身份显示（当前账号或「只读访客」），不重复堆叠登录提示文案。

2. **顶部栏（56px，`var(--bg-surface)`，底边框 `1px solid var(--border-subtle)`）**
   - 左侧：导航收起按钮 + `项目 / 页面` 面包屑。
   - 右侧：「只读模式」状态（仅只读时显示）+ 紧凑的 Sun / Moon 明暗切换按钮 + `[登录]` 或账号菜单。
   - 禁止在顶部栏堆叠重复的只读横幅、评测报告按钮或三色重点色圆点。

3. **基础 UI 组件库（`frontend/src/components/ui/`）**
   | 组件 | 定位与使用边界 |
   |---|---|
   | `PageHeader` | 统一页面头：标题 + 一句说明 + 可选 `?` 帮助气泡 + 唯一主操作位 |
   | `StatusBadge` | 状态点 + 文字，枚举：`passed` / `failed` / `running` / `pending_review` / `healed` / `skipped` / `flaky_passed` / `neutral` |
   | `TechDetails` | L3 折叠区，标题默认「技术信息」，受 `PreferencesContext.showTechDetails` 控制默认展开状态 |
   | `EmptyState` | 空状态：标题 + 原因 + 一个下一步操作；`readOnly` 时隐藏操作按钮并显示温和说明 |
   | `ConclusionBanner` | 页面结论区：大字结论 + 一句原因 + 次要指标 + 唯一主操作 + 可展开的「查看详细原因」 |
   | `MetaList` | 键值对文本列表，替代满屏 `Descriptions` 与属性胶囊，自动过滤空值与隐藏项 |

4. **Live Logs（SSE 实时终端）**
   - 使用 `var(--bg-inset)` 背景 + `1px solid var(--border-subtle)` 边框，等宽 `12.5px` 行高 `1.7`。仅在日志级别列使用紧凑等宽前缀标识，正文保持清晰对比度。

5. **AI Root Cause & Self-Healing 卡片**
   - 根因告警框：`var(--fail-bg)` 底 + `1px solid color-mix(in srgb, var(--fail-fg) 26%, transparent)` 描边，仅在失败用例中展示。
   - 自愈 Diff 框：`var(--bg-inset)` 底 + 删除行 `--diff-del-bg`/`--diff-del-fg` + 新增行 `--diff-add-bg`/`--diff-add-fg`；使用 `react-diff-viewer-continued` 时必须传入 `useDarkTheme={mode === 'dark'}`。

6. **ECharts 双主题规范**
   - 从 `useThemeMode()` 读取当前模式：`backgroundColor: 'transparent'`，网格线用 `--chart-grid`，轴标签用 `--text-muted`，Tooltip 使用 `--tooltip-bg` + `--border-strong`。

---

## 6. 反模式清单（禁止出现）

- ❌ 在 TSX inline style 里写死 `#fff`、`#000`、`#0b0d14`、`#f5f7fa` 等单主题颜色（导致切换主题后文字看不清或出现大色块）。
- ❌ 使用默认亮蓝色 `#1677FF` 实心按钮或高亮菜单。
- ❌ 高饱和实心红/绿/橙 AntD Tag，或把普通属性（框架、来源、路径、SHA、推断方式）包装成彩色描边胶囊。
- ❌ 单行列表堆叠超过 1 个主状态（+ 1 个必要辅助状态），或多层嵌套卡片。
- ❌ 用大面积蓝色 / 黄色 `Alert` 展示系统原理与机制说明（应放入 `?` 帮助气泡或折叠区）。
- ❌ 在主界面直接暴露内部枚举码（如 `missing_baseline`、`full = true`、`chunk:12`、`disposable` 等，L3 技术信息区除外）。
- ❌ 只读模式下展示可填写但无法提交的表单（应提前说明并提供登录入口）。
- ❌ 切换主题后忘记同步 ECharts / Diff Viewer / 滚动条 / `<html data-theme>`。
