> 使用前提：确认 Codex 已完成 D3 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §3.2、§3.4、§4.2 的 D3）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D3 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 在 `src/mocks/handlers.ts` 补齐 `GET /api/v1/runs/:id/results`、`GET /api/v1/runs/:id/results/:rid`、`GET /api/v1/cases/:id` 的类型安全 mock。

2. **增强执行历史列表（`/runs`）**
   - 运行历史卡片展示：运行 ID、状态徽标（`queued/running/passed/failed/error`）、触发类型（`manual/regression/eval`）、统计计数（通过/失败/自愈/总数）、环境故障快照标签（例如 `order_500`、`contract_v2`、`ui_v2`、`boundary_bug`、`latency_ms`）、耗时。
   - 选中某次运行后，同时联动切换该次运行的实时/终态 SSE 日志流与结果明细表。

3. **结果明细表与结果详情抽屉（`/runs`）**
   - 接入 `GET /api/v1/runs/{id}/results`：表格展示用例标题、类型（api/ui）、分类、数据行 `data_row`、状态、耗时、`error_type`、错误摘要，支持按状态筛选。
   - 点击任意一行弹出 **结果详情抽屉**，调用 `GET /api/v1/runs/{id}/results/{rid}` 展示：
     - 步骤时间线（标注 `failed_step`）
     - 可折叠的 HTTP Trace（请求 Method/URL/Headers/Body、响应状态码/Headers/Body、耗时）
     - 错误类型、错误消息与堆栈代码块（若有）
     - 预留截图/DOM 快照展示区（D6 接入图片灯箱，D3 若有 URL 可先展示链接）

4. **构建与联调验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
   - 若本地 Docker 后端在运行，确认无 MSW 模式下能打开某个 run 的结果明细表并展开 HTTP Trace 抽屉。
