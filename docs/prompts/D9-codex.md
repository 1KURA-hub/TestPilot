请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §0 自愈、§3.1–§3.2、§3.5 自愈算法、§4.2 的 D9）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D9 后端任务**（关键算法日，严防误愈真实缺陷），只做以下 5 项交付物，完成后停止：

1. **DOM 剪枝与候选预排序（`backend/app/engine/dom_pruner.py`）**
   - 解析 HTML 快照：移除 `<script>`、`<style>`、`<svg>` 及明显不可见节点。
   - 仅保留可交互元素（`button / a / input / select / textarea`）和带 `role` / `aria-*` / `data-testid` 的节点，提取 `tag, id, class, name, type, role, aria-label, placeholder, data-testid, text[:40], unique_css`，最多保留 **80 个**。
   - 记录**剪枝前后的估算 Token 数**（供指标统计和展示）。
   - 用 `rapidfuzz` 计算「旧定位器 token + 步骤 `intent`」与每个候选的相似度，取 **Top 10** 候选。

2. **UI 定位器自愈（`backend/app/services/heal.py` + 接入 `runner_ui.py`）**
   - **安全红线**：**仅对动作步骤（`click / fill`）尝试自愈**；`expect_text / expect_visible` 断言步骤**绝不自动自愈**（仅可在失败记录中保留原因），防止掩盖真实 Bug。
   - 每步最多自愈 **1 次**，每条用例最多 **3 次**；受 `options.heal_enabled=true` 控制。
   - 调用 `llm_gateway`（DeepSeek strict Tool Calling）从 Top 10 候选中选择：`{candidate_index, locator:{strategy,value}, confidence, reasoning}`；若 `confidence < 0.6` 或 LLM 不可用则放弃自愈。
   - 校验新定位器：`count() == 1`、可见、可用 → 重新执行当前步并继续后续步骤。
   - 用例最终通过则标记 `run_results.status="healed"`、`heal_records.verify_status="passed"`；向 SSE 推送 `heal_attempt` 与 `heal_result` 事件。

3. **API 字段漂移自愈（纯规则、零 LLM，接入 `runner_api.py`）**
   - **仅在 JSONPath 断言报 `path_not_found` 时触发**（值不匹配绝不自愈）。
   - 对比「该用例最近一次通过时的响应体」和「当前响应体」扁平字段树，结合同值、同类型与 `snake_case/camelCase` 归一化名字相似度寻找候选字段（如 `total_amount` → `totalAmount`）。
   - 在当前响应上重新求值断言（不重发请求）：
     - **新字段已在当前靶场/最新契约 `api_specs` 中声明** → 判定 `healed`，记录 `heal_records(heal_type="field_drift", verify_status="passed")`。
     - **新字段未在契约中声明** → 判定 `failed`（归为未声明变更/代码 Bug），`verify_status="failed"`，严禁误愈。

4. **自愈查询与人工回写接口**
   - 实现 `GET /api/v1/runs/{id}/heals`（校验归属，返回 `list[Heal]`）。
   - 实现 `POST /api/v1/heals/{id}/apply`：校验归属且 `decision=="pending"`，将新定位器/新 JSONPath 精准回写到 `test_cases.steps[step_index]`，`version + 1`，插入 `case_revisions(change_source="heal", diff=..., note=...)`，更新 `decision="applied"` 与 `decided_at`。
   - 实现 `POST /api/v1/heals/{id}/reject`：更新 `decision="rejected"` 与 `decided_at`。

5. **测试、契约与验收**
   - 编写 pytest 覆盖：
     - DOM 剪枝剔除 script/svg/不可见节点、压缩率显著且 Top 10 包含 `#btn-confirm-v2`。
     - 靶场开启 `ui_v2` 时 UI 自愈通过（`status="healed"`，mock LLM 验证流程；有 Key 时再实测真调用）。
     - 断言步骤（`expect_text`）定位失效或值不匹配时**不触发自动自愈**（误愈率 0）。
     - 靶场开启 `contract_v2` 时 API `total_amount` → `totalAmount` 自愈成功；未声明字段变更判定 `failed`。
     - `apply` 回写生成 `case_revisions(change_source="heal")` 且版本 +1；重复 `apply` 返回 409；越权 403。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
