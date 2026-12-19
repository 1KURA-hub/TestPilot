# D7 · M1 里程碑验收与缓冲检查单（①②③④ 线上全通）

> 今天不加新功能，专注修 Bug、补体验（空状态 / loading / 429 友好提示）、并完成 M1 验收。发现问题后把对应报错贴给 Codex（后端）或 AGY（前端）定向修复。

## 1. 必跑验收命令（逐项打勾）

```bash
# 1) 服务与完整种子 / 缓存预热
make dev && make migrate && make seed && make warm-cache

# 2) RAG 检索必须同时命中业务规则与 BUG-0312
curl -s -c /tmp/c.txt -X POST http://localhost/api/v1/auth/guest | jq .project_id
curl -s -b /tmp/c.txt -X POST http://localhost/api/v1/projects/<pid>/kb/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"订单数量上限","top_k":3}' | jq

# 3) 用例生成 Schema 通过率（首次 ≥ 90%，修复重试后 ≥ 98%，每条含 citations）
docker compose -f docker-compose.dev.yml exec -T api python -m eval.casegen_schema --n 20

# 4) 边界造数：qty 覆盖 0/1/98/99/100 且打开 boundary_bug 后 qty=99 行失败
docker compose -f docker-compose.dev.yml exec -T api python -m eval.datagen --case <order_case_id>

# 5) 基线 24 条用例（18 API + 6 UI）100% 通过
# 在页面勾选全部 active 用例运行（关闭故障开关）→ passed=24, failed=0

# 6) UI 并发防 OOM（20 并发全部完成，0 OOMKilled，worker 峰值 < 1.2GB）
python -m eval.ui_burst --runs 20
docker inspect -f '{{.State.OOMKilled}}' $(docker compose -f docker-compose.dev.yml ps -q worker)
docker stats --no-stream

# 7) 契约与构建
make test && make contract && git diff --exit-code docs/contract/
cd frontend && pnpm tsc --noEmit && pnpm build
```

## 2. 前端体验检查（AGY 缓冲修复参考）

- 未登录直接访问 `/target`、`/knowledge`、`/cases`、`/runs` 时有清晰引导或自动跳转首页一键体验。
- 所有列表/表格有空状态 `Empty`、按钮有 loading 防重复点击。
- 触发 `429` 时提示清晰（含 `Retry-After` 与剩余配额）；`meta.cache_hit=true` 时显示 `⚡缓存命中` 徽标。
- `llm_mode === 'cache_only'` 时顶部栏有明确提示。

## 3. 云服务器冒烟检查

- 按 `deploy/smoke.md` 把当前版本推到测试机，确认公网访问下 ①②③④ 流程与 SSE 实时日志正常。
- 通过后在 Git 打标签：`git tag m1-core-loop`。
