# 测试报告 · Run #12（regression）
> 2026-12-19T08:30:00+00:00 · 耗时 0.12s · 契约 v2.0 · 故障注入：contract_v2

## 1. 概览

| 总数 | 通过 | 自愈通过 | 失败 | 通过率 | 自愈后通过率 | P95 耗时 |
|---|---|---|---|---|---|---|
| 9 | 4 | 1 | 4 | 44.4% | 55.6% | 32 ms |

## 2. 精准选集

选中 9 / 24（压缩 62.5%），Breaking 变更 4 处

- GET /api/orders/{id} 响应字段重命名 $.data.total_amount → $.data.totalAmount
- POST /api/orders 请求字段新增必填 $.currency
- POST /api/orders 响应字段重命名 $.data.total_amount → $.data.totalAmount
- POST /api/orders/{id}/pay 响应字段重命名 $.data.total_amount → $.data.totalAmount

## 3. 失败根因聚类

4 条失败 → 1 个根因，降噪 75.0%

### 🛠 脚本过时 · c1 · 置信度 0.80 · 影响 4 条（含下游 0 条）

- 根因：创建订单请求缺少契约 v2 新增的必填字段 currency，接口返回 422。
- 建议：为 v2 请求补充币种，再验证订单金额与支付流程。
- 关联缺陷：无

## 4. 自愈记录

### 用例 #30 登录并创建订单 第 2 步（field_drift，已验证）

```diff
- $.data.total_amount
+ $.data.totalAmount
```

## 5. 失败用例明细

| 用例 | 类型 | 数据行 | 错误类型 | 信息 | 截图 |
|---|---|---|---|---|---|
| 订单数量边界 | api | — | assertion | status  expected eq 201, got 422 | — |
| 登录、创建并查询订单 | api | — | assertion | status  expected eq 201, got 422 | — |
| 单笔五万元 | api | — | assertion | status  expected eq 201, got 422 | — |
| 订单支付 | api | — | assertion | status  expected eq 201, got 422 | — |

## 6. AI 用量

调用 0 次 · Token 0（输入 0，输出 0） · 缓存命中 0.0%

---
在线报告：[/r/00000000-0000-0000-0000-000000000001](/r/00000000-0000-0000-0000-000000000001)

未配置 PUBLIC_BASE_URL，截图和报告链接使用站内相对路径。
