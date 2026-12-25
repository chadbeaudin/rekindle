#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

DATA_DIR="${DATA_DIR:-$SCRIPT_DIR/data}"
PID_FILE="${PID_FILE:-$DATA_DIR/rekindle.pid}"
LOG_FILE="${LOG_FILE:-$DATA_DIR/rekindle.log}"

mkdir -p "$DATA_DIR"

stop_pid() {
  local pid="$1"
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 20); do
      kill -0 "$pid" 2>/dev/null || return 0
      sleep 0.1
    done
    kill -9 "$pid" 2>/dev/null || true
  fi
}

if [[ -f "$PID_FILE" ]]; then
  OLD_PID="$(cat "$PID_FILE" || true)"
  if [[ -n "$OLD_PID" ]]; then
    stop_pid "$OLD_PID"
  fi
  rm -f "$PID_FILE"
fi

if [[ "$PID_FILE" == "$SCRIPT_DIR/data/rekindle.pid" ]]; then
  while IFS= read -r pid; do
    [[ -n "$pid" ]] && stop_pid "$pid"
  done < <(pgrep -f "$SCRIPT_DIR/dist/server/src/index.js" || true)
fi

if [[ ! -f "$SCRIPT_DIR/dist/server/src/index.js" ]]; then
  npm run build:server
fi

nohup node --env-file-if-exists=.env "$SCRIPT_DIR/dist/server/src/index.js" >> "$LOG_FILE" 2>&1 &
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"
disown "$NEW_PID" 2>/dev/null || true

sleep 0.5
if ! kill -0 "$NEW_PID" 2>/dev/null; then
  echo "Rekindle failed to start. Recent log:" >&2
  tail -n 20 "$LOG_FILE" >&2 || true
  exit 1
fi

echo "Rekindle started (PID $NEW_PID). Logs: $LOG_FILE"
