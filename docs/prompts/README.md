# AITP 任务卡总表（[V2](#总排期与推荐模型) · [V3](#v3) · [V4](#v4)）

> 不用 Orca 也能零复制粘贴推进：每天只需在 **Codex App** 与 **AGY App** 中打开同一个仓库目录 `/Users/1kura/.gemini/antigravity/scratch/aitp`，按顺序发一句：
> - 给 Codex：`按 docs/prompts/D{n}-codex.md 执行`
> - 给 AGY：`按 docs/prompts/D{n}-agy.md 执行`
>
> 仓库里的 `orca.yaml` / `.worktreeinclude` 不影响普通模式使用，保持原样即可。

## 每日协作循环

1. **先跑 Codex**：等 Codex 跑完该日验收命令并给出输出摘要。
2. **检查并提交**：你在终端确认结果无误后 `git add . && git commit -m "feat(d{n}): ..."`（确保 `docs/contract/openapi.json` 已更新）。
3. **再跑 AGY**：让 AGY 读取最新的 `docs/contract/openapi.json` 并执行 `pnpm gen:api` + 前端实现 + 构建验证。
4. **再次提交**：确认构建/联调通过后 `git add . && git commit -m "feat(d{n}-fe): ..."`。

## 总排期与推荐模型

| 天 | 阶段 | Codex 任务卡 & 推荐模型 | AGY 任务卡 & 推荐模型 | 里程碑 / 关键门禁 |
|---|---|---|---|---|
| **D1** | P1 骨架 | [D1-codex.md](./D1-codex.md) · `6.3 High`（已完成） | [D1-agy.md](./D1-agy.md) · `Orchestrator (Neon)`（已完成） | 15 表迁移、6 容器编排、靶场 5 开关、首版契约 |
| **D2** | P1 骨架 | [D2-codex.md](./D2-codex.md) · `6.3 Medium` | [D2-agy.md](./D2-agy.md) · `Orchestrator (Neon)` | 一键体验、靶场控制台、ARQ + SSE 实时流 |
| **D3** | P1 骨架 | [D3-codex.md](./D3-codex.md) · `6.3 Medium` | [D3-agy.md](./D3-agy.md) · `Orchestrator (Neon)` | **M0**：完整 API Runner + SSRF + 结果抽屉 + 冒烟上云 |
| **D4** | P2 核心闭环 | [D4-codex.md](./D4-codex.md) · **`6.3 High`** | [D4-agy.md](./D4-agy.md) · `Orchestrator (Neon)` | Playwright 防 OOM 浏览器池 + DeepSeek strict 网关 |
| **D5** | P2 核心闭环 | [D5-codex.md](./D5-codex.md) · `6.3 Medium` | [D5-agy.md](./D5-agy.md) · `Orchestrator (Neon)` | RAG 入库检索 + 契约导入 + AI 用例生成（HITL） |
| **D6** | P2 核心闭环 | [D6-codex.md](./D6-codex.md) · `6.3 Medium` | [D6-agy.md](./D6-agy.md) · `Orchestrator (Neon)` | 规则/AI 数据工厂 + 24 条完整种子 + 缓存预热 |
| **D7** | P2 核心闭环 | [D7-milestone-m1.md](./D7-milestone-m1.md)（联调验收与缓冲） | 同左 | **M1**：①②③④ 线上全通，20 并发 UI 0 OOM |
| **D8** | P3 进阶闭环 | [D8-codex.md](./D8-codex.md) · **`6.3 High`** | [D8-agy.md](./D8-agy.md) · `Orchestrator (Neon)` | 契约 Diff + 重命名推断 + 精准回归选集 |
| **D9** | P3 进阶闭环 | [D9-codex.md](./D9-codex.md) · **`6.3 High`** | [D9-agy.md](./D9-agy.md) · **`Gemini 4 Neon (High)`** | DOM 剪枝自愈 + API 漂移自愈 + Diff 一键回写 |
| **D10** | P3 进阶闭环 | [D10-codex.md](./D10-codex.md) · **`6.3 High`** | [D10-agy.md](./D10-agy.md) · **`Gemini 4 Neon (High)`** | 规则+指纹聚类+连锁去重+LLM 根因分析+回写 KB |
| **D11** | P3 进阶闭环 | [D11-codex.md](./D11-codex.md) · `6.3 Medium` | [D11-agy.md](./D11-agy.md) · **`Gemini 4 Neon (High)`** | **M2**：在线报告页 + Markdown 导出 + `/r/:token` + 演示剧本 |
| **D12** | P4 交付上线 | [D12-codex.md](./D12-codex.md) · `6.3 Medium` | [D12-agy.md](./D12-agy.md) · `Orchestrator (Neon)` | `make eval` + 三层限流 + 清理 Cron + `/system/stats` |
| **D13** | P4 交付上线 | [D13-codex.md](./D13-codex.md) · `6.3 Medium`（疑难切 `High`） | [D13-agy.md](./D13-agy.md) · `Orchestrator (Neon)` | 生产 Compose/Nginx/ACR/k6 + E2E 守护 + README |
| **D14** | P4 交付上线 | [D14-release-check.md](./D14-release-check.md)（发布验收与冻结） | 同左 | **冻结**：回填真实评测指标，录 3 分钟演示视频 |

## 进度落后时的砍需求顺序（见 `docs/PLAN.md` §4.4）

1. 公开分享链接（保留登录态报告与 Markdown 导出）
2. 数据生成中的 LLM 约束抽取（只留规则引擎）
3. API 字段漂移自愈（只留 UI 自愈）
4. k6 压测（保留 UI 突发压测）
5. 报告页中的 echarts 图表（改为数字卡片）

**不能砍**：靶场、SSE、UI 自愈、精准选集、根因聚类、报告页主体 + Markdown 导出、演示剧本、`make eval`。

## V3

D14 冻结后，按 D15–D21 联调。

> 事实源：[`docs/PLAN_V3.md`](../PLAN_V3.md)（CI 集成 · 分层 AI 自修复 · Flaky 治理 · 项目管理精简版）。

| 天 | 后端 | 前端 | 联调重点 |
|---|---|---|---|
| D15 | [V3-1 Codex](./V3-1-codex.md) | [V3-1 AGY](./V3-1-agy.md) | 登录、项目切换和环境 |
| D16 | [V3-2 Codex](./V3-2-codex.md) | [V3-2 AGY](./V3-2-agy.md) | CI 运行与通知 |
| D17 | [V3-3 Codex](./V3-3-codex.md) | [V3-3 AGY](./V3-3-agy.md) | 套件与定时 |
| D18 | [V3-4 Codex](./V3-4-codex.md) | [V3-4 AGY](./V3-4-agy.md) | L1 修复证据 |
| D19 | [V3-5 Codex](./V3-5-codex.md) | [V3-5 AGY](./V3-5-agy.md) | L2 探索与用量 |
| D20 | [V3-6 Codex](./V3-6-codex.md) | [V3-6 AGY](./V3-6-agy.md) | Flaky 隔离与全链路验收 |
| D21 | 联调与回归 | 双主题与 E2E | 核对真实运行和评测证据 |

## V4

[总计划与验收口径](../PLAN_V4.md) · 多项目原生测试接入。先做 V4-1 起的只读接入，V4-5 起受 CI 生成边界约束，见总计划 §3。每个阶段按对应任务卡推进，保留 AGY 的界面设计自由。

| 阶段 | 联调目标 | 后端与 CI | 前端与 E2E |
|---|---|---|---|
| V4-1 · P0 | 仓库接入与工程识别 | [Codex](./V4-1-codex.md) | [AGY](./V4-1-agy.md) |
| V4-2 · P0 | 工程知识库与 Git 用例同步 | [Codex](./V4-2-codex.md) | [AGY](./V4-2-agy.md) |
| V4-3 · P0 | Allure 接入与多任务构建报告 | [Codex](./V4-3-codex.md) | [AGY](./V4-3-agy.md) |
| V4-4 · P0 | 基于项目知识的增量测试设计 | [Codex](./V4-4-codex.md) | [AGY](./V4-4-agy.md) |
| V4-5 · P0 | pytest 原生测试与隔离验证 | [Codex](./V4-5-codex.md) | [AGY](./V4-5-agy.md) |
| V4-6 · P0 | Playwright 原生测试与 PO 复用 | [Codex](./V4-6-codex.md) | [AGY](./V4-6-agy.md) |
| V4-7 · P0 | Draft PR 与回归入库 | [Codex](./V4-7-codex.md) | [AGY](./V4-7-agy.md) |
| V4-8 · P1 | PO 自修复与 Git 变更回归 | [Codex](./V4-8-codex.md) | [AGY](./V4-8-agy.md) |

从第一组开始，分别交给 Codex 和 AGY 执行 `docs/prompts/V4-1-codex.md` 与 `docs/prompts/V4-1-agy.md`。后续按编号递进。每次实际联调使用当前阶段已导出的契约。
