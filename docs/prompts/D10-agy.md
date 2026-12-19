> 使用前提：确认 Codex 已完成 D10 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §3.2、§3.4 失败簇、§4.2 的 D10）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D10 前端任务**（建议模型 `Gemini 4 Neon (High)`），只做以下 4 项交付物，完成后停止：

1. **安装按需引入图表库并同步契约**
   - 安装 `echarts`（仅按需引入 `PieChart`、`TooltipComponent`、`LegendComponent` 与 `CanvasRenderer` 以控制包体积）。
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`，补齐 `GET/POST /runs/:id/analysis` 与 `POST /runs/:id/analysis/clusters/:cid/to-kb` 的 MSW mock。

2. **可复用根因分析组件（`src/components/AnalysisPanel.tsx`）**
   - 支持属性：`runId`、`analysis`、`results`、`readOnly?: boolean`、`onUpdated?: (analysis) => void`（供 D11 报告页与 `/r/:token` 复用）。
   - 顶部概览条：
     - 失败分类饼图（ECharts：代码 Bug 红、环境超时 橙、脚本过时 蓝、未知 灰）
     - 降噪统计卡片：`failed_total` 条失败 → `cluster_count` 个根因簇，**降噪比百分比高亮**
     - 非 `readOnly` 时展示「重新分析」按钮（调用 `POST /runs/{id}/analysis`，显示 `meta`）
   - **根因簇卡片列表**：
     - 展示分类标签、置信度、规则/LLM 是否覆写（`llm_override` 提示）、影响条数（主失败 `result_ids` + 下游连锁 `downstream_result_ids`）。
     - 清晰呈现根因 `root_cause`、修复建议 `suggestion`、关联历史缺陷标签 `related_chunks`（如 `BUG-0298`）。
     - 可展开查看该簇包含的失败结果与下游连锁失败 ID 列表。
     - 操作按钮（仅 `!readOnly` 显示）：若未回写（`kb_doc_id == null`）展示「写入知识库」，弹出可编辑根因内容的 Modal → 调用 `POST /runs/{id}/analysis/clusters/{cid}/to-kb`；已回写显示「已沉淀至知识库 #id」。
   - 优雅处理 `status === 'running' | 'skipped' | 'failed'` 的空状态/加载状态。

3. **在 `/runs` 临时挂载分析面板以便 D10 联调**
   - 在执行中心选中某次运行后，增加「智能分析」Tab 挂载 `AnalysisPanel`（D11 报告页会直接复用）。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
