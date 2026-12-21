# V3-4｜L1 修复和人工审核

执行前阅读 [AGENTS.md](../../AGENTS.md)、[PLAN.md](../PLAN.md)、[PLAN_V3.md](../PLAN_V3.md)。前置为 V3-3 已验收。遵守总计划 §5 通用验收和目录边界，不改 frontend/，完成本卡后停止。

**目标**：打开 ui_v2 后，AI 根据失败现场修复旧定位器。验证成功才提交 PR，原构建仍然失败。

## 交付

1. 在 backend/ci-kit/ 实现 aitp-ci repair --build-id ID --max-layer L1 [--no-pr]。只处理可信工作流、同仓指定 SHA 和平台允许修复的结果。GET /ci/builds/{id}/repair-context 返回该项目可修结果、证据索引和同仓同分支上次通过的 SHA。缺少基线时明确省略应用 Diff。每构建最多 5 条，fork、未受信代码或无权限不自动写仓库。
2. CI 读取失败行前后各 15 行、报错、精简 ARIA / DOM、脱敏后的应用 Diff。提取可独立安装的 llm_gateway 共用逻辑，按总计划 §4 调用模型，密钥仅供可信推理步骤。无法确定同一业务目标时放弃。
3. make contract 同步导出 docs/contract/repair_ops.schema.json，保留原 DSL。每次最多 3 个结构化操作，仅允许 replace_locator 或 wait_for_visible。参数限定为失败用例相对路径、源位置、原定位器指纹、结构化定位器或已有目标的可见性条件，等待不超过原步骤超时。禁止任意代码、固定休眠、添加业务操作和延长超时。
4. CI 用 TypeScript AST 精确匹配失败测试中的操作节点，固定模板应用。校验真实路径、拒绝符号链接和歧义，保护所有断言、断言目标、数据、控制流、跳过标记和配置。修改范围或目标语义无法确认则拒绝。服务端只校验结构和记录脱敏 Diff，不渲染执行脚本。
5. POST /ci/repair/attempts 创建记录，PATCH /ci/repair/attempts/{id} 更新状态，POST /ci/repair/attempts/{id}/evidence 上传验证截图，沿用附件限制。全部要求 ci:repair，复核项目、构建、结果、分诊与隔离。记录层级、建议、原因摘要、用量、耗时、验证和 PR。允许 proposed → verified / verify_failed / abandoned，verified → pr_opened。失败、无方案、拒绝和超时都要留记录。幂等重放不重复调用或开 PR。
6. 独立工作目录验证，失败恢复原文件。精确选择同一 project、文件和完整标题，关闭重试，机器读取报告确认恰好 3 次全部通过且无跳过。合并候选后对最终版本重验目标及所有改动文件。无匹配、2/3 或回归失败均禁止开 PR。
7. 可信发布步骤只接收验证通过的变更，每构建最多一个 PR，附前后截图、Diff、验证、层级、Token 和报告链接。回写原评论、报告和 Webhook。禁止自动合并。--no-pr 停在 verified，不伪造链接。

## 验收

- 执行总计划通用验收。双端使用同一组合法和非法操作样例。覆盖跨文件、改断言目标或期望、跳过测试、空匹配、2/3、同文件回归失败、越权和重复提交。
- 本地打开 ui_v2，按 V3-3 上报后执行 `aitp-ci repair --build-id "$BUILD_ID" --max-layer L1 --no-pr`。贴出真实 Diff、验证报告和用量。
- 分别注入 order_500 和 boundary_bug，确认未进入模型修复，直接提交 attempt 也被拒绝。仅在获授权的演示仓库验证实际开 PR 和重放去重。
