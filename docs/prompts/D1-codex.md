请先完整阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1、§3.1–§3.3、§4.2 的 D1、附录 A），严格遵守 `AGENTS.md` 的目录边界与架构红线。

现在执行 **D1 后端任务**，只做以下 5 项交付物，完成后停止，不要提前实现 D2+ 的业务逻辑：

1. **仓库脚手架与 Dev 编排**
   - 创建根目录 `Makefile`（包含 `dev`、`down`、`migrate`、`test`、`contract`）、`.env.example`（按 `docs/PLAN.md` 附录 A，补充 `INTERNAL_TARGET_BASE` 与 `PUBLIC_TARGET_BASE` 说明）。
   - 创建 `docker-compose.dev.yml`（6 容器：`postgres` 使用 `pgvector/pgvector:pg16`、`redis` 使用 `redis:7-alpine` 且必须配置 `--maxmemory 128mb --maxmemory-policy noeviction`、`api`、`worker` 配置 `shm_size: 1gb` 和 `init: true`、`target`、`nginx`），为每个容器配置 `mem_limit` 和 `healthcheck`。
   - 创建 `deploy/nginx.dev.conf`：反代 `/api` → `api:8000`（SSE 路径 `/api/v1/runs/.*/events` 关闭缓冲 `proxy_buffering off` 且长超时）、`/target` → `target:8001`、`/artifacts` → 静态卷。

2. **数据库全量模型与 Alembic 迁移（15 张表）**
   - 在 `backend/app/models/` 用 SQLAlchemy 2.0 async 实现 `docs/PLAN.md` §3.1 的全部 15 张表（含 `CREATE EXTENSION IF NOT EXISTS vector`、`vector(1024)` HNSW 索引、GIN 索引、`CHECK` 约束、级联删除）。
   - 生成初始 Alembic 迁移脚本，确保 `alembic upgrade head` 在全新库和重复执行时均正常。

3. **FastAPI 骨架 + Worker 最小壳 + 契约先行导出**
   - `backend/app/core/`：配置管理、async DB session、Redis client、统一错误响应 `{"error":{"code","message","request_id"}}` 与 `X-Request-ID` 中间件。
   - 实现 `GET /api/v1/system/health`：真实探测 `db`、`redis`、`worker`、`target`，全部健康时返回 `{"db":"ok","redis":"ok","worker":"ok","target":"ok"}`。
   - `backend/worker/` 实现最小可启动 ARQ Worker（注册心跳键供 `/system/health` 检测即可，D2 再实现 Runner）。
   - 生成 `docs/contract/dsl.schema.json`（完整覆盖 §3.3 API + UI DSL）。
   - 在 `backend/app/schemas/` 与 `backend/app/api/v1/` 中，把 §3.2 的核心接口路径和请求/响应 Pydantic 模型先注册完整（D2+ 未实现逻辑的接口先返回 `501 Not Implemented`；同时把 `GET /cases/{id}/revisions`、`GET /runs/{id}/results`、`GET /runs/{id}/heals` 纳入 Schema，并在项目配置/响应里区分 `internal_target_base` 和 `public_target_base`），通过 `make contract` 导出首版 `docs/contract/openapi.json`，供前端 D1 下午并行开发。

4. **故障注入靶场完整实现 (`target/`)**
   - 独立 FastAPI 服务（端口 8001），使用 Redis `target:faults:{sandbox_id}` 与 `target:state:{sandbox_id}` 实现按 `sandbox_id` 完全隔离。
   - 实现 §3.2 靶场全部路由：`/s/{sbx}/api/auth/token`（演示账号 `demo/demo123`）、`/s/{sbx}/api/products`、`/s/{sbx}/api/coupons/validate`（`SAVE10` 满 100 打 9 折，不可叠加）、`/s/{sbx}/api/orders`（`quantity` 1..99、单笔 ≤ 50000）、`/s/{sbx}/api/orders/{id}`、`/s/{sbx}/api/orders/{id}/pay`（重复支付 409）、`/s/{sbx}/openapi.json`、`/s/{sbx}/checkout`（Jinja2 + 原生 JS 结算页，支持 `?variant=1..6` 为后续评测预留）。
   - 完整实现 5 个故障开关：`order_500`（带真实异常堆栈）、`boundary_bug`（`qty == 99` off-by-one 拒绝）、`latency_ms`（延迟）、`contract_v2`（响应 `total_amount` → `totalAmount`、新增必填 `currency`、`/openapi.json` 切换为 `2.0`）、`ui_v2`（按钮 `#submit-order` → `#btn-confirm-v2`、优惠券输入框 name 变更）；提供故障读写与复位内部路由（供 `api` 和测试调用）。

5. **单元测试与验收**
   - 编写 pytest 测试覆盖：`/api/v1/system/health`、靶场完整业务流程、5 个故障开关生效、双 sandbox 隔离、v1/v2 OpenAPI 切换。
   - 交付前必须实际运行以下验收命令并附上结果：
     - `docker compose -f docker-compose.dev.yml up -d --build && docker compose -f docker-compose.dev.yml ps`
     - `make migrate`
     - `curl -s http://localhost/api/v1/system/health`
     - 靶场下单 + 开启 `order_500` 验证 500 + 换 sandbox 验证仍 201 + 切换 `contract_v2` 验证 `openapi.json` 版本变化
     - `make test`
     - `make contract`
