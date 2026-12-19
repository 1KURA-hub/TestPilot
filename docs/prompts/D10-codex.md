请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §2.3、§3.1–§3.2、§3.4 失败簇、§3.5 分析流水线、§4.2 的 D10）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D10 后端任务**（关键算法日，保证聚类降噪和规则兜底可靠），只做以下 4 项交付物，完成后停止：

1. **智能日志分析流水线（`backend/app/services/analysis.py`）**
   - **① 规则预分类**（不依赖 LLM 也能给出准确分类）：
     - `http_5xx`、响应含 traceback/堆栈、值断言失败 → `code_bug`
     - `timeout`、`conn_error`、502/503/504、耗时断言（`latency_ms`）失败 → `env_timeout`
     - `locator_not_found`、`path_not_found`、发生过自愈的失败 → `script_outdated`
     - 其余 → `unknown`
   - **② 指纹聚类**：
     - `fingerprint = sha1(error_type + endpoint + normalized_message + top_frame)[:16]`
     - `normalized_message` 必须剔除数字 ID、UUID、时间戳等易变 token，避免同类错误拆成多簇。
   - **③ 连锁失败去重**：
     - 同一用例内因前置步骤失败/变量未定义导致的 `upstream_failed`，挂到根因簇的 `downstream_result_ids`。
     - 同一接口的 `http_5xx` 根因簇，吸收其他用例中依赖该接口而连锁失败的结果。
     - 30 秒时间窗口内大量超时合并为同一个 `env_timeout` 簇。
   - **④ 按簇调用 DeepSeek（省 Token）**：
     - 对每个根因簇用 representative error + endpoint 检索 RAG（`doc_type=["defect","insight","rule"]`）获取 `related_chunks`。
     - 每簇仅调用 **1 次** `llm_gateway`（strict Tool Calling），输出 `category / root_cause / suggestion / confidence / override_reason`。
     - 若推翻规则分类，标记 `llm_override=true`；若 LLM 失败/熔断，优雅降级保留规则分类与模板根因摘要。
   - 计算 `summary`：`by_category`、`failed_total`、`cluster_count`、`noise_reduction = 1 - cluster_count / failed_total`（`failed_total == 0` 时设为 `0.0`、`status="skipped"`）。

2. **Worker 自动触发与 SSE 通知**
   - 运行结束且存在 `failed / error` 结果时，ARQ Worker 自动调用分析流水线落库 `failure_analyses`（若无失败则写 `status="skipped"`）。
   - 分析完成后向 Redis Stream `run:{run_id}:events` 推送 `analysis_ready` 事件。

3. **分析查询、重分析与回写知识库接口**
   - `GET /api/v1/runs/{id}/analysis`（校验归属，返回 `Analysis`）。
   - `POST /api/v1/runs/{id}/analysis`（同步重新运行分析，返回 `Reanalysis{status, clusters, summary, meta}`）。
   - `POST /api/v1/runs/{id}/analysis/clusters/{cid}/to-kb`（接受可选 `edited_root_cause`，将该根因与修复建议写入 `kb_documents(doc_type="insight")` + 调用 `llm_gateway.embed` 存入 `kb_chunks`，回填该簇的 `kb_doc_id` 并保存，返回 `{kb_doc_id}`）。

4. **测试、契约与验收**
   - 编写 pytest 覆盖：
     - 4 类故障组合下：规则预分类准确、指纹归一化合并、连锁失败归入 `downstream_result_ids`、`noise_reduction > 0.4`。
     - LLM 失败时自动回退规则结果不报错。
     - `to-kb` 回写后，用 `kb/search` 能检索到刚写入的 `insight` 文档，且再次查询 `GET /runs/{id}/analysis` 该簇已有 `kb_doc_id`。
     - 越权 403 校验。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
