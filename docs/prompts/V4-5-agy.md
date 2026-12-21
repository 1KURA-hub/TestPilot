# V4-5 · P0 · AGY｜pytest 原生测试与隔离验证

**用户目标**　把已审核的 API 场景转为复用当前项目 Fixture 和 Client 的 pytest 测试，验证失败时也能清理数据。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-4 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-5-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 仅当项目和场景具备条件时，允许用户通过 /scenarios/{id}/generations 发起 pytest 生成。展示使用的工程版本、目标目录和现有依赖。功能关闭时给出原因。
2. 从 /generations/{id} 区分等候 Runner、生成、测试收集、验证、相关回归与数据清理。分别显示首次失败、三次验证证据、预计与实际收集数、清理和残留。用例通过但清理失败仍显示阻断。
3. 展示脱敏 Diff 与关联报告。可恢复问题走 /generations/{id}/retry。产品缺陷保留失败，用户不能从前端跳过清理。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

覆盖任务重放、Runner 未启动、收集为零、断言失败、清理失败、过期任务与验证通过。无真实模型时只验界面状态，不宣称已生成有效脚本。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
