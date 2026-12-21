# DevFlow Test 云端试跑

公网入口是 [AITP 首页](https://1kura.xyz/aitp) 的「运行 DevFlow Test」。访客可以退出登录后运行。GET /api/v1/devflow 返回上一次共享运行，POST 同路径需要 X-AITP-Action 请求头为 devflow。任务执行中重复点击共用同一编号，两次启动间隔至少 180 秒，超过 30 分钟没有报告可再次启动。Redis AOF 保存最新状态，重新运行时会替换首页明细。历史记录保留在 [GitHub Actions](https://github.com/1KURA-hub/devflow-test/actions/workflows/quality.yml)。

## 执行路径

- 公网 AITP 仅写入固定队列。AWS 的 aitp-devflow.service 每 10 秒检查队列，仅对 codex/aitp-cloud 分支创建同树空提交。无需开发者的电脑在线。
- 当前只运行经过审查的独立分支。main 后续变更不会自动进入试跑。更新分支并审查后，管理员需要在 AWS 的 /opt/aitp/devflow 重新确认 approved-tree。分支代码变化时服务拒绝触发，禁止自动批准远端最新树。
- GitHub Actions 的 API 与 UI 作业分别在临时服务中执行。API 先准备热门流与点赞通知记录，在独立 Redis 短暂中断后检测恢复。报告作业不检出仓库，只汇总测试名称、状态、耗时和作业结论，通过 GitHub OIDC 令牌提交至 https://1kura.xyz/api/v1/devflow/report。验证仓库 ID、分支、工作流、事件、签名与本次提交 SHA。浏览器不持有 GitHub 权限。
- 首页的共享演示和登录后的私有仓库回归分开。私有项目不会使用该部署密钥。开发机的 eval/devflow 不参与公网运行。

## AWS 维护

生产 Compose 项目为 aitp-prod，调度程序依赖 aitp-prod-redis-1、Git、OpenSSH、Python 3 和 Docker。/opt/aitp/devflow 仅 root 可读，包含 bare 仓库 repo.git、独立部署私钥 key、已校验的 known_hosts 和获准树哈希 approved-tree。部署密钥只绑定 1KURA-hub/devflow-test，具有仓库写权限。程序限制推送目的分支，GitHub 密钥本身不提供分支隔离。轮换时先停服务，撤销旧公钥，再生成和添加新公钥。不要把私钥复制到代码、镜像或 CI 日志。

排查时先核对 GitHub Actions 对应的提交，再在 AWS 查看服务心跳与日志。

```bash
sudo systemctl status aitp-devflow
sudo journalctl -u aitp-devflow --since "30 minutes ago"
sudo docker exec aitp-prod-redis-1 redis-cli TTL devflow:online
curl -fsS https://1kura.xyz/api/v1/system/health
```

更新调度服务的命令在发布目录执行。

```bash
sudo install -m 700 deploy/devflow-dispatch.py /opt/aitp/devflow/
sudo install -m 644 deploy/aitp-devflow.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable aitp-devflow
sudo systemctl restart aitp-devflow
```

停用公网启动功能可执行 `sudo systemctl disable --now aitp-devflow`，90 秒后心跳失效。正在运行的 GitHub 作业仍可完成回传。需要撤销写权限时，在仓库 Deploy keys 中删除 AITP-AWS-DevFlow。

## 正式项目

专用正式账号登录后打开 [Git 用例](https://1kura.xyz/cases)。勾选后选择「执行所选」，每个测试根生成一个任务，包含所选定义的所有参数实例。「任务进度」可刷新领取状态及查看构建组，[历史报告](https://1kura.xyz/build-groups) 保留各次结果。原有「变更回归」仍使用影响分析并允许保守扩大范围。失败报告先按规则聚类，登录用户点击「重新分析」使用现有模型与知识库。

- 仓库绑定 1KURA-hub/devflow-test 的 main 和 .github/workflows/aitp.yml。工作流源文件为 deploy/aitp.yml。main 推送或无 task 的手动运行使用 pytest 和 Playwright 真实收集并发布两个 Git 快照。首次收集完成后配置 api 对应 tests/api 的 allure，ui 对应 tests/e2e 的 playwright-json。
- GitHub 环境 aitp-native 限制为 main，变量 AITP_REPOSITORY_ID 指向绑定 ID。环境密钥 AITP_SYNC 为仅限该绑定的 ci:sync，AITP_REPORT 为该项目的 ci:report 和 ci:repair，AITP_LLM_API_KEY 用于 L1 建议。更新 CI 包时，在仓库根目录执行 bash deploy/devflow-kit.sh，将受信工具包压缩分片写入 KIT_A 和 KIT_B，更新时避免并发调度。撤销令牌可在项目设置中操作。保护 main 的写权限和工作流改动。
- AWS 的 aitp-devflow-native.service 只查询配置绑定下等待中的正式任务，每 15 秒轮询。/opt/aitp/devflow/native-repository 指定绑定 ID，native-tree 保存审查过的 codex/aitp-dispatch 树哈希。服务复用部署密钥，提交消息仅带数字任务 ID。专用分支只调用 main 上的 workflow_dispatch。运行器按 GitHub 真实身份元数据及目标 SHA 领取，服务端拒绝跨版本任务。调度有 5 分钟去重窗口，已领取的任务不会再次分派。若旧快照被替代，必须在新版本重新选择。
- 两个探针 test_probe_hot_feed 和 test_notify_exactly_once 以及 API 全量回归需要点赞通知数据。运行前在本次作业的临时服务中执行通知探针作为准备步骤，包括 Redis 中断与恢复，准备步骤不计入所选用例报告。
- UI 使用原生 Playwright 证据和两次重试。三次定位器失败且符合网络、页面、调用方覆盖和作用域检查时才允许提出修复。仅在临时副本执行受限 AST 修改，目标三次禁重试通过并覆盖受影响文件后核对清理证明。原始失败保留，不推送修复。仓库变量 AITP_LOGIN_DRILL_TASK 仅用于指定一次三条 auth.spec.ts 用例的演练任务，日常保持未设置。
- 查看服务可执行 sudo journalctl -u aitp-devflow-native。停用时执行 sudo systemctl disable --now aitp-devflow-native。停用不会影响独立的首页公开试跑。
