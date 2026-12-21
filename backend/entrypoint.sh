#!/bin/bash

set -euo pipefail

DATA_DIR="${BACKEND_DATA_DIR:-/app/data}"
mkdir -p "$DATA_DIR"

cd /app/backend
uv run python -m app.migrate

exec "$@"
