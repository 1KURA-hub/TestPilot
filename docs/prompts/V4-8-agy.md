# V4-8 · P1 · AGY｜PO 自修复与 Git 变更回归

**用户目标**　共享页面对象变动后，定位受影响的测试，验证修复不会破坏其他流程。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-7 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-8-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 让用户从仓库变更查看 /repositories/{rid}/impact，理解选中的测试、依赖关系、推荐补测和扩大回归的原因。允许保守补选，通过 /repositories/{rid}/regressions 触发受信 CI，并查看任务状态和原始结果。
2. 复用 V3 修复详情，补充失败测试到 PO 定义的关联、受影响的调用方、验证覆盖和拒修原因。展示 PR、人工合并和回归结果，原构建失败仍保留。
3. 新增 frontend/e2e/project-integration.spec.ts。覆盖两个不同工程、知识检索隔离、报告去重、审批、两种脚本、清理阻断、PR 与回归确认。保留 V2/V3 体验和旧断言。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

检查多项目切换不串数据，部分回归不能当作全量成功。确认无修复权限、无模型、无清理证明时的实际状态。对有授权的样板记录真实 E2E 证据。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。再执行 pnpm e2e -- project-integration.spec.ts 和 pnpm e2e -- story.spec.ts。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
