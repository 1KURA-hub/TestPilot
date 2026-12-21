# AITP · AI 自动化测试平台 —— 总体开发计划（v2 · 两周冲刺版）

> 定位：**测试开发求职作品**。一台 2C4G 云服务器用 Docker Compose 部署。面试官打开链接，点「一键体验」，3 分钟内走完整条链路：知识库 → 生成用例 → 造数 → 执行 → 注入故障 → 精准回归 → 自愈 → 根因分析 → **在线测试报告**。
>
> 本文档是 **Codex（后端 / 执行引擎 / 部署）和 Gemini（前端 / 联调）共用的唯一事实源**。契约要变，先改这份文档和 `docs/contract/`，再改代码。

### v2 相对 v1 的变更

| 变更 | 内容 |
|---|---|
| 工期 | **14 天 × 6h**。路线图改为逐日排期，7 个功能全部保留，但普遍降一档实现（见 §0） |
| 新增 | **在线测试报告页**：单次运行的概览指标、选集压缩率、根因聚类、自愈 Diff、用例明细和截图；支持**一键导出 Markdown**，并生成只读分享链接 |
| LLM | **DeepSeek**（`deepseek-chat`）：结构化输出用 **strict 模式的 Tool Calling**，`json_object` + Pydantic 兜底（DeepSeek 不支持 `response_format: json_schema`） |
| Embedding | **硅基流动 SiliconFlow `BAAI/bge-m3`**（1024 维，中文效果好，8K 上下文，OpenAI 兼容）；备选阿里百炼 `text-embedding-v3`（同为 1024 维，切换只需重新向量化，不改表结构） |
| 精简 | 去掉异步 Job 轮询（AI 接口改为同步）、混合检索、看板页、Monaco 编辑器、PDF 解析、用例向量；页面从 10 个合并为 7 个；种子用例从 40 条减到 24 条 |

---

## 0. 范围分级（两周版）

**原则**：执行链路必须真实；AI 推理一律「规则打底 + LLM 增强」，LLM 挂了也能出结果；**报告页本身不新建业务逻辑，只做聚合**。

| 模块 | 级别 | 两周内真实做到的程度 | 明确不做 |
|---|---|---|---|
| 执行引擎（队列 + SSE） | ✅ 完整真实 | ARQ 队列；Redis Streams SSE，支持 Last-Event-ID 续传；超时控制 | 取消运行（可选）、多 Worker |
| 接口自动化 | ✅ 完整真实 | DSL、变量提取与传递、status / jsonpath / schema / latency 四类断言、数据驱动 | 任意 Python 脚本用例 |
| UI 自动化 | ✅ 完整真实 | goto / fill / click / expect_text / expect_visible；失败截图 + DOM 快照；浏览器复用 + 并发信号量 | 录制回放、多浏览器 |
| 故障注入靶场 | ✅ 完整真实 | 订单 API + 结算页，5 个故障开关，按沙箱隔离 | 持久化（数据放 Redis 内存态） |
| 游客 / 限流 / 防 OOM / SSRF | ✅ 完整真实 | 模板克隆、三层限流、全局 Token 熔断、域名白名单 | 注册体系、验证码 |
| RAG 知识库 | ✅ 真实（精简） | 支持 md/txt/json/yaml；分块 → bge-m3 → pgvector HNSW；按 `doc_type` 过滤；结果带引用 | PDF/docx、混合检索、重排 |
| AI 生成用例 + HITL | ✅ 完整真实 | strict Tool Calling 输出结构 → 转换为 DSL → 草稿 → 表单 / JSON 编辑 → 确认入库，保留版本 | 多 Agent 互审 |
| 测试数据生成 | 🟡 轻量闭环 | 规则引擎（边界 / 等价类 / 异常）为主；LLM 只用 1 次调用从 RAG 检索到的规则里抽取额外约束；上下游关联靠前置步骤 + 变量提取 | 独立数据工厂服务 |
| 脚本自愈 | 🟡 轻量闭环 | UI：DOM 剪枝 → rapidfuzz 预排序 → LLM 选定 → 校验 → 继续执行；API 字段漂移：**纯规则、不调 LLM** | 视觉定位、整条脚本重写 |
| 回归智能选集 | 🟡 轻量闭环 | 自研契约 Diff（含重命名推断）+ 映射关系 + 缺陷亲和度 + 历史失败率打分，理由用模板生成 | 语义相似度因子、代码覆盖率映射 |
| 智能日志分析 | 🟡 轻量闭环 | 规则分类 + 指纹聚类 + 连锁失败去重 + **每簇 1 次** LLM 根因分析 + 回写知识库；运行结束后自动触发 | 截图多模态分析 |
| **在线测试报告** | ✅ 完整（轻量） | 1 个聚合接口 + 1 个页面 + 服务端 Jinja 渲染的 Markdown + 只读分享链接 | PDF、自定义报表、趋势图 |

> [!IMPORTANT]
> **用例用 DSL 描述，不让 AI 生成代码**：游客提交的内容永远不会被执行；自愈只改一个 `locator` 字段，Diff 清晰，可以一键回写；LLM 输出可以被 Schema 强约束。另外，**LLM 的输出结构 ≠ DSL**：中间有一层转换（见 §3.5），这是适配 DeepSeek strict 模式的关键。

---

## 1. 架构与技术选型定稿

### 1.1 总体架构

```mermaid
flowchart LR
  U["浏览器: 游客 / 面试官"] -->|HTTPS| N["Nginx: SPA 静态资源 + 反向代理 + limit_req"]
  N -->|"/api"| A["api: FastAPI, uvicorn 2 workers"]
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

一共 6 个容器：`nginx / api / worker / target / postgres / redis`。`llm_gateway` 是 api 和 worker 内部的 Python 模块，不单独部署。

### 1.2 选型定稿

| 层 | 选型 | 理由 |
|---|---|---|
| 后端 | Python 3.12 + FastAPI + SQLAlchemy 2.0（async）+ Alembic + Pydantic v2 | 测开主流技术栈；Pydantic 模型可直接导出成 Tool 的参数 Schema |
| 队列 | Redis + **ARQ** | 原生 asyncio，和 Playwright async API 契合；比 Celery 轻 |
| 实时日志 | **Redis Streams + SSE**（sse-starlette） | 支持断点续传；`MAXLEN` 封顶内存 |
| 向量库 | **PostgreSQL 16 + pgvector（HNSW）** | 不再单独起向量库，省 0.5–1GB 内存；可以和业务表 SQL 联查 |
| LLM | **DeepSeek `deepseek-chat`**（模型名做成配置项） | 便宜、中文好；不用推理模型，避免长时延 |
| Embedding | **SiliconFlow `BAAI/bge-m3`**（1024 维） | 中文检索效果好、8K 上下文、OpenAI 兼容，有免费额度；种子数据的向量**预计算后随模板克隆**，不重复计费 |
| UI 自动化 | Playwright（Python async）+ Chromium headless | 浏览器单例 + 每条用例一个 Context |
| 前端 | **Vite + React 18 + TS + Ant Design 5** | 构建成静态文件交给 Nginx，生产环境无 Node 进程 |
| 类型同步 | openapi-typescript + openapi-fetch | Codex 和 Gemini 之间的契约同步机制 |
| 前端组件 | `react-diff-viewer-continued`、AntD `Image`（截图灯箱）、`echarts` 按需引入（仅报告页的仪表盘 / 饼图） | 不用 Monaco / driver.js，节省工期 |
| Markdown 报告 | 服务端 **Jinja2** 模板渲染 | 报告格式只有一处定义；前端只负责下载和复制 |
| CI/CD | GitHub Actions 构建镜像 → 推阿里云 ACR → 服务器 `pull` | 不在 4G 机器上构建 |

### 1.3 DeepSeek 结构化输出策略（llm_gateway 内部实现）

```mermaid
flowchart LR
  A["Pydantic 输出模型"] --> B["导出 strict 兼容 Schema: 全字段 required + additionalProperties false"]
  B --> C{"Tool Calling strict 模式"}
  C -->|成功| V["Pydantic 校验"]
  C -->|"报错或不支持"| D["json_object 模式: prompt 含 json 字样和示例"]
  D --> V
  V -->|通过| OK["返回 + 记录 llm_calls"]
  V -->|失败| E["修复重试 1 次: 把校验错误回传给模型"]
  E --> V
  E -->|仍然失败| F["规则兜底 / 返回 422"]
```

- **strict 模式的约束**：所有字段都必须 `required`，可选字段用 `type: [X, "null"]` 表示；不允许 `additionalProperties`，所以**不能有自由形状的对象**。为此，LLM 输出里的 headers 用 `[{name, value}]` 数组，请求体用 `body_json: string`，由转换层解析成 DSL。（strict 模式在 DeepSeek 文档中可能要求使用 beta 端点，以接入时的官方文档为准，做成配置项。）
- **前缀缓存友好**：DeepSeek 会自动缓存相同的 prompt 前缀。所以 prompt 固定按「system 指令 → Tool Schema → few-shot 示例」在前、「RAG 片段 → 用户输入」在后的顺序拼接，提高命中率、降低成本。
- **应用层缓存**：缓存键 = `sha256(model + purpose + 规范化 prompt)`，存 `llm_cache` 表。演示剧本的输入对所有游客都一样，所以几乎全部命中，UI 显示「⚡缓存命中」。
- 超时：单次调用 60s；Nginx 对 AI 路由设置 `proxy_read_timeout 120s`。

### 1.4 2C4G 内存预算

| 容器 | mem_limit | 关键参数 |
|---|---|---|
| postgres | 640M | `shared_buffers=256MB, work_mem=8MB, max_connections=40` |
| redis | 192M | `maxmemory 128mb`，**`noeviction`**（不能淘汰队列数据） |
| api | 512M | uvicorn 2 workers，连接池 5 |
| worker | 1400M | ARQ `max_jobs=4`，`UI_CONCURRENCY=2`，`shm_size: 1gb`，`init: true` |
| target | 128M | 单进程 |
| nginx | 64M | — |
| **合计** | **约 2.9G** | 系统预留约 1G，另加 2G swap |

### 1.5 防刷与防 OOM

**游客体验**

- `POST /auth/guest` 创建游客（HttpOnly Cookie 里存 JWT），并**用 SQL 克隆模板项目**：知识库分块连同向量、24 条用例、数据集、v1/v2 契约，以及 1 次已完成的历史运行（含分析结果和报告），过程中零 LLM 调用。
- 游客 24h 过期，ARQ cron 每小时清理；同时在线上限 200。

**限流**

| 层级 | 默认规则 | 实现 |
|---|---|---|
| L1 Nginx | `/api/` 每 IP 10r/s；AI 路由每 IP 1r/s | `limit_req` |
| L2 游客 | AI 调用 20 次/天（缓存命中不计）；运行 10 次/小时；每次运行最多 30 条用例；文档 ≤ 1MB，最多 10 个 | Redis + Lua 原子计数 |
| L3 IP | 每天最多创建 5 个游客、60 次 AI 调用 | Redis |
| 全局熔断 | 当日 Token 超过预算（默认 2M）→ **仅缓存模式** | 实时累计 `llm_calls` |

**防 OOM**：浏览器单例；每条用例一个 Context，用完即关；每 50 个 Context 重启一次浏览器；进程内 `asyncio.Semaphore(2)` + Redis 信号量（带 TTL）双重控制；`--disable-dev-shm-usage`；单步 10s / 单用例 60s / 单任务 300s 超时；超出并发的任务**排队、不拒绝**。

**SSRF**：游客项目的 HTTP Runner 和 Playwright 只能访问 `allowed_hosts`（默认只有靶场）；Playwright 用 `context.route("**/*")` 拦截其他域名。

---

## 2. 7 大功能 + 报告页的串联数据流

### 2.1 核心叙事：靶场制造可控的变化，RAG 积累可检索的经验，报告页把一次运行的所有证据收拢到一页

| 靶场故障开关 | 现象 | 触发的能力 | 期望分类 |
|---|---|---|---|
| `boundary_bug`（qty=99 被错误拒绝） | 边界用例失败 | ③ 边界造数发现缺陷；知识库里的 BUG-0312 让 ② 优先生成边界用例 | 代码 Bug |
| `order_500`（创建订单 500 + 堆栈） | 后续支付等步骤连锁失败 | ⑦ 连锁失败聚类去重 | 代码 Bug |
| `latency_ms=4000` | 请求超时 | ⑦ 识别为环境问题，不误报为 Bug | 环境超时 |
| `contract_v2`（`total_amount`→`totalAmount`，新增必填 `currency`） | `/openapi.json` 同步变为 v2 | ⑥ 契约 Diff 精准选集；⑤ API 字段漂移自愈 | 脚本过时 |
| `ui_v2`（`#submit-order`→`#btn-confirm-v2`，优惠券输入框改名） | UI 定位失败 | ⑤ 定位器自愈 → Diff → 回写 | 脚本过时 |

**故障注入即标注**：注入了什么故障是已知的，这就是 `make eval` 计算自愈成功率、选集召回率、分类准确率的标准答案。

### 2.2 数据流图

```mermaid
flowchart TD
  subgraph TGT["靶场 target, 按沙箱隔离"]
    TAPI["订单 API"]
    TUI["结算页 checkout"]
    TSPEC["实时 openapi.json v1 或 v2"]
  end

  subgraph KB["1 RAG 知识库 pgvector + bge-m3"]
    K1["需求文档"]
    K2["OpenAPI 契约"]
    K3["业务规则"]
    K4["历史缺陷"]
    K5["运行洞察 分析回写"]
  end

  TSPEC -->|"导入快照"| SPEC[("api_specs")]
  SPEC --> K2
  KB -->|"规则 + 缺陷 带引用"| GEN["2 AI 生成用例 DeepSeek strict"]
  SPEC --> GEN
  GEN --> HITL{"人工确认 HITL"}
  HITL --> CASES[("用例库 + 版本")]
  KB -->|"规则约束"| DATA["3 测试数据工厂"]
  SPEC -->|"字段 schema"| DATA
  DATA --> DS[("datasets 含期望结果")]
  SPEC -->|"契约 Diff"| SEL["6 回归智能选集"]
  K4 -->|"缺陷亲和度"| SEL
  CASES --> SEL
  CASES --> RUN["4 执行引擎 ARQ + SSE"]
  DS --> RUN
  SEL -->|"高风险子集"| RUN
  RUN --> TAPI
  RUN --> TUI
  RUN <-->|"定位失败 / 字段缺失"| HEAL["5 自愈"]
  RUN --> RES[("run_results")]
  RES -->|"运行结束自动触发"| ANA["7 根因分析"]
  KB -->|"相似缺陷"| ANA
  ANA -->|"确认后回写"| K5
  RES --> RPT["在线测试报告 聚合页"]
  SEL --> RPT
  ANA --> RPT
  HEAL --> RPT
  RPT -->|"一键回写"| CASES
  RPT --> MD["导出 Markdown / 只读分享链接"]
```

### 2.3 RAG 如何服务下游

| 消费方 | query 构造 | `doc_type` 过滤 | 检索结果的用途 |
|---|---|---|---|
| ② 用例生成 | 接口 summary + 字段名 + 补充需求 | requirement / rule / defect / openapi | 作为 prompt 上下文；每条用例输出 `citations` |
| ③ 数据生成 | `"{endpoint} {field} 取值 范围 规则"` | rule / requirement | 1 次 LLM 调用抽取额外约束，合并进规则引擎 |
| ⑥ 选集 | 变更的接口 / 字段 + 变更摘要 | defect / insight | 计算缺陷亲和度分；用例引用命中这些缺陷再加分 |
| ⑦ 分析 | 失败簇的代表性报错 + 接口 | defect / insight / rule | 辅助判断根因；确认后回写为 `insight` |
| ⑤ 自愈 | 不走 RAG，用 DOM 快照或响应 Diff | — | 面试时可主动说明：RAG 不是万能的 |

### 2.4 面试官 3 分钟演示剧本（首页「演示剧本」步骤条，每步一键执行）

| # | 点击 | 看到 | 模块 |
|---|---|---|---|
| 1 | 一键体验 | 已预置 5 份文档、24 条用例、1 份历史报告 | 游客 |
| 2 | 知识库搜索「订单数量上限」 | 命中业务规则和 BUG-0312，显示相似度分数 | ① |
| 3 | 为 `POST /orders` 生成用例 | 四类草稿，每条带引用；修改一处后确认入库 | ② |
| 4 | 生成数据 | qty = 0/1/98/99/100/-1/"abc"/null，每行带期望状态码 | ③ |
| 5 | 运行基线 | SSE 实时日志，全部通过 | ④ |
| 6 | 靶场打开 4 个故障开关 | iframe 中结算页按钮 ID 实时变化 | 靶场 |
| 7 | 精准回归 | 契约 Diff，选中 9/24 条（压缩 62%），每条都有理由 | ⑥ |
| 8 | 运行选集 | UI / API 自愈成功（healed），500 和边界 Bug 仍然失败 | ④⑤ |
| 9 | **打开测试报告** | 一页看全：指标、压缩率、3 个根因簇、自愈 Diff、截图 → 一键回写 → **导出 Markdown / 复制分享链接** | 报告 ⑦⑤ |

---

## 3. 数据库 Schema 与 API 契约（唯一事实源）

### 3.1 Schema（15 张表）

> 约定：所有表都有 `id BIGSERIAL PK` 和 `created_at timestamptz DEFAULT now()`，下面省略；枚举用 `text + CHECK`；项目下所有数据通过 `project_id` 级联删除。

```sql
CREATE EXTENSION IF NOT EXISTS vector;

users        (username text UNIQUE, password_hash text NULL, is_guest bool NOT NULL, expires_at timestamptz NULL)
projects     (owner_id → users ON DELETE CASCADE, name text, is_template bool DEFAULT false,
              sandbox_id varchar(12) UNIQUE,
              settings jsonb)                                   -- {internal_target_base, public_target_base, allowed_hosts[], step_timeout_ms}

-- ① 知识库
kb_documents (project_id → projects CASCADE,
              doc_type text CHECK IN ('requirement','openapi','rule','defect','insight'),
              title text, source_name text, content_hash char(64),
              status text CHECK IN ('ready','failed'), meta jsonb)
kb_chunks    (document_id → kb_documents CASCADE, project_id bigint, doc_type text, chunk_index int,
              content text, meta jsonb,                         -- {endpoint, fields[], defect_id, severity}
              embedding vector(1024))
  -- INDEX hnsw (embedding vector_cosine_ops); INDEX (project_id, doc_type)

api_specs    (project_id → CASCADE, version text, source text CHECK IN ('upload','target_live'),
              raw jsonb, fields_flat jsonb,                     -- [{endpoint, loc:'req|resp', path, type, required}]
              content_hash char(64), UNIQUE(project_id, content_hash))

-- ② 用例
test_cases   (project_id → CASCADE, title text,
              case_type text CHECK IN ('api','ui'),
              category  text CHECK IN ('positive','boundary','negative','auth'),
              priority  smallint CHECK (priority BETWEEN 0 AND 3),
              status    text CHECK IN ('draft','active','deprecated'),
              steps jsonb NOT NULL,                             -- DSL，见 §3.3
              endpoint_refs text[], field_refs text[], tags text[],    -- GIN 索引
              source text CHECK IN ('ai','manual','healed','seed'),
              citations jsonb,                                  -- [{chunk_id, doc_type, title, snippet}]
              version int DEFAULT 1, updated_at timestamptz)
case_revisions (case_id → test_cases CASCADE, version int, steps jsonb,
              change_source text CHECK IN ('human','heal','ai_regen'), diff jsonb, note text)

-- ③ 数据
datasets     (case_id → test_cases CASCADE, name text,
              rows jsonb,     -- [{name, category:'boundary|equivalence|invalid|linked', values:{}, expect:{status}}]
              strategy jsonb)

-- ④ 执行
test_runs    (project_id → CASCADE,
              trigger text CHECK IN ('manual','regression','eval'),
              selection_id bigint NULL, case_ids bigint[],
              status text CHECK IN ('queued','running','passed','failed','error'),
              options jsonb,                                    -- {heal_enabled, use_datasets}
              env_snapshot jsonb,                               -- {faults:{...}, spec_version}
              stats jsonb,                                      -- {total, passed, failed, healed, skipped, duration_ms, p95_case_ms}
              report_token uuid UNIQUE DEFAULT gen_random_uuid(),   -- 报告只读分享链接
              started_at timestamptz, finished_at timestamptz)
run_results  (run_id → test_runs CASCADE, case_id bigint, case_version int, data_row text NULL,
              status text CHECK IN ('passed','failed','error','healed','skipped'),
              duration_ms int, failed_step int NULL,
              error_type text,   -- assertion|http_5xx|timeout|conn_error|locator_not_found|path_not_found|upstream_failed
              error_message text, stack text,
              http_trace jsonb,  -- [{step, req, resp, elapsed_ms, error_type?}]（响应体截断到 8KB）
              artifacts jsonb,   -- {screenshot, dom_snapshot}
              fingerprint char(16))
  -- INDEX (run_id); INDEX (case_id, created_at DESC)

-- ⑤ 自愈
heal_records (run_result_id → run_results CASCADE, run_id bigint, case_id bigint, step_index int,
              heal_type text CHECK IN ('locator','field_drift'),
              before jsonb, after jsonb, candidates jsonb, reasoning text, confidence real,
              verify_status text CHECK IN ('passed','failed'),
              decision text CHECK IN ('pending','applied','rejected') DEFAULT 'pending', decided_at timestamptz)

-- ⑥ 选集
selections   (project_id → CASCADE, base_spec_id bigint, head_spec_id bigint, change_summary text,
              contract_diff jsonb,
              items jsonb,       -- [{case_id, score, selected, reasons:[{factor, detail, weight}]}]
              total_count int, selected_count int, compression_ratio real)

-- ⑦ 分析
failure_analyses (run_id → test_runs CASCADE UNIQUE,
              status text CHECK IN ('running','done','failed','skipped'),
              clusters jsonb,    -- 见 §3.4
              summary jsonb)     -- {by_category:{...}, failed_total, cluster_count, noise_reduction}

-- LLM 可观测 + 缓存
llm_calls    (user_id bigint, project_id bigint, run_id bigint NULL,
              purpose text CHECK IN ('casegen','datagen','heal','analyze','embed'),
              model text, prompt_tokens int, completion_tokens int, prompt_cache_hit_tokens int,
              latency_ms int, cache_hit bool, schema_valid bool, mode text,  -- strict|json_object
              repair_retries smallint, error text)
llm_cache    (key char(64) PRIMARY KEY, purpose text, response jsonb, hit_count int DEFAULT 0)
```

**Redis Key**

| Key | 类型 | 用途 | TTL |
|---|---|---|---|
| `arq:*` | ARQ | 队列 | — |
| `run:{id}:events` | Stream（MAXLEN ~3000） | SSE | 运行结束后 2h（之后回放走 DB） |
| `target:faults:{sbx}` / `target:state:{sbx}` | Hash | 靶场开关 / 内存数据 | 24h |
| `rl:{scope}:{id}:{window}` | String | 限流 | 窗口长度 |
| `sem:ui` | ZSet | UI 信号量 | 成员 120s |
| `llm:budget:{yyyymmdd}` | String | 全局 Token 预算 | 48h |

### 3.2 API 契约清单（前缀 `/api/v1`）

**通用约定**

- 鉴权用 HttpOnly Cookie `aitp_session`，因为 EventSource 不能设置请求头。
- 错误响应：`{"error":{"code","message","request_id"}}`；限流返回 429，带 `Retry-After` 和 `X-RateLimit-Remaining`。
- **AI 接口一律同步返回**（服务端超时 60s，前端显示 loading），响应体都带 `meta: {cache_hit, tokens, latency_ms}`。
- `make contract` 导出 `docs/contract/openapi.json` → 前端执行 `pnpm gen:api`。

| 模块 | Method & Path | 请求要点 | 响应要点 | 天 |
|---|---|---|---|---|
| 系统 | `GET /system/health` | — | `{db, redis, worker, target}` | D1 |
| 鉴权 | `POST /auth/guest` | — | `{user, project_id, sandbox_id, expires_at, settings}` + Cookie | D2 |
| 鉴权 | `GET /me` | — | `{user, project_id, sandbox_id, expires_at, settings, quota:{ai_remaining, runs_remaining}, llm_mode:'live\|cache_only'}` | D2 |
| 靶场 | `GET/PUT /projects/{pid}/target/faults` | `{order_500, contract_v2, ui_v2, boundary_bug, latency_ms}` | 当前开关状态 | D2 |
| 靶场 | `POST /projects/{pid}/target/reset` | — | 204 | D2 |
| 执行 | `POST /projects/{pid}/runs` | `{case_ids[]} \| {selection_id}`, `options:{heal_enabled, use_datasets}` | 202 `{run_id, report_token}` | D2 |
| 执行 | `GET /projects/{pid}/runs` / `GET /runs/{id}` | — | 列表 / 概况 | D2 |
| 执行 | `GET /runs/{id}/events` | 请求头 `Last-Event-ID` 或查询参数 `last_event_id`（可选，头优先） | **SSE 流** | D2 |
| 执行 | `GET /runs/{id}/results` | `?status=`（可选） | `Result[]`，每个数据行一条，限本人项目 | D3 |
| 执行 | `GET /runs/{id}/results/{rid}` | — | 单条详情：步骤、http_trace、stack、截图 | D3 |
| 用例 | `GET /projects/{pid}/cases` / `GET /cases/{id}` | `?status=&case_type=&category=` | — | D2 列表 / D3 详情 |
| 用例 | `PUT /cases/{id}` | `{title, steps, priority, tags, note}` | 版本号 +1，写入 revision | D4 |
| 用例 | `POST /cases/confirm` | `{case_ids[]}` | draft → active | D5 |
| 知识库 | `POST /projects/{pid}/kb/documents` | multipart: `file`, `doc_type` | `{doc_id, chunks}`（同步） | D5 |
| 知识库 | `GET /projects/{pid}/kb/documents` / `DELETE /kb/documents/{id}` | — | — | D5 |
| 知识库 | `POST /projects/{pid}/kb/search` | `{query, doc_types[], top_k:5}` | `[{chunk_id, doc_type, title, content, score}]` | D5 |
| 契约 | `POST /projects/{pid}/specs/import` | `{source:'target_live'} \| {raw}` | `{spec_id, version, is_new}` | D5 |
| 契约 | `GET /projects/{pid}/specs` | — | 版本列表 | D5 |
| 用例 | `POST /projects/{pid}/cases/generate` | `{spec_id, endpoint, extra_requirement, categories[], count_per_category}` | `{cases:[...draft], meta}` | D5 |
| 数据 | `POST /cases/{id}/datasets/generate` | `{strategies[], use_llm}` | `{dataset, meta}` | D6 |
| 数据 | `GET /cases/{id}/datasets` / `PUT /datasets/{id}` | `{rows}` | — | D6 |
| 选集 | `POST /projects/{pid}/selections` | `{base_spec_id, head:'target_live'\|spec_id, change_summary, budget_ratio}` | 完整的 selection 对象 | D8 |
| 选集 | `GET /selections/{id}` | — | `{contract_diff, items[], compression_ratio...}` | D8 |
| 自愈 | `POST /heals/{id}/apply` / `POST /heals/{id}/reject` | — | apply：用例版本 +1 | D9 |
| 分析 | `GET /runs/{id}/analysis` / `POST /runs/{id}/analysis`（重新分析） | — | `{status, clusters[], summary}` | D10 |
| 分析 | `POST /runs/{id}/analysis/clusters/{cid}/to-kb` | `{edited_root_cause?}` | `{kb_doc_id}` | D10 |
| **报告** | `GET /runs/{id}/report` | — | `RunReport`（§3.4） | D11 |
| **报告** | `GET /runs/{id}/report.md` | — | `text/markdown` + `Content-Disposition: attachment` | D11 |
| **报告** | `GET /public/reports/{token}` / `GET /public/reports/{token}.md` | 无需登录、只读 | 与上面相同（不含写操作入口） | D11 |
| 系统 | `GET /system/stats` | — | 队列长度、UI 信号量、今日 Token、在线游客 | D12 |

**靶场 API**（Nginx 路径 `/target`，容器内地址 `http://target:8001`）

| Method & Path | 说明 |
|---|---|
| `POST /s/{sbx}/api/auth/token` | 演示账号 `demo/demo123` → `{token}` |
| `GET /s/{sbx}/api/products` | 商品与库存 |
| `POST /s/{sbx}/api/coupons/validate` | `SAVE10` 满 100 打 9 折，不能叠加 |
| `POST /s/{sbx}/api/orders` | `{sku_id, quantity(1..99), coupon_code?}` → 201 `{data:{order_id, total_amount, status}}`；单笔 ≤ 50000 |
| `GET /s/{sbx}/api/orders/{id}` / `POST …/pay` | 重复支付返回 409 |
| `GET /s/{sbx}/openapi.json` | 根据 `contract_v2` 开关返回 v1 或 v2 |
| `GET /s/{sbx}/checkout` | 结算页；根据 `ui_v2` 渲染不同 DOM；`?variant=N` 留给评测用 |

### 3.3 用例 DSL（`docs/contract/dsl.schema.json`）

```jsonc
// API 用例
{ "case_type": "api",
  "steps": [
    { "id": "login", "kind": "http", "name": "获取 token",
      "request": { "method": "POST", "path": "/api/auth/token", "json": { "username": "demo", "password": "demo123" } },
      "extract": [ { "var": "token", "from": "body", "expr": "$.token" } ],
      "assert":  [ { "type": "status", "eq": 200 } ] },
    { "id": "create", "kind": "http", "name": "创建订单",
      "request": { "method": "POST", "path": "/api/orders",
                   "headers": { "Authorization": "Bearer {{token}}" },
                   "json": { "sku_id": "{{data.sku_id}}", "quantity": "{{data.quantity}}" } },
      "extract": [ { "var": "order_id", "from": "body", "expr": "$.data.order_id" } ],
      "assert": [ { "type": "status", "eq": "{{expect.status|201}}" },
                  { "type": "jsonpath", "expr": "$.data.total_amount", "op": "gt", "value": 0 },
                  { "type": "schema", "ref": "#/components/schemas/OrderResp" },
                  { "type": "latency_ms", "op": "lt", "value": 3000 } ] } ] }

// UI 用例：每个可交互步骤都必须有 intent（自愈的语义锚点）
{ "case_type": "ui",
  "steps": [
    { "kind": "goto",  "url": "{{env.target_base}}/checkout" },
    { "kind": "fill",  "locator": { "strategy": "css", "value": "input[name=coupon]" }, "value": "{{data.coupon}}", "intent": "优惠券输入框" },
    { "kind": "click", "locator": { "strategy": "css", "value": "#submit-order" }, "intent": "提交订单按钮" },
    { "kind": "expect_text", "locator": { "strategy": "css", "value": ".result-msg" }, "contains": "下单成功" } ] }
```

- **定位器策略**：`testid | role | text | css`。
- **变量优先级**：步骤 extract 的变量 > `data.*` > `expect.*` > `env.*` > 内置函数 `$uuid / $timestamp / $randint(a,b) / $faker.phone`。
- 数据集有 N 行，就展开成 N 条 `run_results`。更新数据集至少提交一行，空数组返回 422。存量空数据集仍可读取和编辑，执行时按错误终止，避免静默漏测。

### 3.4 关键结构体

```jsonc
// SSE：id = Redis Stream ID
// event 类型：run_started | case_started | step_log | heal_attempt | heal_result | case_finished | run_finished | analysis_ready | heartbeat
{ "run_id": 12, "case_id": 30, "data_row": "qty_max", "step": 1, "level": "info",
  "msg": "POST /api/orders -> 201 (132ms)", "ts": 1766117045123 }

// ContractDiff
{ "base": "v1", "head": "v2", "breaking": true,
  "changes": [
    { "endpoint": "POST /api/orders", "loc": "resp", "path": "$.data.total_amount", "kind": "removed" },
    { "endpoint": "POST /api/orders", "loc": "resp", "path": "$.data.totalAmount", "kind": "added",
      "rename_of": "$.data.total_amount", "rename_confidence": 0.93 },
    { "endpoint": "POST /api/orders", "loc": "req", "path": "$.currency", "kind": "added", "required": true } ] }

// 失败簇
{ "cluster_id": "c1", "category": "code_bug",            // code_bug | env_timeout | script_outdated | unknown
  "rule_category": "code_bug", "llm_override": false, "fingerprint": "a1b2c3d4e5f60718",
  "root_result_id": 501, "result_ids": [501, 502], "downstream_result_ids": [503, 504, 505],
  "root_cause": "创建订单时优惠券计算抛出 NoneType 异常 (coupon.py:42)",
  "suggestion": "coupon_code 为空时短路计算；补充空优惠券单测",
  "confidence": 0.86, "related_chunks": [ { "chunk_id": 88, "title": "BUG-0298 优惠券空指针" } ],
  "kb_doc_id": null }

// RunReport —— GET /runs/{id}/report（报告页和 Markdown 共用这一个数据源）
{ "run": { "id": 12, "trigger": "regression", "status": "failed", "started_at": "...", "finished_at": "...",
           "duration_ms": 48200, "env_snapshot": { "faults": { "ui_v2": true, "order_500": true }, "spec_version": "2.0" } },
  "overview": { "total": 14, "passed": 7, "healed": 3, "failed": 4, "skipped": 0,
                "pass_rate": 0.50, "pass_rate_after_heal": 0.714, "p95_case_ms": 5200,
                "by_type": { "api": { "total": 10, "failed": 3 }, "ui": { "total": 4, "failed": 1 } },
                "by_category": { "positive": {}, "boundary": {}, "negative": {}, "auth": {} } },
  "selection": { "selection_id": 3, "total_count": 24, "selected_count": 9, "compression_ratio": 0.625,
                 "breaking_changes": 2, "top_changes": [ "..." ],
                 "top_reasons": [ { "case_id": 5, "title": "...", "score": 0.91, "reasons": [ "..." ] } ] },   // 非选集运行时为 null
  "analysis": { "status": "done", "summary": { "by_category": { "code_bug": 2, "script_outdated": 1 },
                "failed_total": 7, "cluster_count": 3, "noise_reduction": 0.57 }, "clusters": [ /* 失败簇 */ ] },
  "heals": [ { "id": 7, "case_id": 30, "case_title": "...", "heal_type": "locator", "step_index": 2,
               "before": { "strategy": "css", "value": "#submit-order" },
               "after":  { "strategy": "role", "value": "button[name=确认下单]" },
               "confidence": 0.88, "verify_status": "passed", "decision": "pending" } ],
  "ai_usage": { "calls": 4, "prompt_tokens": 9800, "completion_tokens": 1600, "cache_hit_rate": 0.75 },
  "results": [ { "id": 501, "case_id": 5, "title": "...", "case_type": "api", "category": "positive",
                 "data_row": null, "status": "failed", "duration_ms": 320, "error_type": "http_5xx",
                 "error_message": "...", "cluster_id": "c1", "screenshot": null } ],
  "share_url": "/r/9f1c...e2" }
```

- **指标口径**：`pass_rate = passed / total`；`pass_rate_after_heal = (passed + healed) / total`；`noise_reduction = 1 - cluster_count / failed_total`；`compression_ratio = 1 - selected / total`。

**Markdown 模板**（`backend/app/templates/report.md.j2`）的结构：

```markdown
# 测试报告 · Run #12（regression）
> 2026-12-xx 14:03 · 耗时 48.2s · 契约 v2.0 · 故障注入：ui_v2, order_500, contract_v2, boundary_bug

## 1. 概览
| 总数 | 通过 | 自愈通过 | 失败 | 通过率 | 自愈后通过率 | P95 耗时 |
|---|---|---|---|---|---|---|
## 2. 精准选集
选中 9 / 24（压缩 62.5%），Breaking 变更 2 处
- POST /api/orders 响应字段 `total_amount` → `totalAmount`（推断重命名，0.93）
## 3. 失败根因聚类（7 条失败 → 3 个根因，降噪 57%）
### 🐞 c1 代码 Bug · 置信度 0.86 · 影响 5 条（含下游 3 条）
- 根因：… / 建议：… / 关联缺陷：BUG-0298
## 4. 自愈记录
### 用例 #30 第 2 步（locator，已验证）
```diff
- css=#submit-order
+ role=button[name=确认下单]
```
## 5. 失败用例明细
| 用例 | 类型 | 数据行 | 错误类型 | 信息 | 截图 |
## 6. AI 用量
调用 4 次 · Token 11.4k · 缓存命中 75%
---
在线报告：https://<domain>/r/<token>
```

### 3.5 核心算法规格（Codex 照此实现）

**用例生成的转换层**：LLM 的 Tool 参数是 `GeneratedCaseBatch{cases:[{title, category, priority, rationale, citations:[chunk_id], steps:[{name, method, path, headers:[{name,value}], body_json:string|null, extracts:[{var, expr}], asserts:[{type, expr:string|null, op:string|null, value_json:string|null}]}], data_requirements:[{field, constraint}]}]}`，全部字段 required、可空字段用 null。服务端解析 `body_json` / `value_json`，转换成 DSL 并做 DSL Schema 校验；校验失败的那一条标记出来，交给人工修正，**不丢弃**。

**⑤ UI 自愈**

1. 只对 click / fill 等动作步骤尝试自愈；`expect_*` 断言步骤只给建议，不自动自愈，避免掩盖真实缺陷。
2. 剪枝 `page.content()`：删除 script/style/svg/不可见元素；对可交互元素和带 role/aria 的元素提取 `tag, id, class, name, type, role, aria-label, placeholder, data-testid, text[:40], unique_css`，最多 80 个；**同时记录剪枝前后的 Token 数**。
3. 用 rapidfuzz 计算候选和「旧定位器 + intent」的相似度，取前 10。
4. DeepSeek strict 输出 `{candidate_index, locator:{strategy,value}, confidence, reasoning}`；置信度 < 0.6 就放弃。
5. 校验新定位器：`count()==1`、可见、可用 → 重新执行该步并继续；用例最终通过则标记为 `healed`。每步最多自愈 1 次，每条用例最多 3 次。

**⑤ API 字段漂移（纯规则）**：JSONPath 报 `path_not_found` 时，对比上次通过时的响应和本次响应的字段树，按「同值 + 同类型 + 名字相似度（snake_case / camelCase 归一化）」找候选，在本次响应上重新求值断言。**新字段已在当前契约中声明 → `healed`**；否则 → `failed`，归为代码 Bug（契约未声明的变更）。

**⑥ 选集打分**：

$$score = 0.5 \cdot impact + 0.25 \cdot defect + 0.15 \cdot history + 0.10 \cdot priority$$

- `impact`：命中 removed / rename / type_changed 字段记 1.0；同接口但字段未变记 0.5；新增可选字段记 0.2。
- `defect`：变更点检索缺陷库的最高相似度；用例引用命中这些缺陷再加 0.3。
- `history`：最近 10 次运行的失败率。
- **P0 冒烟用例必选**；按分数降序选，直到达到 `budget_ratio` 或分数低于 0.3。
- 理由按模板生成，不消耗 Token。

**⑦ 分析**（worker 在运行结束、存在失败时自动执行，完成后推送 `analysis_ready` 事件）：

1. 规则分类：5xx、响应含堆栈、值断言失败 → code_bug；超时、连接错误、502/503/504、耗时断言失败 → env_timeout；定位失败、路径缺失、发生过自愈 → script_outdated。
2. 指纹 = `sha1(error_type + endpoint + 规范化 message + 栈顶帧)[:16]`，按指纹聚类。
3. 连锁去重：同一用例内因上游变量缺失导致的失败，挂到根因簇的 downstream；同一接口的 5xx 簇吸收依赖它的失败；30 秒内的超时合并为一个簇。
4. 每簇调用 1 次 DeepSeek（附带 RAG 检索的相似缺陷），输出根因、建议、置信度；如果推翻规则分类，必须说明理由。

---

## 4. 两周逐日路线图

### 4.1 协作机制

- **契约冻结点**：D1 结束前冻结 §3 的表结构和 DSL；D3 结束前冻结报告以外的 API；D10 冻结 `RunReport`。冻结之后要改，必须先改这份文档。
- **并行开发**：Gemini 用 MSW 按契约 mock 数据，不等后端；每天晚上联调一次。
- **你每天的 6h 怎么分配**：约 1h 写任务卡 / 对齐契约，约 3h 跑验收命令和联调，约 2h 修 AI 留下的问题、准备种子内容。
- **种子内容必须在 D1–D2 由你写完**（AI 写不好这部分，而它决定了演示效果）：需求文档 1 份、业务规则 1 份、历史缺陷 8 条（含 BUG-0312 和 BUG-0298）、24 条用例的蓝图（API 18 + UI 6，覆盖 6 个接口和四类用例）、评测矩阵。

```mermaid
flowchart LR
  P1["P1 骨架 D1-D3"] --> M0(["D3 冒烟上云"]) --> P2["P2 核心闭环 D4-D7"] --> M1(["D7 里程碑: 1-4 线上跑通"]) --> P3["P3 自愈 选集 分析 报告 D8-D11"] --> M2(["D11 里程碑: 演示剧本全通"]) --> P4["P4 部署 防刷 评测 D12-D14"]
```

### 4.2 逐日任务

| 天 | Codex（后端 / 引擎 / 部署） | Gemini（前端 / 联调） | 你 |
|---|---|---|---|
| **D1** | 仓库脚手架、dev compose、**15 张表的全量迁移**、FastAPI 骨架（错误格式 / request_id / health）、**靶场完整实现** | Vite + AntD 脚手架、布局、路由（7 个页面）、MSW mock、openapi-fetch | 冻结 DSL 和表结构；写需求文档和规则 |
| **D2** | 游客鉴权 + 模板克隆；ARQ + 最简 HTTP Runner；Redis Stream SSE；故障开关 API | 首页「一键体验」、**靶场控制台**（开关 + iframe）、执行中心的实时日志（`useRunEvents`，支持断线重连） | 写缺陷库和 24 条用例蓝图 |
| **D3** | 完整 API Runner（extract / 四类断言 / 数据驱动 / trace）、SSRF 白名单、结果详情接口 | 运行列表、结果详情抽屉（步骤 / 请求响应） | **冒烟部署到服务器** |
| **D4** | UI Runner（浏览器池 / 双信号量 / 截图 / DOM 快照）；`llm_gateway`（DeepSeek strict + json_object 兜底 + 缓存 + 配额 + `llm_calls`） | 用例库列表 + 编辑器（表单 + JSON 文本框双模式）+ 版本历史 | 验收 UI 并发 |
| **D5** | RAG 入库（分块 + bge-m3 批量向量化）与检索；契约导入；用例生成（转换层 + citations） | 知识库页（上传 / 检索调试）；**用例生成工作台**（草稿 / 引用侧栏 / 确认入库） | 调试生成用例的 prompt |
| **D6** | 数据工厂规则引擎 + LLM 约束抽取；**完整种子 + 预计算向量 + 缓存预热脚本** | 数据工厂（用例抽屉中的 Tab，可编辑表格） | 校对种子数据 |
| **D7** | 缓冲：修 Bug、线上部署 | 联调、空状态 / loading / 429 提示 | **M1 验收** |
| **D8** | 契约 Diff + 重命名推断 + 选集打分 | **精准回归页**（Diff 树 + 选中列表 + 理由 + 压缩比） | 设计评测矩阵 |
| **D9** | UI 自愈 + API 字段漂移自愈 + 应用 / 驳回接口 | 报告页组件：**自愈 Diff 卡片**（before / after / 候选 / 置信度 / 一键回写） | 验收自愈 |
| **D10** | 分析流水线（自动触发 + 回写知识库） | 报告页组件：**根因簇卡片**（展开可看下游）+ 分类饼图 | 调试分析 prompt |
| **D11** | **`RunReport` 聚合接口 + Jinja Markdown + 公开只读路由** | **报告页组装**（概览 / 选集 / 聚类 / 自愈 / 明细 + 截图 / 导出 / 复制分享链接）+ `/r/:token` 只读视图 + 首页演示剧本步骤条 | **M2 验收** |
| **D12** | `make eval` 评测工具；限流补全；游客清理 cron；`/system/stats` | 演示剧本打磨；配额显示；错误边界 | 跑评测、调阈值 |
| **D13** | prod compose、Nginx（HTTPS / SSE / limit_req）、GitHub Actions → ACR、`deploy.sh`、k6 + UI 突发脚本 | Playwright E2E `story.spec.ts`；README 截图 | 正式部署、压测 |
| **D14** | 缓冲：修 Bug、备份脚本 | 缓冲：视觉打磨 | **冻结；把评测数字写进 README / 简历；录制演示视频** |

### 4.3 阶段验收

**P1（D3）骨架 + 冒烟上云**

```bash
docker compose -f docker-compose.dev.yml up -d && docker compose ps     # 6 个容器全部 healthy
curl -s localhost/api/v1/system/health | jq                             # 各项都是 "ok"
curl -s -c c.txt -X POST localhost/api/v1/auth/guest | jq .project_id   # 克隆成功
# 靶场：打开 order_500 → POST /orders 返回 500；另一个 sandbox 仍返回 201（隔离生效）
curl -s localhost/target/s/<sbx>/openapi.json | jq .info.version        # 切换 contract_v2 前后为 "1.0" / "2.0"
curl -N -b c.txt localhost/api/v1/runs/<id>/events                      # 实时事件；带 Last-Event-ID 重连能续上
make test && make contract && git diff --exit-code docs/contract/
# 服务器上通过 http://<ip>/ 能完成「一键体验 → 运行 → 看到日志」
```

**P2（D7）核心闭环 ①②③④ 线上跑通**

```bash
make seed && make warm-cache
curl -b c.txt -X POST .../kb/search -d '{"query":"订单数量上限","top_k":3}'   # top3 同时包含业务规则和 BUG-0312
python -m eval.casegen_schema --n 20        # 首次 schema 通过率 ≥ 90%，重试后 ≥ 98%；每条都有 citations
python -m eval.datagen --case <id>          # quantity 生成 0/1/98/99/100 等边界值并带期望；boundary_bug 开启后 qty=99 那行失败
make run-suite SUITE=baseline               # 24 条用例在基线环境 100% 通过
python -m eval.ui_burst --runs 20           # 全部完成
docker inspect -f '{{.State.OOMKilled}}' aitp-worker-1                    # false；docker stats 显示 worker < 1.2GB
```

**P3（D11）演示剧本全通 + 报告页**

```bash
pnpm e2e -- story.spec.ts                   # 9 步演示剧本自动化通过（同时作为回归护栏）
curl -b c.txt .../runs/<id>/report | jq '.overview, .selection.compression_ratio, (.analysis.clusters|length), (.heals|length)'
curl -b c.txt -OJ .../runs/<id>/report.md   # 下载的 Markdown 6 个章节齐全，diff 代码块渲染正确
curl -s .../public/reports/<token> | jq .run.id          # 不登录也能看；对公开路由发 POST 返回 405
# 报告页验收：点「一键回写」后 heal.decision=applied，用例版本 +1；点「写入知识库」后知识库检索能命中该 insight
```

**P4（D14）部署 + 防刷 + 评测**

```bash
make eval    # eval/report.json 阈值：
#   heal.locator.success_rate ≥ 0.80（6 种 UI 变体 × 2 个元素 = 12 个场景）   heal.false_heal_rate == 0
#   selection.fault_recall == 1.0     selection.compression_ratio ≥ 0.5
#   analysis.classification_acc ≥ 0.85（故障注入自动标注）    analysis.noise_reduction ≥ 0.5
k6 run deploy/k6/guest_flow.js --vus 20 --duration 3m      # 非 AI 接口 p95 < 500ms，错误率 < 1%
for i in $(seq 1 25); do curl -s -o /dev/null -w '%{http_code}\n' -b c.txt -X POST .../cases/generate -d @g_random.json; done | sort | uniq -c   # 超出配额返回 429
python -m eval.ui_burst --runs 30 --prod                   # 0 OOMKilled，free -m 可用内存 > 300MB
curl -N https://<domain>/api/v1/runs/<id>/events           # 1 秒内收到第一个事件；15s 一次 heartbeat；5 分钟不断开
```

### 4.4 进度落后时的砍需求顺序

1. 公开分享链接（保留登录态下的报告和 Markdown 导出）
2. 数据生成中的 LLM 约束抽取（只保留规则引擎）
3. API 字段漂移自愈（只保留 UI 自愈）
4. k6 压测（保留 UI 突发测试）
5. 报告页中的 echarts 图表（改为数字卡片）

**不能砍**：靶场、SSE、UI 自愈、精准选集、根因聚类、报告页主体 + Markdown 导出、演示剧本、`make eval`。

---

## 5. 简历亮点与部署防坑

### 5.1 四条简历亮点（X 的值一律以 `make eval` / `llm_calls` / 压测实测为准）

> [!WARNING]
> 不要编造数字。每个指标都要能说清**口径、样本量、数据来源**。面试官追问时，当场打开 `eval/report.json` 或在线报告页，这就是最好的证据。

1. **DSL 驱动的异步测试执行引擎（接口 + UI）**
   FastAPI + ARQ + Redis Streams 实现任务调度和 SSE 实时日志（支持断线续传）；Playwright 采用「浏览器单例 + Context 隔离 + 双层信号量」。2C4G 环境下突发 30 个 UI 任务，0 次 OOMKilled，Worker 峰值内存 ≤ X GB，SSE 首条日志延迟 P95 X ms。
   *口径：`eval.ui_burst` 跑 3 轮，取 `docker stats` 峰值；延迟 = 首个 step_log 时间 − 入队时间。*

2. **RAG（pgvector + bge-m3）增强的用例与数据生成**
   基于 DeepSeek strict Tool Calling，加转换层和 Pydantic 校验，实现结构化输出。Schema 首次通过率 X%（修复重试后 Y%），用例人工采纳率 X%；边界造数检出注入的 off-by-one 缺陷；通过前缀缓存友好的 prompt 设计 + 应用层缓存，单次完整演示的 Token 成本 ≤ X，缓存命中率 X%。
   *口径：`llm_calls.schema_valid / cache_hit / prompt_cache_hit_tokens`；采纳率 = 未修改直接确认数 / 生成总数。*

3. **Playwright 定位器 + 接口字段自愈**
   DOM 剪枝把页面上下文从 X 万 Token 压缩到约 X 千（压缩率 X%），本地模糊匹配 + LLM 两级推理，执行后验证；12 种定位器变更场景中自愈成功率 X%，**误愈率 0**（断言步骤不自动自愈），平均耗时 X 秒；修复结果在报告页以 Diff 展示，人工一键回写并留有版本审计。
   *口径：`make eval` 的 `heal.*`。*

4. **基于契约 Diff 的精准回归 + 失败智能归因 + 在线报告**
   字段级 OpenAPI Diff、映射关系、缺陷亲和度、历史失败率加权选集，回归集压缩 X%，故障召回率 100%；规则 + 指纹聚类 + 连锁去重 + LLM 根因分析，分类准确率 X%（N 条样本由故障注入自动标注），告警降噪 X%；结果汇总为在线报告，可一键导出 Markdown。
   *口径：`make eval` 的 `selection.* / analysis.*`。*

> [!TIP]
> 项目描述的第一句建议写：**「用故障注入给 AI 能力做自动标注，用测试的方法测 AI。」** 简历上可以直接附一个在线报告的只读链接，面试官不用登录就能看到一份完整的测试报告。

**面试官最可能的追问**

| 追问 | 回答要点 |
|---|---|
| 自愈会不会掩盖真 Bug？ | 断言步骤不自动自愈；必须验证通过；契约里没声明的字段变更判为 Bug；回写必须人工确认 |
| DeepSeek 不支持 json_schema，怎么做到结构化？ | strict Tool Calling + 转换层 + Pydantic 校验 + 修复重试 + 规则兜底，全程记录在 `llm_calls` |
| 为什么不用 Milvus？ | 数据只有万级，HNSW 足够；省 1GB 内存；可以和业务表 SQL 联查 |
| 选集漏选怎么办？ | P0 必选；eval 中召回率作为硬门禁；夜间仍跑全量 |
| 报告数据从哪来？ | 只有一个 `RunReport` 聚合接口，页面和 Markdown 共用这一个数据源，口径不会不一致 |

### 5.2 2C4G 部署最容易踩的 3 个坑

**坑 1：Chromium 吃满内存或 `/dev/shm` 不够 → 崩溃 / 被 OOMKilled**
- `shm_size: 1gb` + `--disable-dev-shm-usage`。
- 浏览器单例、Context 用完即关、每 50 次重启一次浏览器；`UI_CONCURRENCY=2`。
- `init: true` 回收僵尸进程；worker 设 `mem_limit`，这样 OOM 只会杀 worker，不会波及 Postgres。
- 2G swap，`vm.swappiness=10`。

**坑 2：在服务器上构建镜像 + 国内网络 → 构建 OOM 或超时、Playwright 版本对不上**
- GitHub Actions 构建 → 推阿里云 ACR → 服务器只执行 `pull`。
- worker 基于官方 `mcr.microsoft.com/playwright/python:v1.xx-jammy`，`playwright==1.xx` 锁定同一版本；api 和 target 用 `python:3.12-slim`。
- 服务器配置 Docker 镜像加速；`.dockerignore` 排除 `node_modules` 和 artifacts。

**坑 3：SSE 被 Nginx / CDN 缓冲或超时断开（AI 同步接口也会被 60s 默认超时切断）**
- SSE 路径：`proxy_buffering off; proxy_cache off; proxy_read_timeout 3600s; proxy_http_version 1.1; proxy_set_header Connection '';`
- AI 路由：`proxy_read_timeout 120s`。
- 后端响应头加 `X-Accel-Buffering: no`；每 15s 发一次 heartbeat；SSE 路径绕过 CDN；前端用 Last-Event-ID 续传；用 Cookie 鉴权。

**附加小坑**
- Redis 必须用 `noeviction`。
- 截图和游客数据靠 cron 清理，Docker 日志开启轮转。
- 公开报告链接只暴露沙箱数据，不能包含任何写操作入口。
- DeepSeek 和 SiliconFlow 的 Key 只放服务端 `.env`，并设置每日 Token 熔断。

---

## 6. v3 扩展（D15–D21）

D14 冻结之后的 **CI 集成 · 分层 AI 自修复（L0 分诊 → L1 LLM → L2 Agent + Playwright MCP）· Flaky 治理 · 项目管理精简版** 见 [`docs/PLAN_V3.md`](./PLAN_V3.md)。v3 将表数从 15 扩展到 23（迁移 `0002_v3_ci.py`），新增 `/ci/*` Token 接口与 `docs/contract/repair_ops.schema.json`；冲突时以 `PLAN_V3.md` 为准。

V3-1 至 V3-6 按 PLAN_V3 §5 实施。新增 environments、api_tokens、test_suites、ci_builds、repair_attempts、test_flakiness、notification_channels、notification_deliveries。test_runs 增加环境、套件、排期时间、CI 构建和幂等键，支持 ci / schedule。run_results 增加外部测试标识、重试、分诊、隔离、外部元数据，外部结果允许无平台用例和版本。公开报告仅返回脱敏信息。

Cookie 接口扩展登录、项目切换、环境、Token、套件、Webhook、附件与 Flaky 管理。Bearer 限定 CI 上报、触发套件、查询修复上下文、提交修复记录及证据。具体字段见每卡导出的 OpenAPI。修复上下文的 previous 列表对已验证的尝试返回原 ops 和用量，以支持发布中断后重新验证和幂等回写。平台用例 DSL 不变，独立 RepairOps 仅允许定位器替换和有限等待，平台不执行补丁，验证和 PR 只在 CI 内完成。

---

## 7. V4 多项目原生测试接入（规划）

见 [V4 总计划](PLAN_V4.md) 与[配对任务卡](prompts/README.md#v4)。接入不同项目时，从仓库同步工程知识，包括 Fixture、API Client、PO、组件、数据工厂、清理策略和存量测试。按项目、仓库、测试根和提交隔离检索并复核真实定义。DevFlow 仅作验收样板。

正式项目的原生测试由 Git 维护。平台负责设计、证据、审批与治理，受信 CI 负责隔离验证。Draft PR 必须人工合并，默认分支常规回归实际执行后才确认入库。保留现有 DSL 和游客演示。本节未授权生成可执行脚本，AGENTS.md §4 仍生效。实施各卡前先说明并在此补齐具体数据和 API 变化，再导出契约。

---

### 7.1 V4-1 仓库接入与只读识别

迁移 `0003` 新增 `repositories`。活动绑定按 project_id 与 github_id（GitHub 数字仓库 ID，字符串传输）唯一。保存展示名 full_name、default_branch、审核过的 workflow 路径、人工 roots 覆盖、最近一次版本化识别结果、同步时间和解绑时间。测试根按相对目录去重，记录框架、工作目录、用例与辅助目录、发现模式、报告位置、预览环境引用、清理策略、来源和待确认项。所有路径相对 checkout。只保存元数据，不接收命令。明确配置的根覆盖同路径识别结果。切换工作流或默认分支后重新等待同步。

- Cookie 使用 `GET/POST /projects/{pid}/repositories` 列出和创建绑定，`GET/PATCH/DELETE /repositories/{rid}` 查询、校正和解绑。仅当前正式项目可管理。返回 waiting、partial、ready 或 failed 及最近 SHA。解绑停用并撤销关联令牌，保留历史，重新接入分配新 ID。
- `api_tokens.repository_id` 可空，原有项目级 Token 保持原权限。项目 Token 创建和列表增加 repository_id，独立权限 `ci:sync` 必须绑定当前活动仓库，不与项目级权限混用。回滚移除该类新令牌，保留 V3 数据。
- Bearer 使用 `POST /ci/repositories/{rid}/inspect`。受信 GitHub Actions 仅从默认分支 push 或 workflow_dispatch 上报。核对 Token、项目、绑定、GitHub ID、分支、工作流和完整提交 SHA。Runner 核对 checkout HEAD。按工作流 run_number 和 attempt 拒绝过期或冲突上报，重复上报幂等。描述版本为 1，包含测试根、工作流清单及待确认项。此阶段不执行仓库代码，不改 DSL。

### 7.2 V4-2 工程知识与 Git 用例

迁移 0004 增加 git_snapshots（仓库、测试根、框架、SHA、PR 编号、工作流序号和发布状态）、git_batches（分批摘要及版本化符号、依赖、生命周期、用例身份与收集实例）、git_notes（绑定快照和符号的追加说明、来源和可选本地词向量）。项目从仓库外键确定。保留 kb_documents 和 kb_chunks 原 doc_type 与 DSL，联合查询仅合并当前项目业务资料，不向模型发送工程源码。只对明确批准的脱敏说明或示例计算本地向量。

仓库级 ci:sync 使用 POST /ci/repositories/{rid}/snapshots。每根每分支独立全量重建，按 run_number 与 attempt 排序，所有批次到齐才原子发布。PR 单独分区。测试按路径与限定名跨版本关联，删除后重建或疑似移动需复核。Cookie 在 /repositories/{rid} 下提供 GET /knowledge、/symbols/{sid}、/tests、/syncs 和 POST /knowledge/notes。支持 root、commit_sha 和 pr_number 过滤，保留历史和固定 SHA 链接，人工说明不更改静态事实。

符号的可选 cleanup_check 由受信 CI 提供，包含提交、符号内容摘要、隔离检查结果、工作流运行号和证据文件摘要。仅接受与本次 SHA 和符号摘要匹配的证明，独立于静态推断和收集实例。

### 7.3 V4-3 Allure 与多任务构建报告

迁移 0005 在 repositories 增加 build_jobs。新增 build_groups，按项目、绑定、external_run_id 和 attempt 唯一，固定仓库名、分支、完整 SHA、PR、预期 Job 配置和结束信号。ci_builds 可选关联 group_id、job_key 和 job_meta，组内按 Job 名、矩阵和分片唯一。每个 Job 沿用一条 test_runs，汇总直接读取 Job 计数，不复制结果。回滚保留原运行与报告。DSL 不变。

- Cookie 使用 GET/PUT /repositories/{rid}/build-config 配置当前项目仓库的预期 Job，每项指定 root、job、matrix、shard 和唯一 format（allure 或 playwright-json）。GET /projects/{pid}/build-groups 支持按仓库、分支和提交过滤，GET /build-groups/{id} 查看 Job、执行和原报告链接、汇总、缺失项与门禁原因。结果详情沿用外部元数据，按同仓同根同提交的唯一匹配引用 Git 测试。附件仍需项目会话，公开摘要不暴露私有链接。
- 项目 ci:report 使用 POST /ci/build-groups 幂等登记运行，包括零上报场景。POST /ci/builds 保持 V3 multipart 兼容，分组时 meta 增加 group_id、job、matrix、shard、format、exit_code 和可选链接。只收配置的主来源，同键异内容返回 409。Allure 由 CI 从专用目录转换为脱敏 JSON，按用例实例合并重试，记录步骤、前后置和失败阶段。原报告由项目保留。
- POST /ci/build-groups/{id}/finalize 接收中断和运行器失败信号。未结束为 collecting，缺报、无有效执行、清理异常、进程非零等均阻塞。结束后只允许相同内容重放，每组只投递一次最终通知。

### 7.4 V4-4 增量测试设计

迁移 0006 新增 scenarios（仓库、默认分支知识快照、需求输入）和 scenario_versions（场景内唯一递增版本、操作者、动作、状态、设计及证据快照）。项目由绑定确定，根、框架和目标 SHA 由快照确定。仅追加版本，编辑清除审批，知识过期或引用和清理依据不足禁止确认。保留历史，不写 DSL，不生成脚本。

正式项目 Cookie 使用 POST /repositories/{rid}/scenarios 提交根、框架、SHA、需求或接口或变更，可附结构化设计。approved_refs 可显式授权本次模型使用已检索的脱敏纯文本摘要（note:id 或 chunk:id），默认不外发资料原文。GET /scenarios/{id} 返回当前设计、覆盖证据、缺口、过期标记与版本历史。POST /scenarios/{id}/review 按版本编辑、驳回、标记重复或确认。模型不可用时保留检索结果和人工草稿。

### 7.5 V4-5 生成任务协议与隔离验证

迁移 0007 增加 generations（每个确认版本唯一）与 generation_attempts（按任务及尝试序号唯一，保存短租约摘要、阶段、验证与回收证据）。沿场景版本关联项目、仓库、快照、SHA、目录、依赖与审批依据。api_tokens 增加仓库专属独立权限 ci:generate，回滚删除该权限令牌和新增表。DSL 不变。AGENTS.md §4 仅授权受信 CI Runner 通过白名单 AST 模板转换已审核结构化意图，平台不接收源码。POST /scenarios/{id}/review 的 confirm 可附 native，明确 Fixture、客户端类、方法、关键字字面量、HTTP 状态码、可选断言助手及相关回归测试 SID。确认时冻结符号内容摘要，编辑清空授权，缺失意图的既有确认保持只读。回报增加不含源码及实参的差异摘要。

正式项目 Cookie 使用 POST /scenarios/{id}/generations 按确认版本创建或重放，GET /generations/{id} 查看尝试历史，POST /generations/{id}/retry 按原尝试序号重试可恢复失败。GET /scenarios/{id}/generations 提供可用性、原因与当前任务。仓库 Bearer 使用 POST /ci/repositories/{rid}/generations/claim 和 POST /ci/repositories/{rid}/generations/{id}/renew、/report。核对仓库、工作流、分支、SHA、审批与快照，过期租约拒绝新结果。收集、检查、三次无重试验证、相关回归、反例与独立清理证据共同决定验证状态，失败保留历史。

### 7.6 V4-6 Playwright 原生测试

复用 0007 的审批和尝试 JSON，无迁移，不改 DSL。POST /scenarios/{id}/review 的 native 另接受 PlaywrightIntent，指定自定义 test、Fixture、页面、可选组件字段和组件、公开动作、字面量参数、预期值和相关回归 SID。写操作须声明数据 Fixture 与跟踪方法。仍由受信 CI 核对固定提交和类型，单独新增一份测试。

沿用 claim、renew、report 和 GET /generations/{id}。UI 差异摘要绑定审批意图，project_exit_code 为类型检查结果。按阶段记录 Playwright JSON 摘要、失败步骤和私有截图摘要，原件由受信工作流私有保管，通过已有 report_url 访问。要求精确收集、三次独立运行、完整相关回归、反例命中指定断言和清理无残留。写操作额外核对服务端记录。

### 7.7 V4-7 Draft PR 与回归入库
迁移 0008 在 generations 增加可空 publication JSONB，冻结项目、仓库、审批版本、验证尝试、基线、候选及制品摘要，按任务唯一保存分支、PR 事件、合并 SHA 与回归历史。新增独立仓库 Token ci:publish，回滚删除此类令牌和发布字段。DSL 不变。
正式项目 Cookie 使用 POST /generations/{id}/publish 幂等申请。GET /generations/{id} 返回发布条件与关联记录，GET /repositories/{rid}/symbols/{sid} 反查 Git 测试对应记录。受信默认分支工作流通过 POST /ci/repositories/{rid}/generations/{id}/publication/claim 和 /publication/events 领取并回传 GitHub 核查结果。仅发布已验证的单文件制品，人工合并，按工作流序号拒绝乱序和冲突。合并后同步默认分支，核对提交祖先关系、同根快照、常规回归构建组及实际结果，跳过和试跑不计入库，保留失败和移除历史。

### 7.8 V4-8 Git 变更回归与共享动作修复

迁移 0009 增加 git_snapshots.changes（可空，受信同步携带基线 SHA 及变更路径）和 git_regressions（仓库、目标快照、选集、运行租约、构建组及结论）。平台 DSL 不变。正式项目 GET /repositories/{rid}/impact 按 root、commit_sha、baseline 查看依赖与业务备注引用、补测建议及全量原因。POST /repositories/{rid}/regressions 按相同范围追加 Git test_id，GET 同路径及 /{id} 查询。仓库 ci:sync 通过 POST /ci/repositories/{rid}/regressions/{id}/claim 和 /report 领取及关联同次默认分支构建组。缺少可信图或差异时按根全量。

V3 repair-context 增加绑定根、动作和调用方信息，attempts 的受限操作扩展到已声明辅助目录中的 TypeScript 动作。沿用修复记录 JSON 保存符号、验证覆盖、清理和发布证据。分组修复通过仓库 ci:publish 的 POST /ci/repositories/{rid}/repairs/{id}/publication/claim 和 /events 发布单文件 Draft PR，关联人工合并和常规回归，不改变原构建。

## 附录 A · 仓库结构

```text
aitp/
├── docker-compose.dev.yml / docker-compose.prod.yml / Makefile / .env.example
├── docs/  PLAN.md · contract/{openapi.json, dsl.schema.json, sse-events.md} · demo-script.md
├── backend/
│   ├── app/
│   │   ├── core/        # config, db, security, ratelimit, errors
│   │   ├── models/  schemas/  api/v1/
│   │   ├── services/    # llm_gateway, rag, casegen, datagen, contract_diff, selection, analysis, heal, report
│   │   ├── engine/      # dsl, variables, assertions, runner_api, runner_ui, browser_pool, dom_pruner
│   │   └── templates/report.md.j2
│   ├── worker/  alembic/  seeds/  tests/
├── target/              # app.py, faults.py, templates/checkout.html
├── frontend/            # 页面：Home(演示剧本) / Target / Knowledge / Cases / Regression / Runs / Report(+ /r/:token)
├── eval/                # fault_matrix.yaml, run_eval.py, casegen_schema.py, ui_burst.py
└── deploy/              # nginx.conf, k6/, deploy.sh, backup.sh
```

**`.env.example` 中与 AI 相关的配置项**

```bash
LLM_BASE_URL=https://api.deepseek.com      # strict 模式如需 beta 端点，按官方文档调整
LLM_MODEL=deepseek-chat
LLM_API_KEY=
LLM_STRICT_TOOLS=true
EMBED_BASE_URL=https://api.siliconflow.cn/v1
EMBED_MODEL=BAAI/bge-m3
EMBED_DIM=1024
EMBED_API_KEY=
LLM_DAILY_TOKEN_BUDGET=2000000
GUEST_AI_DAILY_LIMIT=20
UI_CONCURRENCY=2
```

## 附录 B · 任务卡模板

```markdown
### 任务：D11-Codex RunReport 聚合 + Markdown 导出
- 必读：docs/PLAN.md §3.2 §3.4（RunReport、Markdown 模板）
- 范围：backend/app/services/report.py、api/v1/reports.py、templates/report.md.j2、tests/test_report.py
- 禁止：修改 models/、alembic/、docs/contract/ 以外的契约
- 要点：只读聚合，不写库；一次查询 + 内存组装（避免 N+1 查询）；指标口径严格按 §3.4；公开路由不返回写操作入口
- 验收：pytest tests/test_report.py -q；对种子历史运行生成的 report.md 与 tests/golden/report.md 一致
```

### 7.9 正式项目仅使用 Git 原生测试

正式项目的测试源码唯一来源为绑定仓库的默认分支。只通过 Git 快照、regressions 任务和受信 CI 构建组执行与回报。API 和 Worker 均不执行仓库代码。游客与种子模板继续使用受限 DSL。
正式项目拒绝 from_template=true、平台用例、数据集、选集、靶场操作、DSL 自愈和 POST /projects/{pid}/runs（403）。停用原 DSL 套件及其定时任务和 CI 触发器。保留运行历史、报告、知识库及原生 CI。迁移 0010 删除非模板正式项目的 DSL 用例及其版本、数据集、套件与选集，先保留历史结果标题，遇到未完成运行停止迁移。迁移前需备份。

本机受信 Runner 使用绑定仓库的 ci:sync 调用 GET /ci/repositories/{rid}/regressions/pending?commit_sha=...，只返回指定 SHA 待领取任务 ID。claim/report 增加 local 事件，构建号使用本机生成的独立运行号。仅在操作者明确准备并信任的本机 checkout 跑固定测试命令，不接收平台下发的 shell 命令。

### 7.10 AWS 公网 DevFlow Test 试跑

首页公开 GET /api/v1/devflow 与 POST /api/v1/devflow（固定任务，无脚本、分支或命令输入）。AWS 通过 Redis 单任务队列和专用部署密钥向 codex/aitp-cloud 生成同树空提交，拒绝未获部署者核对的树变更。仅 GitHub Actions 运行受审查的仓库测试，独立上报作业通过 POST /api/v1/devflow/report 提交精简明细。验证 GitHub OIDC 签名、仓库、工作流、分支、事件与等待中的 SHA，禁止回传日志及密钥。展示最近运行，运行时并发点击合并，设置冷却和超时。公网演示与私有项目数据隔离，不依赖本地 Runner。

### 7.11 DevFlow Test 正式项目

正式账号绑定 main 的 Git 快照。POST /repositories/{rid}/regressions 可选 exact=true，此时 extra 必须为同一已发布快照内非空的已收集测试 ID，只执行这些定义的所有参数实例。默认仍按变更影响扩大范围。领取后按同一仓库、提交和 Actions 运行号冻结该测试根的构建任务。完整构建仍需全部预期任务。独立云端 CI 同步、执行并回报，使用原有构建组、分析和受限共享动作修复协议，不自动合并。公开试跑不变。
