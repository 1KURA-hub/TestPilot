> 使用前提：确认 Codex 已完成 D2 并更新了 `docs/contract/openapi.json`（且已合并到当前 worktree）。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.4、§3.2、§3.4、§4.2 的 D2）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D2 前端任务**，只做以下 5 项交付物，完成后停止：

1. **同步契约与全局会话上下文**
   - 先运行 `pnpm gen:api` 重新生成 `src/api/schema.d.ts`（并同步更新 `src/mocks/handlers.ts` 中 `Me` 的 mock 字段）。
   - 实现全局 `SessionProvider`：应用启动时调用 `silentApiClient` 的 `GET /api/v1/me` 自动恢复游客会话；在 `AppLayout` 顶部栏真实展示当前 `sandbox_id`、剩余配额（`ai_remaining` / `runs_remaining`）、`llm_mode`，并提供「新建体验沙箱」入口。

2. **首页「一键体验」（`/`）**
   - 实现清晰的平台价值引导卡片 + 「一键体验」主按钮：未登录时点击调用 `POST /api/v1/auth/guest` 初始化沙箱并跳转或展开快速入口（前往靶场控制台、前往执行中心运行基线）；已登录时展示当前沙箱状态与快捷跳转按钮。

3. **靶场控制台（`/target`）**
   - 左侧控制面板：对接 `GET/PUT /api/v1/projects/{pid}/target/faults` 与 `POST /api/v1/projects/{pid}/target/reset`，展示 5 个故障开关（`order_500`、`boundary_bug`、`contract_v2`、`ui_v2` 的 Switch，`latency_ms` 的滑块/数字输入）和「一键复位」，每个开关附一句简短说明（对应触发的 AI 能力）。
   - 右侧实时预览：内嵌 `iframe` 加载 `${settings.public_target_base}/checkout`（带手动刷新按钮，且故障开关提交成功后自动刷新 iframe，使面试官肉眼可见结算页按钮 ID / 表单变化）。

4. **执行中心与实时 SSE 日志（`/runs`）**
   - 封装可复用 Hook `src/hooks/useRunEvents.ts`：使用原生 `EventSource`（`withCredentials: true`）连接 `/api/v1/runs/${runId}/events`，监听 `run_started / case_started / step_log / heal_attempt / heal_result / case_finished / run_finished / analysis_ready` 事件，记录最新 `lastEventId`，支持异常自动重连与状态显示（连接中 / 实时接收 / 已结束 / 已断开）。
   - 在 `/runs` 页面实现：加载当前项目用例列表（`GET /api/v1/projects/{pid}/cases`）支持勾选并点击「立即运行」（调用 `POST /api/v1/projects/{pid}/runs`）；左侧终端风格实时日志面板（按事件级别着色、时间戳、自动滚底、清空/暂停滚动）；右侧展示基础运行历史列表（`GET /api/v1/projects/{pid}/runs`），点击某次运行可切换查看其事件流（单条结果详情抽屉留到 D3）。

5. **联调验收**
   - 交付前必须真实运行以下验收命令并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
   - 若本地 Docker 后端正在运行，确认关闭 MSW（`pnpm dev`）能走通「一键体验 → 靶场开关 + iframe 预览 → 勾选模板用例运行 → 实时看到 SSE 日志滚到 `run_finished`」。
