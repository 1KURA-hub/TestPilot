# DevFlow 云端回归评测

评测日期为 2026-12-21。AWS 正式项目调度 GitHub Actions，使用 [DevFlow Test](https://github.com/1KURA-hub/devflow-test) 的 main 分支、真实 Go 服务、临时 MySQL 和 Redis。评测没有使用游客靶场、DSL 样本或本地跑分。生产站点负责调度和接收报告，故障只出现在 CI 临时环境。

## 基准与对照

[主线 Quality Checks](https://github.com/1KURA-hub/devflow-test/actions/runs/50771174601) 的 pytest 阶段 46 条通过，Playwright 阶段 13 条通过。Redis 故障前和故障中的两次数据准备单独运行，不计入 59 条。API 包含 39 个测试定义，参数化后共 46 个实例。API 的依赖图含动态引用，且登录页改动未映射到 API，因此执行保守全量。

两次改动均位于登录页 Page Object。变更回归没有手选或追加用例，Git Diff 经反向依赖分别命中未登录跳转、成功登录后刷新、错误密码提示。每个提交另选与上报差异不匹配的历史基线，触发 missing_diff，执行同一 SHA 的全量 UI 回归。脚本按实例 ID 核对选集是否为全量的子集。压缩率按 1 − 选中实例数 / 全量实例数计算。

| Git 变更 | 自动选集 | 同版本全量 | 执行数量减少 |
|---|---:|---:|---:|
| [密码遮蔽断言](https://github.com/1KURA-hub/devflow-test/compare/fe861bb...6c35be0) | [3/3](https://github.com/1KURA-hub/devflow-test/actions/runs/50769889924) | [13/13](https://github.com/1KURA-hub/devflow-test/actions/runs/50770049995) | 76.9% |
| [必填字段断言](https://github.com/1KURA-hub/devflow-test/compare/946f6c3...49baf0a) | [3/3](https://github.com/1KURA-hub/devflow-test/actions/runs/50771570759) | [13/13](https://github.com/1KURA-hub/devflow-test/actions/runs/50771634364) | 76.9% |

两次修改属于同一页面，不能推算整个仓库的平均收益。正常样本没有暴露产品缺陷，无法估算缺陷召回率。用例耗时之和不等于流水线耗时。

## 受控自愈

CI 在临时副本上把登录按钮的无障碍名称从「登录」改为「登录账号」。3 条认证用例中，2 条调用共享登录动作的用例各失败 3 次，另 1 条跳转用例正常通过。原始失败保持红色。修复只替换共享动作中的定位器，保留断言。候选在无凭据步骤中运行，目标用例禁重试独立验证 3 次，再跑完整认证文件的 3 条用例，最后核对候选摘要、服务停止记录和覆盖范围。没有自动提交或合并补丁。

- [L1 完整快照演练](https://github.com/1KURA-hub/devflow-test/actions/runs/50769940539) 由模型根据失败现场提出定位器修复，记录 #2 通过验证。
- [首次 L2 演练](https://github.com/1KURA-hub/devflow-test/actions/runs/50770000413) 在原始报告上传后截短模型可见的页面快照，模拟证据不足。L1 没有可用候选，MCP 导航失败，记录 #3–6 均未通过。随后将 MCP 使用的 Chromium 与项目测试浏览器分开安装，并明确指定浏览器类型。
- [L2 重跑](https://github.com/1KURA-hub/devflow-test/actions/runs/50771461754) 中 L1 的两次尝试均因校验失败而放弃。记录 #9 关联 L1 记录 #7，通过 browser_navigate 和 browser_snapshot 读取只读登录预览，得到可用定位器。目标禁重试 3/3，认证文件 3/3，清理核验通过。L2 仅对指定登录演练开启。

两条已验证补丁来自同一种受控漂移。首次 L2 演练失败，因此不报告总体成功率，也不把同一个共享动作的多个调用方当成多个独立修复。第二组 GitHub Actions 端到端耗时为选集 110 秒、全量 134 秒，包含依赖安装与服务启动，仅作单次观测。

## 数据完整性

[首轮 API 全量](https://github.com/1KURA-hub/devflow-test/actions/runs/50770108349) 的 46 条测试均通过，长函数名脱敏使 22 条结果无法关联 Git，AITP 标记为 incomplete。修复后，对需要脱敏的完整标识计算摘要，在服务端与快照中的定义匹配，保留原有脱敏策略。原记录未改写。[修复后的 API 全量](https://github.com/1KURA-hub/devflow-test/actions/runs/50771526782) 46/46 通过，Git 关联 46/46。

[早期主线检查](https://github.com/1KURA-hub/devflow-test/actions/runs/50769360052) 的热门流和通知探针缺少准备数据与故障窗口。补齐前置步骤后通过。执行管理脚本时生产 API 容器触发内存上限并自动重启一次，后续改在独立限额容器中创建任务。

使用同目录的 cloud_metrics.sql 导出脱敏数据，运行 `python3 eval/devflow/check_cloud.py eval/devflow/cloud-results.json` 复核。

## 简历三点

- 将 AITP 部署至 AWS，接入 DevFlow 的 GitHub Actions，贯通测试收集、云端执行与报告回传。通过标识摘要解决长用例名脱敏后的关联问题，API 结果关联从 24/46 提升至 46/46，另有 13 条 UI 用例全量通过。
- 基于 Git Diff 和 Page Object 反向依赖自动选择回归用例，缺少可信差异时回退全量。两次登录页测试对象变更均从 13 条 UI 用例选出 3 条，执行量减少 76.9%，同版本全量对照均通过。
- 实现 L1 模型诊断与 L2 Playwright MCP 只读探索，通过 AST 限制定位器修改。在 DevFlow 登录按钮改名演练中，两层各验证 1 个补丁，均通过目标用例连续 3 次禁重试复跑和 3 条认证用例回归。
