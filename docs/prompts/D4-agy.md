> 使用前提：确认 Codex 已完成 D4 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §3.2–§3.3、§4.2 的 D4）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D4 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 补齐 `GET /cases`, `GET /cases/:id`, `PUT /cases/:id`, `GET /cases/:id/revisions` 的 MSW mock。

2. **用例库列表页（`/cases`）**
   - 筛选栏：按 `status`（draft / active / deprecated）、`case_type`（api / ui）、`category`（positive / boundary / negative / auth）筛选，支持标题关键词前端过滤。
   - 表格列：ID、标题、类型、分类、优先级（P0–P3 彩色标签）、来源（ai / manual / healed / seed）、状态、版本号 `v{n}`、关联接口 `endpoint_refs`、操作（编辑 / 查看历史）。

3. **用例编辑器抽屉（表单 + JSON 双模式）**
   - 点击编辑或新建入口打开抽屉，拉取 `GET /cases/{id}`。
   - 基本信息表单：`title`、`priority`、`tags`、`note`（本次修改备注）。
   - **步骤编辑双模式**（Segmented 切换）：
     - 表单模式：以卡片列表展示并编辑每一步的核心字段（API：method/path/name/断言；UI：kind/locator/value/intent）。
     - JSON 模式：使用等宽文本框实时编辑 `steps` JSON，提交前校验合法 JSON。
   - 保存调用 `PUT /cases/{id}`，成功后刷新列表与版本标签。

4. **版本历史 Tab 与验收**
   - 在抽屉内增加「版本历史」Tab，调用 `GET /cases/{id}/revisions` 展示版本号、变更来源徽标（`human / heal / ai_regen`）、时间、备注，以及可展开查看的 steps 对比摘要。
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
