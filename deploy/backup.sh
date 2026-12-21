#!/usr/bin/env bash
# Example cron (/etc/cron.d/aitp-backup):
# 15 2 * * * root ENV_FILE=/opt/aitp/runtime.env COMPOSE_OVERLAY=docker-compose.2g.yml /opt/aitp/release/deploy/backup.sh >> /var/log/aitp-backup.log 2>&1
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
directory=${BACKUP_DIR:-/var/backups/aitp}
mkdir -p "$directory"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp "$directory/.pgdump.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT

env_file=${ENV_FILE:-}
if [[ -z "$env_file" && -f /opt/aitp/runtime.env ]]; then
    env_file=/opt/aitp/runtime.env
fi

compose_overlay=${COMPOSE_OVERLAY:-}
if [[ -z "$compose_overlay" && "$env_file" == "/opt/aitp/runtime.env" && -f docker-compose.2g.yml ]]; then
    compose_overlay=docker-compose.2g.yml
fi

compose_args=()
if [[ -n "$env_file" ]]; then
    compose_args+=(--env-file "$env_file")
fi
compose_args+=(-f docker-compose.prod.yml)
if [[ -n "$compose_overlay" ]]; then
    compose_args+=(-f "$compose_overlay")
fi

postgres=(docker compose "${compose_args[@]}" exec -T postgres)
"${postgres[@]}" sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6' >"$tmp"
"${postgres[@]}" pg_restore --list <"$tmp" >/dev/null
mv "$tmp" "$directory/aitp-$stamp.dump"
printf 'Saved %s\n' "$directory/aitp-$stamp.dump"
find "$directory" -maxdepth 1 -type f -name 'aitp-????????T??????Z.dump' -mmin +10080 -delete
