> 使用前提：确认 Codex 已完成 D9 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §3.2、§3.4、§4.2 的 D9）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D9 前端任务**（建议模型 `Gemini 4 Neon (High)`，打造面试高光组件），只做以下 4 项交付物，完成后停止：

1. **安装 Diff 组件并同步契约**
   - 安装 `react-diff-viewer-continued`（确认兼容 React 18）。
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`，为 `GET /runs/:id/heals`、`POST /heals/:id/apply`、`POST /heals/:id/reject` 补齐 MSW mock。

2. **可复用自愈 Diff 组件（`src/components/HealDiffList.tsx`）**
   - 支持属性：`heals`、`readOnly?: boolean`、`onDecision?: (updatedHeal) => void`（供 D11 登录态报告页与 `/r/:token` 公开只读报告直接复用）。
   - 每条自愈记录展示为精致卡片：
     - 顶部徽标：用例标题、第 `step_index + 1` 步、类型（`locator` 定位器 / `field_drift` 字段漂移）、验证状态（`passed/failed`）、处理状态（`pending/applied/rejected`）。
     - **Before / After Diff 视图**：使用 `react-diff-viewer-continued` 清晰对比修复前后的定位器或 JSONPath（格式整洁易读，红删绿增）。
     - 置信度进度条（`confidence` 百分比，≥ 0.8 绿、≥ 0.6 蓝、< 0.6 橙）。
     - 推理说明 `reasoning` 与可折叠的「候选定位器 Top 10」列表（`candidates`）。
     - 操作按钮（仅 `!readOnly && decision === 'pending'` 显示）：「一键回写用例库」（`POST /heals/{id}/apply`，确认弹窗提示将生成新版本）与「驳回」（`POST /heals/{id}/reject`）。

3. **在 `/runs` 临时挂载自愈视图以便 D9 联调**
   - 在执行中心选中某次运行后，增加「自愈记录」Tab 挂载 `HealDiffList`（D11 报告页会直接复用同一组件）。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
