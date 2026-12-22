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

### 正式项目的云端评测

工作流检出两层提交。push 使用 GitHub 事件的 before，手动刷新使用第一父提交。工具包上传完整路径列表，无法取得可信差异或没有已归档基线时保守全量。每次测量先等基线的两个快照均发布，再推送目标提交。使用变更回归创建任务，保持 exact=false 且 extra 为空。对照任务可以选择不匹配的已归档基线，确认 missing_diff 触发全量。用实例数计算选集压缩率，不能用用例耗时之和代表流水线耗时。

登录演练仅限变更回归选中 auth.spec.ts 的三条定义时使用。AITP_LOGIN_DRILL_TASK 指向完整快照演练，AITP_LIMITED_LOGIN_TASK 指向单独的截短快照演练。二者使用相同的临时登录按钮改名。后者在原始报告上报后截断传给模型的无障碍快照，若 L1 没有候选，再通过 Playwright MCP 读取同一临时应用构建的本机只读预览。L2 只对这项演练开启。演练结束删除这两个变量。原运行保持失败，修复是否通过以 repair_attempts 的 verified、目标三次、引用文件实例和清理凭证为准。

在生产数据库以只读查询执行 eval/devflow/cloud_metrics.sql，传入 psql 变量 repo_id、first_task、last_task，使用 -XAt 保存 JSON。按任务号和 Actions 运行号核对，排除未完成的构建。小规模 AWS 部署应单独起限额容器执行管理脚本，避免与线上 API 共用进程内存限额。

### DevFlow 多场景评测与只读展示

GitHub 的手动工作流源文件为 `deploy/aitp-matrix.yml`。AWS 的日常任务和该工作流互相独立。更新工具时先等既有评测结束，再运行 `bash deploy/devflow-matrix-kit.sh`。该脚本只更新 aitp-native 的 MATRIX_A、MATRIX_B，包含评测脚本和受信 CI 模块。打包时从 API 源码中提取实际分诊逻辑，并复制选集算法。更新依赖后使用 `--check` 解包检查。模型密钥只提供给建议步骤。不要把浏览器原始快照、登录信息或报告日志加入公开制品。

每个任务在临时检出中为产品代码创建独立 Git 提交，不推送故障。选集按事先声明的业务文件与 PO 文件关联建立反向依赖，缺少可信映射时保守全量。用例数量和结果均来自 Playwright。两个产品故障分别跑全量和选集，三次名称变更分别跑选集。最后一组名称变更对 L1 隐藏按钮清单。L2 经受限 MCP 读取失败页面可见按钮的脱敏 DOM 副本。复测恢复原始 Fixture，禁止重试，单测三次后执行完整关联文件。每个任务使用独立 MySQL 与 Redis 并检查停止状态。分诊调整只用于本次评测，在多按钮页面按旧动作语义、可见文本和唯一新标签识别候选。

下载同一 SHA 的四份 evidence 制品，每次评测独立保留。命令示例如下，变量来自实际的 GitHub 运行记录。

```sh
gh run download "$RUN" -R 1KURA-hub/devflow-test -D "$OUT"
python3 eval/devflow/score_matrix.py "$OUT" eval/devflow/matrix-results.json
psql -XAt -v ON_ERROR_STOP=1 -v repo_id="$RID" -f eval/devflow/catalog.sql >eval/devflow/catalog.json
python3 eval/devflow/render_gallery.py eval/devflow/catalog.json eval/devflow/devflow-report.html --evidence eval/devflow/matrix-results.json --quality eval/devflow/quality.json --pr "$PR"
```

只读展示只打包静态 HTML。发布前核查与评测相同 SHA 的正式快照和主线检查。未登录访问 /aitp 默认显示演练入口，/aitp?view=demo#overview 可直接查看；已登录账号访问 /aitp 仍打开工作台，/aitp?view=app 保留登录入口。该报告不会创建游客、请求模型或触发任务。原有平台 API 及旧项目历史仍保留。更新静态站时检查登录页、只读页和 /api/v1/system/health。
