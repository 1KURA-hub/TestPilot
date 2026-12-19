请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.3–§1.5、§3.1–§3.3、§4.2 的 D4、§5.2 坑 1/2）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D4 后端任务**（关键地基日，请重点保证防 OOM 与 DeepSeek strict 兼容性），只做以下 5 项交付物，完成后停止：

1. **拆分 Worker 镜像（锁定 Playwright 版本）**
   - 新增 `backend/Dockerfile.worker`，基于官方 `mcr.microsoft.com/playwright/python:v1.xx.0-jammy`，并在 `backend/requirements.worker.txt`（或 `requirements.txt`）中锁定完全一致的 `playwright==1.xx.0` 版本；`api` 容器继续使用轻量的 `python:3.12-slim`。
   - 更新 `docker-compose.dev.yml`：让 `worker` 使用 `Dockerfile.worker`，保持 `shm_size: 1gb`、`init: true`、`mem_limit: 1400m`、挂载 `artifacts:/artifacts` 可写卷；`api` 挂载只读。

2. **Playwright 浏览器池与 UI Runner（防 OOM + SSRF）**
   - 实现 `backend/app/engine/browser_pool.py`：
     - 进程内常驻 **1 个** headless Chromium 单例（启动参数含 `--disable-dev-shm-usage`）。
     - 每条用例新建独立 `BrowserContext`（用完在 `finally` 中立即关闭）；每创建 **50 个 Context** 安全重启一次浏览器实例，防止内存泄漏。
     - 双层并发信号量：进程内 `asyncio.Semaphore(settings.ui_concurrency)` + Redis 分布式信号量 ZSet `sem:ui`（成员带 120s TTL 防止 worker 崩溃死锁）。
     - SSRF 防护：`context.route("**/*")` 拦截所有非 `project.settings.allowed_hosts` 的请求并 `abort()`。
   - 实现 `backend/app/engine/runner_ui.py`：
     - 支持全部 UI DSL 动作：`goto / fill / click / expect_text / expect_visible`；定位器支持 `testid / role / text / css`。
     - 单步超时 10s，单条用例超时 60s；支持变量替换（复用 `variables.py`）。
     - 失败时自动保存截图（`/artifacts/r{run_id}/c{case_id}_{uuid}.png`）与精简/完整 DOM 快照（`.html`），写入 `run_results.artifacts`（返回浏览器可访问的 `/artifacts/...` 路径）。
     - Worker 执行器根据 `case_type` 自动分发给 `runner_api` 或 `runner_ui`。
   - 新增 `eval/ui_burst.py`：支持 `--runs 20`，并发提交 UI 用例执行并等待全部完成，输出耗时与终态统计，便于检查 `OOMKilled` 与内存峰值。

3. **DeepSeek + SiliconFlow `llm_gateway` 模块**
   - 实现 `backend/app/services/llm_gateway.py`（先在 `config.py` / `.env.example` 确认 `LLM_*`、`EMBED_*`、`LLM_DAILY_TOKEN_BUDGET`、`GUEST_AI_DAILY_LIMIT`）：
     - Chat 调用走 OpenAI 兼容异步客户端（DeepSeek）：
       1. 默认尝试 **strict Tool Calling**（自动将 Pydantic 输出模型转换为全字段 `required` + `additionalProperties: false` 的 Tool Schema；注意提前确认 `api.deepseek.com` vs `/beta` 端点配置项可切换）。
       2. 若 `LLM_STRICT_TOOLS=false` 或接口不支持/报错，自动降级为 `response_format={"type":"json_object"}`（确保 prompt 含 `"json"` 字样与结构示例）。
       3. Pydantic 校验失败时进行 **1 次修复重试**（回传校验错误摘要）。
       4. Prompt 拼接保持前缀缓存友好顺序：「system 指令 → Tool Schema / 示例」在前、「RAG 片段 → 用户输入」在后。
     - Embedding 调用走 OpenAI 兼容批量接口（`BAAI/bge-m3`，1024 维）。
     - 应用层缓存：键为 `sha256(model + purpose + 规范化 prompt)`，读写 `llm_cache` 表（命中时递增 `hit_count`，**不扣减用户 AI 配额**）。
     - 限流与熔断：Redis 计数游客每日 AI 调用（默认 20，超限抛 429 + `Retry-After` + `X-RateLimit-Remaining`）和全局每日 Token 预算 `llm:budget:{yyyymmdd}`（超预算切 `cache_only` 模式，仅允许缓存命中）。
     - 审计日志：每次调用写入 `llm_calls`（记录 `prompt_tokens`、`completion_tokens`、`prompt_cache_hit_tokens`、`latency_ms`、`cache_hit`、`schema_valid`、`mode`、`repair_retries`、`error`）。

4. **用例编辑与版本历史接口**
   - 实现 `PUT /api/v1/cases/{id}`：校验归属与 `CaseDSL`，`version + 1`，插入 `case_revisions(change_source="human", diff=...)`（计算与上一版 steps 的结构化 diff），更新 `endpoint_refs / field_refs`。
   - 实现 `GET /api/v1/cases/{id}/revisions`：按版本倒序返回历史记录。
   - 更新 `GET /api/v1/me` 返回真实的 Redis 剩余配额与 `llm_mode`（`live` 或 `cache_only`）。

5. **测试、契约与验收**
   - 编写 pytest 覆盖：
     - `llm_gateway`（mock HTTP）：strict Tool Calling 成功、降级 `json_object`、校验失败 1 次修复重试、`llm_cache` 命中免配额、游客 429 限流、Token 熔断切 `cache_only`、`llm_calls` 记录完整。
     - UI Runner：真实访问靶场 `/s/{sbx}/checkout` 完成填写与提交、失败生成截图与 DOM 快照、SSRF 拦截外域请求。
     - `PUT /cases/{id}` 与 `GET /cases/{id}/revisions` 版本递增与越权 403。
   - 交付前必须真实运行并贴出结果：
     - `docker compose -f docker-compose.dev.yml up -d --build && make migrate`
     - `make test`
     - `python -m eval.ui_burst --runs 20`（并附 `docker inspect -f '{{.State.OOMKilled}}' ...` 与 `docker stats --no-stream` 输出）
     - `make contract && git diff --exit-code docs/contract/`
