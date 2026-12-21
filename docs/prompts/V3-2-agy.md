# V3-2 · AGY · CI 运行与通知

**目标**　用户能从执行中心找到一次 CI 失败，理解门禁结果并配置项目通知。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- 复用 GET /projects/{pid}/runs、GET /runs/{id} 与 /results、/results/{rid}。区分手动、回归、定时、CI 上报和 CI 触发的套件。trigger=ci 时 ci 也可能为空。只对有构建信息的行展示仓库、分支、提交和 PR 号。
- 展示 triage.category、repairable、retry_count、quarantined 和 gate.should_fail。重试通过与首次通过要能区分。外部结果可能没有 case_id、版本、分类或 steps，此时禁用平台用例操作。
- GET/PUT/DELETE /projects/{pid}/webhook。只展示 configured、enabled 和 deliveries。更新时重新输入地址与密钥。通知失败不覆盖原始执行结果。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。检查通过、失败、全跳过、重试通过、混合隔离失败、通知投递失败和历史 V2 运行。

提交变更摘要和真实命令输出，注明未验项及原因。
