# V4-3 · P0 · Codex｜Allure 接入与多任务构建报告

**用户目标**　一次提交只看一份汇总，能追溯各测试任务的原始结果，原 Allure 报告继续可用。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-2 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [AGY 任务卡](V4-3-agy.md)。只在后端允许目录工作，不改 frontend/ 或外部项目。表或 API 调整先说明并同步 PLAN.md。遵守活跃 worktree 和端口约定。

## 后端与 CI 交付

1. 在 CI 工具新增 aitp-ci report --format allure --results-dir <目录>。解析本次运行独有的原始结果 JSON、容器关联、步骤、参数、重试、Fixture 前后置和失败证据。处理 passed、failed、broken、skipped、unknown，区分用例、环境和清理异常。对参数与附件脱敏限量。保留现有 Playwright JSON 模式。
2. 设计构建组与 Job 关联。项目配置声明预期 Job 和每个 Job 的唯一计数来源。扩展 POST /ci/builds，保持旧客户端兼容。构建组内的 Job、矩阵和分片独立去重，同键异内容 409。POST /ci/build-groups/{id}/finalize 汇总，缺报、中断、全跳过和运行器失败不得显示通过。
3. 在集成样例中保存原退出码，失败仍上报，按优先级保留原门禁。一个 UI Job 同时有 JSON 与 Allure 时只统计配置的主来源。保留原报告链接与私有附件边界，不解析 HTML。重试不能算作多条回归用例。
4. GET /projects/{pid}/build-groups 与 GET /build-groups/{id} 返回各 Job、执行链接、汇总、门禁原因和缺失项。复用 V3 分诊、Flaky 和通知，每组只发一次最终结果。

## 专项验收

- 对真实 pytest Allure 和 Playwright JSON 执行双 Job 上报与重放。证明同一 UI 的 Allure、JSON 不会重复计数，旧目录结果不会混入。
- 测试单 Job、乱序、参数化、分片、并发重放、缺报、teardown 失败、原进程非零和无权限访问附件。演示旧 V3 客户端仍可上报。

## 回归与交接

在仓库根目录真实执行下列命令。涉及迁移先执行 make migrate，并在独立测试库验证升降级。新增专项测试纳入测试集。未提交的契约先对比两次导出的文件摘要，契约纳入版本后执行 make contract && git diff --exit-code -- docs/contract/。

~~~bash
make contract
make test
(cd backend/ci-kit && python -m pytest -q)
git diff --check
~~~

交付接口差异、真实联调记录、验收输出和未验项。真实模型、外部仓库和发布只能在获授权范围内验证，不自动合并。
