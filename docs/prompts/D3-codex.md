请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.5、§3.2–§3.3、§4.2–§4.3 的 D3/P1）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D3 后端任务**，只做以下 5 项交付物，完成后停止：

1. **完整 API Runner（变量、四类断言、数据驱动、Trace）**
   - 在 `backend/app/engine/` 补齐并拆清模块（如 `variables.py`、`assertions.py`、`runner_api.py`）：
     - 变量解析优先级：`extract > data.* > expect.* > env.* > 内置函数`（`$uuid`、`$timestamp`、`$randint(a,b)`、`$faker.phone`）；支持默认值语法 `{{expect.status|201}}`；严禁使用 `eval`/`exec`。
     - 四类断言全部真实实现：
       - `status`（`eq`，支持变量替换后的整数比较）
       - `jsonpath`（`eq / ne / gt / gte / lt / lte / contains`）
       - `schema`（按 `#/components/schemas/...` 从项目最新 `api_specs.raw` 解析校验，无 spec 时返回明确错误类型）
       - `latency_ms`（`lt / lte / gt / gte`）
     - 数据驱动：若 `options.use_datasets=true` 且用例存在 `datasets`，按每一行展开成独立的 `run_results`（记录 `data_row`）。
     - 记录每步 `http_trace`（`{step, req, resp, elapsed_ms}`，**响应体截断到 8KB**），失败时精确写入 `failed_step`、`error_type`（`assertion / http_5xx / timeout / conn_error / path_not_found / upstream_failed`）、`error_message` 与 `stack`（如响应带 traceback 则提取）。
     - 同一用例内若某步失败导致后续依赖变量缺失，标明 `upstream_failed`。

2. **SSRF 白名单防护**
   - HTTP Runner 发请求前必须校验目标 URL 的 host 是否在 `project.settings.allowed_hosts`（默认 `["target"]`）内，且禁用跨 host 重定向（或对每次 redirect 目标重新校验）。
   - 非白名单目标立即拒绝执行，标记 `error_type="conn_error"` 并记录清晰错误信息。

3. **结果与用例详情接口**
   - 替换 `backend/app/api/v1/contracts.py` 中的以下路由（其余继续保留 501）：
     - `GET /api/v1/runs/{id}/results`（校验归属，支持 `?status=` 过滤，返回 `list[Result]`）
     - `GET /api/v1/runs/{id}/results/{rid}`（校验归属，返回 `ResultDetail`，含 `steps`、`http_trace`、`stack`、`artifacts`、`fingerprint`）
     - `GET /api/v1/cases/{id}`（校验归属，返回 `Case`）

4. **云服务器冒烟部署说明（`deploy/smoke.md`）**
   - 写一份极简的 D3 HTTP 冒烟部署清单（服务器依赖、2G swap 设置、`.env` 必填项、`docker compose -f docker-compose.dev.yml up -d --build`、`make migrate && make seed`、验证 `http://<ip>/api/v1/system/health`）。仅写文档，不提前做 D13 生产 HTTPS/ACR 配置。

5. **测试、契约同步与验收**
   - 编写 pytest 覆盖：四类断言通过/失败、变量优先级与默认值及内置函数、数据集展开多条 `run_results`、HTTP Trace 8KB 截断、SSRF 拦截非白名单域名（如 `http://127.0.0.1:8000` / `http://169.254.169.254`）、`GET /runs/{id}/results` 与 `ResultDetail` 与越权 403。
   - 交付前必须真实运行并贴出结果：
     - `make dev && make migrate && make seed`
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
     - 实测 `curl -b /tmp/c.txt http://localhost/api/v1/runs/<id>/results` 与 `/results/<rid>` 输出
