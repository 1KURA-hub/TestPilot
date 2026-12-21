# V4-1 接入验证

从仓库根目录执行。先按 [CI Kit 说明](../../backend/ci-kit/README.md) 在独立 Python 3.11+ 环境安装。样板 A 由本机 checkout 提供，只读取两个测试目录和工作流。样板 B 为可单独复制的库存查询工程，使用本地回环 HTTP 服务和浏览器内的折叠卡片，无外部账号或服务依赖。

```bash
aitp-ci inspect --checkout "$DEVFLOW_CHECKOUT" --root tests/api --root tests/e2e
aitp-ci inspect --checkout eval/v4/sample-b --root ledger
aitp-ci inspect --checkout eval/v4/sample-b --config roots.json
```

| 真实输出 | 识别结果 |
|---|---|
| [DevFlow](inspections/devflow.json) | 本地 SHA `807ab2b1de4a09ae58ef6485e75537b7221c6163`。pytest 发现 Allure，Playwright 发现 HTML 和 Allure，缺 JSON，标记 `missing_report` |
| [B 单根](inspections/sample-b-api.json) | 仅扫描 ledger，自动发现 pytest、lib 和结果目录 |
| [B 双根](inspections/sample-b.json) | JSON 明确设置 ledger 的 Fixture 清理策略，自动发现 portal 下的 Playwright、support 和 JSON 路径 |
| [B 改名](inspections/sample-b-renamed.json) | 临时副本将 ledger 改为 stockroom，checks 改为 probes，文件前缀改为 spec_，同步调整 pyproject.toml 与 roots.json 后扫描。未改适配器 |

B 的 `anonymous_client(catalog)` 与 A 的同名 Fixture 依赖不同。UI 从 `@inventory/StockCard` 导入组件。实际测试与静态扫描分开执行，原始结果保存在各自的 results 子目录。

```bash
(cd eval/v4/sample-b/ledger && python -m pip install -r requirements.txt && python -m pytest -q)
(cd eval/v4/sample-b/portal && npm ci && npx playwright install chromium && npx playwright test)
```

本地验收中 B 的 pytest 通过 2 条，Playwright Chromium 通过 1 条。另通过开发环境 Nginx 用临时正式项目和真实 A 扫描输出验证 HTTP 链路。GitHub 仓库 ID 和事件由本地联调提供，未触发远端 Actions。登录 200，绑定 201，签发专用 Token 200，首次同步 200 且状态为 partial，详情与列表 200，重复上报内容与同步时间不变，修改展示名 200，解绑 204，原 Token 迟到上报 401，活动列表为空。临时账号已清理。

## V4-2 同步验收

| 来源 | 符号数 | 静态测试定义 | 实际收集匹配 |
|---|---:|---:|---|
| DevFlow tests/api | 89 | 26 | 只读扫描 |
| DevFlow tests/e2e | 159 | 13 | 只读扫描 |
| 样板 B ledger | 7 | 2 | 2/2 |
| 样板 B portal | 8 | 1 | 1/1 |

本地独立样板在 ledger 执行 python -m pytest --collect-only -q，在 portal 执行 Playwright test --list --reporter=json。对各自清单使用 aitp-ci sync --checkout eval/v4/sample-b --root 对应目录 --collection 对应清单。未执行 DevFlow 项目代码。两个项目的 anonymous_client 分别依赖 server_ready 和 catalog，来源及签名不同。

在上述 DevFlow SHA，tests/api/tests/test_interactions.py 第 9 行的 test_like_increments_count 依赖 tests/api/conftest.py 第 143 行的 published_post。该 Fixture 依赖 registered_user，调用 registered_user.post.create，yield 后调用 registered_user.post.delete。静态分析只能推断删除意图。第 121 行 registered_user 的收尾仅见 user.http.close，不能据此认定业务记录已清理。

通过本地开发 Nginx 与临时正式账号验证。使用真实 DevFlow 静态索引，本地模拟 GitHub 身份和事件。API 根 5 批、UI 根 8 批分别逆序上传，13 次均返回 200。查询清单和依赖返回 200，增加备注 201，查询版本进度 200，解绑后查询 404。已清理临时项目。未在外部 Actions 验证 PR 来源或运行时残留，清理证据协议仅做自动化测试。

## V4-3 双 Job 验收

2026-12-20 使用本地开发 Nginx、正式临时账号和样板 B。API 运行 ledger，UI 在 portal 的临时副本中增加 allure-playwright 3.16.0 与原 JSON 同时输出。GitHub 运行元数据由本地提供。复现流程见 [CI Kit 接入说明](../../backend/ci-kit/README.md#v4-3-一个工作流一份报告)。

| 实测环节 | 结果 |
|---|---|
| 绑定仓库、保存预期清单、登记构建 | 201、200，组 36 |
| 重用已存在的结果目录 | prepare 退出 2，FileExistsError |
| UI 先报 | Chromium 1 passed，重放仍为 build 399、run 2152 |
| API 后报 | pytest 2 passed，重放仍为 build 400、run 2153，首条结果读取到 3 项 Fixture 收尾记录 |
| 同一 UI 另提交真实 Allure | HTTP 409，非主来源未计数 |
| 连续两次 finalize | 两次完整 JSON 等值，组查询 200，total 3、passed 3 |
| 旧版无分组上报 | 同一 Playwright JSON 独立上报 PASS，构建组列表仍只有 1 项 |

验收完成已删除临时账号和项目。独立库验证 0004 → 0005 → 0004 → 0005，旧构建摘要全程一致。并发、参数化、缺报、清理失败、附件权限和通知去重由自动化测试覆盖。未触发远端 GitHub Actions、外部 Webhook 或报告发布。

## V4-4 增量设计与审核

2026-12-20，运行 `docker compose -f docker-compose.dev.yml exec -T api python -m pytest -q tests/test_scenarios.py`。样板使用 V4-2 本地扫描的[发帖](../../backend/tests/fixtures/scenario_devflow.json)和[库存](../../backend/tests/fixtures/scenario_ledger.json)用例及其完整依赖子图。测试提供本地仓库身份、工作流序号、占位 SHA 与人工覆盖说明。URL 校验到 SHA、文件和行号，未访问远端源码。两个样板均未提供运行清理证明。

| 输入样本 | 人工覆盖说明 | 已有覆盖 | 将输入改为空值 |
|---|---|---|---|
| test_create_post_without_auth_unauthorized | 操作=发帖；条件=未登录；输入=普通标题；预期=401 | 等价，test_post.py 第 22 行 | 部分覆盖 |
| test_available_units | 操作=库存查询；条件=匿名；输入=brass；预期=200 | 等价，check_inventory.py 第 1 行 | 部分覆盖 |

- 以上 4 个有标注的比较中，等价命中 2/2，新边界误判为等价 0/2。两个原用例引用均指向本次快照的实际测试。两个样板各自将测试 ID 误作封装、引用不存在的知识块、追加矛盾状态码，分别 2/2 检出。缺清理证明时 2/2 拒绝确认。发布新快照后 2/2 标为过期。仅反映这一小组检索及校验样本。
- 本地 Nginx 联调使用临时正式账号、两个项目和手工设计。两个样板均创建 201、读取 200、确认受阻 409、编辑 200、重新同步后 stale=true。会话退出时清理临时账号和项目。没有执行外部仓库或触发 Actions。
- Playwright 用模拟页面对象和断言助手验证依赖展开、项目规则引用和审批过期。模型网关用本地替身验证 strict、JSON 回退、一次修复、同项目缓存命中和不同项目隔离。未调用真实模型，不报告生成质量。

### 联调字段

按 [OpenAPI](../../docs/contract/openapi.json) 使用当前正式项目的 Cookie。先从默认分支已发布快照选择 root、framework、commit_sha 和用例文件 target_path。向 `POST /repositories/{rid}/scenarios` 传上述字段、kind（requirement、api、change）和 requirement。传 design 走人工设计，省略时走模型。approved_refs 仅填本次明确同意发给模型的脱敏资料编号，默认空。模型不可用时返回 draft，保留引用和符号候选。

- 在现有 knowledge/notes 给 Git 测试添加如表中格式的备注，每条描述一个输入分区，可重复“预期”字段。四项来自同一备注才判等价。仅有名称和调用关系时无法还原业务断言。人工设计的 expectations 逐条引用 request、chunk:编号或所选依赖的 note:编号，expected 使用原文。测试覆盖说明不充当独立预期。
- `GET /scenarios/{id}` 的 current.evidence 含 matches、references、symbols 和 blockers。history 只列旧版本。stale=true 时旧确认失效，规则或备注改变可重新编辑，快照更换须重新创建。
- `POST /scenarios/{id}/review` 传 current.version 与 action。edit 提交完整 design，duplicate 提交同快照的 duplicate_sid，reject 和 confirm 不带设计。并发旧版本及证据不完整的确认返回 409。确认仅代表设计审批。

## V4-5 本地受信 Runner 验收

[脱敏结果](native-results.json) 记录两次真实 HTTP 任务领取、续租、回报后返回的验证结果，以及从私有制品复核的清理明细。使用本地临时正式账号，GitHub 事件与仓库标识在本地模拟，场景通过 API 自动提交确认。没有调用远端 Actions、模型或发布接口。库存样板 SHA 属于仅包含该样板受测文件的本地临时 Git 快照。

- DevFlow 使用本机只读检出，构建对应 Go 服务，启动隔离 MySQL。空标题匿名发帖期望 401，回归执行原有 test_create_post_without_auth_unauthorized。
- Ledger 使用 catalog Fixture 的临时 HTTP 服务，查询不存在的 copper 期望 404，回归执行原有 test_available_units。
- 两边均使用原有 anonymous_client。每次测试启动独立容器，检查项目收集，目标测试无重试三次通过。将匹配预期的响应临时改为 503 后，两个候选均在断言处退出 1。首次库存验收发现 Docker 清理探测错误，门禁阻断。修复后用原登记库回收并验证 8 项均无残留，再重新验收。

复现使用已迁移的本地开发库和名为 aitp-v45-acceptance 的临时 API 容器，端口仅绑定 127.0.0.1:18455。设置 DEVFLOW_CHECKOUT 和私有目录 AITP_PRIVATE。该目录下准备 Linux 版 devflow 可执行文件、sample 目录的独立 Git 快照和含 requests 及依赖的 vendor 目录。使用安装了本仓库 CI Kit 的 Python 执行 `python eval/v4/native_acceptance.py devflow sample-b-api`。验收使用本机 aitp-api 和 mysql:8.0 镜像，不向外部仓库写入任何文件。

### V4-6 本地 UI 验收

使用当前活跃后端工作区已有的开发数据库和 Redis。安装 CI Kit 并让以下命令使用该 Python 环境。在私有临时目录安装匹配 aitp-worker 的工具链。验收使用临时账号和本地 Git 提交，模拟 GitHub 环境变量。不会向 GitHub 发请求。运行后停止临时 API 并按本地保留策略清理私有目录。

```bash
export AITP_PRIVATE="$(mktemp -d)"
npm install --prefix "$AITP_PRIVATE/deps" --ignore-scripts --no-audit --no-fund @playwright/test@1.55.0 typescript@5.8.3 @types/node@22
export AITP_NODE_MODULES="$AITP_PRIVATE/deps/node_modules"
docker compose -f docker-compose.dev.yml run --rm -d --no-deps --name aitp-v46-acceptance -p 127.0.0.1:18456:8000 -e LLM_API_KEY= api uvicorn app.main:app --host 0.0.0.0 --port 8000
# 等待 API 就绪
PYTHONPATH=backend:backend/ci-kit python eval/v4/ui_acceptance.py dynamic startup residue regression flow stock
docker stop aitp-v46-acceptance
```

flow 和 stock 预期 verified。其余四个项目在建立基线提交前分别引入动态构造、预览启动失败、删除不生效、存量回归失败。验收不更改已提交的样板。重复标题与部分报告的单元测试见 backend/ci-kit/tests/test_playwright_native.py。

## V4-7 发布与回归入库验收

2026-12-20 完成 V4-7 后端与 CI Kit 收尾验证：

- **后端专项测试（`backend/tests/test_publication.py`，5 项）**：覆盖 API 与 UI 双链路、发布前基线漂移阻断、重复申请幂等、PR 驳回/关闭/变更后不可合并、合并后无运行、未收集/跳过/选择性部分回归拒绝、同名异项目隔离（`test_same_name_other_project`）、常规回归失败保留为已入库失败状态、常规回归通过入库及文件移除后保留历史。`GET /generations/{id}` 与 `GET /repositories/{rid}/symbols/{sid}` 返回完整关联链，跨项目返回 404。
- **CI Kit 专项与全量测试（`backend/ci-kit/tests/`，Python 3.12 + Node.js，44 passed in 2.37s）**：含 `tests/test_publication_ci.py`，验证 `--no-pr` 只读核对、制品篡改/压缩包路径穿越阻断、PR 已创建但回写超时后的幂等恢复、squash 合并与 `ahead` 祖先关系观测、远端差异停止。
- **迁移与契约验证**：在独立临时库 `aitp_mig_v47` 验证 `upgrade head (0008) → downgrade 0007 → upgrade head (0008)`，`generations.publication` (`jsonb`) 与 `token_scope` 的 `ci:publish` 约束均可逆，验证后已删除临时库；开发库保持 `0008 (head)`。契约由 `make contract` 导出并通过连续两次导出摘要比对确认一致。
- **未验项**：因未获外部仓库授权，未执行真实 GitHub Draft PR 创建、人工合并提交或远端默认分支 GitHub Actions 常规回归；本次发布与观测仅使用 `--no-pr` 及本地/mock GitHub API 验证。

## V4-8 本地变更回归

在当前活跃后端工作区启动开发依赖并完成迁移。使用安装了当前 CI Kit 和 httpx 的 Python 3.11+，在 sample-b/portal 执行 npm ci 和 npx playwright install chromium 后，在仓库根运行 `make eval-v4`。接入步骤见 [CI Kit](../../backend/ci-kit/README.md#v4-8-变更回归与共享页面动作)。

评测在临时 Git 仓库中提交样板 B 基线，再修改共享 StockCard 中的页面行为。两条用例均在 Chromium 执行。第二次必须命中收起断言失败，错误必须归类为 code_bug 且不可修复。评测使用临时本地 API、正式账号、真实 Cookie 和 Token，模拟 GitHub 的仓库与工作流标识。最后清理账号、临时检出和容器。报告中的本地提交和运行编号用于关联当次记录，清理后不能再打开。

[report.json](report.json) 中 shared_component 来自本次执行。生成证据取自 native-results.json 和 ui-results.json，包含四条正例和四条故意阻断样本。分诊与模型修复取自最近一次 make eval-repair 的 repair-report.json。评测成功退出仅表示本地断言和汇总成功。complete=false 和 unverified 保留外部未验项。真实模型、人工合并及远端回归需另行提供受信记录，不能用本地身份模拟计入。
