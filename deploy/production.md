# AITP 生产发布与验收

## 发布镜像

在 GitHub Actions 设置四个仓库 Secrets，分别为 `ACR_HOST`（登录主机，不带协议）、`ACR_NAMESPACE`、`ACR_USERNAME` 和 `ACR_PASSWORD`。在该命名空间准备 api、worker、target、nginx 四个仓库。main 分支通过测试和构建后会推送 Git SHA 与 latest 两个标签。服务器使用同一个 SHA 部署四个镜像，回滚时改回上一次的 SHA 并确认数据库兼容性。

## 首次部署

1. 准备 Linux amd64、Docker Compose v2、Bash、Python 3、curl 与 Certbot。在 2C4G 主机上预留 2 GB swap，检查 `swapon --show`。确认域名解析、80/443 可访问且端口空闲。
2. 同步 `docker-compose.prod.yml`、`.env.example` 和 `deploy/` 至服务器。首次复制 `.env.example` 为 `.env` 并设权限 600。将 `REGISTRY` 设为 ACR 主机与命名空间组成的路径，设置 `IMAGE_TAG`、`SITE_DOMAIN` 和 `PUBLIC_BASE_URL`。分别用 `openssl rand -hex 32` 生成数据库密码和 JWT 密钥。生产脚本不接受开发密码。需要在线 AI 时再配置服务端密钥。
3. 用 `docker login <ACR主机>` 登录只读拉取账号。首次签发可在 Nginx 启动前执行以下命令，已有证书的主机直接核对路径。Nginx 使用 `/etc/letsencrypt/live/$SITE_DOMAIN/{fullchain.pem,privkey.pem}`，挂载整个证书目录以保留 archive 软链接。

```bash
cd /opt/aitp
domain=aitp.example.com  # 替换为 .env 中的真实域名
sudo mkdir -p /var/www/certbot
sudo certbot certonly --standalone -d "$domain"
./deploy/deploy.sh
```

后续发布只需更新版本并执行 `./deploy/deploy.sh`。脚本拉取镜像、等待六个服务健康、执行 Alembic 迁移与幂等种子初始化，然后检查 Nginx、HTTPS 和 API。新建环境使用空白数据库卷，迁移已有数据前先备份。

## 日常维护

首次使用 standalone 签发后，将续期方式改为 webroot，确认 Certbot 的定时器和续期成功后的 reload 钩子已开启。以下示例在安装了 Docker 的服务器上执行。

```bash
sudo certbot reconfigure --cert-name "$domain" --webroot -w /var/www/certbot \
  --deploy-hook 'cd /opt/aitp && docker compose -f docker-compose.prod.yml exec -T nginx nginx -s reload'
sudo certbot renew --dry-run
```

使用具备 Docker 和备份目录权限的账号，在 crontab 加入以下条目，每日 02:15 生成 PostgreSQL 压缩归档。归档目录默认是 `/var/backups/aitp`，可通过 `BACKUP_DIR` 改写。成功验证新归档目录后才清理 7 天前的同名格式备份。单独保护截图卷、证书与密钥。

```cron
15 2 * * * /opt/aitp/deploy/backup.sh
```

用 `pg_restore --list` 查看归档目录。恢复演练使用独立空库，例如在项目根目录执行以下命令，其中 `restore_test` 需预先建立。

```bash
docker compose -f docker-compose.prod.yml exec -T postgres sh -ec \
  'pg_restore -U "$POSTGRES_USER" -d restore_test --exit-on-error' < "$archive"
```

## 负载验证

仅在获授权的测试环境执行。每个 k6 VU 使用一个独立游客并复用 Cookie。20 VU 单 IP 测试需在隔离环境为该 IP 预留至少 20 个每日游客名额，同时执行 30 次 UI 运行另需 3 个名额。默认每日 5 个，按需在测试环境配置 `IP_GUEST_DAILY_LIMIT` 并重新创建 API 容器。脚本将 429 计入错误。每轮切换边界故障后读取历史报告，最后关闭故障。该流程不触发 AI 或新运行。

```bash
export BASE_URL=https://aitp.example.com
k6 inspect deploy/k6/guest_flow.js
k6 run deploy/k6/guest_flow.js --vus 1 --iterations 1
k6 run deploy/k6/guest_flow.js --vus 20 --duration 3m
python3 -m eval.ui_burst --runs 30 --prod --base-url "$BASE_URL"
docker compose -f docker-compose.prod.yml stats --no-stream
docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' "$(docker compose -f docker-compose.prod.yml ps -q worker)"
free -m
```

UI 脚本按默认每游客 10 次配额分配任务，在入口突发额度内并发提交，每秒按项目批量查询结果。提交失败、运行失败或轮询超时都会返回非零退出码。可用 `PUBLIC_BASE_URL` 指定生产地址，未设置时从生产 Compose 读取。
