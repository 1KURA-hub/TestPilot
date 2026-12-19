> 使用前提：确认 Codex 已完成 D11 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.4 演示剧本、§3.2、§3.4 `RunReport`、§4.2–§4.3 的 D11/P3）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D11 前端任务**（建议模型 **`Gemini 4 Neon (High)`**，这是面试官最核心的门面页），只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 补齐 `GET /runs/:id/report`、`GET /runs/:id/report.md`、`GET /public/reports/:token`、`GET /public/reports/:token.md` 的类型安全 mock。

2. **在线测试报告页（`/runs/:id/report`）与只读分享页（`/r/:token`）**
   - 抽取统一视图组件 `src/components/ReportView.tsx`（支持 `readOnly` 属性）：
     - **头部操作栏**：Run ID、触发类型、环境故障注入标签、耗时、契约版本；操作按钮：「导出 Markdown」（下载 `.md` 文件）、「复制 Markdown 摘要」（拉取 `.md` 文本写入剪贴板并提示）；非 `readOnly` 时增加「复制只读分享链接」（复制 `${origin}${report.share_url}`）。
     - **概览指标区**：总数、通过、自愈通过、失败、原始通过率、**自愈后通过率（高亮对比）**、P95 耗时、API/UI 与四类用例分布简表。
     - **精准选集卡片**（仅 `report.selection != null` 展示）：选中/总数、压缩比高亮、Breaking 变更数、Top 变更与高分选中理由。
     - **AI 根因聚类区**：直接复用 D10 的 `AnalysisPanel`（透传 `readOnly`）。
     - **自愈 Diff 区**：直接复用 D9 的 `HealDiffList`（透传 `readOnly`）。
     - **用例明细表**：支持按状态（all/failed/healed/passed）筛选、查看关联簇 `cluster_id`、截图列使用 AntD `Image` 灯箱预览。
     - **AI 用量摘要卡片**：调用次数、Prompt/Completion Tokens、缓存命中率。
   - `/r/:token` 页面：不依赖登录态（使用不跳登录的客户端请求 `/public/reports/{token}`），**不展示左侧管理导航**（简洁独立的报告落地页风格），强制 `readOnly={true}` 隐藏全部回写/写入知识库/重分析按钮，保留导出/复制 Markdown。
   - 在 `/runs` 历史列表与运行完成提示中增加「查看在线报告」入口按钮。

3. **首页 9 步演示剧本步骤条（`/`）**
   - 按 `docs/PLAN.md` §2.4 在首页加入精致的「面试官 3 分钟演示剧本」9 步引导条（AntD `Steps` / 卡片清单）：
     1. 一键体验 → 2. 知识库搜「订单数量上限」 → 3. 为 `POST /orders` 生成用例 → 4. 生成数据 → 5. 运行基线 → 6. 靶场打开 4 个故障开关 → 7. 精准回归 → 8. 运行选集 → 9. 打开测试报告并导出/分享。
   - 每一步提供清晰说明与一键跳转按钮（如带查询参数直达对应页面），让面试官点开首页就能顺滑走完闭环。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
   - 若后端在运行，确认 `/runs/:id/report` 与无痕窗口打开 `/r/:token` 均正常渲染且只读页无任何写按钮。
