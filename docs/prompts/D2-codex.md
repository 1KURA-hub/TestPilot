请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.5、§3.1–§3.4、§4.2 的 D2），严格遵守目录边界（不要修改 `frontend/`）。

现在执行 **D2 后端任务**，只做以下 5 项交付物，完成后停止：

1. **游客鉴权（Cookie JWT）与模板克隆**
   - 在 `backend/app/core/` 新增 JWT 签发/校验模块（`config.py` 新增 `jwt_secret` 及 `.env.example` 配置项），鉴权 Cookie 名为 `aitp_session`（`HttpOnly`, `SameSite=Lax`, `Path=/`）。
   - 为 `Me` Schema（`backend/app/schemas/platform.py`）补充 `project_id: int`、`sandbox_id: str`、`expires_at: datetime | None`、`settings: ProjectSettings`，保证前端刷新页面后可通过 `GET /api/v1/me` 完整恢复当前游客沙箱。
   - 实现 `POST /api/v1/auth/guest`：创建 24h 过期的游客账号，用 SQL 从模板项目克隆独立沙箱项目（含模板用例、知识库分块/文档、契约、数据集等，生成唯一 `sandbox_id`，写入 `settings.internal_target_base` 与 `settings.public_target_base`），返回 `Guest` 并设置 `aitp_session` Cookie；实现基础在线游客上限（200）和每 IP 每日创建次数限制。
   - 实现 `GET /api/v1/me` 及统一鉴权/项目归属校验依赖（未登录返回 401，访问非本人 `project_id` 返回 403）。
   - 提供幂等的最小种子脚本 `backend/seeds/minimal.py` 并在 `Makefile` 增加 `seed` 目标：初始化模板用户、模板项目和 4 条可真实跑通靶场的 API 用例（如：获取商品列表、登录+创建订单、登录+创建订单+查询订单、优惠券校验），确保首次 `POST /auth/guest` 时若模板不存在也能自动或通过 `make seed` 就绪。

2. **靶场故障开关代理与用例列表接口**
   - 实现 `GET /api/v1/projects/{pid}/target/faults`、`PUT /api/v1/projects/{pid}/target/faults`、`POST /api/v1/projects/{pid}/target/reset`：校验 `pid` 归属后，直接调用靶场已实现的内部路由 `GET/PUT {internal_target_base_host}/internal/s/{sbx}/faults` 与 `POST .../reset`。
   - 实现 `GET /api/v1/projects/{pid}/cases`（支持 `status / case_type / category` 过滤），供前端 D2 勾选并运行模板用例。

3. **异步执行入队与最简 HTTP Runner（ARQ）**
   - 实现 `POST /api/v1/projects/{pid}/runs`（校验 `case_ids` 属于该项目，抓取当前靶场故障状态写入 `env_snapshot`，创建 `test_runs(status="queued")`，向 ARQ 入队执行任务，返回 `202 {run_id, report_token}`）。
   - 实现 `GET /api/v1/projects/{pid}/runs` 和 `GET /api/v1/runs/{id}`。
   - 在 `backend/app/engine/` 与 `backend/worker/main.py` 实现最简异步 HTTP Runner：支持多步骤顺序执行、`{{env.target_base}}` 与步骤 `extract`（`from: body` 简单 `$.a.b` 路径）变量传递、`status` 断言（让「登录拿 token → 创建订单」链路能真实跑通；完整的四类断言、数据驱动、SSRF 白名单留到 D3），落库 `run_results` 并汇总 `test_runs.stats` 与最终状态。

4. **Redis Streams SSE 实时日志流**
   - Worker 执行时向 Redis Stream `run:{run_id}:events`（`MAXLEN ~3000`，结束后设 2h TTL）推送 `run_started`、`case_started`、`step_log`、`case_finished`、`run_finished` 事件（载荷符合 `docs/PLAN.md` §3.4）。
   - 实现 `GET /api/v1/runs/{id}/events`（使用 `sse-starlette`）：校验归属，支持请求头 `Last-Event-ID`（以及可选查询参数 `last_event_id`）断点续传，每 15s 发送 heartbeat，响应头设置 `X-Accel-Buffering: no` 与 `Cache-Control: no-cache`；若运行已完成且 Stream 已过期，基于数据库结果回放终态事件后优雅结束流。

5. **契约同步、测试与验收**
   - 替换 `backend/app/api/v1/contracts.py` 中对应已实现路由（其余未实现路由继续保留 501 契约占位），运行 `make contract` 更新 `docs/contract/openapi.json`。
   - 编写 pytest 覆盖：游客创建 + Cookie 鉴权 + 跨项目 403 防越权、故障开关代理、触发运行 + Worker 执行 + SSE 实时流与 `Last-Event-ID` 断点续传。
   - 交付前必须真实运行以下验收命令并贴出结果：
     - `make dev && make migrate && make seed`
     - `curl -s -c /tmp/c.txt -X POST http://localhost/api/v1/auth/guest` + `curl -s -b /tmp/c.txt http://localhost/api/v1/me`
     - 触发 1 次包含全部模板用例的运行，并用 `curl -N -b /tmp/c.txt http://localhost/api/v1/runs/<id>/events` 验证逐条输出事件直到 `run_finished`，再用 `Last-Event-ID` 验证续传
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`（确认契约导出无误）
