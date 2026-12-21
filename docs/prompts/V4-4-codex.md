# V4-4 · P0 · Codex｜基于项目知识的增量测试设计

**用户目标**　输入需求、接口或变更，先看到已有覆盖，再审核要补的场景及可复用封装。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-3 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [AGY 任务卡](V4-4-agy.md)。只在后端允许目录工作，不改 frontend/ 或外部项目。表或 API 调整先说明并同步 PLAN.md。遵守活跃 worktree 和端口约定。

## 后端与 CI 交付

1. POST /repositories/{rid}/scenarios、GET /scenarios/{id}、POST /scenarios/{id}/review。绑定仓库、测试根、目标 SHA、知识快照和场景版本。场景是审核记录，不写入平台 DSL 用例表。
2. 先检索规则、同模块用例和工程约定，再精确匹配可见 Fixture、API Client、PO、断言助手和清理链。按操作、业务条件、输入分区与预期比对已有覆盖。返回等价、部分覆盖、候选新增或依据不足，附证据和置信说明，不仅比较标题。
3. 按总计划 §2 限定上下文。通过 llm_gateway 的 strict Tool Calling、转换、Pydantic、json_object 兜底及一次修复重试，输出场景目标、前置数据、操作意图、独立期望及来源、依赖符号 ID、清理方案和缺口。服务端校验引用、版本和作用域，模型不得返回代码。
4. 支持编辑、驳回、标记重复和确认。变更要求重新校验并保留版本，旧审批不可沿用。用户可保存证据不足的草稿，禁止据此生成脚本。

## 专项验收

- 每个样板演示已有覆盖、新边界、缺失清理、错误符号、相互矛盾的需求和过期快照。已有覆盖能跳转源码，两个项目的生成输入和缓存互不混用。
- 评测列出样本、引用有效性、查重命中和误判。真实模型缺席时仅报告检索与结构校验结果。

## 回归与交接

在仓库根目录真实执行下列命令。涉及迁移先执行 make migrate，并在独立测试库验证升降级。新增专项测试纳入测试集。未提交的契约先对比两次导出的文件摘要，契约纳入版本后执行 make contract && git diff --exit-code -- docs/contract/。

~~~bash
make contract
make test
(cd backend/ci-kit && python -m pytest -q)
git diff --check
~~~

交付接口差异、真实联调记录、验收输出和未验项。真实模型、外部仓库和发布只能在获授权范围内验证，不自动合并。
