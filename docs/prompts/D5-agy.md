> 使用前提：确认 Codex 已完成 D5 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.3–§2.4、§3.2、§4.2 的 D5）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D5 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 为 KB 文档上传/列表/删除/检索、契约导入/列表、用例生成/批量确认补齐 MSW mock。

2. **RAG 知识库页（`/knowledge`）**
   - **文档管理区**：上传表单（选择 `doc_type`: requirement / openapi / rule / defect / insight，拖拽或选择 `.md/.txt/.json/.yaml`，提示 ≤ 1MB、最多 10 份）+ 文档列表表格（类型彩色标签、标题、来源、状态、时间、删除确认）。
   - **检索调试区**：输入 query（提供快捷示例按钮「订单数量上限」）、多选 `doc_types` 过滤、`top_k` 选择 → 调用 `POST /api/v1/projects/{pid}/kb/search`，按相似度分数条展示命中 chunk 片段、来源标题与 `doc_type`。

3. **用例生成工作台（集成进 `/cases`）**
   - 顶部工具栏增加「导入实时靶场契约」按钮（调用 `POST /projects/{pid}/specs/import` `{source:"target_live"}`）与「AI 生成用例」按钮。
   - **生成抽屉/面板**：选择契约版本 `spec_id`、目标 `endpoint`、覆盖类别（positive / boundary / negative / auth）、每类数量、补充需求 `extra_requirement` → 同步调用 `POST /projects/{pid}/cases/generate`（展示清晰 loading 与预估耗时提示）。
   - 展示返回 `meta` 徽标（`⚡缓存命中`、Token 消耗、耗时 ms），自动刷出生成的草稿用例。
   - **HITL 草稿审阅**：草稿行支持勾选「批量确认入库」（`POST /cases/confirm`）；在编辑器抽屉中增加 **RAG 引用依据侧栏**（展示 `citations` 里的 `doc_type`、标题和片段，如「依据 BUG-0312」）。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
