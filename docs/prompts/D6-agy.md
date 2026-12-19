> 使用前提：确认 Codex 已完成 D6 并提交了最新的 `docs/contract/openapi.json`。

请先阅读 `AGENTS.md`、`docs/PLAN.md`（重点 §2.4、§3.2、§4.2 的 D6）以及最新的 `docs/contract/openapi.json`。严格遵守目录边界：**只允许修改 `frontend/`**。

现在执行 **D6 前端任务**，只做以下 4 项交付物，完成后停止：

1. **同步契约与 MSW Mock**
   - 运行 `pnpm gen:api` 更新 `src/api/schema.d.ts`。
   - 补齐 `POST /cases/:id/datasets/generate`、`GET /cases/:id/datasets`、`PUT /datasets/:id` 的 MSW mock。

2. **数据工厂 Tab（集成进 `/cases` 编辑器抽屉）**
   - 新增「测试数据」Tab：
     - 顶部策略多选（`boundary / equivalence / invalid / linked`）+ `use_llm` 开关（「结合业务规则 AI 抽取约束」）+「生成测试数据」按钮。
     - 展示返回 `meta` 徽标（`⚡缓存命中`、Token、耗时）。
     - 可编辑表格：行名 `name`、类别 `category`（按类别着色 Tag）、输入值 JSON `values`、期望状态码 `expect.status`；支持新增行、删除行、修改后点击「保存数据集」（`PUT /datasets/{id}`）。

3. **执行中心选项与截图灯箱升级（`/runs`）**
   - 运行表单增加两个开关：`use_datasets`（启用数据驱动展开）和 `heal_enabled`（启用自愈，默认开启；D9 后后端生效）。
   - 在 **结果详情抽屉** 中接入 UI 失败截图预览（使用 AntD `Image` 组件支持点击放大灯箱）及 DOM 快照链接（若有 `artifacts.screenshot` / `artifacts.dom_snapshot`）。

4. **构建与验收**
   - 交付前必须真实运行并附上结果：
     - `cd frontend && pnpm gen:api`
     - `cd frontend && pnpm tsc --noEmit`
     - `cd frontend && pnpm build`
