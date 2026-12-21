# V4-2 · P0 · Codex｜工程知识库与 Git 用例同步

**用户目标**　同步一次仓库，就能查到现成的 Fixture、PO、数据准备和清理方法，并跳到源码核对。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-1 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [AGY 任务卡](V4-2-agy.md)。只在后端允许目录工作，不改 frontend/ 或外部项目。表或 API 调整先说明并同步 PLAN.md。遵守活跃 worktree 和端口约定。

## 后端与 CI 交付

1. 扩展 aitp-ci sync。Python AST 识别 conftest 作用域、Fixture 依赖和 yield 收尾、Client、测试及参数化定义。TypeScript AST 识别自定义 test、fixtures、PO、组件、方法、定位器与引用。解析别名，保留文件、行号、签名、所属根、依赖和不确定项。静态分析不运行项目。仅在隔离 CI 用项目自己的收集结果校正清单。
2. POST /ci/repositories/{rid}/snapshots 使用 ci:sync。按版本分批、幂等、原子发布。记录真实 Git 测试身份及执行实例映射。支持增删改、依赖刷新、失败回滚、乱序和默认分支与 PR 分离。
3. 复用 kb_documents、kb_chunks 的检索能力和工程索引。显式处理现有 doc_type 约束，禁止把源码冒充需求。仅向量化获准的脱敏说明与示例。精确索引记录 setup、资源、cleanup、验证证据与来源。实现按项目、仓库、测试根和版本过滤的联合检索，缺向量服务仍可精确查符号。
4. Cookie 提供 GET /repositories/{rid}/knowledge、/repositories/{rid}/symbols/{sid}、/repositories/{rid}/tests、/repositories/{rid}/syncs 和 POST /repositories/{rid}/knowledge/notes。生成固定 SHA 源码定位。默认分支用例只读，旧条目可追溯。知识纠正不能静默覆盖代码事实。

## 专项验收

- 用两个项目同名异签名 Fixture、嵌套作用域、PO 组合调用、删除后重建和移动文件验证隔离。检索结果与缓存均不得跨项目。
- 比对真实测试收集清单。展示一条测试到 Fixture、创建资源和收尾的依赖路径，以及一个清理证据不足的反例。模拟中断同步，旧快照仍可查询。

## 回归与交接

在仓库根目录真实执行下列命令。涉及迁移先执行 make migrate，并在独立测试库验证升降级。新增专项测试纳入测试集。未提交的契约先对比两次导出的文件摘要，契约纳入版本后执行 make contract && git diff --exit-code -- docs/contract/。

~~~bash
make contract
make test
(cd backend/ci-kit && python -m pytest -q)
git diff --check
~~~

交付接口差异、真实联调记录、验收输出和未验项。真实模型、外部仓库和发布只能在获授权范围内验证，不自动合并。
