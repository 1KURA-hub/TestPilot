请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §0 测试数据生成、§2.3–§2.4、§3.1–§3.2、§4.2–§4.3 的 D6/P2）。严格遵守目录边界：不要修改 `frontend/`。

现在执行 **D6 后端任务**，只做以下 4 项交付物，完成后停止：

1. **测试数据工厂（`backend/app/services/datagen.py`）**
   - **规则引擎为主**（零 LLM 依赖即可完整工作）：基于用例目标接口在 `api_specs` 中的字段 Schema，支持 4 类策略：
     - `boundary`：数值最小值/最小-1/最小+1/最大值-1/最大值/最大+1、字符串空/长度边界（如 `quantity` 必须覆盖 `0 / 1 / 98 / 99 / 100`）
     - `equivalence`：合法代表值（有效 `sku_id`、满 100 用 `SAVE10` 等）
     - `invalid`：负数、超界字符串、错误类型（如 `"abc"`）、`null`、未知 SKU
     - `linked`：配合前置步骤 `extract` 变量构造上下游关联场景行
     - 每行带清晰 `expect.status`（如正常 201、参数错误 400/422、未登录 401）。
   - **LLM 约束抽取增强（可选）**：当 `use_llm=true` 时，先用 RAG（`doc_type=["rule","requirement"]`）检索 `"{endpoint} {field} 取值 范围 规则"`，只做 **1 次** LLM 调用抽取额外约束（例如「单笔总额 ≤ 50000」「SAVE10 满 100 才可用」），合并进规则引擎；若 LLM 失败则自动回退纯规则结果。
   - 实现路由：`POST /api/v1/cases/{id}/datasets/generate`、`GET /api/v1/cases/{id}/datasets`、`PUT /api/v1/datasets/{id}`。
   - 新增 `eval/datagen.py`（`--case <id>`），检查 `quantity` 边界值覆盖与 `boundary_bug` 开关下 `qty=99` 行是否能失败。

2. **完整种子内容（`backend/seeds/docs/` + 升级 `backend/seeds/full.py`）**
   - 在 `backend/seeds/docs/` 编写 5 份高质量中文演示文档（与靶场真实业务逻辑 100% 一致）：
     1. 订单与结算需求文档（`requirement`）
     2. 业务规则手册（`rule`：含数量 1..99、单笔总额 ≤ 50000、SAVE10 满 100 打 9 折不可叠加、订单只能支付一次）
     3. 历史缺陷库（`defect`：8 条，**必须包含 `BUG-0312` 数量上限 off-by-one 与 `BUG-0298` 优惠券空指针**）
     4. OpenAPI v1 契约说明（`openapi`）
     5. 演示剧本与靶场故障说明（`requirement` 或 `rule`）
   - 升级 `make seed`（幂等）：
     - 初始化模板用户、模板项目、5 份文档分块与 **1024 维向量**（支持从已保存的本地预计算 JSON `backend/seeds/embeddings_cache.json` 直接加载，无 Key 或已缓存时零计费；首次有 Key 时自动生成并保存该文件）。
     - 初始化 **v1 与 v2** 两份 `api_specs`（对应靶场 `contract_v2=false/true`）。
     - 初始化 **24 条基线用例**（18 条 API + 6 条 UI，覆盖靶场全部 6 个接口及 `positive/boundary/negative/auth` 四类，带 `endpoint_refs`、`field_refs`、`priority`、`citations`），确保基线环境下 **24/24 全部通过**。
     - 为订单创建边界用例预置数据集（含 `qty=99` 边界行）。
     - 预置 1 次已完成的基线历史运行（供新游客一进来就有可查看的历史报告和选集历史失败率基数）。

3. **LLM 缓存预热脚本（`backend/seeds/warm_cache.py`）**
   - 在 `Makefile` 增加 `warm-cache` 目标：按演示剧本默认参数跑一遍 `cases/generate`、`datasets/generate`（以及预留给 D9–D10 的调用占位），把响应写入 `llm_cache`，确保面试官体验演示剧本时秒级响应、零 Token 消耗。

4. **测试、契约与验收**
   - 编写 pytest 覆盖：规则造数四类策略、LLM 约束抽取与回退、数据集更新与越权 403、模板克隆完整复制 KB/用例/契约/数据集/历史运行。
   - 交付前必须真实运行并贴出结果：
     - `make seed`（若已配置 API Key 再跑 `make warm-cache`）
     - `make test`
     - `make contract && git diff --exit-code docs/contract/`
     - 基线 24 条用例全量运行验证 100% 通过
