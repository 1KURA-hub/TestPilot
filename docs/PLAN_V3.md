# AITP V3｜让已有的 Playwright 测试接入平台并自动修复

**目标**：开发改了结算页，CI 测试失败。平台指出失败原因，AI 在 CI 中修复过时的测试，连续验证三次后提交 PR，由人审核。遇到真实业务缺陷，测试保持失败。

## 1. 只做四件事

| 功能 | 用户能做什么 | 完成标志 |
|---|---|---|
| P0 · CI 集成 | 上传已有 Playwright 测试结果，或从 CI 触发平台上的测试套件 | 能看到报告、收到通知，流水线退出码正确 |
| P0 · AI 自动修复 | 查看失败原因、修复前后差异、验证结果和 PR | L1 能修简单问题，L2 能处理需要浏览器探索的问题，真实 Bug 不修 |
| P1 · Flaky 治理 | 找出偶发失败的测试，隔离后继续观察 | 隔离用例照跑，失败单列，可恢复 |
| P1 · 项目管理 | 切换项目、配置环境、管理套件、安排夜间执行 | 同一套件能手动、定时或由 CI 触发 |

第一版接入 GitHub Actions + Playwright TypeScript / JSON。通知用 GitHub 运行摘要、原 PR 评论和一个通用 Webhook。复用现有运行列表和报告，项目配置集中放在一个设置入口，修复证据放在失败详情，Flaky 用筛选和隔离操作呈现。

暂不做 JUnit、其他 CI 平台专用适配、多种 IM 卡片、独立趋势页、组织权限、注册和 Jira。保留 V2 游客演示，不新增 CI 样板历史或独立演示仓库。

## 2. 用户怎么用

**已有测试工程**：在项目中创建 Token，给 GitHub Actions 配置平台地址和 Token。执行 Playwright 时开启两次重试、JSON 报告和失败附件。即使测试失败，也运行上报步骤。

```bash
aitp-ci report --report aitp-report.json --results-dir test-results --meta-from-github
```

**需要修复时**：上报步骤输出 build_id。只有平台标为可修的失败才启动修复任务。修复成功也保留原构建失败状态，合并后的新构建重新判定。

```bash
aitp-ci repair --build-id "$BUILD_ID" --max-layer L2
```

**使用平台用例**：在项目中选择环境，把已有 DSL 用例组成 smoke 套件，可设夜间定时，也能在流水线里运行。

```bash
aitp-ci run --suite smoke --environment staging --wait --timeout 900
```

## 3. 六张卡怎么做

按顺序交付。D15–D20 是任务编号对应的建议顺序，D21 只做联调和验收。每张卡都有独立可验证的结果。

| 顺序 | 交付 | 验收时看什么 |
|---|---|---|
| [V3-1](prompts/V3-1-codex.md) | 项目、环境、Token 和数据迁移 | 两个项目互相隔离，V2 仍可运行 |
| [V3-2](prompts/V3-2-codex.md) | 接收 CI 结果、报告、失败分类、Webhook | 同一份报告重复上传只产生一次运行 |
| [V3-3](prompts/V3-3-codex.md) | GitHub Actions 接入、套件执行与定时 | 两种 CI 用法都能跑通 |
| [V3-4](prompts/V3-4-codex.md) | L1 修复、三次验证、创建 PR | 按钮换 ID 后能提交修复，真实 Bug 保持失败 |
| [V3-5](prompts/V3-5-codex.md) | L2 浏览器探索、分层修复评测 | L1 失败后 L2 能找到正确元素，有真实证据 |
| [V3-6](prompts/V3-6-codex.md) | Flaky 隔离与恢复、四项功能联验 | 偶发失败不误修，隔离不掩盖其他失败 |

**边界**：遵守 [AGENTS.md](../AGENTS.md) 和 [PLAN.md §6](PLAN.md)。Codex 只在允许目录实施，CLI 放在 backend/ci-kit/，示例工作流放在其 examples/github-demo/ 内。前端由 AGY 按每卡导出的 OpenAPI 接入，执行 pnpm gen:api，沿用双主题。本文是增量设计，实施涉及表、API 或 DSL 的变更前先说明并同步 PLAN.md。修复操作由 V3-4 导出 docs/contract/repair_ops.schema.json，平台用例继续使用原 DSL。以下接口是拟交付目标，实际联调以 [OpenAPI](contract/openapi.json) 为准，按卡导出，不提前冻结未实现路由。

## 4. 怎样判断能不能修

| 证据 | 处理 |
|---|---|
| 首次失败，原用例重试后通过 | 标记本次 flaky，保留证据，不修 |
| 接口 500、业务值不符、边界条件错误 | 产品 Bug，报告失败，不修 |
| 连接失败、导航超时、502/503/504、相关接口慢 | 环境问题，不修 |
| 两次重试仍失败，有明确定位或等待错误，网络正常且能确认目标仍存在 | 脚本过时，允许尝试修复 |
| 重试不足、证据缺失或冲突、原因不明 | 保留失败，交人工处理 |

隔离是独立标记，保留真实分类，已隔离用例不修。单凭 TimeoutError 或 waiting for locator 不足以判定脚本过时。平台负责规则分诊、报告和记录，**只有 CI Runner 才能应用和执行修复**。

1. **L1 看现场**。根据错误、失败行附近源码、精简 ARIA / DOM 和可用的应用变更，建议替换定位器或增加有上限的条件等待。
2. **L2 看页面**。L1 无有效方案或验证失败时，恢复原始文件，再用 Playwright MCP 在预览环境确认目标。与 L1 共用修复范围。
3. **统一验证**。仅改失败测试的目标定位器或等待。禁止改断言、业务流程、测试数据、重试次数或跳过用例。精确匹配目标，关闭重试后连续通过 3 次，所在文件回归通过，再开一个 PR。永不自动合并。

两个层级在 CI 内通过可复用的 llm_gateway 逻辑调用模型，使用 strict Tool Calling、转换、Pydantic 校验、json_object 兜底和一次修复重试。模型仅返回受限操作，不能输出脚本文本。平台保留层级、证据摘要、脱敏 Diff、验证、用量和 PR 链接。私有源码、凭据和原始页面内容不进入公共报告或通知。

## 5. 实施时查阅

### 数据与接口

沿用 PLAN.md §6 的 0002_v3_ci.py，15 张表扩展至 23 张。新表均有 id、created_at 和项目归属，项目删除时级联清理。V3-1 建表，各卡只实现当期行为。

| 表 | 必要数据和约束 |
|---|---|
| environments | 项目内名称唯一，base_url、allowed_hosts、variables、is_default，最多一个默认环境 |
| api_tokens | 名称、前缀、唯一 token_hash、scopes、过期、吊销和最后使用时间 |
| test_suites | 项目内名称唯一，case_ids、environment_id、schedule_cron、schedule_tz、enabled、next_run_at |
| ci_builds | repo、branch、commit_sha、pr_number、external_run_id、attempt、idempotency_key、摘要、原始门禁，项目内幂等键唯一 |
| repair_attempts | build_id、result_id、layer、parent_id、status、ops、脱敏 diff、evidence、verify、usage、pr_url，每条结果每层一次 |
| test_flakiness | 项目内按测试身份唯一，样本数、翻转率、重试通过率、分数、隔离状态、来源、连续通过数 |
| notification_channels | 每项目一个 Webhook，地址和签名密钥加密，支持启停 |
| notification_deliveries | 渠道、事件唯一键、脱敏载荷、状态、次数、下次投递时间和错误 |

- test_runs 增加 ci / schedule 两种 trigger、可空 environment_id、suite_id、唯一可空 ci_build_id 和定时触发时间。套件与计划时间联合去重，历史运行保留非敏感环境快照。
- run_results 增加 test_key、retry_count、quarantined、triage、external_meta。仅外部结果允许 case_id 和 case_version 同时为空。平台结果回填 case:<id>，统计区分环境及数据行。外部身份由仓库、环境、Playwright project、相对文件和完整标题路径规范化后计算，commit 单独保存。
- 运行统计增加 flaky 和 quarantined_failed。CI 结果不伪造平台用例、类型、分类或版本。原始测试结果和门禁分开保存。

所有路径以 /api/v1 为前缀。Cookie 只访问本人项目，Bearer 只访问授权的 CI 接口。项目从 Token 推导，不信任上报的项目 ID。

| 卡 | Cookie 接口 | Bearer 接口 |
|---|---|---|
| 1 | 登录 / 登出、me、项目列表与创建、项目切换、环境管理、Token 创建 / 列表 / 吊销、运行选环境 | 只实现鉴权依赖，scope 为 ci:report、ci:run、ci:repair |
| 2 | 复用运行列表、详情、报告和 Markdown，配置项目 Webhook | POST /ci/builds，ci:report |
| 3 | 项目套件增删改查、POST /suites/{id}/run | POST /ci/runs、GET /ci/runs/{id}，ci:run |
| 4–5 | 运行详情展示修复证据，附件按项目鉴权 | GET /ci/builds/{id}/repair-context、POST /ci/repair/attempts、PATCH /ci/repair/attempts/{id}、上传验证证据，ci:repair |
| 6 | GET /projects/{pid}/flaky、POST /projects/{pid}/flaky/quarantine 和 /release | 复用上报和运行查询返回的 gate |

### 通用验收

每卡先读 AGENTS.md、PLAN.md 和本文，只执行当卡。使用活跃后端 worktree，遵守端口独占。以下命令与卡内专项验收都要真实执行，报告输出与阻塞。API 改动先导出并检查预期差异，纳入版本后再次导出检查漂移。未提交时比较两次导出内容，不为通过检查覆盖已有修改。

```bash
make test
make contract
git diff --stat -- docs/contract/
git diff --check
# 契约纳入版本后
make contract && git diff --exit-code -- docs/contract/
```

从 V3-3 起另跑 `(cd backend/ci-kit && python -m pytest -q)`。真实模型、GitHub、Webhook 测试使用获授权的演示环境。缺凭据时明确未验收项，模拟测试不得代替真实结果。
