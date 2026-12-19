请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.5 限流、§3.2 `/system/stats`、§4.2–§4.3 的 D12/P4）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D12 后端任务**，只做以下 4 项交付物，完成后停止：

1. **自动化评测套件（`make eval`）**
   - 创建 `eval/fault_matrix.yaml`：定义 **6 种 UI 变体 × 2 个关键元素（共 12 个自愈场景）**、API 字段漂移场景（已声明重命名 vs 未声明变更）、以及多故障组合场景（含 `order_500`、`boundary_bug`、`latency_ms=4000`、`contract_v2`、`ui_v2`）。
   - 创建 `eval/run_eval.py` 并在 `Makefile` 增加 `eval` 目标：
     - 跑通真实靶场与平台能力，输出结构化指标报告 `eval/report.json`（不入 Git，保留样本量与明细，方便面试追问）。
     - 校验并打印阈值（对齐 `docs/PLAN.md` §4.3 P4）：
       - `heal.locator.success_rate >= 0.80`
       - `heal.false_heal_rate == 0`
       - `selection.fault_recall == 1.0`
       - `selection.compression_ratio >= 0.50`
       - `analysis.classification_acc >= 0.85`
       - `analysis.noise_reduction >= 0.50`
     - 若某些场景需离线/无 Key 运行，提供清晰 `--mode mock|live` 参数并如实标注在 `report.json` 中（绝不伪造 live 指标）。

2. **补全三层限流与全局熔断（`backend/app/core/ratelimit.py`）**
   - 用 Redis + Lua 原子脚本实现：
     - 游客运行频率：默认 10 次/小时；每次运行最多 30 条用例。
     - 游客 AI 调用：默认 20 次/天（缓存命中不扣减）。
     - 同 IP 每日创建游客上限：默认 5 个/天；同 IP 每日 AI 调用上限：默认 60 次/天。
     - 全部超限返回 `429` + 统一错误体 + `Retry-After` 与 `X-RateLimit-Remaining` 响应头。
     - 全局每日 Token 预算熔断（达上限时 `llm_mode="cache_only"`）。
   - 注意把限制阈值全部做成 `Settings` 配置项，方便压测和本地开发调优。

3. **过期游客清理 Cron 与 `/system/stats`**
   - 在 `backend/worker/main.py` 注册 ARQ cron 任务（每小时执行一次）：查询 `is_guest=true AND expires_at < now()` 的用户，先收集关联项目的 `run_id` 清理 `/artifacts/r{run_id}/` 目录，再删除用户（依靠数据库 `ON DELETE CASCADE` 清理全部子表）及对应靶场 Redis key。
   - 实现 `GET /api/v1/system/stats`：真实返回 `queue_length`（Redis `arq:queue` 长度）、`ui_in_use`（`sem:ui` 当前有效成员数）、`ui_concurrency`、`tokens_today`（当日 `llm_calls` 汇总）、`online_guests`（未过期游客数）。

4. **测试、契约与验收**
   - 编写 pytest 覆盖：Lua 原子限流返回 429 与正确响应头、缓存命中不计配额、单次运行 >30 条拒绝、过期游客清理 cron（删除 DB 记录 + artifacts 目录 + Redis key）、`/system/stats` 返回结构。
   - 交付前必须真实运行并贴出结果：
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
     - `make eval`（贴出 `eval/report.json` 核心汇总）
