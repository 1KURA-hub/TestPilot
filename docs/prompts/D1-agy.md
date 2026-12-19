> 使用前提：先确认 Codex 已完成 D1 并提交了 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §1.2、§2.4、§3.2、§4.2 的 D1、附录 A）以及 `docs/contract/openapi.json`。严格遵守 `AGENTS.md` 目录边界：本次任务**只允许修改 `frontend/`**。

现在执行 **D1 前端任务**，只做以下 4 项交付物，完成后停止：

1. **工程脚手架与开发代理**
   - 在 `frontend/` 下初始化 Vite + React 18 + TypeScript + Ant Design 5（使用 `pnpm`）。
   - 配置 `vite.config.ts` 开发代理：`/api`、`/target`、`/artifacts` 转发到 `http://localhost:80`（支持环境变量覆盖）。

2. **OpenAPI 类型与请求客户端**
   - 安装 `openapi-typescript` 和 `openapi-fetch`，在 `package.json` 添加 `gen:api` 脚本，从 `../docs/contract/openapi.json` 生成 `src/api/schema.d.ts`。
   - 封装 `src/api/client.ts`：默认携带 `credentials: 'include'`（Cookie 鉴权），统一处理 `{error:{code,message,request_id}}` 提示和 `429` 限流提示。

3. **基础布局与 7 个页面路由骨架**
   - 实现左侧导航 + 顶部栏（项目名称、配额状态、LLM 模式占位）布局。
   - 注册 React Router 7 个核心页面骨架（先放清晰占位标题与卡片容器，D2 起逐步填充）：
     - `/`（首页 / 演示剧本与一键体验入口）
     - `/target`（靶场控制台）
     - `/knowledge`（RAG 知识库）
     - `/cases`（用例工作台）
     - `/regression`（精准回归）
     - `/runs`（执行中心）
     - `/runs/:id/report` 与 `/r/:token`（在线测试报告与公开只读分享视图）

4. **MSW Mock 与验收**
   - 配置 MSW（通过 `VITE_USE_MSW=true` 开关控制，默认开发时可切换），按 `docs/contract/openapi.json` 写出 D1–D2 路由的 mock handler（`/system/health`、`/auth/guest`、`/me`、`/projects/:pid/target/faults`、`/projects/:pid/runs`），确保后端未就绪时前端可独立开发。
   - 交付前必须真实运行以下验收命令并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
