请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.3、§2.3、§3.1–§3.2、§3.5 用例生成转换层、§4.2 的 D5）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D5 后端任务**，只做以下 5 项交付物，完成后停止：

1. **RAG 知识库入库与检索（`backend/app/services/rag.py`）**
   - 支持解析 `md / txt / json / yaml`（单文件 ≤ 1MB，每个项目最多 10 份文档，超限返回清晰 4xx 错误）。
   - 分块策略：
     - OpenAPI JSON/YAML：按每个接口（`METHOD /path`）切块，meta 记录 `endpoint`、`fields[]`。
     - 缺陷文档（`doc_type="defect"`）：按每条缺陷标题/分隔切块，meta 记录 `defect_id`（如 `BUG-0312`）。
     - 需求/业务规则/洞察：按 Markdown 标题切分，超长块按约 500 字滑动切分（保留少量重叠）。
   - 批量调用 `llm_gateway.embed`（`BAAI/bge-m3`，1024 维）写入 `kb_documents` 与 `kb_chunks`。
   - 检索：对 query 向量化后使用 pgvector 余弦相似度（HNSW 索引）按 `project_id` 与可选 `doc_types` 过滤返回 `top_k` 条 `SearchHit`。
   - 实现路由：`POST /api/v1/projects/{pid}/kb/documents`、`GET /api/v1/projects/{pid}/kb/documents`、`DELETE /api/v1/kb/documents/{id}`、`POST /api/v1/projects/{pid}/kb/search`（均校验归属）。

2. **OpenAPI 契约导入（`backend/app/services/specs.py`）**
   - 实现 `POST /api/v1/projects/{pid}/specs/import`：支持 `{"source":"target_live"}`（从 `internal_target_base/openapi.json` 拉取，注意 SSRF 校验）或 `{"raw": {...}}`。
   - 将 OpenAPI 扁平化为 `fields_flat`（`[{endpoint, loc:'req|resp', path, type, required}]`，兼容 `$ref` 展开与 `v1/v2`），按 `content_hash` 在项目内去重（返回 `is_new`）。
   - 新契约导入时同步索引为 `kb_documents(doc_type="openapi")`。
   - 实现 `GET /api/v1/projects/{pid}/specs`。

3. **AI 用例生成 + 转换层 + 确认入库（`backend/app/services/casegen.py`）**
   - 实现 `POST /api/v1/projects/{pid}/cases/generate`（同步返回 `GeneratedCases{cases, meta}`）：
     - 按 `endpoint`、字段名与 `extra_requirement` 构造 query，调用 RAG 检索 `requirement / rule / defect / openapi` 上下文。
     - 定义 strict 兼容 Pydantic 模型 `GeneratedCaseBatch`（严格按 `docs/PLAN.md` §3.5：全部字段 required，可空用 `null`，`headers` 用 `[{name, value}]`，`body_json` / `value_json` 为字符串）。
     - 通过 `llm_gateway` 调 DeepSeek 生成，服务端转换层解析 `body_json` / `value_json` 转为 `CaseDSL` 并做 Schema 校验；**校验失败的单条标记提示但不静默丢弃**，方便人工修订。
     - 全部落库 `test_cases(status="draft", source="ai", citations=[...])`，提取 `endpoint_refs / field_refs`。
   - 实现 `POST /api/v1/cases/confirm`：校验所有 `case_ids` 归属且 DSL 合法后，将状态从 `draft` 批量更新为 `active`。

4. **Schema 评测脚本（`eval/casegen_schema.py`）**
   - 支持 `--n 20`，调用用例生成链路统计：首次 Schema 通过率、1 次修复重试后通过率、`citations` 覆盖率，打印汇总 JSON。

5. **测试、契约与验收**
   - 编写 pytest 覆盖：文档解析分块（md/json/缺陷）、文件大小/数量限制、HNSW 检索与 `doc_type` 过滤、契约导入去重、用例生成转换层（含合法与需修正项）、批量确认与越权 403。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
     - 若 `.env` 已填 `LLM_API_KEY` 与 `EMBED_API_KEY`，实测 1 次上传文档 + 检索 + 导入靶场契约 + 生成用例（贴出 `meta`）
