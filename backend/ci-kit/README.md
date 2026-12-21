# AITP CI

从 AITP 仓库根目录执行 `python -m pip install ./backend/ci-kit`，Python 3.11+。在 Playwright 工程中运行命令。平台地址 AITP_URL 不含 /api/v1，远端使用 HTTPS。AITP_TOKEN 按步骤分别使用 ci:report、ci:run、ci:repair 权限。

- 已有测试工程参考 [demo](examples/github-demo/README.md)，失败时也要上报。
- 平台套件执行用 `aitp-ci run --suite smoke --environment staging --wait --timeout 900`。重试时复用 AITP_RUN_KEY。返回码 0 通过、1 阻塞、2 配置错误或等待超时。
- 本地上报需提供 AITP_META，内容为 JSON 对象，含 repo、branch、commit_sha、external_run_id、attempt 和可选 environment、pr_number。运行 `aitp-ci report --exit-code "$code"`，code 为原 Playwright 退出码。
- 验证时使用 `aitp-ci repair --build-id "$BUILD_ID" --max-layer L2 --no-pr`。需配置 AITP_LLM_API_KEY，可选 AITP_LLM_MODEL 和 AITP_LLM_BASE_URL。源码片段、可用的应用变更和页面证据会发往配置的模型服务。仅在允许共享这些数据的可信工程启用，使用非敏感测试账号。
- 首版仅支持 tests/ 下的 Playwright TS 测试、直接 await page.locator(...).click() 等调用。依赖 TS、Playwright、锁定版本的 MCP 和独立可运行的测试配置。动态封装、依赖外部工作区文件、定位信息不唯一时应交人工。验证在临时目录执行，默认不改工作区。

本地评测需先安装 CLI，在 demo 目录执行 npm ci 和 npx playwright install chromium。准备专用本地项目及 AITP_URL、AITP_SESSION（该正式项目的 Cookie 值）、AITP_TOKEN。评测会重置专用沙箱，创建构建与报告。回仓库根目录运行 make eval-flaky、make eval-repair。后者需要模型密钥，缺少时仍运行规则分诊，并以非零退出。

## V4-1 仓库只读接入

1. 正式用户选择项目，使用 Cookie 请求 `POST /api/v1/projects/{pid}/repositories`。传 `github_id`（GitHub 数字 ID 的字符串形式）、`full_name`（owner/repo）、`default_branch` 和 `workflow`（如 `.github/workflows/quality.yml`）。保存响应的 `id` 为 `AITP_REPOSITORY_ID`。只有 GitHub ID 用于识别外部仓库，名称可改。一个绑定可有多个测试根。
2. 在同一项目请求 `POST /api/v1/projects/{pid}/tokens`，传 `name`、`scopes: ["ci:sync"]`、整数 `repository_id`，可选 `expires_in_days`。把仅返回一次的令牌放在受保护的 CI Secret 中。浏览器日常操作只用会话，原有上报、运行、修复权限不包含同步。
3. 在受信工作流的独立只读步骤中安装可信来源的 CI Kit。使用干净 checkout，授予 contents read，仅对默认分支 push 或 workflow_dispatch 开放同步凭证。取当前事件 SHA，不从 PR、fork 或待扫描仓库加载 Python 模块。仅在上传步骤注入 `AITP_TOKEN`，配置平台地址 `AITP_URL` 和绑定 ID。从可信目录执行下列命令。

```bash
aitp-ci inspect --checkout "$GITHUB_WORKSPACE" --root "$TEST_ROOT" --upload "$AITP_REPOSITORY_ID"
```

不带 `--upload` 时仅输出版本 1 的 JSON，不需要凭证。重复指定 `--root` 可限定多个目录，不传则在 checkout 下发现。扫描器只解析清单、pytest 配置、Playwright TypeScript 语法树和 GitHub 工作流。动态配置、未知框架和缺少主报告都会列入待确认项。pytest 主报告为 Allure 原始结果，Playwright 主报告为 JSON。检测到配置不代表已执行测试或验证清理。

用 `--config roots.json` 读取相对 checkout 的 [配置示例](../../eval/v4/sample-b/roots.json)。每条记录给出完整测试根配置，所有目录和报告路径相对 checkout，发现模式匹配文件名。禁止绝对路径、上跳目录、符号链接逃逸和命令字段。配置按 root 覆盖自动识别。用 `PATCH /api/v1/repositories/{rid}` 提交 `roots` 可替换整组人工校正，优先于 CI 配置，空数组清除人工校正。只修改名称、默认分支或工作流可省略 roots。更换分支或工作流后需重新同步。

上报走 `POST /api/v1/ci/repositories/{rid}/inspect`。CLI 校验本地 HEAD、事件 SHA、工作流 SHA 和 GitHub 引用。平台信任持有专用 Token 的 Runner 提供的来源信息，校验绑定、分支、工作流、提交格式和运行顺序，不会向 GitHub 查询或独立证明提交来源。同一 run_number 与 attempt 可原样重试，过期或冲突返回 409。重试新内容请在可信工作流重新运行。

使用 `GET /api/v1/projects/{pid}/repositories` 和 `GET /api/v1/repositories/{rid}` 查看结果。空列表表示无绑定，waiting 等待首次上报，partial 有待确认项，ready 已识别，failed 表示扫描失败。解绑用 `DELETE /api/v1/repositories/{rid}`，撤销其同步 Token 并保留历史。重新接入请使用新的绑定 ID 和凭证。[本地样板与验收记录](../../eval/v4/README.md)。

## 平台配置与前端联调

开发环境从仓库根目录运行 `make dev`、`make migrate`、`make seed` 和 `make create-user`。最后一个命令交互读取用户名和密码。为 API 与 worker 配置相同且持久的 APP_SECRET（Fernet 的 URL-safe Base64 编码 32 字节密钥）。未配置时拒绝保存密文。生产环境须同时配置 JWT_SECRET 和 PUBLIC_BASE_URL。

- 浏览器使用 aitp_session。登录后读取 /api/v1/me，project_id 为空时创建项目。POST /api/v1/projects 传 name，可选 from_template=true 克隆已有用例。切换项目后刷新当前会话和列表。
- 运行列表的 ci 字段包含构建信息。报告中按 repairs[].result_id 关联 results[].id，并按 parent_id 连接 L1 和 L2。外部结果允许 case_id、case_type、category 为空。构建原始结果、隔离状态、修复验证状态分别展示。
- 私有截图从 /api/v1/runs/{run_id}/artifacts/{artifact_id} 下载，ID 取自 evidence.before 或 evidence.after。过期 410。分享链接不提供私有附件或修复 Diff。
- 以 docs/contract/openapi.json 和 repair_ops.schema.json 为准。AGY 合并契约后运行 pnpm gen:api 生成类型。

## V4-2 工程知识和 Git 用例

先完成绑定和 inspect 上报。用相同的只读 checkout、允许目录与已审核工作流执行下列命令。每个测试根独立发布。省略 --upload 可在本地只查看 JSON Lines，输出含测试标题和工程标识，仅供项目内使用。

```bash
aitp-ci sync --checkout "$GITHUB_WORKSPACE" --root "$TEST_ROOT" --upload "$AITP_REPOSITORY_ID"
```

- 按配置中的 case_paths、helper_paths 和 discovery 扫描，可用 --config 指定与 inspect 相同的配置。校正扫描范围时也要更新 Runner 配置。Python 使用 AST，TypeScript 使用 tree-sitter。签名显示参数名，定位器保留方法、摘要和源码位置。动态注册、运行时导入、复杂别名和条件分支需人工复核。unresolved 表示未确定的引用。
- 仅在隔离、无上传密钥的收集阶段获取 pytest --collect-only -q 的标准输出或 Playwright test --list --reporter=json 的 JSON 文件。受信步骤确认成功退出、来源、根和 SHA 后，给单根 sync 增加 --collection 文件路径。传输实例标识的 SHA-256，pytest 取完整 nodeid，Playwright 取 spec.id、@、projectName 的拼接。无法唯一对应时停止。收集不代表执行成功。
- 可用 --cleanup-checks 提供独立受信 CI 的验证清单。JSON 对象以本地 sync 的符号 key 为键，值按 CleanupCheck 提供 commit_sha、content_hash、run_number、attempt、artifact_sha256 和 result。平台核对版本与符号，验证结论由 Runner 负责，原件留在 CI。没有证明时，删除调用只标记 inferred，关闭会话仍为 unknown。
- 每批最多发送 20 个符号。原样重试可去重，冲突返回 409。每个根重建完整依赖图，包括用空快照表示全部移除。仅发布齐全且引用完整的快照。PR 使用同仓 pull_request 事件及 head SHA 的 checkout，独立于默认分支。凭证仅提供给受保护的同步步骤，禁止运行 PR 中的程序或使用 PR 提供的 CLI。fork 不可上传。

浏览器继续使用 Cookie。接口前缀为 /api/v1/repositories/{rid}。GET /knowledge 和 GET /tests 支持 root、framework、commit_sha、pr_number、q、kind、offset、limit，默认查询当前默认分支。GET /syncs 查看批次进度及历史 SHA。用 GET /symbols/{sid} 读取特定版本，沿 dependency_ids 继续查看依赖。test_id 按连续版本中的路径和限定名沿用，疑似移动和删除后重建保留旧身份并标记 needs_review。重新命名且缺少对应关系时视作新定义。

POST /knowledge/notes 传 sid 和脱敏 content。allow_embedding 默认关闭，开启后对备注使用本地字符向量。工程检索不调用外部模型或共享缓存。业务资料按当前项目的 kb_chunks 内容匹配，单独返回 documents，工程快照过滤仅作用于工程知识。人工备注保留作者和时间，不能改变源码事实或验证结果。

## V4-3 一个工作流一份报告

先绑定仓库并同步测试根。正式用户通过 Cookie 调用 PUT /api/v1/repositories/{rid}/build-config，传完整清单。GET 同路径查看。只有单框架时保留一项即可。矩阵用字符串字典，分片从 1 开始，每种组合单独列一项。清单变更只影响新组。

```json
{"jobs":[
  {"job":"api","root":"ledger","format":"allure"},
  {"job":"ui","root":"portal","format":"playwright-json"}
]}
```

[工作流样例](examples/build-groups.yml) 适用于样板 B 作为独立私有仓库。使用预装可信 CI Kit 的一次性受保护 Runner，设置 AITP_URL、AITP_REPOSITORY_ID 和仅含 ci:report 的 AITP_REPORT_TOKEN。只在受信分支上使用。样例保留原报告作为私有 Actions artifact，链接指向本次执行的附件入口。若已有 Allure 发布步骤，请保留并传入真实的访问受控 HTTPS 链接，不能带凭据、查询或片段。仅对可共享的测试数据启用附件。

在样板的 portal/playwright.config.ts 中让 JSON 跟随本次专用目录，保留原有 HTML、Allure 等 reporter。如需同时生成 Allure，先在该独立工程安装 allure-playwright。下面展示 reporter 配置中的两项。

```ts
['json', { outputFile: process.env.RESULT_DIR ? process.env.RESULT_DIR + '/aitp-report.json' : 'results/stock.json' }],
['allure-playwright', { resultsDir: process.env.RESULT_DIR || 'results/allure' }],
```

- 受信 Runner 调用 aitp-ci open-group --repository-id ID --meta-from-github。对应 POST /ci/build-groups，输出 group_id。非 GitHub 环境使用上文 AITP_META，commit_sha 必须是完整小写 SHA。仓库名、分支、提交、PR、运行 ID 和 attempt 必须与上报一致。
- 每个 Job 在测试前调用 aitp-ci prepare --group-id ID --job JOB --results-dir DIR。DIR 必须尚不存在。按需在 prepare 和 report 同时指定 --matrix '{"os":"linux"}' 和 --shard 1。pytest 使用 --alluredir 指向 DIR，避免清空标记文件。Playwright JSON 放在 DIR 下，默认名 aitp-report.json，可用 --report 指定路径。失败附件也需位于 DIR 下，可将 Playwright outputDir 指向 DIR 的单独子目录。
- 保存测试进程退出码。即使失败仍执行 aitp-ci report --group-id ID --job JOB --format allure --results-dir DIR --exit-code CODE --meta-from-github。UI 使用 --format playwright-json。分组模式优先返回原非零码，成功时再检查上传和门禁。只提交清单指定的主来源，其他格式仅保留原件。原 V3 调用方式继续使用独立报告。
- Allure 仅解析原始结果与容器 JSON。保留可见参数名，按 historyId 或参数摘要归并尝试，不上报原始参数值。仅采集限量脱敏的失败文本证据，排除日志流、二进制与 HTML，每件最多 512 字符，最多 64 件。脱敏仅覆盖已知参数及常见凭据形式。默认不上传原始 Allure 目录。
- 所有 Job 完成后始终执行 aitp-ci finalize --group-id ID。中断加 --interrupted，运行器失败加 --runner-failed。对应 POST /ci/build-groups/{id}/finalize。样例对矩阵整体失败保守地传入失败信号。结束后仅可重放相同内容，迟报需要新 attempt。若整个工作流被强制终止，未收到 finalize 的组保持 collecting。
- 浏览器通过 GET /projects/{pid}/build-groups 查询，可传 repository_id、branch、commit_sha 前缀、offset、limit。GET /build-groups/{id} 返回 jobs、missing、summary、reasons。使用 jobs[].run_id 获取原运行报告、修复记录和结果明细。external_meta.failure_phase 区分 setup、test、teardown、environment 和 unknown。仅在同提交快照唯一命中时返回 external_meta.git_test。私有附件通过运行报告 ci.files 匹配名称和下载 ID，公开分享页不显示。

## V4-5 受信 pytest Runner

在同步新索引后提交场景。测试位置必须是能被项目发现的新增文件。设计的 symbol_ids 选中可见 Fixture、客户端类、方法和可选断言助手，期望为单个有来源的 HTTP 状态码。确认场景时在 review 请求附上 native，字段见 OpenAPI 的 NativeIntent。fixture、client、method、regression 和可选 assertion 都填当前快照的 SID。regression 指定一个使用同一 Fixture 与方法的非参数化测试。receiver 使用 fixture 或 wrapper，分别对应直接调用和客户端构造后调用。arguments 只支持受限字符串和整数字面量，expected_status 必须匹配原设计。可选助手为接受 response 与 expected_status 关键字的 assert_ 函数，仍保留直接状态断言。旧审批或修改后需要重新审核。

通过 Cookie 创建任务。Runner 使用该仓库独立的 ci:generate 令牌。工作流仅在默认分支受信 push 或 workflow_dispatch 运行，限制 contents 为 read，checkout 禁用 persist-credentials。使用独立安装的 CI Kit，从 checkout 以外的受信目录启动。为自带隔离服务的 pytest 项目，设置 AITP_URL、AITP_TOKEN、AITP_PYTEST_IMAGE。镜像应固定摘要，包含 Python、pytest、requests 和项目测试依赖，不含凭证。

```bash
python -I -m aitp_ci.validation --checkout "$GITHUB_WORKSPACE" --repository "$AITP_REPOSITORY_ID" \
  --generation "$GENERATION_ID" --attempt "$ATTEMPT" --private "$RUNNER_TEMP/aitp-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
```

配置 AITP_LLM_API_KEY 后，网关仅接收符号 ID 和字面量槽位。任何越界选择都会阻断。未配置时直接使用人工审核的唯一绑定。测试进程无外网、无 CI 或模型密钥。需要数据库的项目通过可信代码给 Sandbox.validate 传入隔离资源适配器，参考 eval/v4/native_acceptance.py。项目检查执行 pytest 全目录收集。目标测试三次执行均关闭插件自动加载与重试。反例只在用例调用阶段改变一次匹配预期的 HTTP 响应，必须触发断言。

私有目录保存 candidate.zip 和 resources.db。仅将前者保存在受限 CI 制品库，禁止公开上传。将登记库放在可供独立清理步骤访问的私有存储。写进程终止后，在 always 清理步骤调用 Sandbox.recover(private_path)，自定义资源使用携带相同适配器的 Isolation.recover。若主机整体丢失，使用可销毁 Runner 与临时卷兜底。清理未知时保留阻断，不修改原始失败记录。

## V4-6 Playwright Runner

沿用上节的受信工作流、仓库令牌和 validation 命令。可传 `--config roots.json` 指定仓库内的根配置。配置须与同步时相同。受信工作流提供 `AITP_PLAYWRIGHT_IMAGE` 和 `AITP_NODE_MODULES`。使用固定版本的 Linux 镜像，内含 Node、匹配的浏览器和项目预览服务依赖。后者是工作区以外可信、已安装的依赖目录，包含 TypeScript、@playwright/test 和项目依赖，挂载到 /node_modules。不要在有凭证的阶段安装或运行 checkout 内的脚本。

在 review 的 native 传 PlaywrightIntent。entry、fixture、page、method 和可选 field、component、data_fixture、track 使用已选工程符号 SID。regression 指定唯一标题且使用同一自定义 test 和 Fixture 的一条存量测试。首版覆盖直接构造的 Fixture、可选一级组件字段、公开方法的有序字面量入参以及字符串或整数返回值。按项目 tsconfig 解析别名，保留相对导入语义。动态选择、重载、类型不符或无法唯一定位会进入人工复核。每次只创建新的 .ts 测试。回归、收集和验证均要求仅命中一个实例，多浏览器矩阵需使用独立配置。

只读项目可直接使用 CLI。写项目必须提供有 finally 收尾的跟踪 Fixture 和受信工作流侧的独立资源检查。使用 `PlaywrightSandbox(image, modules, residue=probe).validate(lease, checkout, config, private)`。probe 接受本轮私有输出目录，核对隔离服务端存储，返回 absent、present 或 unknown。缺少检查会报告 missing_residue_probe。参考 eval/v4/ui_acceptance.py 的样板。每轮使用独立断网容器，通过项目 webServer 配置在容器内启动服务。源码只读，临时数据写入 /tmp 或 /out。反例仅对临时新用例的同一断言取反，必须在相同文件和行号命中预期失败。

项目配置启用 screenshot 为 only-on-failure。Runner 在私有目录保留各轮 JSON 和失败截图。只向平台回报摘要与状态。工作流在受限的私有制品库保留 candidate.zip 和根目录下按 SHA256 命名的 PNG，设置短保留期。不要上传整个目录或使用公共制品。通过 attempt.report_url 进入有权限的 CI 运行，按 ui[].screenshot_sha256 核对截图。未配置私有制品保存时只能在 Runner 本地查看。

## V4-7 发布与回归确认

正式项目先对已验证任务调用 `POST /generations/{id}/publish`，无请求体。重复申请返回同一记录。生成详情的 `publish_blockers`、`publication.events` 和 `publication.regressions` 分别显示发布限制、审核历史和入库证据。Git 符号详情通过 `publications` 回查。变更过的 PR 标为 changed，需要重新审核场景、生成和验证。关闭不会重新开单。

使用已绑定的受保护默认分支工作流，干净 checkout，禁用持久化 Git 凭据。在独立 Runner 预装可信版本的 CI Kit。配置 AITP_URL、AITP_PROJECT_ID、AITP_REPOSITORY_ID、GENERATION_ID 和仓库专用 ci:publish 的 AITP_TOKEN。禁止向 PR、fork 或测试进程传递发布凭据。平台信任持有该令牌的受保护工作流对 GitHub API 的查询结果。不要将令牌交给任意工作流或用户可编辑的命令。各轮询使用新的 workflow_dispatch 运行或更高的 attempt。

1. 仅在人工触发的发布 Job 中从验证记录对应的私有制品取回 candidate.zip，放到 checkout 外，使用 `python -I -m aitp_ci.publication "$AITP_REPOSITORY_ID" "$GENERATION_ID" --no-pr "$RUNNER_TEMP/candidate.zip"`。此模式只领取、核对制品和本地来源，不调用 GitHub。离线复核既有样本可在 AITP 根目录执行 `PYTHONPATH=backend:backend/ci-kit python eval/v4/check_publication.py --no-pr "$API_PRIVATE" "$UI_PRIVATE"`。
2. 获批后在受保护的独立发布环境使用同一命令，将 --no-pr 换成 --publish，并提供 GITHUB_TOKEN，权限为 actions:read、contents:write、pull-requests:write。仅通过 Git 数据接口新增一个文件、独立分支和 Draft PR。无自动合并。中断后重跑会匹配已有分支和全部状态的 PR，遇到远端不一致会停止。PR 已创建但平台未收到回写时也可直接使用 --observe。
3. 审核期间用 `python -I -m aitp_ci.publication "$AITP_REPOSITORY_ID" "$GENERATION_ID" --observe` 查询状态，GITHUB_TOKEN 只需上述三项只读权限。人工合并后在默认分支 push 工作流使用 [同步步骤](examples/publication/action.yml)。将该复合操作固定到受信版本，传入对应根、任务 ID、独立的发布和同步令牌，以及同一 SHA 在无凭据环境完整收集的清单。清单为 pytest 的 nodeid 文本或 Playwright JSON。遇到 merge SHA 时步骤自动触发 sync。使用人工 roots 配置的项目可为 sync 指定相同的单根 --config。
4. 等待快照发布再上传同次 push 的常规全量回归报告，沿用 open-group、report、finalize。测试断言失败仍上报真实退出码，只有基础设施异常才传 --runner-failed。仅在全量流程 finalize 完成后，在干净 Runner 以 ci:publish 和只读 GITHUB_TOKEN 调用 `python -I -m aitp_ci.publication "$AITP_REPOSITORY_ID" "$GENERATION_ID" --observe --full-regression-group "$GROUP"`，包括测试失败的运行。不得将此步骤接到定向试跑。后续默认分支 push 继续跟踪已合并的任务以记录移除。只读同步、报告、发布三种权限各自隔离。

## V4-8 变更回归与共享页面动作

### 回归

1. 按根独立收集。样板 B 的单框架和双框架配置分别见 `eval/v4/sample-b/roots.json` 和 `roots-both.json`。单根同步携带完整收集清单。首次先同步基线，目标提交执行 `aitp-ci sync --root "$ROOT" --config "$SINGLE_ROOT_CONFIG" --collection "$MANIFEST" --upload "$RID" --baseline "$BASE_SHA"`。基线和目标均为完整 SHA。使用仓库 ci:sync 凭据，保留两次提交的 Git 对象。只传路径，改名按删除和新增处理。缺少基线或 Git 历史时按根全量。
2. 正式项目 Cookie 调用 `GET /repositories/{rid}/impact?root=portal&commit_sha=...`。baseline 默认用本次同步值。可在目标快照对应符号的人工说明中写独立的 `git:src/order.ts` 引用。未覆盖路径在 candidates 中返回，适合作为补测输入。向 `POST /repositories/{rid}/regressions` 提交 root、commit_sha、可选 baseline 及 extra 数组。extra 只接受当前根和提交的 Git test_id。用 GET 同路径或追加 /{id} 查询任务。
3. 人工触发受保护的默认分支工作流。在干净的仓库根用 ci:sync 执行 `aitp-ci regression "$RID" "$TASK" --lease "$RUNNER_TEMP/lease" > "$RUNNER_TEMP/selection.json"`。领取有效期 30 分钟。隔离执行阶段只接收 selection.json。在批准的 workdir 按 framework 执行项目已有 pytest 或 Playwright 流程，将 selectors 数组逐项作为 argv 传递，不要用 shell 拼接。full=true 时跑整个根。该任务的成功只代表所选范围。
4. 使用 ci:report 按 V4-3 依次执行 open-group、所有预期 Job 的 report、finalize，失败也保留真实退出码。回到同次受信工作流，用 ci:sync 执行 `aitp-ci regression "$RID" "$TASK" --lease "$RUNNER_TEMP/lease" --group "$GROUP"`。group_id 指向原构建组。未收集、漏跑、跳过或隔离的目标不能证明覆盖，任务可返回 incomplete。

### 分组修复

保留 V3 单独上报的直接定位器入口。分组流程使用已知清理策略和明确声明的 helper_paths。用例和共享动作需在已同步的同一 Playwright 根内，当前支持直接 await 的 page 或 this.page 内联定位器。保留带 error.location 的原始 Playwright JSON、重试证据、aitp-network 和页面快照。需有至少三次一致失败，V3 分诊为 script_outdated 且未隔离。原报告必须覆盖所有调用方及其同文件用例。动态调用、共享字段、断言或不唯一的动作需要人工处理。

- 在预装可信 CI Kit 与 TypeScript 的受保护工作流检出对应提交。AITP_NODE_MODULES 指向 checkout 外预装 TypeScript 的 node_modules 目录。将脱敏前的原始报告放在私有工作区 aitp-report.json，限制读取权限。只在项目已授权模型使用脱敏页面、错误和定位器时提供 AITP_LLM_API_KEY。用 ci:repair 调用 `aitp-ci repair --no-pr --build-id "$BUILD" --output "$PRIVATE" --max-layer L1`。PRIVATE 指向 checkout 外尚不存在的私有目录。L1 放弃或验证失败后可用新的目录和 --max-layer L2 再运行一次，沿用 V3 的预览白名单与预算。
- 把 manifest.json、candidate.ts 送到独立的一次性 Runner。检出同一基线、预装固定依赖，禁用凭据持久化和非预览网络，不传平台、GitHub 或模型密钥。执行 `aitp-ci repair-execute "$PRIVATE"`。重新检查 AST 后执行三次独立目标和一次受影响文件回归，均禁用重试。此步骤只在已隔离环境执行，不负责创建隔离环境。回收时无论执行成功与否都要独立核对资源登记、残留和进程状态。
- 可信清理步骤核对原始清单的 item、baseline 和 candidate_sha256，单独生成具有这三个字段及 result、residue 的 cleanup.json。仅当确认回收成功且无残留时取 verified、none。拒绝从测试工作区直接接受清理证明。将四份报告、exit-codes.json、独立清理证明与原始制品在受保护环境汇合。用 ci:repair 调用 `aitp-ci repair-review "$PRIVATE"`。目标不一致、缺少调用实例、重试或清理未验均会阻止发布。
- 人工批准后按 V4-7 分离发布权限。用 ci:publish 运行 `python -I -m aitp_ci.publication "$RID" "$ATTEMPT_ID" --repair --no-pr "$PRIVATE/candidate.ts"` 核对文件。获批后用 --publish 替换 --no-pr，仅修改已验证的文件。使用 --repair --observe 回传审核和合并事件，常规默认分支 push 完成同步与全量上报后再附 --full-regression-group。原始失败报告的 repairs[].evidence.scope、publication 和 verify 分别记录目标与覆盖范围、发布历史和验证证据。原始失败保持不变。
