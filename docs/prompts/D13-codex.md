请先阅读 `AGENTS.md` 和 `docs/PLAN.md`（重点 §1.4 内存预算、§4.2–§4.3 的 D13/P4、§5.2 三大部署坑）。严格遵守目录边界：不要修改 `frontend/`（`docker-compose.prod.yml` 和 CI 中通过构建步骤产出前端静态包即可）。

现在执行 **D13 后端 / 部署任务**，只做以下 5 项交付物，完成后停止：

1. **生产编排 `docker-compose.prod.yml`**
   - 6 容器：`postgres / redis / api / worker / target / nginx`（**无常驻 Node 进程**，前端静态文件挂进 Nginx）。
   - 严格按 `docs/PLAN.md` §1.4 设置每个容器的 `mem_limit`、`healthcheck`、`restart: unless-stopped` 和日志轮转（`logging: { driver: json-file, options: { max-size: "10m", max-file: "3" } }`）。
   - `redis` 强制 `--maxmemory 128mb --maxmemory-policy noeviction`；`worker` 使用 `Dockerfile.worker`、`shm_size: 1gb`、`init: true`；镜像地址使用 `${REGISTRY:-...}` 变量，支持直接从阿里云 ACR `pull`。

2. **生产 Nginx `deploy/nginx.prod.conf`**
   - 支持 HTTPS / certbot 证书路径占位（附带 HTTP → HTTPS 跳转模板，且保留 `/.well-known/acme-challenge/`）。
   - **L1 限流**：`limit_req_zone` 配置 `/api/` 每 IP `10r/s`（burst 20）、AI 路由（`cases/generate`、`datasets/generate`、`analysis`）每 IP `1r/s`。
   - **SSE 防缓冲与长超时**：`/api/v1/runs/.*/events` 配置 `proxy_buffering off; proxy_cache off; proxy_read_timeout 3600s; proxy_http_version 1.1; proxy_set_header Connection "";`。
   - **AI 同步路由超时**：`proxy_read_timeout 120s`。
   - 开启 `gzip`、挂载 `/artifacts/`（`nosniff` + `sandbox` CSP）、前端 SPA `try_files $uri /index.html;`。

3. **CI/CD 与运维脚本**
   - `.github/workflows/deploy.yml`：运行 `pytest` 与 `pnpm build` → 构建 `api`、`worker`、`target` 与前端静态包/nginx 镜像 → 推送阿里云 ACR（使用 GitHub Secrets，不硬编码凭证；不在 4G 服务器上构建）。
   - `deploy/deploy.sh`：`docker compose -f docker-compose.prod.yml pull && up -d && exec api alembic upgrade head` + 健康检查冒烟。
   - `deploy/backup.sh`：每日 `pg_dump` 压缩备份并清理 7 天前旧备份。

4. **压测与混沌脚本**
   - `deploy/k6/guest_flow.js`：模拟游客创建 → 查用例 → 切换故障 → 查报告，断言非 AI 接口 `p95 < 500ms` 且错误率 `< 1%`。
   - 升级 `eval/ui_burst.py` 支持 `--prod` 与 `--runs 30`、`--base-url`。

5. **验收**
   - 交付前必须真实运行并贴出结果：
     - `docker compose -f docker-compose.prod.yml config -q`（校验 Compose 语法）
     - `make test`
     - 若本地已装 `k6` 或 `nginx`，运行语法检查与冒烟校验；否则说明如何在云端运行。
