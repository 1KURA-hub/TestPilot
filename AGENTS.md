# AITP 多 Agent 协作规范

## 1. 唯一事实源
- 开工前必须阅读 `docs/PLAN.md`（总体架构、15 表 Schema、API 契约、DSL 与逐日排期）。
- 接口契约以 `docs/contract/openapi.json` 和 `docs/contract/dsl.schema.json` 为准。
- 如确需修改表结构、DSL 或 API 契约，必须先向用户说明并更新 `docs/PLAN.md`，再改代码。

## 2. 目录边界（严格隔离）
- **Codex（后端 / 执行引擎 / 靶场 / 评测 / 部署）**：
  - 允许修改：`backend/`、`target/`、`eval/`、`deploy/`、`docs/contract/`、根目录 `docker-compose*.yml` / `Makefile` / `.env.example`。
  - **禁止修改**：`frontend/`。
- **AGY / Gemini（前端 UI / E2E / 联调）**：
  - 允许修改：`frontend/`。
  - **禁止修改**：`backend/`、`target/`、`eval/`、`deploy/`、`docs/contract/`。

## 3. 契约同步流程
1. Codex 新增或改动 API 后，必须运行 `make contract` 重新导出 `docs/contract/openapi.json`，确保 `git diff --exit-code docs/contract/` 无漂移。
2. AGY 前端必须通过 `pnpm gen:api` 从 `docs/contract/openapi.json` 生成 TypeScript 类型，禁止手写重复 DTO；后端尚未实现逻辑的路由先使用 MSW mock。

## 4. 架构红线（不可违反）
- **安全 / DSL**：平台用例仅支持受限 DSL，严禁对用户或 AI 输出使用 `eval`/`exec`。原生测试生成的唯一例外是受信 CI Runner 通过白名单 AST 模板将已审核的结构化测试意图转为原生测试。禁止自由代码生成，平台 API、Worker、浏览器和游客均不得生成或执行原生测试。
- **SSRF 防护**：游客项目的 HTTP Runner 与 Playwright 仅允许访问 `allowed_hosts`（默认仅靶场）；Playwright 必须通过 `context.route("**/*")` 拦截非白名单域名。
- **2C4G 防 OOM**：Playwright 保持浏览器单例 + 每用例独立 Context（用完即关，每 50 次重启）+ 进程内与 Redis 双层信号量（`UI_CONCURRENCY=2`）；Worker 容器配置 `shm_size: 1gb`、`init: true`、`--disable-dev-shm-usage`；Redis 必须 `maxmemory-policy noeviction`。
- **DeepSeek 结构化输出**：DeepSeek 不支持 `response_format: json_schema`，统一通过 `llm_gateway` 走 strict Tool Calling + 转换层 + Pydantic 校验 + `json_object` 兜底 + 1 次修复重试。
- **鉴权与 SSE**：使用 HttpOnly Cookie `aitp_session`（兼容原生 EventSource）；SSE 基于 Redis Streams 支持 `Last-Event-ID` 续传，响应头包含 `X-Accel-Buffering: no`。
- **前端视觉规范**：所有前端页面与组件必须严格遵循 `docs/UI_DESIGN_SYSTEM.md`（参考图 `docs/ui-reference.jpg`），实现 **Dark（黑曜石暗黑，默认）+ Light（精致浅色）双主题无缝切换**，统一通过 CSS 变量与 `useThemeMode()` 驱动，禁止写死单主题色值或回退为默认 AntD `#1677FF` 风格。

## 5. 交付与验收铁律
- 只实现当前任务卡要求的内容，不提前偷做后续天数功能，也不留 TODO / 硬编码假数据冒充完成。
- 严禁为让测试通过而放宽断言、注释用例或造假结果。
- 交付前必须真实运行任务卡列出的全部验收命令，并在汇报中附上变更摘要与验收输出。

## 6. Orca Worktree 协作约定
- 本仓库使用 Orca 管理多个独立 `git worktree` 并行开发。
- **80 端口独占**：`docker-compose.dev.yml` 绑定 `127.0.0.1:80`，同一时间只允许**当前活跃的后端 worktree** 运行 `make dev`；新建后端 worktree 启动 Docker 前，先确认旧 worktree 已执行 `make down`。
- **前端 worktree 禁止启动 Docker**：AGY 在前端 worktree 内只需运行 `pnpm gen:api`、`pnpm dev`（代理到本地 `http://localhost:80`）、`pnpm tsc --noEmit` 与 `pnpm build`。
- 后端改完契约并合并到 `main` 后，前端 worktree 再从 `main` 同步 `docs/contract/openapi.json` 并运行 `pnpm gen:api`。
