# Day Wallet

Day Wallet — self-hosted приложение для личного бюджетирования. Оно помогает распределять доходы, планировать накопления и понимать, сколько можно потратить сегодня. Данные можно хранить локально в браузере или синхронизировать через собственный сервер.

## Возможности

- **Бюджет:** финансовые периоды, приходы, статьи и подстатьи, распределения, постоянный каталог, настраиваемая историческая Сводка.
- **Сбережения:** сберегательные счета, расчётный остаток, учитывающий распределения и корректировки со знаком; размещения (где фактически лежат деньги) с названиями и ставками; фактический остаток и опциональная разница.
- **Пульс:** окно с датами, бюджет, план на выходные и будни, дневные факты, план и остаток на сегодня.
- **Траты:** таблица с секциями и итогами по дням, компактный список и сводка. Учёт, карман, статья, дата зачёта и комментарий редактируются прямо в таблице. Для разделения на части выберите «Разделить…» в меню строки. Импорт выписок и связь с «Пульсом» пока не подключены.
- **Режимы работы:** оффлайн-режим без аккаунта (PouchDB в браузере) и синхронизация с CouchDB через аккаунт.
- **Для агентов:** REST API с OpenAPI, MCP-сервер (`/mcp`), OAuth 2.1 + PKCE для удалённых MCP-клиентов, персональные токены с узкими правами, аудит действий, симуляции и контролируемые изменения с проверкой ревизий и идемпотентностью.

## Архитектура

```
packages/day-wallet-core  — общая финансовая логика на TypeScript (браузер и сервер)
frontend/front_app        — Vue 3 + Quasar + PouchDB
backend                   — FastAPI: аккаунты, права, REST, MCP, доступ к CouchDB
backend/server/worker.mjs — долгоживущий Node-процесс с общим TS-ядром
CouchDB                   — синхронизация пользовательских документов
```

Финансовая математика не дублируется: браузер вызывает TS-ядро напрямую, а FastAPI — через внутренний Node-процесс по JSON-lines IPC. Django/DRF в целевой установке отсутствует.

## Быстрый запуск через Docker Compose

1. Скопируйте `.env.example` в `.env` и задайте пароли/секреты:
   `BACKEND_SECRET_KEY`, `COUCHDB_ADMIN_PASSWORD`, `BACKEND_SUPERUSER_PASSWORD`, при необходимости `BACKEND_PUBLIC_URL`.
2. Запустите:

```bash
docker compose up -d --build
```

Приложение будет доступно на `http://localhost:8122/`. Проверка backend:

```bash
curl http://localhost:8122/api/v1/health
```

Для публичного HTTPS-домена укажите `BACKEND_PUBLIC_URL=https://your-domain` — он используется в OAuth-метаданных. Nginx проксирует `/api`, `/mcp`, `/oauth`, `/.well-known` и `/db` на соответствующие сервисы.

### Безопасные настройки

- `BACKEND_ALLOW_REGISTRATION=false` закрывает открытую регистрацию после создания нужных аккаунтов.
- Задайте сложные `COUCHDB_ADMIN_PASSWORD`, `BACKEND_SECRET_KEY`, `BACKEND_SUPERUSER_PASSWORD`, не коммитьте `.env`.
- Не публикуйте CouchDB (`5984`) наружу: в compose он доступен только на `127.0.0.1`.
- Интеграции отзываются в «Настройки → Интеграции»; отозванный токен теряет доступ сразу.
- Для self-hosting рекомендуется HTTPS-прокси перед `dw-frontend`.

## Локальная разработка

Требуются Node 22.18+ (ветка 22 LTS), pnpm 9.15.9, Python 3.13 + uv, Docker (для CouchDB).

```bash
# CouchDB и backend (пример; данные CouchDB — ваша локальная копия)
docker compose up -d dw-couchdb
cd backend && uv sync --all-groups && uv run uvicorn app.main:app --host 127.0.0.1 --port 8010

# frontend (в отдельном терминале)
cd frontend/front_app && pnpm install --frozen-lockfile && pnpm run dev
```

Vite проксирует `/api`, `/mcp`, `/oauth`, `/.well-known` в backend (`BACKEND_DEV_HOSTNAME:BACKEND_DEV_PORT`) и `/db` в CouchDB `127.0.0.1:${COUCHDB_DEV_PORT:-5984}`. Локальный стенд: `http://localhost:9876/`.

## Проверки

```bash
# Общее ядро
node --test packages/day-wallet-core/tests/*.test.ts

# Frontend
(cd frontend/front_app && pnpm install --frozen-lockfile && pnpm exec quasar prepare && pnpm test && pnpm run typecheck && pnpm run build)

# Backend
cd backend && uv run pytest -q
```

Контракт чтения сбережений и синтетический пример зафиксированы в [docs/CONTRACT.md](docs/CONTRACT.md) и `demo/synthetic_data.json`; архитектурные решения — в [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Демо на синтетических данных

```bash
cd backend && uv run python ../scripts/seed_demo.py --email demo@example.com --password demo1234
```

Скрипт создаёт пользователя (если его нет), CouchDB-пользователя и загружает синтетический бюджет, сбережения, «Пульс» и «Траты» (107 операций, два кармана и длинный журнал для проверки плотности). Реальные финансовые данные в нём отсутствуют. Флаг `--spending-only` загружает только документы раздела «Траты», чтобы проверить его отдельно от «Плана» и «Пульса». Повторный запуск обновляет документы по `_id`.

## Обновление со старой версии (Django/DRF)

Перед обновлением сделайте резервную копию `data/`, `.env` и docker-compose. Проверьте разные логины администраторов приложения и CouchDB по [инструкции обновления](docs/OPERATIONS.md). При старте FastAPI однократно запускает миграцию: пользователи, PBKDF2-хеши паролей, привязка к CouchDB и старые DRF-токены переносятся в новую схему SQLite без изменения старых таблиц. При откате учтите, что старые таблицы не получают последующих изменений доступа. Старые маршруты `/api/v1/auth/register/`, `/auth/login/`, `/auth/user-info/` сохранены для совместимости; Cookie/сессии Django не используются.

## Резервное копирование и восстановление

См. [docs/OPERATIONS.md](docs/OPERATIONS.md). Кратко: остановите сервисы, сохраните каталоги `data/couchdb` и `data/backend` (включая `db.sqlite3`) и `.env`; восстановление — верните каталоги на место и запустите compose. CouchDB-документы можно также выгрузить/загрузить JSON через приложение (экспорт/импорт).

## API, MCP и агенты

- OpenAPI: `/api/v1/openapi.json`, Swagger UI: `/api/v1/docs`.
- MCP: `POST /mcp` (Streamable HTTP, JSON-RPC 2.0), OAuth discovery: `/.well-known/oauth-authorization-server` и `/.well-known/oauth-protected-resource`.
- Инструкции: [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md), универсальный Agent Skill: [skills/day-wallet/SKILL.md](skills/day-wallet/SKILL.md).

## Границы текущей версии

- «Траты» пока работают локальным прототипом: ручной журнал, разбор и сводка по дням. Импорт банковских выписок ЯПей, связь с «Пульсом», REST/MCP для «Трат» и банковские интеграции не входят в этот срез.
- Сервер видит только документы, синхронизированные с CouchDB; данные, оставшиеся только в локальном браузере, агенту недоступны.
- Удаление данных через API/MCP закрыто по умолчанию; запись меняет только явно выбранные поля после проверки `expected_rev`.
- Лицензия и публичный каталог плагинов требуют отдельного решения владельца проекта.
