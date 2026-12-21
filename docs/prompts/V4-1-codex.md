# V4-1 · P0 · Codex｜仓库接入与工程识别

**用户目标**　把已有仓库接到当前项目，确认实际测试框架、目录和可用能力。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。基于 V3 项目、会话和 CI 能力。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [AGY 任务卡](V4-1-agy.md)。只在后端允许目录工作，不改 frontend/ 或外部项目。表或 API 调整先说明并同步 PLAN.md。遵守活跃 worktree 和端口约定。

## 后端与 CI 交付

1. 在 backend/ci-kit/ 实现 aitp-ci inspect。只读扫描受信 checkout 的包清单、pytest 配置、Playwright 配置和工作流，输出版本化工程描述。静态分析阶段不加载、导入或执行被测项目代码。无法解析的动态配置列为待确认。
2. 定义可扩展的框架适配器。每个测试根记录框架、工作目录、用例与辅助文件范围、报告位置、发现策略、预览环境引用和清理策略。支持自动识别、显式覆盖及单框架项目。命令只引用项目已审核的工作流，不接收任意命令串。
3. Cookie 接口 GET/POST /projects/{pid}/repositories、GET/PATCH/DELETE /repositories/{rid}。绑定稳定仓库 ID、默认分支、根目录配置和同步状态。解绑停止新任务，避免级联抹掉历史执行证据。
4. 为 POST /ci/repositories/{rid}/inspect 定义仓库级 ci:sync 权限。由 Token 限定项目与绑定，校验来源与 SHA，不用名称匹配决定项目。补充接入说明、兼容迁移及总计划 §6 样板 B 的测试工程。

## 专项验收

- 对两个样板分别执行 aitp-ci inspect，保存不含密钥的真实输出。B 更换目录和名称后只改配置即可识别。
- 覆盖同仓双根、重复绑定、游客写入、跨项目读写、过期 Token、目录越界、无法识别框架和解绑后的迟到请求。保留 V3 现有 Token 行为。

## 回归与交接

在仓库根目录真实执行下列命令。涉及迁移先执行 make migrate，并在独立测试库验证升降级。新增专项测试纳入测试集。未提交的契约先对比两次导出的文件摘要，契约纳入版本后执行 make contract && git diff --exit-code -- docs/contract/。

~~~bash
make contract
make test
(cd backend/ci-kit && python -m pytest -q)
git diff --check
~~~

交付接口差异、真实联调记录、验收输出和未验项。真实模型、外部仓库和发布只能在获授权范围内验证，不自动合并。
