# V4-6 · P0 · AGY｜Playwright 原生测试与 PO 复用

**用户目标**　为 UI 场景生成符合项目写法的测试，复用自定义 Fixture、页面对象和组件。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-5 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-6-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 沿用已有生成流程，按项目能力提供 Playwright 选择。展示对应的测试入口、PO、组件和数据助手。没有可用页面动作时提示缺口和来源。
2. 结合 /generations/{id} 展示类型检查、测试收集、三次验证、关联流程、数据清理与截图。操作证据能定位到场景步骤。私有链接过期要能明确提示。
3. 区分新增 UI 测试与已有脚本修复。不要让用户手写重复的代码、配置或定位器来满足流程。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

在纯 API 项目隐藏或解释不可用的 UI 能力。验证多工程根、PO 不明确、服务启动失败、截图过期和相关回归失败。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
