# DevFlow Test 云端与本地联调记录

核对时间为 2026-12-20。目标为 [1KURA-hub/devflow-test](https://github.com/1KURA-hub/devflow-test)，GitHub ID 为 1462445787。此次只读查询 GitHub，未在目标仓库运行命令、推送、触发工作流或创建 PR。

## GitHub 上的实测证据

默认分支 main 的 [Quality Checks #49230260691](https://github.com/1KURA-hub/devflow-test/actions/runs/49230260691) 运行于 2026-12-14，提交为 [e518f8a](https://github.com/1KURA-hub/devflow-test/commit/e518f8aa08580804d86779fe0b0d66d612672a1e)。Unit tests and web build、Playwright UI regression 通过。pytest API regression 有 44 条通过，2 条失败。

| 用例 | 失败证据 | 接入前要核对的条件 |
|---|---|---|
| [test_probe_hot_feed](https://github.com/1KURA-hub/devflow-test/blob/e518f8aa08580804d86779fe0b0d66d612672a1e/tests/api/tests/test_probe.py#L52) | 热门流为空 | 隔离测试环境中完成数据准备，确认热门流确有可用记录 |
| [test_notify_exactly_once](https://github.com/1KURA-hub/devflow-test/blob/e518f8aa08580804d86779fe0b0d66d612672a1e/tests/api/tests/test_probe.py#L222) | 缺少 CHAOSLAB_RUN_ID | 同次实验需要真实运行 ID、故障起止时间和跨用户点赞记录，最终检查结束后清理 |

[当前工作流](https://github.com/1KURA-hub/devflow-test/blob/e518f8aa08580804d86779fe0b0d66d612672a1e/.github/workflows/quality.yml) 在 GitHub 托管的 Ubuntu Runner 上构建服务、执行测试并上传制品。未发现 AITP 同步、领取、回报或发布步骤。GitHub 仓库部署记录为空。不能据此推断其他服务器上是否单独部署过 AITP。

## 本地 AITP 联调

对比 [70e0082 至 e518f8a](https://github.com/1KURA-hub/devflow-test/compare/70e008285184910fcffce46dbf3e070b28245120...e518f8aa08580804d86779fe0b0d66d612672a1e) 两份源码。CI Kit 只读取静态元数据。使用临时正式项目和模拟的 CI 运行序号调用本地 API，两次 inspect 与四份快照均完成。未执行该仓库的测试脚本。下列数量为静态用例定义数，参数化后执行数会不同。

| 测试根 | 基线 | 当前 | 变更回归 |
|---|---:|---:|---|
| tests/api | 34 | 39 | 全量 39 |
| tests/e2e | 13 | 13 | 全量 13 |

两根均触发 dynamic_dependency、unmapped_change。浏览器在真实本地前端读取影响分析并提交 API 回归任务，响应 201，状态 waiting。没有云端 Runner 领取。临时账号及其项目已清理。

[只读识别结果](inspections/devflow-test-e518f8a.json) 显示两个根的清理策略均待确认，UI 缺少 Playwright JSON。保留已有 HTML 与 Allure，并为 AITP 增加独立 JSON 输出。当前 UI 配置的 CI 重试为一次，自动修复仍需达到三次一致失败的证据门槛。接入前还需确认可从 GitHub Actions 访问的 AITP 服务地址、仓库绑定和分权凭据。已有 DevFlow 本地历史候选与本次目标提交不同，不能直接用于发布。
