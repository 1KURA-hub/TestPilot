# V3-2｜接收 CI 结果并解释失败

执行前阅读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[PLAN_V3.md](../PLAN_V3.md)。前置为 V3-1 已验收。遵守总计划 §5 通用验收和目录边界，不改 frontend/，完成本卡后停止。

**目标**：上传一份真实 Playwright 报告后，在已有运行报告中看到每条测试、失败原因和是否阻塞 CI。

## 交付

1. POST /ci/builds 要求 ci:report、Idempotency-Key 和 multipart 的 meta、report、可选 artifacts。meta 包含仓库、分支、commit、PR、环境、run_id、attempt。项目内相同键与内容重放返回原 build_id 和门禁，不重复发通知或触发分析。首次 201，重放 200，同键不同内容 409。
2. 递归解析 Playwright JSON。按总计划的外部身份合并重试，保留每次状态、错误、耗时、附件索引和网络摘要。记录 trigger=ci、case_ids=[]、外部标题、文件、行号、project 和最终结果。区分预期失败、意外通过、跳过和运行器错误。无效报告拒绝，空结果、全跳过、中断或全局错误不能误报成功。
3. 按总计划 §4 实现 L0 纯规则分诊。使用失败步骤关联的网络摘要，缺失不当作正常。返回 build_id、run_id、report_url、summary、failures[] 和 gate.should_fail。未隔离的意外失败或执行错误阻塞，重试通过单列。读取隔离快照，自动打分留给 V3-6。
4. 复用分析服务，显式触发一次分析。修正报告和详情对 test_cases 的内连接、非空字段及 trigger 限制，支持外部标题和缺失分类。验证 JSON、Markdown、只读分享和 V2 历史。AI 分析不得改写门禁。公开报告只提供脱敏摘要。
5. 报告 ≤5 MB，附件包 ≤20 MB，解压 ≤60 MB。流式限制，拒绝路径穿越、链接和未知类型，trace.zip 仅私有保存。调整 dev/prod Nginx 请求上限和 Compose 挂载，API 仅对专用 CI 目录可写，禁止静态直链。通过 GET /runs/{id}/artifacts/{artifact_id} 按项目鉴权下载，worker 每日清理 7 天前附件，报告保留。
6. GET/PUT/DELETE /projects/{pid}/webhook，限正式用户。HTTPS、地址校验、禁止不安全跳转、密钥加密、HMAC 签名。失败构建写入一条待投递记录，worker 按 1/5/15 分钟重试，最终失败可查。通知失败不改原结果。

## 验收

- 在 backend/tests/fixtures/playwright/ 留存脱敏的真实靶场报告。验证定位器变化、500、边界错误、慢接口、重试通过、证据不足及多浏览器同名用例。并发重放只有一次入库、分析和通知。
- 通过 Nginx 上传合法大附件，验证超限 413、异常归档拒绝、私有附件越权拒绝、过期清理和 Webhook 签名重试。
- 执行总计划通用验收。用同一份真实报告运行下列命令两次，贴出响应码、相同 ID、门禁与报告明细数量。环境变量指向测试项目和本地文件。

```bash
curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $AITP_TOKEN" \
  -H "Idempotency-Key: $BUILD_KEY" -F "meta=@$META" -F "report=@$REPORT" \
  "$AITP_URL/api/v1/ci/builds"
```
