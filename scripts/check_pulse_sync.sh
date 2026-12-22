#!/usr/bin/env bash
# Requires the local dev frontend on 9877, a backend venv and Playwright.
set -euo pipefail
cd "$(dirname "$0")/.."
node -e "require('playwright')"
curl -fsS http://127.0.0.1:9877/ >/dev/null
work=$(mktemp -d)
container=''
backend=''
cleanup() {
    if [[ -n "$backend" ]]; then
        kill "$backend" 2>/dev/null || true
        wait "$backend" 2>/dev/null || true
    fi
    if [[ -n "$container" ]]; then docker rm -fv "$container" >/dev/null || true; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
export COUCHDB_USER=admin COUCHDB_ADMIN_USERNAME=admin COUCHDB_HOST=127.0.0.1 COUCHDB_PROTOCOL=http
COUCHDB_PASSWORD=$(openssl rand -hex 24)
export COUCHDB_PASSWORD COUCHDB_ADMIN_PASSWORD="$COUCHDB_PASSWORD"
export BACKEND_DATA_DIR="$work" BACKEND_DB_PATH="$work/app.sqlite3" BACKEND_HUEY_DB_PATH="$work/huey.sqlite3"
export BACKEND_ALLOW_REGISTRATION=true BACKEND_SUPERUSER_USERNAME='' BACKEND_SUPERUSER_PASSWORD=''
export BACKEND_API_PATH=/api/v1
if [[ -z "${CHECK_COUCH_IMAGE:-}" ]]; then
    CHECK_COUCH_IMAGE=$(docker build -q couchdb)
fi
container=$(docker run -d --rm -p 127.0.0.1::5984 -e COUCHDB_USER -e COUCHDB_PASSWORD "$CHECK_COUCH_IMAGE")
COUCHDB_PORT=$(docker port "$container" 5984/tcp | cut -d: -f2)
export COUCHDB_PORT
printf 'user = "admin:%s"\n' "$COUCHDB_PASSWORD" | curl -K - --retry 15 --retry-delay 1 --retry-all-errors -fsS \
    "http://127.0.0.1:$COUCHDB_PORT/_up" >/dev/null
# Let the OS allocate a free listener and pass it to uvicorn.
(
    cd backend
    exec .venv/bin/python -u -c '
import socket, sys, uvicorn
from pathlib import Path
sock = socket.socket()
sock.bind(("127.0.0.1", 0))
Path(sys.argv[1]).write_text(str(sock.getsockname()[1]))
uvicorn.run("app.main:app", fd=sock.fileno(), access_log=False)
' "$work/port"
) >"$work/server.log" 2>&1 &
backend=$!
for _ in {1..100}; do
    if [[ -s "$work/port" ]] && grep -q 'Application startup complete' "$work/server.log"; then
        CHECK_API_PORT=$(cat "$work/port") node scripts/check_pulse_sync.cjs
        exit 0
    fi
    kill -0 "$backend" 2>/dev/null || break
    sleep 0.2
done
cat "$work/server.log" >&2
exit 1
