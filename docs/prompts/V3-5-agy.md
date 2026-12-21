# V3-5 · AGY · L2 探索与用量

**目标**　用户能追溯一次升级，理解 L1 为什么停止、L2 做了什么、最后有没有修好。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- 延续上一卡的报告。按 result_id 分组，用 parent_id 关联失败的 L1。按 created_at 和 id 稳定排序。仅展示实际发生的阶段，缺失父记录时仍可查看当前记录。
- 按层呈现 evidence.trace、reason、usage 中的 tool_steps、duration_ms、prompt_tokens、completion_tokens。缺失值标明未知，零值按零展示。不要把这些用量与平台 ai_usage 重复统计。
- 允许用户刷新同一运行的修复记录。原运行已经结束时也可能稍后收到修复结果。切换项目或报告时取消旧请求。没有新的独立 Agent 控制接口。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。核对只跑 L1、L1 放弃后升级、L2 超预算、验证失败、多条失败并存、缺截图与缺用量。确认无虚构的成功阶段。

提交变更摘要和真实命令输出，注明未验项及原因。
