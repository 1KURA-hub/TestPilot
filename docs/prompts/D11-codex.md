请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §3.2、§3.4 `RunReport` 与 Markdown 模板、§4.2–§4.3 的 D11/P3）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D11 后端任务**，只做以下 5 项交付物，完成后停止：

1. **单源只读聚合器（`backend/app/services/report.py`）**
   - 聚合构建严格对齐 `RunReport` Schema（`backend/app/schemas/runs.py`），**只读不写库、避免 N+1 查询**（一次性查出 run、results、cases、selection、analysis、heals、llm_calls 并在内存中组装）。
   - 指标口径严格按 `docs/PLAN.md` §3.4：
     - `pass_rate = passed / total`（total=0 时为 0）
     - `pass_rate_after_heal = (passed + healed) / total`
     - `p95_case_ms`（按 `duration_ms` 计算 P95）
     - `by_type`（api/ui）与 `by_category`（positive/boundary/negative/auth）拆分统计
     - `selection`：仅当 `test_runs.selection_id` 不为空时填充（含 `compression_ratio`、`breaking_changes`、`top_changes`、`top_reasons`），否则为 `null`
     - `ai_usage`：汇总该 `run_id` 关联（及可选最近）的 `llm_calls` 次数、tokens 与 `cache_hit_rate`
     - `share_url = f"/r/{run.report_token}"`
   - 截图 URL 字段若 `artifacts.screenshot` 存在，保证输出浏览器可访问路径（Markdown 导出时拼接配置的 `PUBLIC_BASE_URL`，如 `https://<domain>/artifacts/...`，未配置时退回相对路径并说明）。

2. **服务端 Jinja2 Markdown 模板（`backend/app/templates/report.md.j2`）**
   - 严格包含 `docs/PLAN.md` §3.4 的 6 个章节：
     1. 概览表（总数、通过、自愈通过、失败、通过率、自愈后通过率、P95 耗时）
     2. 精准选集（压缩比、Breaking 变更、典型变更项；非选集运行显示提示）
     3. 失败根因聚类（降噪比、分类 emoji、根因、建议、关联缺陷）
     4. 自愈记录（标准 ```diff 代码块展示 before / after）
     5. 失败用例明细表（用例、类型、数据行、错误类型、信息、绝对 URL 截图链接）
     6. AI 用量 + 底部在线报告分享链接

3. **报告与公开只读路由（`backend/app/api/v1/reports.py`）**
   - 替换 `contracts.py` 占位：
     - `GET /api/v1/runs/{id}/report`（鉴权 + 归属校验，返回 `RunReport`）
     - `GET /api/v1/runs/{id}/report.md`（鉴权 + 归属校验，`text/markdown; charset=utf-8` + `Content-Disposition: attachment; filename="aitp-report-run-{id}.md"`）
     - `GET /api/v1/public/reports/{token}`（**无需登录、只读**，按 `report_token` 查询）
     - `GET /api/v1/public/reports/{token}.md`（**无需登录、只读**）
   - 公开路由不注册任何写方法（POST/PUT/DELETE 返回 405），也不暴露任何敏感字段或写操作入口。

4. **升级历史种子报告数据**
   - 确保 `make seed` 预置的历史已完成运行也带有一份完整可演示的报告数据（可选预置一条带 `analysis` + `heals` 的演示历史运行或完善既有基线运行），让新游客点击 `/r/{token}` 就能立刻看到完整效果。

5. **测试、契约与验收**
   - 编写 pytest 覆盖：
     - `RunReport` 指标口径精确计算（含 healed、selection、analysis、0 条边界）。
     - 生成的 `report.md` 6 个章节齐全、diff 块格式正确，保存/校验黄金样本 `backend/tests/golden/report.md`。
     - 公开路由无需 Cookie 可访问；对 `/api/v1/public/reports/{token}` 发 `POST` 返回 `405`；不存在的 token 返回 `404`；私有路由跨项目返回 `403`。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
     - 实测 `curl -s http://localhost/api/v1/public/reports/<token> | jq .run.id` 与 `curl -s -X POST` 返回 405
