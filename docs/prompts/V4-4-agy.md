# V4-4 · P0 · AGY｜基于项目知识的增量测试设计

**用户目标**　输入需求、接口或变更，先看到已有覆盖，再审核要补的场景及可复用封装。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-3 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-4-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 用户可从需求、接口或变更选择目标仓库、版本及测试层。通过 /repositories/{rid}/scenarios 发起设计，查看 /scenarios/{id}。
2. 帮用户判断为什么需要补测。展示相似用例、需求依据、建议复用的 Fixture / PO、断言、数据准备、清理方案和缺失项。允许查看引用原文与代码位置。
3. 支持通过 /scenarios/{id}/review 审核、编辑、驳回或标记重复。依据不足时可保留草稿，不能发起生成。确认场景不代表脚本已验证或入库。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

验证已有等价用例、部分覆盖、需求冲突、缺清理、过期审批以及模型不可用。确保用户能从每个关键期望追到依据。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
