# TestPilot｜AI 智能自动化测试平台

> 面向真实代码仓库搭建的 AI 自动化测试平台，覆盖接口/UI 脚本生成、智能回归选集、CI 报告归因与失败脚本自愈全流程。

TestPilot 针对自动化测试编写与维护成本高的痛点，直接接入真实 Git 仓库（当前以 [`1KURA-hub/devflow-test`](https://github.com/1KURA-hub/devflow-test) 作为真实被测与评测项目），打通 **RAG 知识库与脚本生成 → Git Diff 智能回归选集 → GitHub Actions / 受控 CI Runner 隔离执行 → L1/L2 分层定位器自愈 → 构建门禁与公开只读工作台** 完整闭环。

---

## 1. 总体架构

```mermaid
flowchart LR
  U["浏览器: 开发者 / 只读访客"] -->|HTTPS| N["Nginx: React 静态资源 + 反向代理"]
  N -->|"/api"| A["api: FastAPI"]
  N -->|"/artifacts"| V[("artifacts 卷: 截图 / DOM 快照 / Trace")]
  A --> P[("PostgreSQL 16 + pgvector")]
  A --> R[("Redis 7: 队列 / 限流 / SSE 流")]
  W["worker: ARQ + Playwright"] -->|消费任务| R
  W --> P
  W --> V
  A -.->|"llm_gateway: 缓存 + 配额 + 审计"| L["DeepSeek LLM"]
  A -->|"workflow_dispatch"| CI["GitHub Actions / 受控 CI Runner (backend/ci-kit)"]
  CI --> REPO["被测 Git 仓库 (1KURA-hub/devflow-test)"]
  CI -->|"L2 只读页面探索"| MCP["Playwright MCP Agent"]
  CI -->|"报告 / 失败证据 / 候选补丁"| A
```

---

## 2. 核心能力

### ① RAG 知识库与 AI 测试脚本生成
- 基于 `pgvector` 构建测试知识库，统一索引需求文档、OpenAPI 接口文档、历史缺陷及仓库已有测试代码符号（API Client、Page Object、Fixture）。
- 经 RAG 检索与 DeepSeek 结构化输出（strict Tool Calling + Pydantic 校验 + 修复重试）先生成**结构化测试意图**，人工审核通过后再由受信 CI Runner 的**白名单 AST 模板**复用仓库已有封装生成 `pytest` / `Playwright` 自动化脚本。
- 禁止自由代码生成与 `eval`/`exec`，生成结果接入 CI 隔离环境执行验证。

### ② 智能回归选集
- 基于 **Git Diff** 与静态代码分析，结合业务模块路径映射及测试用例对 `API Client`、`Page Object`、`Fixture` 的反向依赖关系，自动筛选受变更影响的回归用例。
- 当命中全局配置/公共基建变更、依赖图无法覆盖或缺少可信 Diff 时，自动降级为**全量回归兜底**，兼顾提速与防漏测。

### ③ L1 / L2 分层脚本自愈
- **L1（静态快照诊断）**：基于失败日志与失败时刻的 DOM 快照直接调用 LLM 诊断并修复失效定位器，速度快、成本低。
- **L2（AI Agent + Playwright MCP）**：当静态快照信息不足（如交互态、折叠态、异步渲染）时，升级由 AI Agent 结合 **Playwright MCP** 实时探索页面状态并提出修复方案。
- **防误修与安全门禁**：前置过滤真实产品缺陷（接口异常、断言失败或非唯一定位超时直接判缺陷阻断，不触发修复）；候选补丁仅允许在无凭据隔离环境中通过 **连续 3 次禁重试复测 + 关联文件回归 + 清理校验**，验证通过也仅产出 Draft PR 供人工审核，**绝不自动合并主干**。

### ④ CI 构建门禁与公开只读工作台
- 按 CI Job 聚合测试报告，独立记录原始构建门禁状态与后续修复状态，**原始失败构建不会因自愈或 Draft PR 而变绿**。
- 支持公开只读访客模式：未登录用户访问平台时自动进入真实 `DevFlow Test` 项目的只读工作台浏览构建报告、用例目录与代码符号，所有写接口与敏感读取接口均严格拦截返回 `401`。

---

## 3. 实测评测结果（DevFlow 真实仓库）

> 所有指标均来自 `1KURA-hub/devflow-test` 真实代码仓库的云端矩阵评测，**不使用模拟靶场数据**。

- **评测记录**：[GitHub Actions Run #50783347920](https://github.com/1KURA-hub/devflow-test/actions/runs/50783347920)（commit `8098b75f`）
- **演练 Draft PR（仅展示，不合并）**：[devflow-test#2](https://github.com/1KURA-hub/devflow-test/pull/2)
- **原始数据与静态报告**：[eval/devflow/matrix-results.json](./eval/devflow/matrix-results.json)、[eval/devflow/devflow-report.html](./eval/devflow/devflow-report.html)

| 评测维度 | 指标 | 实测结果 | 口径说明 |
|---|---|---:|---|
| 智能回归选集 | 回归用例执行量减少 | **73.1%** | 选集执行 `28 / 104`（`1 - 28/104`） |
| 智能回归选集 | 缺陷召回率 | **100%（8/8）** | 4 类 UI 业务场景 × 2 项真实缺陷注入，以全量检出为分母 |
| 脚本自愈 | 定位器漂移综合自愈成功率 | **100%（12/12）** | L1 独立修复 **7 组**，L2 + Playwright MCP 补充修复 **5 组** |
| 脚本自愈 | 复测与回归验证 | **12/12 通过** | 均通过连续 3 次禁重试复测 + 关联文件回归 + 清理校验 |
| 脚本自愈 | 误修率（False Heal Rate） | **0%（0/8）** | 8 组真实产品缺陷负样本无误修、无误提案（`negative_proposals = 0`） |

更早期的单链路登录页变更回归与 L1/L2 演练记录见 [eval/devflow/cloud-report.md](./eval/devflow/cloud-report.md)。

---

## 4. 本地开发与验证

### 启动环境

```bash
# 1. 启动后端与基础设施容器（Postgres / Redis / API / Worker / Target / Nginx）
make dev
make migrate
make seed

# 2. 启动前端控制台（代理到本地 http://localhost:80）
cd frontend && pnpm install && pnpm dev

# （可选）仅启动前端 MSW Mock 模式，无需 Docker
cd frontend && pnpm dev:mock
```

### 测试、契约与构建

```bash
make test                                              # 后端 pytest 测试
make contract && git diff --exit-code docs/contract/   # OpenAPI 契约导出与漂移检查
cd frontend && pnpm gen:api                            # 从 OpenAPI 生成前端 TypeScript 类型
cd frontend && pnpm tsc --noEmit && pnpm build         # 前端类型检查与构建
```

### 生产部署

- 生产编排：[docker-compose.prod.yml](./docker-compose.prod.yml)、[docker-compose.2g.yml](./docker-compose.2g.yml)
- Nginx 配置：[deploy/nginx.prod.conf](./deploy/nginx.prod.conf)
- 运维与发布脚本：[deploy/deploy.sh](./deploy/deploy.sh)、[deploy/backup.sh](./deploy/backup.sh)、[deploy/production.md](./deploy/production.md)
- DevFlow CI 接入说明：[deploy/devflow.md](./deploy/devflow.md)、[deploy/aitp.yml](./deploy/aitp.yml)

---

## 5. 仓库目录结构

```text
TestPilot/
├── backend/            # FastAPI 服务、ARQ Worker、RAG/选集/归因/自愈逻辑
│   └── ci-kit/         # 受控 CI Runner 工具包（AST 模板、Allure/Playwright 解析、L2 Agent）
├── frontend/           # React 18 + Vite + AntD 双主题控制台（含只读访客模式）
├── eval/
│   └── devflow/        # DevFlow 四链路云端矩阵评测脚本、原始数据与静态报告
├── deploy/             # Nginx、CI workflow 模板、部署/备份脚本与运维说明
├── docs/               # 架构规划（PLAN*.md）、UI 设计规范与 OpenAPI 契约
└── target/             # 历史隔离验证辅助服务
```

---

## 6. 相关仓库

- 被测与评测项目：[1KURA-hub/devflow-test](https://github.com/1KURA-hub/devflow-test)
