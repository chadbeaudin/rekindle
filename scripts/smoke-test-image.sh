#!/usr/bin/env bash
set -euo pipefail

IMAGE="$1"
DATA_DIR="$(mktemp -d)"
CONTAINER="rekindle-smoke-$$"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker run --rm -v "$DATA_DIR:/data" --entrypoint sh "$IMAGE" -c 'rm -rf /data/*'
}
trap cleanup EXIT

# Reproduces an upgrade from an image that ran as root.
docker run --rm -v "$DATA_DIR:/data" --entrypoint sh "$IMAGE" -c \
  'node -e "new (require(\"node:sqlite\").DatabaseSync)(\"/data/rekindle.db\").exec(\"CREATE TABLE legacy (id)\")" && chown -R root:root /data && chmod 755 /data'

docker run -d --name "$CONTAINER" -v "$DATA_DIR:/data" -e API_TOKEN="$(openssl rand -hex 24)" "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$CONTAINER" node -e "fetch('http://127.0.0.1:3456/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    server_uid="$(docker exec "$CONTAINER" sh -c "awk '/^Uid:/ {print \$2}' /proc/1/status")"
    if [[ "$server_uid" == "0" ]]; then
      echo "Server is running as root" >&2
      exit 1
    fi
    echo "Image is healthy and running as uid $server_uid"
    exit 0
  fi
  sleep 1
done

docker logs "$CONTAINER" >&2
exit 1
