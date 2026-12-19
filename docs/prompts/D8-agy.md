> 使用前提：确认 Codex 已完成 D8 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.4 第 7 步、§3.2、§3.4、§4.2 的 D8）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D8 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 补齐 `POST /projects/:pid/selections` 与 `GET /selections/:id` 的 MSW mock。

2. **精准回归页（`/regression`）**
   - **选集配置面板**：
     - 选择基线契约 `base_spec_id`（拉取 `GET /projects/{pid}/specs`）
     - 选择目标契约 `head`（默认「实时靶场契约 `target_live`」，也可切换已导入的历史版本）
     - 变更摘要输入框 `change_summary`
     - 回归预算滑块 `budget_ratio`（默认 0.4）
     - 「计算精准选集」按钮 → 调用 `POST /api/v1/projects/{pid}/selections`
   - **核心指标与契约 Diff 展示区**：
     - 顶部摘要卡片：总用例数、选中数、**压缩比（百分比高亮）**、Breaking 变更数。
     - **Contract Diff 树/列表**：按 `endpoint` 分组展示变更项，`removed`/`type_changed`/新增必填 `breaking` 标红，`rename` 显示 `old → new` 与推断置信度标签。
   - **选集明细表格与一键触发**：
     - 展示每条用例（标题/类型/优先级/综合得分进度条/是否选中开关状态/选中理由 `reasons` 彩色标签，支持仅看选中项切换）。
     - 右上角「运行选中回归集」主按钮 → 调用 `POST /api/v1/projects/{pid}/runs`（传 `selection_id` 和默认 `heal_enabled: true, use_datasets: true`），成功后直接跳转 `/runs` 实时观看 SSE 执行流。

3. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
