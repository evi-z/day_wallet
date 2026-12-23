# Подключение агентов: REST, MCP, ChatGPT

## REST API

- Базовый путь: `/api/v1`.
- OpenAPI: `/api/v1/openapi.json`, интерактивная документация: `/api/v1/docs`.
- Аутентификация: `Authorization: Token <токен приложения>` или `Authorization: Bearer <персональный/ OAuth токен>`.
- Права: `budget:read`, `budget:write`, `savings:read`, `savings:write`, `pulse:read`, `pulse:write`. Запись подразумевает чтение соответствующего раздела. Права проверяются на сервере для каждой операции.

## MCP

- Адрес: `https://<ваш-домен>/mcp` (локально `http://localhost:8010/mcp` или через Vite `http://localhost:9876/mcp`).
- Транспорт: Streamable HTTP, JSON-RPC 2.0, stateless. Поддерживаются `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`.
- Ресурсы: `daywallet://docs/concepts`, `daywallet://docs/budgeting`, `daywallet://docs/savings`, `daywallet://docs/pulse`, `daywallet://capabilities`.
- Инструменты чтения: `get_capabilities`, `get_financial_overview`, `get_savings`, `get_savings_history`, `list_budget_periods`, `get_budget_period`, `get_budget_catalog`, `get_budget_summary`, `list_pulse_periods`, `get_pulse_period`, `get_daily_budget`, `list_pulse_scenarios`.
- Симуляции: `simulate_budget`, `simulate_expense`, `simulate_pulse`.
- Запись: `update_placement`, `set_holding`, `adjust_savings`, `create_budget_period`, `set_allocations`, `set_daily_expense`, `set_pulse_adjustment`, `save_pulse_scenario`, `apply_pulse_scenario`.
- Сервер видит только синхронизированные документы CouchDB. Перед записью агент должен прочитать документ/ревизию, при необходимости сделать `dry_run`, затем применить изменение с `expected_rev` и `idempotency_key`.

## Персональный токен для Felix / Codex / скрипта

1. Войдите в приложение → «Настройки → Интеграции».
2. Создайте подключение, выберите минимальные права (например, только чтение для аналитики).
3. Скопируйте токен — он показывается один раз.
4. Укажите агенту MCP-адрес и заголовок `Authorization: Bearer <токен>`.

## OAuth для ChatGPT и удалённых MCP-клиентов

Сервер реализует OAuth 2.1 authorization code + PKCE S256, dynamic client registration и refresh token. Метаданные:

- `/.well-known/oauth-authorization-server`
- `/.well-known/oauth-protected-resource`

Для установки только с ChatGPT задайте `BACKEND_PUBLIC_URL=https://<домен>` и `BACKEND_OAUTH_REDIRECT_URI=https://chatgpt.com/connector_platform_oauth_redirect`. Сервер объявляет поддержку RFC 9207 и возвращает `iss`. Проверьте точное совпадение адреса возврата с тем, который показывает ChatGPT. Ограничение адреса применяется и к ранее зарегистрированным OAuth-клиентам. Персональные токены работают независимо.

В ChatGPT откройте «Плагины → Добавить пользовательский сервер MCP», укажите `https://<домен>/mcp` и OAuth с динамической регистрацией. Поля ID и секрета клиента оставьте пустыми. Входите на домене Day Wallet. Выберите «Разрешить только чтение» или «Разрешить чтение и запись», если клиент запросил такие права. Для проверки сначала запросите список прав через `get_capabilities`. Доступность custom MCP в конкретном аккаунте ChatGPT не гарантируется лимитами подписки — проверяйте отдельно. Day Wallet не требует ключ OpenAI.

При отзыве токена в настройках или истечении срока клиент сразу теряет доступ. Секреты и тела финансовых документов не пишутся в логи.
