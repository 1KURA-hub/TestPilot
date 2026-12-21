# V3-3 · AGY · 套件与定时

**目标**　用户能把当前项目的用例组成套件，选择环境并手动或按时执行。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- 通过 GET /projects/{pid}/cases?status=active 和环境列表选择有效用例和环境。GET/POST /projects/{pid}/suites、PATCH/DELETE /suites/{id}，只提交名称、case_ids、environment_id、schedule_cron、schedule_tz 和 enabled。
- 允许清空 schedule_cron 取消计划。展示时区和服务端 next_run_at，明确 15 分钟最短间隔。停用计划后仍可手动执行。避免重复提交，错误保留表单。
- POST /suites/{id}/run 接受 202 后用 run_id 打开已有执行流程。原用例与选集运行可传 environment_id。游客不配置计划。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。建立 smoke 套件，手动执行并打开报告。检查非法 Cron、关闭计划、跨项目切换、空用例及运行中删除冲突。

提交变更摘要和真实命令输出，注明未验项及原因。
