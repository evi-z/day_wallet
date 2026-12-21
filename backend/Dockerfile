FROM node:22-slim AS node_runtime

FROM python:3.13.9-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BACKEND_DATA_DIR=/app/data

RUN apt-get update -y && \
    apt-get install -y --no-install-recommends libstdc++6 && \
    rm -rf /var/lib/apt/lists/*

COPY --from=node_runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=ghcr.io/astral-sh/uv:0.9.12 /uv /uvx /bin/

WORKDIR /app/backend

COPY backend/pyproject.toml ./
RUN uv sync --no-dev

COPY backend/app/ ./app/
COPY backend/server/ ./server/
COPY backend/entrypoint.sh ./
COPY packages/day-wallet-core/ /app/packages/day-wallet-core/

RUN chmod +x /app/backend/entrypoint.sh
ENTRYPOINT ["/app/backend/entrypoint.sh"]
CMD ["/app/backend/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
