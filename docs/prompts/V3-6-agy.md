# V3-6 · AGY · Flaky 隔离与全链路验收

**目标**　用户能识别不稳定用例、隔离或释放，并看懂它对 CI 的影响。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- GET /projects/{pid}/flaky，按 test_key 区分同名测试。显示样本量、翻转率、重试通过率、分数、近期执行、隔离来源和连续通过数。提供状态筛选。
- POST /projects/{pid}/flaky/quarantine 和 /release 仅传 test_key。操作前展示影响，成功后刷新。自动隔离连续 10 次首次通过可释放，手动隔离需手动释放。游客只读。
- 执行与报告单列 flaky、quarantined_failed。隔离仍执行，保留历史状态，其他失败仍阻塞。新增 frontend/e2e/ci.spec.ts，覆盖登录及切换、套件、CI 报告、私有证据和隔离。保留 story.spec.ts 原断言。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。在授权测试项目联调，区分 MSW 与真实结果。分别验证仅隔离失败和混合失败。启动前端后加跑 pnpm e2e -- ci.spec.ts 和 pnpm e2e -- story.spec.ts。

提交变更摘要和真实命令输出，注明未验项及原因。
