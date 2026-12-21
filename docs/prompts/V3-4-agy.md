# V3-4 · AGY · L1 修复证据

**目标**　用户能判断为什么发起或拒绝修复，并检查具体改动和验证结论。

先读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[V3 总计划](../PLAN_V3.md)、[设计规范](../UI_DESIGN_SYSTEM.md) 与 [OpenAPI](../contract/openapi.json)。只改 frontend/，不启动 Docker。接口统一省略 /api/v1 前缀。浏览器使用会话 Cookie，不调用 CI 专用 Bearer 接口。

## 功能边界

- 复用 GET /runs/{id}/report，按 repairs[].result_id 关联 results[].id。原始失败始终可见。区分平台 V2 heals 和外部 CI repairs，后者没有直接应用按钮。
- 按真实状态展示 proposed、abandoned、verify_failed、verified、pr_opened。展示 evidence.reason、diff、verify.passed、file_passed、invariant 与可用 PR 链接。验证通过不等于已开 PR。
- 凭登录 Cookie 请求 GET /runs/{id}/artifacts/{artifact_id}。before、after 是附件 ID。处理缺失、410、403 和加载失败，及时回收对象 URL。Diff 按文本安全显示，公共分享页不请求任何私有证据。

## 设计自由度

页面组织、布局、组件和交互形式由 AGY 决定。复用已有导航和组件，沿用 CSS 变量和 useThemeMode()，同时验证默认暗色与浅色。处理加载、空数据、错误和权限不足。只做本卡范围。

## 验收

先在 frontend/ 运行 pnpm gen:api，使用生成的类型，不手写重复 DTO。联调前可用 MSW 覆盖边界状态。运行 pnpm tsc --noEmit、pnpm build，再用 pnpm dev 联调本地后端。覆盖没有修复、验证失败、已验证未开 PR、已开 PR 和截图过期。检查分享页网络请求，确保未读取私有接口。

提交变更摘要和真实命令输出，注明未验项及原因。
