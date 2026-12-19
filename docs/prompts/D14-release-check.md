# D14 · 最终发布验收、指标回填与冻结清单

> 今天不加新功能，专注：**跑真实指标 → 验证防刷防 OOM → 填进 README 和简历 → 录 3 分钟演示视频 → 冻结发布**。

## 1. 生产环境硬性验收命令（逐项留存输出截图/JSON）

```bash
# 1) 评测门禁（输出 eval/report.json，作为简历数字唯一来源）
make eval
cat eval/report.json | jq '{heal, selection, analysis}'
# 目标阈值：
#   heal.locator.success_rate >= 0.80   heal.false_heal_rate == 0
#   selection.fault_recall == 1.0       selection.compression_ratio >= 0.50
#   analysis.classification_acc >= 0.85 analysis.noise_reduction >= 0.50

# 2) k6 压测（非 AI 接口 p95 < 500ms，错误率 < 1%）
k6 run deploy/k6/guest_flow.js --vus 20 --duration 3m

# 3) 游客 AI 限流 429 验证（非缓存请求超配额返回 429）
for i in $(seq 1 25); do
  curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/c.txt \
    -X POST https://<domain>/api/v1/projects/<pid>/cases/generate \
    -H 'Content-Type: application/json' -d @g_random.json
done | sort | uniq -c

# 4) 30 并发 UI 突发压测（0 OOMKilled，宿主机可用内存 > 300MB）
python -m eval.ui_burst --runs 30 --prod --base-url https://<domain>
docker inspect -f '{{.State.OOMKilled}}' $(docker compose -f docker-compose.prod.yml ps -q worker)
free -m

# 5) HTTPS SSE 长连接与心跳（1s 内出首事件，15s 心跳，5 分钟不断开）
curl -N -b /tmp/c.txt https://<domain>/api/v1/runs/<id>/events

# 6) 故障恢复与过期清理
docker compose -f docker-compose.prod.yml restart redis && sleep 10
curl -s https://<domain>/api/v1/system/health | jq
# 手动将测试游客 expires_at 调为过去时间 → 触发清理任务 → 验证 DB 记录和 /artifacts 目录已删

# 7) 公开只读报告安全检查
curl -s https://<domain>/api/v1/public/reports/<token> | jq .run.id
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<domain>/api/v1/public/reports/<token>  # 期望 405
```

## 2. 简历与文档收尾

- **只填实测数字**：把 `eval/report.json`、`llm_calls` 汇总 SQL、`ui_burst` 和 `k6` 的真实数据填入 `README.md` 和简历亮点（保留统计口径和样本量说明）。
- 准备一个**只读报告分享链接**（`https://<domain>/r/<token>`）附在简历项目链接旁边，面试官免登录即可查看完整报告。
- 录制 1 段 **3 分钟演示视频**（按首页 9 步演示剧本走一遍），以备网络波动或现场演示备用。
- 打正式发布标签：`git tag v1.0.0 && git push --tags`。
