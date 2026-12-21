#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${1:?Specify release tag}
for service in api worker target nginx; do
    case "$service" in
        api) path=backend; file=backend/Dockerfile ;;
        worker) path=backend; file=backend/Dockerfile.worker ;;
        target) path=target; file=target/Dockerfile ;;
        nginx) path=.; file=deploy/edge.Dockerfile ;;
    esac
    DOCKER_BUILDKIT=0 docker build --memory 384m --memory-swap 512m --cpu-period 100000 --cpu-quota 70000 -f "$file" -t "aitp-local/$service:$tag" "$path"
done
