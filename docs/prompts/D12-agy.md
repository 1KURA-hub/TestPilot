> 使用前提：确认 Codex 已完成 D12 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §1.5、§3.2 `/system/stats`、§4.2 的 D12）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D12 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 补齐 `GET /system/stats` 的 MSW mock。

2. **全局稳定性与限流体验打磨**
   - 添加 React `ErrorBoundary` 包裹根应用，渲染友好的降级恢复页。
   - 完善 `429` 限流提示（解析 `Retry-After` 与 `X-RateLimit-Remaining`，展示倒计时/重试建议）；AI 写操作成功后自动刷新 `SessionProvider` 的配额数字。
   - 当 `llm_mode === 'cache_only'` 时，在顶部栏下方展示克制的全局提示条（「今日全站 Token 预算已达上限，当前已自动切换为仅缓存回放模式」）。
   - 全面检查 7 个页面的空状态、loading 态、错误态与未登录引导。

3. **系统监控抽屉（`GET /api/v1/system/stats`）**
   - 在顶部栏增加小巧的「系统状态」图标按钮，点击打开抽屉展示：队列长度、UI 浏览器信号量占用（`ui_in_use / ui_concurrency` 进度条）、今日 Token 用量、在线游客数，并支持手动刷新（每 10s 可选自动刷新）。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
