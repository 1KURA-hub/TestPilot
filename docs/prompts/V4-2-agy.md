# V4-2 · P0 · AGY｜工程知识库与 Git 用例同步

**用户目标**　同步一次仓库，就能查到现成的 Fixture、PO、数据准备和清理方法，并跳到源码核对。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V4 总计划](../PLAN_V4.md) 和 [OpenAPI](../contract/openapi.json)。依赖 V4-1 的对应交付。只做本卡。接口路径省略 /api/v1，以下新增接口为规划名，以实际导出为准。

配对交付见 [Codex 任务卡](V4-2-codex.md)。只改 frontend/，不启动 Docker。沿用 Cookie 会话与生成的 API 类型，不手写重复 DTO，不调用 CI 专用接口。

## 用户需要完成的操作

1. 在项目知识库中让用户按用途检索业务资料与工程能力。可查看来源仓库、版本、代码位置、签名、依赖、适用范围、数据准备和清理证据，并通过 POST /repositories/{rid}/knowledge/notes 补充团队约定。
2. 利用 /repositories/{rid}/knowledge、/repositories/{rid}/symbols/{sid}、/repositories/{rid}/tests、/repositories/{rid}/syncs 显示同步进度、过期和解析缺口。区分推断、人工确认和运行验证。清理未知时明确提示风险。
3. Git 用例支持查找、跳转固定版本源码和查看历史。禁止在平台再编辑一份 Git 测试代码。旧 DSL 用例仍按原方式使用。

## 设计与验收

页面组织、交互方式、布局和组件由 AGY 自主设计。遵守 [设计规范](../UI_DESIGN_SYSTEM.md)，使用 CSS 变量与 useThemeMode()，默认暗色，验证浅色。覆盖加载、空状态、无权限、失败重试及切换项目时的旧请求清理。

同名 Fixture 切换项目后显示各自的签名和引用。验证删除、重命名、同步失败、无向量结果、缺少源码访问权及无需人工逐文件上传的首次接入。

同步后端契约后在 frontend/ 执行 pnpm gen:api、pnpm tsc --noEmit、pnpm build。用 pnpm dev 联调本地后端。提交变更和实际命令输出，区分 MSW 与真实联调，缺少依赖的状态明确标记未验证。
