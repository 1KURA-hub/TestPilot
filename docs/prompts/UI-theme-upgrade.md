> 建议模型：**`Gemini 4 Neon (High)`**。本次任务**只允许修改 `frontend/`**，严禁改动后端或 `docs/contract/`。

请先完整阅读 `AGENTS.md`、`docs/UI_DESIGN_SYSTEM.md`，并仔细查看参考图 `docs/ui-reference.jpg`。

现在执行 **全局双主题 UI 升级任务（Dark 默认 + Light 精致浅色）**，保留现有全部业务逻辑与接口对接，只做以下 5 项交付物，完成后停止：

1. **双主题配置、Context 与防闪烁脚本**
   - 新增 `frontend/src/theme/themes.ts`，完整导出 `ThemeMode`、`aitpDarkTheme`、`aitpLightTheme`、`getAitpTheme`（严格对齐 `docs/UI_DESIGN_SYSTEM.md` §3）。
   - 新增 `frontend/src/contexts/ThemeContext.tsx`，提供 `ThemeProvider` 与 `useThemeMode()`：
     - 默认 `'dark'`，读取并持久化到 `localStorage['aitp-theme']`。
     - 切换时同步更新 `document.documentElement.dataset.theme`（`'dark' | 'light'`）。
   - 在 `frontend/src/App.tsx` 最外层挂载 `ThemeProvider`，并在 `ConfigProvider` 动态传入 `theme={getAitpTheme(mode)}`。
   - 更新 `frontend/src/styles/global.css`：写入 `docs/UI_DESIGN_SYSTEM.md` §2 的 **Dark 与 Light 两套完整 CSS 变量**、双主题滚动条、半透明语义胶囊工具类（`.pill-pass / .pill-heal / .pill-fail / .pill-info / .pill-indigo`）、等宽字体与 `tabular-nums` 工具类、以及 Diff 删除/新增行高亮样式。
   - 在 `frontend/index.html` `<head>` 中加入极短同步脚本：挂载前读取 `localStorage.getItem('aitp-theme')`（默认 `'dark'`）写入 `document.documentElement.dataset.theme`，避免首屏闪烁；按需加载 `Inter` / `JetBrains Mono` 并做好系统字体回退。

2. **重构 `AppLayout.tsx`（双主题控制台外壳）**
   - 左侧栏（220px，`var(--bg-surface)`，右边框 `1px solid var(--border-subtle)`）：
     - 品牌区使用 Indigo 脉冲折线 SVG 图标 + `AITP AI` 字标。
     - `Menu` 绑定 `theme={mode}`，激活态为半透明 Indigo 胶囊，去掉默认实心亮蓝块。
     - 底部固定游客身份区（用户图标 + `guest@aitp.ai` / `sandbox_id`）。
   - 顶部栏（56px，`var(--bg-surface)`，底边框 `1px solid var(--border-subtle)`）：
     - 左侧：折叠按钮 + 项目/沙箱胶囊（`var(--bg-elevated)` 底 + `var(--border-subtle)` 描边，等宽展示 `sandbox_id`）。
     - 右侧：`● Guest Demo Mode` 圆点胶囊 + 紧凑配额胶囊（`AI x` / `Run x`）+ `llm_mode` 指示 + **紧凑的 Sun / Moon 主题切换按钮**（Tooltip「切换浅色/深色主题」）+ Indigo 主按钮 `▷ Run Suite`。

3. **新增底部快捷 `ChaosLabBar` 组件**
   - 新增 `frontend/src/components/ChaosLabBar.tsx`：全宽卡片条（全部用 CSS 变量），左侧 `⚡ Chaos Lab`，右侧 3 个紧凑 Indigo Switch（`Inject 500 Error` → `order_500`、`Schema Drift` → `contract_v2`、`UI Locator Change` → `ui_v2`），复用 `GET/PUT /api/v1/projects/{pid}/target/faults` 实时切换（未登录时置灰提示一键体验）。
   - 停靠在 `/`（`HomePage`）与 `/runs`（`RunsPage`）底部。

4. **双主题化升级现有页面（`PageShell`、`HomePage`、`TargetPage`、`RunsPage`、`ResultDetailDrawer` 及占位页）**
   - 清除全部写死的浅色或深色十六进制背景/文字/边框颜色，统一使用 CSS 变量与 `.pill-*` 语义胶囊。
   - `HomePage`：升级为紧凑的开发者总览布局（一键体验 / 沙箱 KPI 卡片 + AI 能力卡片 + 底部 `ChaosLabBar`）。
   - `RunsPage` & `ResultDetailDrawer`：SSE 实时日志终端改用 `var(--bg-inset)` 内嵌面板，日志前缀使用等宽固定宽度语义胶囊（`PASS` / `HEALED` / `FAIL` / `INFO`）；HTTP Trace 与堆栈面板同步双主题。
   - `TargetPage`：5 个故障开关卡片双主题化，右侧结算页 `iframe` 外框增加简洁的浏览器顶栏（URL 胶囊 + 刷新按钮）适配双主题。

5. **构建与双主题验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
   - 确认切换 **Dark ↔ Light** 时：所有页面背景、侧边栏、顶部栏、卡片、表格、SSE 日志终端、按钮、Tag 均同步平滑切换，无白块/黑块残留、无低对比度文字；刷新页面后主题偏好保持不变。
