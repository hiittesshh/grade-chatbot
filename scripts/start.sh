#!/bin/sh
# Starts both apps in one container: Stage 2 (Python, loopback only) and Next.js (public).
# If either dies, stop the other and exit non-zero so the host restarts the container.

export HIRING_BASE_PATH="${HIRING_BASE_PATH:-/s2}"
VOLUME="${DATA_DIR:-${RAILWAY_VOLUME_MOUNT_PATH:-/data}}"
export DATA_DIR="${DATA_DIR:-$VOLUME}"
export HIRING_HOME="${HIRING_HOME:-$VOLUME/stage2}"
export STAGE2_URL="${STAGE2_URL:-http://127.0.0.1:8600}"
export S4_CHROME_NO_SANDBOX="${S4_CHROME_NO_SANDBOX:-1}"
export HEALTH_REQUIRE_STAGE2="${HEALTH_REQUIRE_STAGE2:-1}"

mkdir -p "$HIRING_HOME" || { echo "[start] cannot create $HIRING_HOME" >&2; exit 1; }

(cd /app/stage2 && exec python -m hiring web --host 127.0.0.1 --port 8600) &
PY_PID=$!
node node_modules/next/dist/bin/next start -H 0.0.0.0 -p "${PORT:-3000}" &
NEXT_PID=$!

stop() {
  kill "$PY_PID" "$NEXT_PID" 2>/dev/null
  wait "$PY_PID" "$NEXT_PID" 2>/dev/null
}
trap 'stop; exit 143' TERM INT

# Poll rather than `wait -n` so this works in plain POSIX sh.
while kill -0 "$PY_PID" 2>/dev/null && kill -0 "$NEXT_PID" 2>/dev/null; do
  sleep 1 &
  wait $!
done

if kill -0 "$PY_PID" 2>/dev/null; then echo "[start] Next.js exited; stopping Stage 2" >&2; else echo "[start] Stage 2 exited; stopping Next.js" >&2; fi
stop
exit 1
