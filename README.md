# AITP · AI 自动化测试平台

> **用故障注入给 AI 能力做自动标注，用测试的方法测 AI。**

AITP 是一个可部署在 **2C4G 单台云服务器** 上的全栈 AI 自动化测试平台作品。面试官无需注册，点击「一键体验」即可获得独立隔离沙箱，在 3 分钟内完整走通：**RAG 知识库 → AI 生成用例（HITL）→ 边界造数 → 异步执行与 SSE 实时日志 → 靶场故障注入 → 契约 Diff 精准回归 → 自愈 Diff 回写 → 根因聚类分析 → 在线测试报告与只读分享链接**。

---

## 1. 总体架构

平台采用 6 容器 Docker Compose 编排（无常驻 Node 进程，前端静态产物由 Nginx 托管）：

```mermaid
flowchart LR
  U["浏览器: 游客 / 面试官"] -->|HTTPS| N["Nginx: SPA 静态资源 + 反向代理 + limit_req"]
  N -->|"/api"| A["api: FastAPI (uvicorn 2 workers)"]
  N -->|"/target"| T["target: 故障注入靶场"]
  N -->|"/artifacts"| V[("artifacts 卷: 截图 / DOM 快照")]
  A --> P[("PostgreSQL 16 + pgvector")]
  A --> R[("Redis 7: 队列 / 限流 / SSE 流 / 故障开关")]
  W["worker: ARQ + Playwright Chromium"] -->|消费任务| R
  W --> P
  W -->|"HTTP 调用 / 浏览器访问"| T
  W --> V
  T -->|读故障开关| R
  A -.-> L["llm_gateway 模块: 缓存 + 配额 + 审计"]
  W -.-> L
  L -->|"Chat: DeepSeek"| X1["api.deepseek.com"]
  L -->|"Embedding: bge-m3"| X2["api.siliconflow.cn"]
```

---

## 2. 7 大功能 + 在线测试报告闭环

```mermaid
flowchart TD
  subgraph TGT["靶场 target（按沙箱隔离）"]
    TAPI["订单 API"]
    TUI["结算页 checkout"]
    TSPEC["实时 openapi.json (v1 / v2)"]
  end

  subgraph KB["1. RAG 知识库 (pgvector + bge-m3)"]
    K1["需求文档"]
    K2["OpenAPI 契约"]
    K3["业务规则"]
    K4["历史缺陷"]
    K5["运行洞察（分析回写）"]
  end

  TSPEC -->|"导入快照"| SPEC[("api_specs")]
  SPEC --> K2
  KB -->|"规则 + 缺陷（带引用）"| GEN["2. AI 生成用例 (DeepSeek strict)"]
  SPEC --> GEN
  GEN --> HITL{"人工确认 HITL"}
  HITL --> CASES[("用例库 + 版本审计")]
  KB -->|"规则约束"| DATA["3. 测试数据工厂"]
  SPEC -->|"字段 schema"| DATA
  DATA --> DS[("datasets 含期望结果")]
  SPEC -->|"契约 Diff"| SEL["6. 回归智能选集"]
  K4 -->|"缺陷亲和度"| SEL
  CASES --> SEL
  CASES --> RUN["4. 执行引擎 (ARQ + SSE)"]
  DS --> RUN
  SEL -->|"高风险子集"| RUN
  RUN --> TAPI
  RUN --> TUI
  RUN <-->|"定位失败 / 字段漂移"| HEAL["5. 脚本自愈"]
  RUN --> RES[("run_results")]
  RES -->|"运行结束自动触发"| ANA["7. 根因分析"]
  KB -->|"相似缺陷"| ANA
  ANA -->|"确认后回写"| K5
  RES --> RPT["在线测试报告（单源聚合）"]
  SEL --> RPT
  ANA --> RPT
  HEAL --> RPT
  RPT -->|"一键回写"| CASES
  RPT --> MD["导出 Markdown / 只读分享链接"]
```

### 核心设计亮点
- **受限 DSL 执行引擎**：严禁对用户或 AI 输出执行 `eval`/`exec`，接口与 UI 用例均以 JSON DSL 描述并强校验。
- **DeepSeek 结构化输出适配**：通过 `llm_gateway` 统一走 strict Tool Calling + 转换层 + Pydantic 校验 + `json_object` 兜底 + 1 次修复重试，全程记录 `llm_calls` 并支持前缀缓存友好拼接与应用层缓存。
- **2C4G 防 OOM 与 SSRF 防护**：Playwright 浏览器单例 + 每用例独立 Context + `UI_CONCURRENCY=2` 进程内/Redis 双层信号量 + `shm_size: 1gb` + `init: true`；Redis 使用 `noeviction`；游客请求严格限制在 `allowed_hosts`。
- **双主题开发者控制台**：默认 Dark 黑曜石暗黑风格 + 顶部一键切换 Light 精致浅色主题，全站通过 CSS 变量驱动。

---

## 3. 量化评测指标（实测回填）

> 所有指标均以故障注入自动标注的样本与评测报告实测为准，**绝不编造数字**。

### V2 平台闭环（`make eval MODE=live`，`deepseek-chat`，2026-12-21）

共发起 18 次模型调用（缓存命中 1 次，错误 0 次），7/7 门禁全部 `PASS`。

| 能力 | 指标 | 门禁目标 | 实测值 | 口径与来源 |
|---|---|---|---|---|
| ⑤ UI 自愈 | 定位器自愈成功率 | ≥ 80% | **100%（12/12）** | 6 种 UI 变体 × 2 个关键元素（12 场景） |
| ⑤ 自愈安全性 | 误愈率（False Heal Rate） | = 0% | **0%（0/14）** | 断言步骤不自动自愈 + 未声明变更判 Bug（API 漂移 2/2 正确） |
| ⑥ 精准选集 | 故障召回率 | = 100% | **100%（9/9）** | 注入故障关联用例全部被选中 |
| ⑥ 精准选集 | 回归集压缩比 | ≥ 50% | **50.0%（12/24）** | `1 - selected / total` |
| ⑦ 根因分析 | 失败分类准确率 | ≥ 85% | **100%（11/11）** | 故障注入开关自动标注标准答案 |
| ⑦ 根因分析 | 告警降噪比 | ≥ 50% | **54.5%（5 簇 / 11 失败）** | `1 - cluster_count / failed_total` |
| ④ 执行引擎 | 并发 UI 突发稳定性 | 0 OOMKilled | **20/20 passed，0 OOMKilled** | `eval.ui_burst --runs 20` 耗时 3.3s，`worker` 内存 323.6MiB / 1.367GiB（23.11%） |

### V3 / V4 增量评测（实测报告）

| 能力 | 来源文件 | 实测结果 | 备注 |
|---|---|---|---|
| V3 Flaky 治理 | `eval/flaky-report.json` | 精确率 **100%**、召回率 **100%**（TP=1, FP=0, FN=0） | 偶发失败不误修，隔离不掩盖其他失败 |
| V3 分层修复 | `eval/repair-report.json` | 分诊准确率 **100%**（19/19）、L1 解决率 **83.3%**、总解决率 **100%**（14/14）、误修率 **0%**、不变性违规 **0** | `complete: true`；L1 尝试 14 次、L2 升级 2 次（升级率 14.3%） |
| V4 原生测试与变更回归 | `eval/v4/report.json` | 共享组件选集命中 2/2 并检出注入断言失败；分诊 19/19；生成 4/8 通过（其余 4 条为故意阻断/失败样本）；修复 14/14 | `complete: false`；未验外部项：`external Draft PR`、`human merge`、`default branch regression` |

---

## 4. 面试官 3 分钟演示剧本（9 步闭环）

| 步骤 | 操作 | 预期效果 | 模块 |
|---|---|---|---|
| 1 | 打开首页，点击「一键开始体验」 | 自动克隆 5 份文档、24 条用例与历史报告 | 游客沙箱 |
| 2 | 知识库搜索「订单数量上限」 | 命中业务规则与 `BUG-0312`，显示相似度分数 | ① RAG |
| 3 | 为 `POST /api/orders` 生成用例 | 四类草稿均带知识库引用，支持编辑确认入库 | ② 用例 |
| 4 | 打开边界测试数据 Tab | 展示 `qty = 0/1/98/99/100/-1/"abc"/null` 及期望码 | ③ 数据 |
| 5 | 运行基线套件 | SSE 实时日志流，基线用例全部通过 | ④ 执行 |
| 6 | 靶场点击「一键开启演示 4 故障」 | 开启 `order_500 / boundary_bug / contract_v2 / ui_v2`，右侧 iframe 按钮变为 `#btn-confirm-v2` | 靶场 |
| 7 | 变更回归页点击「计算精准选集」 | 契约 Diff 推断重命名与新增必填，展示高压缩比与选中理由 | ⑥ 选集 |
| 8 | 运行选中回归集（开启自愈） | UI / API 字段漂移自愈成功，500 与边界 Bug 继续失败 | ④⑤ 自愈 |
| 9 | 打开在线测试报告 | 一页看全指标、压缩比、根因簇、自愈 Diff 与截图；导出 Markdown 或复制 `/r/:token` 只读分享链接 | ⑦ 报告 |

### 关键界面截图（占位）
- `docs/screenshots/01-home-playbook.png` — 平台总览与 9 步演示剧本
- `docs/screenshots/02-runs-sse.png` — 执行中心与 SSE 实时终端
- `docs/screenshots/03-regression-diff.png` — 契约 Diff 与精准回归选集
- `docs/screenshots/04-report-readonly.png` — 在线测试报告与只读分享页

---

## 5. 本地启动与生产部署

### 本地开发

```bash
# 1. 启动后端 6 容器（Postgres / Redis / API / Worker / Target / Nginx）
make dev
make migrate
make seed
make warm-cache

# 2. 启动前端（代理到本地 http://localhost:80）
cd frontend && pnpm install && pnpm dev

# （可选）仅启动前端 MSW Mock 模拟模式，无需 Docker
cd frontend && pnpm dev:mock
```

### 测试、契约与评测

```bash
make test                                  # 后端 pytest + 浏览器隔离测试
make contract && git diff --exit-code docs/contract/
make eval                                  # 输出 eval/report.json（支持 MODE=mock|live）
cd frontend && pnpm gen:api                # 从 OpenAPI 生成前端 TS 类型
cd frontend && pnpm tsc --noEmit && pnpm build
cd frontend && pnpm e2e -- story.spec.ts   # Playwright 9 步演示剧本守护
```

### 生产部署（2C4G Docker Compose）

- 生产编排：[docker-compose.prod.yml](./docker-compose.prod.yml)（镜像从阿里云 ACR 拉取，不在 4G 服务器构建）
- 生产 Nginx：[deploy/nginx.prod.conf](./deploy/nginx.prod.conf)（L1 限流、SSE 防缓冲长超时、AI 120s 超时、HTTPS 模板）
- 部署与备份：[deploy/deploy.sh](./deploy/deploy.sh)、[deploy/backup.sh](./deploy/backup.sh)
- 完整运维与压测说明：[deploy/production.md](./deploy/production.md)
- 压测与混沌脚本：[deploy/k6/guest_flow.js](./deploy/k6/guest_flow.js)、[eval/ui_burst.py](./eval/ui_burst.py)

---

## 6. 仓库目录结构

```text
aitp/
├── backend/       # FastAPI API、ARQ Worker、执行引擎、RAG/自愈/选集/分析/报告服务
├── target/        # 隔离故障注入电商靶场（API + 结算页 + 实时 openapi.json）
├── frontend/      # React 18 + Vite + AntD 5 双主题控制台 + Playwright E2E
├── eval/          # 故障矩阵与自动化评测（fault_matrix.yaml / run_eval.py / ui_burst.py）
├── deploy/        # 生产 Nginx、部署/备份脚本、k6 压测、运维手册
└── docs/          # PLAN.md（唯一事实源）、UI_DESIGN_SYSTEM.md、contract/
```
