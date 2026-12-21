# V3-3｜接入 GitHub Actions，运行测试套件

执行前阅读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[PLAN_V3.md](../PLAN_V3.md)。前置为 V3-2 已验收。遵守总计划 §5 通用验收和目录边界，不改 frontend/，完成本卡后停止。

**目标**：已有 Playwright 工程能上报，平台维护的 smoke 套件可从 CI、项目页或夜间定时执行。

## 交付

1. 在 backend/ci-kit/ 创建可安装的 Python CLI，入口 aitp-ci。AITP_URL 为平台根地址，AITP_TOKEN 从环境变量读取。examples/github-demo/ 提供可复制的工作流、配置、靶场测试和接入说明，eval/ 复用同一组测试。
2. report 按总计划 §2 接收参数。示例开启 retries=2、JSON、失败截图、trace 和错误上下文。采集失败步骤附近的网络状态与耗时，清除请求头、敏感参数和响应内容。只打包结果目录内的失败证据，超限先丢 trace，明确提示缺失。幂等键为 repo:run_id:attempt，网络重试使用原键。
3. 工作流保留 Playwright 原退出码，即使失败也上报。写入 GITHUB_OUTPUT 的 build_id、report_url、repairable_count 和运行摘要。同仓 PR 有权限时更新同一条带标识的评论，包含门禁、分类和报告链接。无权限时只写摘要。fork 不传密钥。跨 job 传递构建 ID、原提交 SHA 和限时私有证据（JSON、失败截图、精简快照和网络摘要），修复任务检出同一 SHA 并下载该构建的附件。本卡不启动修复。
4. GET/POST /projects/{pid}/suites、PATCH/DELETE /suites/{id}、POST /suites/{id}/run。套件仅保存名称、同项目 active 用例 ID、环境和可选定时。运行时复核非空、归属和配额。ARQ 每分钟认领到期任务，默认 Asia/Shanghai，最短间隔 15 分钟。行锁及计划时间唯一约束防重，入队失败可恢复。游客不可配置定时。
5. ci:run 的 POST /ci/runs 接收 suite 和可选 environment 名称，幂等创建一次平台 DSL 运行，返回 202 和 run_id。GET /ci/runs/{id} 返回 status、stats、gate 和 report_url。CLI run --wait 轮询到终态。手动、CI 和定时共用执行逻辑，定时 trigger=schedule。
6. 两种命令统一退出码，门禁通过 0、阻塞 1、配置或等待超时 2。上报不可达时回退到已知的 Playwright 退出码，无法判定时返回非零。通知故障不改变门禁。

## 验收

- 执行 `python -m pip install -e ./backend/ci-kit` 和总计划通用验收。测试附件筛选、幂等重试、无权限、平台不可达、轮询超时、环境越权、空套件、并发调度和入队恢复。
- 本地靶场依次跑基线和 ui_v2，使用总计划 §2 的 report 命令，退出码分别为 0、1。核对报告、网络摘要与分类。
- 创建 smoke 套件，运行总计划的 run 命令，再手动和定时各执行一次。核对用例、环境和退出码，同一计划时间仅一次运行。
- 在获授权的演示 PR 上重跑两次，确认只有一条更新后的结果评论。没有授权时单列未验收项。
