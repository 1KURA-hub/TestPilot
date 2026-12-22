# UX 重构任务卡（AGY · 以测试人员为中心）

> 给 AGY 的用法：`按 docs/prompts/UX-refactor-agy.md 的 UX-{n} 执行`。每次只做一张卡，做完跑验收并汇报，再进入下一张。
>
> 事实源：`docs/PLAN.md`、`docs/PLAN_V4.md`、`docs/contract/openapi.json`、`docs/UI_DESIGN_SYSTEM.md`（UX-0 修订后版本）。
> 本轮**不新增后端能力**，只重组信息架构、交互和视觉。凡现有契约拿不到的数据，一律展示真实空状态并写入文末「契约缺口清单」，交给 Codex 另排任务，**禁止 mock 数据或硬编码数字冒充完成**。
>
> **已确认决策（2026-12-22）**
> - **设计规范**：`docs/UI_DESIGN_SYSTEM.md` 已获用户批准，于 UX-0 落地修订。
> - **后端契约**：本轮先只做前端，文末「契约缺口清单」暂缓排给 Codex；现有接口拿不到的数据不 mock、不做空壳页。
> - **靶场**：不保留靶场（UX-0 从设计规范移除 `ChaosLabBar`，UX-2 彻底清理 `ChaosLabBar.tsx`、`TargetPage.tsx`、`/target` 路由及 `QuickStartDrawer` 中靶场预设）。
>
> **当前进度（2026-12-22）**
>
> | 卡片 | 状态 | 说明 |
> |---|---|---|
> | UX-0 | ✅ 已完成 | 修订 `docs/UI_DESIGN_SYSTEM.md`（状态点 + 文字、三层信息架构 L1/L2/L3、Indigo 默认主色、移除 `ChaosLabBar` 与冗余顶栏项）；Indigo 默认重点色、`PreferencesContext`、`src/i18n/terms.ts`、`components/ui/` 六个基础组件（`f8447d7`）。 |
> | UX-1 | ✅ 已完成 | [PR #1](https://github.com/1KURA-hub/TestPilot/pull/1)：回归结论三态准确性（`deriveImpactConclusion`）、结果详情按 `passed` / `failed` / `healed` 动态组织、全局顶部栏精简与偏好设置迁移（`c59c407`）。 |
> | UX-2 | ✅ 已完成 | [PR #1](https://github.com/1KURA-hub/TestPilot/pull/1)：清理靶场与未挂载旧页（`20a650a`）、菜单与产品术语重排及旧路由重定向（`cdf6fe3`）。 |
> | UX-3 | ✅ 已完成 | [PR #2](https://github.com/1KURA-hub/TestPilot/pull/2)：AI 用例设计三步流程（描述需求 → 审核场景 → 验证与提交）与只读案例列表（`1bc37b8`）。 |
> | UX-4 | ✅ 已完成 | [PR #3](https://github.com/1KURA-hub/TestPilot/pull/3)：智能回归结论前置、`GitRegressionPanel` 拆分、历史分析直接展示任务冻结内容（`e004c11`）。 |
> | UX-5 | ✅ 已完成 | [PR #4](https://github.com/1KURA-hub/TestPilot/pull/4)：知识库四分类分层、资源详情抽屉、同步记录迁入项目设置、`ActionButton` `aria-disabled` 优化（`ed61794`）。 |
> | UX-6 | ✅ 已完成 | [PR #5](https://github.com/1KURA-hub/TestPilot/pull/5)：项目工作台、访客体验核对、全站视觉统一（10 页可见胶囊 244 → 0、Alert 4 → 0、AntD Card 13 → 0）（`f2ea893`）。 |
> | P0 上线准备 | ✅ 已完成 | 收回只读访客下载 CI 附件权限（`require_auth` → 401）、补齐 `deploy/caddy-aitp.inc` 白名单（`/tasks`、`/design`）、同步 OpenAPI 契约与修复 `main` 后端 pytest、清理 `ci.spec.ts` / `story.spec.ts` 过时靶场步骤并汇总契约缺口清单。 |

---

## 0. 总目标与验收标准

**保留技术深度，降低使用门槛。** 第一次用的人觉得简单，深入使用的人能找到完整证据。

| # | 验收标准 | 检验方式 |
|---|---|---|
| A1 | 新用户 30 秒内知道主要功能 | 工作台首屏有「需要关注」+「快捷操作」，菜单使用测试行业词汇 |
| A2 | 创建测试场景无需理解 Git 快照和工程符号 | AI 用例设计第一步只有「来源 / 需求描述 / 测试类型 / 参考资料」，其余在「高级设置」 |
| A3 | 回归页 5 秒内知道要跑多少条、为什么 | 首屏第一块就是「本次建议执行 N 条」结论句 + 原因 |
| A4 | 报告第一眼看到哪些失败 | 失败用例排在最前，主状态唯一 |
| A5 | 通过的用例不展示失败诊断 | `status=passed` 时不渲染错误类型、失败指纹、可否修复 |
| A6 | 技术人员仍能看完整证据 | 所有被收起的字段都可在「技术信息」折叠区或「显示技术细节」偏好中找到，**不删数据** |
| A7 | 深浅主题一致 | 所有新组件只用 CSS 变量；Dark/Light 截图逐页核对 |
| A8 | 结论准确 | 缺少基线或变更清单时，界面不得出现「变更均已关联测试」等推断性结论 |

### 信息分层（贯穿所有卡片）

| 层级 | 默认可见性 | 内容 |
|---|---|---|
| L1 | 始终展示 | 测试任务、执行结果、失败原因、下一步操作 |
| L2 | 点击展开（「执行详情」「源码」「依赖」「修复详情」） | 用例源码、执行记录、依赖关系、修复差异 |
| L3 | 「技术信息」折叠区；偏好「显示技术细节」打开后默认展开 | SHA、Runner、快照、内部 ID、原始日志、诊断枚举（`full`、`missing_baseline`、`fingerprint`、`sid`、`chunk:*` 等） |

---

## 1. 全局约束（每张卡都适用）

1. 只改 `frontend/`（含 `frontend/e2e/`）。`docs/UI_DESIGN_SYSTEM.md` 的修订只在 UX-0 进行，且需用户批准。
2. 类型只来自 `pnpm gen:api` 生成的 `src/api/schema.d.ts`；不手写 DTO。
3. 旧路由保留为 `<Navigate replace>` 重定向，外链和分享链接 `/r/:token` 不得失效。
4. 每次改动后 Dark / Light 各检查一遍；禁止写死色值，禁止回退 AntD `#1677FF`。
5. 改名导致 E2E 选择器失效时，同步更新 `frontend/e2e/*.spec.ts` 中的文案，**不得删除或放宽断言**；断言语义改变的（例如 A8 修正）要新增断言覆盖新行为。
6. 只读模式：不可提交的表单不渲染提交区，改为一句说明 + 「登录」按钮；禁止「填完才发现不能提交」。
7. 每张卡的验收命令（全部真实运行并在汇报中附输出）：
   ```bash
   cd frontend && pnpm gen:api && git diff --exit-code src/api/schema.d.ts
   cd frontend && pnpm tsc --noEmit
   cd frontend && pnpm build
   cd frontend && pnpm e2e        # 需本地 pnpm dev 或 E2E_BASE_URL；禁止启动 Docker
   ```

---

## UX-0 · 设计规范修订 + 基础组件（P0 前置）

**目的**：现行 `UI_DESIGN_SYSTEM.md` 要求「所有状态一律胶囊」、顶部常驻 `Guest Demo Mode` 胶囊和重点色选择，和本轮方向冲突。先改规范，再改代码，避免违反 AGENTS.md §4。

### 0.1 规范修订（提交用户审阅后再落地）
在 `docs/UI_DESIGN_SYSTEM.md` 新增 / 修订：
- **标签规范**：每行默认最多 1 个主状态，必要时加 1 个辅助状态。状态用「状态点 + 文字」（通过 / 失败 / 运行中 / 待审核 / 修复后通过）。框架、来源、路径、SHA、推断方式等属性改用普通文字或弱化等宽文字，不用胶囊。
- **提示框规范**：`Alert` 只用于需要用户关注或处理的信息；机制说明移到帮助气泡或「了解原理」链接。
- **排版**：页面标题 22–24px，区块标题 16–18px，正文 14px，辅助 12–13px（对比度 ≥ 4.5:1），列表行高 44–52px。
- **卡片**：最多一层嵌套，优先留白和分割线。
- **按钮**：一个操作区只有一个 Primary。
- **顶部栏**：`项目 / 页面` 面包屑 + 「只读模式」状态 + 明暗切换 + 登录/账号。重点色选择移到「偏好设置」。
- 删除 §5 中「`Guest Demo Mode` 胶囊」「Run Suite 常驻主按钮」「`ChaosLabBar`」等与新顶部栏及无靶场决策冲突的条目。

### 0.2 基础组件（`frontend/src/components/ui/`）
| 组件 | 作用 |
|---|---|
| `PageHeader` | 标题 + 一句说明 + 唯一主操作 |
| `StatusBadge` | 状态点 + 文字，枚举：passed / failed / running / pending_review / healed / skipped / flaky_passed |
| `TechDetails` | L3 折叠区，标题统一「技术信息」，受偏好控制默认展开与否 |
| `EmptyState` | 标题 + 原因 + 一个下一步操作；只读模式下下一步改为说明 |
| `ConclusionBanner` | 页面结论区：大字结论 + 一句原因 + 主操作 + 「查看详细原因」 |
| `MetaList` | 替代满屏 `Descriptions`/胶囊的键值文本列表 |

### 0.3 偏好与术语
- `src/contexts/PreferencesContext.tsx`：`showTechDetails`（默认 false）、`accentTone`（从顶部栏迁入），持久化 localStorage。
- `src/i18n/terms.ts`：内部枚举 → 用户文案的唯一映射，例如 `missing_baseline → 缺少可用的对比版本`、`missing_diff → 未获取到有效代码变更记录`、`dynamic_dependency → 部分依赖关系无法确认`、`disposable → 用完即销毁`、`static → 静态推断`。页面禁止直接渲染这些原始枚举（L3 技术信息区除外，可同时显示原值）。

**验收**：通用命令 + 一个组件演示截图（Dark/Light）。本卡不改页面业务逻辑。

---

## UX-1 · 结论准确性 + 报告详情 + 全局顶部栏（P0）

### 1.1 回归结论修正（`components/regression/GitRegressionPanel.tsx`、`gitRegressionUtils.ts`）
在 utils 中新增纯函数 `deriveImpactConclusion(impact)`，返回三态：

| 状态 | 条件 | 结论句 |
|---|---|---|
| `precise` | `!full && baseline && changes.length > 0` | 本次建议执行 {selected} 条测试用例（共 {total} 条，减少 X%） |
| `no_change` | `!full && baseline && changes.length === 0` | 与对比版本相比没有代码变更 |
| `conservative_full` | `full === true` | 本次建议执行全部 {total} 条用例：暂时无法准确判断变更范围，为避免漏测执行全量 |

- 「变更均已关联测试」只在 `precise && candidates.length === 0` 时出现；其余状态隐藏「建议补测」指标或显示「—（无法判断）」。
- 为该函数补单元级断言（可放 E2E 中针对 MSW 场景各覆盖一次：缺基线、无变更、精准）。

### 1.2 测试结果详情按结果组织（`components/ResultDetailDrawer.tsx`）
拆成 `PassedView` / `FailedView` / `HealedView`，由 `status`、`retry_count`、`heals`（`GET /runs/{id}/heals`）、CI 修复证据决定：
- **通过**：标题 + `StatusBadge` + 耗时 / 测试类型 / 执行环境 / 执行次数 + 查看源码；「执行详情」「技术信息」折叠。不渲染错误类型、失败指纹、可否自动修复、数据行 `--`、「未分类」。
- **重试后通过**（`retry_count > 0`）：额外一句「第 N 次执行通过，可能不稳定」并链接 Flaky 治理。
- **失败**：失败原因（`error_message` 人话化）→ 预期 / 实际（有 `steps`/`failed_step` 时）→ 失败现场（仅当存在截图 / 录像 / Trace / 私有附件时渲染对应按钮）→ 错误堆栈、完整日志、技术信息折叠。`triage.repairable` 只在失败时展示为「可尝试自动修复」操作入口。
- **修复后通过**：首行「修复后通过」+ 一句修复说明；修复内容（原定位 → 新定位）与验证结果（首次 / 修复后）全部取真实 heal/repair 记录，无记录则不渲染该区块。
- `test_id`、`sid`、`fingerprint`、Playwright JSON、Project/期望、Attempt # 一律进入 `TechDetails`。

### 1.3 顶部栏与只读提示合并（`layouts/AppLayout.tsx`）
- 顶部栏统一为：`项目 / 页面` 面包屑 ··· `只读模式`（StatusBadge）· 明暗切换 · `[登录]` 或账号菜单。
- 删除整行「当前以只读模式浏览…」横幅、重复的「评测报告」「登录管理」按钮、三色重点色圆点；左下角身份栏只保留账号 / 只读访客一处，不再写「点击登录管理」。
- 评测报告入口迁到工作台（UX-6）。重点色迁到偏好设置。

**验收**：通用命令；附「缺基线」回归页、通过 / 失败 / 修复后通过三种详情的 Dark+Light 截图。

---

## UX-2 · 菜单与术语（P1）

### 新菜单（`AppLayout.tsx` 的 `NAV_GROUPS`）
```
⌂ 工作台                /
测试管理
  测试用例              /cases          （原 Git 用例）
  AI 用例设计           /design         （原 增量测试设计，/scenarios 重定向）
  知识库                /knowledge      （原 RAG 知识库）
测试执行
  测试任务              /tasks          （原 构建报告，/build-groups 重定向）
  智能回归              /regression     （原 变更回归）
质量分析
  测试报告              /runs/latest/report
  修复记录              /repairs        （见下方数据约束）
──────────
⚙ 项目设置              /settings
```
- 「修复记录」：只在能用现有接口聚合真实数据时上线（例如从构建组详情的 CI 修复证据 + `runs/{id}/heals` 聚合）。若需要逐个构建组拉取导致 N+1，先不加菜单，登记到契约缺口清单。**不得做空壳页**。
- 页面标题、面包屑、命令面板搜索同步改名；全局搜索 `RAG`、`增量测试设计`、`变更回归`、`Git 用例`、`构建报告` 确认主界面无残留（技术文档链接除外）。
- 清理未挂路由或已废止的旧页面与组件（含 `ChaosLabBar.tsx`、`TargetPage.tsx`、`App.tsx` 中 `/target` 路由、`QuickStartDrawer` 中靶场预设，以及 `HomePage`、`RunsPage`、`CasesPage` 等），删除前先 grep 确认无引用；同步检查并更新 `e2e/story.spec.ts` 等测试中对 `/target` 的引用，确认为死代码再删除，单独一个提交。

**验收**：通用命令；所有旧路由手动访问一次确认重定向。

---

## UX-3 · AI 用例设计分步骤（P1）

文件：`pages/ScenariosPage.tsx`、`components/scenarios/ScenarioDesignForm.tsx`、`ScenarioReviewPanel.tsx`、`components/generations/*`。

### 步骤条：① 描述需求 → ② 审核场景 → ③ 验证与提交

**① 描述需求（主界面只留这些）**
| 主界面元素 | 映射到 `ScenarioCreate` |
|---|---|
| 设计来源：产品需求 / 接口文档 / 代码变更 | 决定参考资料选择器的默认筛选（`doc_type` = requirement / openapi；代码变更 = 智能回归中的「建议补测」入口带入） |
| 「你想测试什么？」多行输入 + 示例占位 | `requirement` |
| 测试类型：接口测试 / UI 自动化测试 | `kind`，并据此自动匹配 `root` / `framework` |
| ＋添加参考资料（可搜索选择器，展示资料标题与片段） | `approved_refs`（界面不出现 `chunk:12` 字样，L3 中可见） |

**高级设置（默认收起）**：目标仓库（默认当前项目唯一或最近仓库）、测试根（仅在有歧义时提示选择）、知识版本（默认最新可用快照，显示「最新 · 12-20」，SHA 在 L3）、目标文件路径（自动推荐，可改）、清理策略。发现规则移到项目设置。

**模型外发授权**：保留在提交按钮上方，明确列出将发送的内容范围并可展开预览；未勾选时主按钮禁用并说明原因。

**「跳过 AI，手工起草」** 改为次级文字链接放在高级设置底部。

**② 审核场景**
- 当前接口一次请求产出**一个**场景设计（`ScenarioAssessment.design`），因此本卡按「单场景审核卡」实现：目标、前置条件、操作、预期（含依据来源）、清理方式；可编辑、确认或退回。
- 「多场景表格（未登录 / 正常 / 空内容 / 超长）」需要后端支持一次生成多个候选，**登记契约缺口**；在此之前提供「基于此需求再设计一个场景」快捷操作，同一需求下的多个场景以列表展示（数据来自已创建的场景记录，非伪造）。
- `blockers`、`duplicate_sid`、`coverage` 转人话：「已有相似用例：xxx（查看）」「缺少登录夹具，需先补充」。

**③ 验证与提交**：沿用 generations / publication 流程，页面结构改为「验证状态（等待 CI / 验证中 / 通过 / 失败） → 结果摘要 → 提交 Draft PR」，Runner、租约、工作目录等进 L3。

**只读模式**：第 ① 步替换为「已有设计案例」列表（来自真实场景记录）+ 可查看完整审核过程；无记录则空状态说明。

**验收**：通用命令；E2E `v4-scenarios` / `v4-generations` / `v4-publication` 文案同步后全绿。

---

## UX-4 · 智能回归结论前置（P1）

文件：`components/regression/GitRegressionPanel.tsx`（1452 行，拆分为 `RegressionConclusion`、`RegressionTestList`、`RegressionTaskHistory`、`RegressionTechDetails`）。

页面顺序：
1. `PageHeader`：智能回归 · 分析代码变更，推荐本次需要执行的测试用例。
2. **对比版本**：`基线 → 目标` 两个下拉（数据来自 `repositories/{rid}/syncs` 与历史回归），`[重新分析]`。
3. `ConclusionBanner`：使用 UX-1 的 `deriveImpactConclusion`；三个次要数字（变更文件 / 受影响用例 / 建议补测）+ 唯一主按钮「提交回归任务」。全量时次按钮「选择对比版本」「查看详细原因」。
4. 用例列表 Tabs：推荐执行 N | 建议补测 M | 全部用例 T；每行「名称 · 类型 · 查看原因」，原因取 `Selected` 中已有字段，没有则不显示该列。
5. 历史回归任务（折叠或次级区块）。
6. `TechDetails`：`full`、`reasons` 原始码、baseline/commit SHA、root、framework、「受信 CI 调度 / 平台不直接执行仓库代码」机制说明。

删除顶部大蓝框说明，改为标题旁 `?` 帮助气泡。

**只读模式**：默认打开最近一次「有有效基线」的历史分析（`GET /repositories/{rid}/regressions` 中筛选）；没有则展示真实的全量结论与原因，不伪造。

**验收**：通用命令；三种结论状态截图。

---

## UX-5 · 知识库分层（P2）

文件：`pages/KnowledgePage.tsx`、`components/EngineeringKnowledgePanel.tsx`、`SymbolDetailDrawer.tsx`。

- 标题「知识库」，Tabs：**业务资料**（`doc_type` = requirement / rule / insight）、**接口文档**（openapi + `projects/{pid}/specs`）、**历史缺陷**（defect）、**自动化资源**（`repositories/{rid}/knowledge` 的 symbols / notes）。
- 统一列表：名称 · 类型 · 更新时间 · 操作；顶部搜索框 + 唯一主按钮「上传资料」（只读隐藏）。
- 自动化资源列表行只显示「名称 · 类型 · 所属目录 · 详情」，`playwright`、`静态推断`、`清理未知` 等移入详情抽屉；`清理未知` 只在详情中以需处理提示出现。
- 右侧常驻的「团队约定与关联资料」空栏删除，改为选中后打开详情抽屉（签名、参数、源码位置、依赖、清理策略、团队约定、版本）。
- 「同步快照」移到项目设置 → 仓库。

**验收**：通用命令；E2E `v4-knowledge` 同步。

---

## UX-6 · 工作台 + 访客体验 + 视觉统一（P2）

### 6.1 工作台（`/`，替换当前直接渲染 `BuildGroupsPage`）
- `PageHeader`：项目工作台 · 主按钮「发起测试」（只读时隐藏）。
- 指标行：只放能从现有接口真实计算的指标（如用例总数来自 `repositories/{rid}/tests`、最近通过率 / 失败数来自最近构建组 `summary`）。无法计算的（如「待审核修复」若无列表接口）不显示，并登记契约缺口。
- 需要关注：由真实数据生成的 0–3 条事项（最近失败构建、待审核场景、最新回归影响），每条带跳转。
- 最近测试任务表：名称 · 结果 · 通过率 · 耗时 · 时间。
- 快捷操作：AI 设计用例 / 查看测试用例 / 智能回归 / 查看报告；评测报告入口放在这里。
- Token 用量、缓存命中率、模型调用、快照同步状态迁到项目设置 →「系统统计」（复用 `SystemStatsDrawer`）。

### 6.2 访客体验核对
| 页面 | 访客默认看到 |
|---|---|
| 工作台 | 真实执行数据、最近任务、功能入口 |
| 测试用例 | 用例与业务描述 |
| AI 用例设计 | 已有设计案例与审核过程 |
| 智能回归 | 有有效基线的历史分析 |
| 知识库 | 业务资料与自动化资源 |
| 测试报告 | 结论、失败详情、真实修复证据 |
| 项目设置 | 隐藏不可用的管理操作 |

### 6.3 全站视觉审计
- 逐页统计胶囊 / Alert 数量，按 UX-0 规范削减；列表每行 ≤ 1 主状态 + 1 辅助状态。
- 测试用例、测试任务、项目设置页同样应用 `PageHeader`、`MetaList`、`TechDetails`。
- 键盘焦点样式保留并统一。

**验收**：通用命令；全部核心页面 Dark + Light 截图各一张，附胶囊 / Alert 削减前后数量对比。

---

## 排期建议

| 顺序 | 卡片 | 优先级 | 预估 |
|---|---|---|---|
| 1 | UX-0 规范修订 + 基础组件 | P0 前置 | 0.5 天 |
| 2 | UX-1 结论准确 + 报告详情 + 顶部栏 | P0 | 1 天 |
| 3 | UX-2 菜单与术语 | P1 | 0.5 天 |
| 4 | UX-3 AI 用例设计 | P1 | 1.5 天 |
| 5 | UX-4 智能回归 | P1 | 1 天 |
| 6 | UX-5 知识库 | P2 | 1 天 |
| 7 | UX-6 工作台 + 访客 + 视觉统一 | P2 | 1.5 天 |

---

## 契约缺口清单（汇总 PR #1 ~ #5，待下一轮后端排期）

### P1 高优（直接影响访客体验与核心测试流程）

| 缺口 | 来源 | 影响 | 建议后端改造 |
|---|---|---|---|
| 缺少项目级场景列表接口（支持按状态筛选） | UX-3 / UX-6 | 首次访问的访客看不到设计案例；工作台只能提醒本浏览器打开过的待审核场景 | 新增 `GET /projects/{pid}/scenarios` |
| 「CI 指引」工作流缺少 `aitp-ci sync` 步骤 | UX-5 | 按指引接入仓库后，自动化资源长期为空 | 在指引模板中补齐同步步骤 |
| `prose()` 拒绝换行和花括号 | UX-3 | 多数接口文档片段和多行需求文档无法发给 AI | 后端在送模型前自动归一化为单行摘要 |
| 参考资料只接受与需求词重合 Top-10 且不标可用性 | UX-3 | 用户选中的资料可能在提交后才报 422 | 直接采纳用户所选资料，或返回可用标记 |
| 创建场景时不校验目标文件合规/冲突/重复 | UX-3 | 授权生成时才 409 且路径创建后不可改 | 在创建场景时前置校验 |
| `/syncs` 不返回基线和是否有变更清单；无变更与缺清单、有补测候选均转全量 | UX-1 / UX-4 | 无法提前标明可比较基线；真实后端暂时看不到「无变更」和「精准且有补测」结论 | `/syncs` 补基线与 diff 可用标记；区分无变更与缺清单，允许有候选时精准执行 |
| 缺少项目级修复记录列表（heal + CI repair 聚合） | UX-2 / UX-6 | 「修复记录」菜单与工作台「待审核修复」暂不上线 | 新增 `GET /projects/{pid}/repairs` |
| 只读模式无法调用语义搜索；缺少资料全文接口与 `document_id` | UX-5 | 访客搜不全知识库；无法查看资料全文，删资料后需重搜 | 提供只读资料搜索、全文接口及 `document_id` |

### P2 中优（完善统计、治理与可维护性）

| 缺口 | 来源 | 影响 | 建议后端改造 |
|---|---|---|---|
| 一次需求只能生成一个候选场景 | UX-3 | 多场景审核表只能用「再设计一个」代替 | 支持批量生成候选场景 |
| 「仅确认场景」后不能补授权 | UX-3 | 需要重新编辑产生新版本才能生成测试 | 允许对已确认版本补授权 |
| `invalid_source` 不带预期序号；缺乏稳定错误码（多处依赖英文文案） | UX-3 / UX-5 | 后端改措辞易失效；503/429 都是 `cache_only` | 返回稳定错误码与字段定位 |
| 创建回归任务不去重；任务 `failed` 不区分用例失败与环境失败 | UX-4 | 可能重复提交相同范围；只能笼统提示失败原因 | 未执行相同范围去重并补充失败类别 |
| 回归任务缺 `created_at` 与总数/分页；测试任务缺起止耗时；`/runs` 不分页 | UX-4 / UX-6 | 历史只显示编号且最多 30 条；用例耗时只能前端全量汇总 | 补充时间戳、耗时、总数与分页 |
| `/repositories/{rid}/tests` 缺总数与业务描述 | UX-6 | 用例总数需逐页拉取，用例列表只能显示名称和类型 | 返回总数与用例描述 |
| 依赖和团队约定只返回资源编号；团队约定绑定单版本且不能改删 | UX-5 | 需逐个查名；新快照同步后旧约定不可见 | 附带名称/类型/路径；约定跨版本沿用并支持改删 |
| 资料只有 `created_at`；Webhook 投递记录缺时间 | UX-5 / UX-6 | 无法展示真实更新时间与通知发送时间 | 返回 `updated_at` 与投递时间 |
| 缺少项目级 AI 用量（调用次数、缓存命中率） | UX-6 | 系统统计中无法展示项目级 AI 统计 | 提供项目级 AI 用量统计接口 |
| `GET /runs/{id}/heals` 已停用（410） | UX-1 | 前端已改为读取报告接口自带的 `heals` | 后续清理 OpenAPI 文档中的废弃路由标注 |
