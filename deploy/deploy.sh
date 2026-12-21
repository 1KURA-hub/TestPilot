#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
compose=(docker compose -f docker-compose.prod.yml)
"${compose[@]}" config -q
# Read Compose's resolved values without sourcing .env as shell code or printing secrets.
base_url=$("${compose[@]}" config --format json | python3 -c '
import json, sys
from urllib.parse import urlsplit
services = json.load(sys.stdin)["services"]
env = services["api"]["environment"]
if not env["POSTGRES_PASSWORD"] or env["POSTGRES_PASSWORD"] == "aitp_dev" or not env["JWT_SECRET"]:
    sys.exit("Set a production POSTGRES_PASSWORD and JWT_SECRET")
url = env["PUBLIC_BASE_URL"].rstrip("/")
domain = services["nginx"]["environment"]["SITE_DOMAIN"]
if not domain or domain == "aitp.example.com" or urlsplit(url).scheme != "https" or urlsplit(url).hostname != domain:
    sys.exit("Set SITE_DOMAIN and its matching HTTPS PUBLIC_BASE_URL")
print(url)
')
"${compose[@]}" pull
"${compose[@]}" up -d --no-build --wait --wait-timeout 180
"${compose[@]}" exec -T api alembic upgrade head
"${compose[@]}" exec -T api python -m seeds.full
"${compose[@]}" exec -T nginx nginx -t
curl --fail --silent --show-error --max-time 10 --retry 3 "$base_url/api/v1/system/health" |
    python3 -c 'import json,sys
status=json.load(sys.stdin)
print(status)
if any(status.get(k)!="ok" for k in ("db","redis","worker","target")):
    sys.exit("Unhealthy services")'
curl --fail --silent --show-error --max-time 10 "$base_url/" -o /dev/null
"${compose[@]}" ps
