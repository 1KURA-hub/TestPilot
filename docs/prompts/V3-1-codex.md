# V3-1｜项目、环境和 CI 凭证

执行前阅读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[PLAN_V3.md](../PLAN_V3.md)。前置为 V2 已冻结。遵守总计划 §5 通用验收和目录边界，不改 frontend/，完成本卡后停止。

**目标**：同一位用户可以切换两个项目，分别配置测试环境，为其中一个项目创建可吊销的 CI Token。

## 交付

1. 在 backend/alembic/versions/0002_v3_ci.py 和模型中落实总计划 §5 的 8 张新表、现有字段、索引和唯一约束。旧数据先回填再加约束。同步平台 Runner、种子、克隆和直接写库的测试。克隆时重映射用例、环境、套件和 test_key，排除 CI 历史、凭证、密钥、通知和定时任务。回滚遇到无法表示的 V3 数据时明确阻止并给出备份恢复步骤。
2. 新增 make create-user，通过交互输入密码并哈希保存。POST /auth/login、/auth/logout，GET /me 支持正式用户无项目状态，登录按 IP 限流。GET/POST /projects、PATCH /projects/{pid}、POST /projects/{pid}/select。切换后刷新会话，全链路按 owner_id 鉴权，兼容原游客 Cookie 和 SSE。
3. GET/POST /projects/{pid}/environments、PATCH/DELETE /environments/{id}。每项目创建 default 环境，旧项目继承 settings。原子切换默认环境，拒绝删除默认或被套件引用的环境。secret 加密存储、响应打码，更新时保留未修改的密钥。
4. POST /projects/{pid}/runs 接受可选 environment_id。HTTP 和 UI Runner 读取 env.target_base、env.<key>，运行时校验目标、解析地址和跳转，游客始终仅限靶场。正式项目拒绝私网、回环和链路本地地址，保留受控靶场例外。日志、快照、报告、SSE 和 trace 不暴露密钥。
5. GET/POST /projects/{pid}/tokens、DELETE /tokens/{id}。高熵 Token 明文只返回一次，存 SHA-256，按总计划校验 scope、项目、过期、吊销和速率。游客禁止创建项目、修改环境或管理 Token。补齐 .env.example，加密密钥不设可用默认值。

本卡只建后续功能所需表，不实现 CI 上报、套件调度或 AI 修复。修复操作 Schema 在 V3-4 交付。

## 验收

- 在独立测试库验证 0001 → 0002 → 0001 → 0002，核对 23 张业务表、旧报告、默认环境和新运行写入。
- pytest 覆盖无项目登录、切换后刷新、跨项目 ID 拒绝、游客限制、Token 单次展示及失效、secret 脱敏和两种 Runner 的白名单。
- 执行 `make migrate`、`make seed` 和总计划通用验收。贴出双项目隔离、游客克隆和旧用例运行结果，禁止贴真实凭证。
