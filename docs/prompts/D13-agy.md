> 使用前提：确认 `main` 已包含 D11–D12 完整前后端功能。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.4 演示剧本、§4.2–§4.3 的 D13/P3/P4、§5.1 简历亮点）。严格遵守目录边界：E2E 与前端配置只改 `frontend/`；`README.md` 位于根目录，如用户授权本次可一并创建/更新根目录 `README.md`（不要改动 `backend/`、`target/`、`deploy/`）。

现在执行 **D13 前端 / E2E / 文档任务**，只做以下 3 项交付物，完成后停止：

1. **Playwright E2E 演示剧本守护（`frontend/e2e/story.spec.ts`）**
   - 在 `frontend/package.json` 添加 `e2e` 脚本与 `@playwright/test` 开发依赖（使用环境变量 `E2E_BASE_URL`，默认 `http://localhost:5173`）。
   - 自动化覆盖 `docs/PLAN.md` §2.4 的 9 步演示剧本主流程：
     1. 打开 `/` 点击「一键体验」创建游客沙箱
     2. 进入 `/knowledge` 搜索「订单数量上限」，断言命中规则与 `BUG-0312`
     3. 进入 `/cases` 确认列表可见（可选触发生成草稿与确认）
     4. 检查数据集 Tab 可展示边界行
     5. 进入 `/runs` 运行基线用例并等待 `run_finished`
     6. 进入 `/target` 打开故障开关并确认 iframe 刷新
     7. 进入 `/regression` 计算精准选集并断言压缩比展示
     8. 运行选集并等待结束
     9. 打开在线测试报告 `/runs/:id/report`，导出/复制并校验只读分享页 `/r/:token` 无写按钮

2. **项目门面文档 `README.md`**
   - 撰写简洁有力的求职作品级 `README.md`：
     - 一句话核心叙事：「用故障注入给 AI 能力做自动标注，用测试的方法测 AI。」
     - Mermaid 架构图与 7 大功能 + 报告页闭环图（与 `docs/PLAN.md` 一致）
     - 量化指标表格（先用 `TBD（由 make eval 回填）` 占位，**严禁编造数字**）
     - 本地启动与生产部署简明指令
     - 面试官 3 分钟体验引导 & 关键截图占位路径

3. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
     - 若本地 Docker 与后端完整运行，执行 `cd frontend && pnpm e2e -- story.spec.ts` 并附结果。
