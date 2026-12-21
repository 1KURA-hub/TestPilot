# V4-3 · P0 · AGY｜Allure 接入与多任务构建报告

**用户目标**　一次提交只看一份汇总，能追溯各测试任务的原始结果，原 Allure 报告继续可用。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-2 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-3-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 用 /projects/{pid}/build-groups 和 /build-groups/{id} 让用户按项目、分支和提交找到一次构建，再看任务和具体失败。区分原始结果、门禁与修复状态。
2. 展示各 Job 数据来源、重试、隔离、失败阶段、缺失报告和原始报告入口。没有结果时保留未知。允许只有一个测试框架。
3. 复用现有运行报告。外部失败可定位到 Git 用例，无法映射时保留原名与错误信息。私有附件、原报告链接和公开摘要分别处理。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

同一 UI 的两份报告只计一次。验证先后到达、上报缺失、CI 中断、清理失败、全跳过和上一版单次报告。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
