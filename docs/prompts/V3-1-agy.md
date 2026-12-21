# V3-1 · AGY · 登录、项目切换和环境

**目标**　正式用户可以登录、选择项目、配置环境和签发 CI 凭证，游客仍能一键体验。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- 复用 SessionContext。POST /auth/login、/auth/logout 后刷新 GET /me。区别未登录、游客、已登录但 project_id 为空。无项目时允许创建，避免发出带空 ID 的请求。
- GET/POST /projects，创建可选 from_template。PATCH /projects/{pid} 改名，POST /projects/{pid}/select 后清除旧缓存、关闭事件流、忽略迟到响应。刷新后仍显示当前项目。
- GET/POST /projects/{pid}/environments、PATCH/DELETE /environments/{id}。支持默认环境、base_url、allowed_hosts 和变量。保留未改的密文占位，改目标时提示重填密钥。显示 409 冲突原因。
- GET/POST /projects/{pid}/tokens、DELETE /tokens/{id}。最小授权，明文仅创建成功时展示，关闭即清除，禁止写入缓存、日志或 URL。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。新用户从空项目开始，切换两个项目并刷新。核对数据不串、密钥不回显、Token 吊销和游客访问限制。

提交变更摘要和真实命令输出，注明未验项及原因。
