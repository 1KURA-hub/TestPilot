# D3 云主机 HTTP 冒烟

1. 使用 Linux 2C4G 主机，安装 Docker Engine、Compose v2、Make、curl 和 OpenSSL。确认 80 端口空闲，云安全组仅向验收来源 IP 开放 TCP 80。HTTP 仅用于临时测试，使用演示数据。
2. 用 `swapon --show` 检查已有 swap。需要补充时，确认磁盘空间足够且文件不存在，在支持 swap 文件的文件系统执行以下命令。

```sh
sudo sh -ec '
  test ! -e /swap-aitp
  umask 077
  dd if=/dev/zero of=/swap-aitp bs=1M count=2048
  chmod 600 /swap-aitp
  mkswap /swap-aitp
  swapon /swap-aitp
  echo "/swap-aitp none swap sw 0 0" >> /etc/fstab
'
swapon --show
```

3. 在服务器项目根目录从 `.env.example` 新建权限 600 的 `.env`，保留已有配置。首次初始化前设置 `POSTGRES_DB`、`POSTGRES_USER`、`POSTGRES_PASSWORD` 和 `JWT_SECRET`，后两项分别使用 `openssl rand -hex 32` 生成。保持 `REDIS_URL=redis://redis:6379/0`、`INTERNAL_TARGET_BASE=http://target:8001`、`PUBLIC_TARGET_BASE=/target`。D3 无需 AI 密钥。
4. 开发编排仅监听回环地址。在服务器副本的 `docker-compose.dev.yml` 中临时将 Nginx 的 `127.0.0.1:80:80` 改成 `0.0.0.0:80:80`，确认安全组限制生效。数据库、Redis 和应用端口保持内网访问。

```sh
docker compose -f docker-compose.dev.yml up -d --build
docker compose -f docker-compose.dev.yml ps
# 等六个容器均 healthy
make migrate && make seed
curl -fsS http://localhost/api/v1/system/health
```

5. 从验收机执行 `curl -fsS http://<ip>/api/v1/system/health`，确认 db、redis、worker、target 均为 ok。结束后执行 `make down`，恢复回环绑定并撤销临时安全组规则。
