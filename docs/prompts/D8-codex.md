请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §3.2、§3.4 ContractDiff、§3.5 选集打分、§4.2 的 D8）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D8 后端任务**（关键算法日，请保证打分可解释与 100% 故障召回），只做以下 4 项交付物，完成后停止：

1. **OpenAPI 契约 Diff 引擎（`backend/app/services/contract_diff.py`）**
   - 对比两份 `api_specs`（`base` 与 `head`）的扁平化字段树 `fields_flat`：
     - 识别 `added`（标注 `required`）、`removed`、`type_changed`、`rename`。
     - **重命名启发式推断**：对同一接口、同一 `loc`（req/resp）下配对的 `removed` 与 `added` 字段，做 `snake_case` / `camelCase` 归一化 + `rapidfuzz` 相似度计算（例如 `total_amount` → `totalAmount` 给出高置信度 `rename_of` 与 `rename_confidence`）。
     - 精确判断 `breaking: bool`（删除字段、重命名、类型变更、新增必填字段均为 breaking）。
   - 输出结构严格对齐 `ContractDiff` Schema。

2. **精准回归选集打分器（`backend/app/services/selection.py`）**
   - 严格实现 `docs/PLAN.md` §3.5 公式（**零 LLM Token，完全可解释**）：
     $$score = 0.5 \cdot impact + 0.25 \cdot defect + 0.15 \cdot history + 0.10 \cdot priority$$
     - `impact`：命中 `removed / rename / type_changed` 字段记 `1.0`；同接口未命中具体字段记 `0.5`；新增可选字段记 `0.2`；无关记 `0.0`。
     - `defect`：用变更接口/字段构造 query 检索 `kb_chunks(doc_type=["defect","insight"])` 的最高相似度；用例 `citations` 命中这些缺陷再 `+0.3`（封顶 `1.0`）。
     - `history`：该用例最近 10 次 `run_results` 的失败率。
     - `priority`：归一化优先级（P0=1.0, P1=0.75, P2=0.5, P3=0.25）。
   - 选集规则：**P0 冒烟用例必选**；其余按分数降序选取，直到达到 `budget_ratio`（按 `ceil(total * budget_ratio)`）或分数低于 `0.3` 为止。
   - 每条选中或未选中的用例都按模板生成可解释的 `reasons: [{factor, detail, weight}]`。
   - 落库 `selections` 表（记录 `total_count`、`selected_count`、`compression_ratio = 1 - selected/total`）。

3. **API 接口与回归运行联动**
   - 实现 `POST /api/v1/projects/{pid}/selections`（支持 `head: "target_live"` 现场拉取并快照靶场契约，或传入 `spec_id`）。
   - 实现 `GET /api/v1/selections/{id}`（校验归属）。
   - 升级 `POST /api/v1/projects/{pid}/runs` 支持 `RunSelection{selection_id, options}`：自动取出 `selected=true` 的用例集合，设置 `trigger="regression"`、`selection_id=...`。

4. **测试、契约与验收**
   - 编写 pytest 覆盖：
     - 靶场 v1 → v2 Diff 准确识别 `total_amount` → `totalAmount` 重命名与新增必填 `currency` 且 `breaking=true`。
     - 选集结果：P0 必选、`total_amount`/`currency` 相关用例排在前列、在 24 条种子用例下压缩率 ≥ 50% 且故障召回率 100%、每条带 `reasons`。
     - 通过 `selection_id` 成功触发 `trigger="regression"` 运行；跨项目越权 403。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
