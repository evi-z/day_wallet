# Контракт API и семантика

Базовая точка для проверки — синтетический набор `demo/synthetic_data.json` (дата среза `2026-12-21`). Первый контракт — чтение сбережений: `GET /api/v1/savings` и MCP `get_savings`.

## Общие правила

- Валюта — RUB, суммы округляются до копеек.
- Все даты передаются явно: `as_of=YYYY-MM-DD` (по умолчанию сегодня UTC). Прошлый запрос не приписывает прошлому сегодняшний факт.
- `source` сообщает, что сервер видит только синхронизированные с CouchDB документы.
- `source_revisions` содержит `_rev` использованных документов — основа для `expected_rev` при записи.
- Отсутствие факта — `actual: null`, `actualKnown: false`; это не то же самое, что `0`.

## `GET /api/v1/savings?as_of=2026-12-21`

Ожидаемые значения на синтетике:

```json
{
  "today": "2026-12-21",
  "currency": "RUB",
  "accounts": [
    {
      "id": "acc-pillow",
      "name": "Подушка",
      "initialBalance": 100000,
      "allocatedFromIncome": 105000,
      "calculatedBalance": 201500,
      "actual": 200000,
      "actualKnown": true,
      "difference": -1500,
      "placements": [
        {"holdingId": "h-pillow-cash", "placementId": "pl-cash", "placementName": "Наличные", "amount": 50000},
        {"holdingId": "h-pillow-yandex", "placementId": "pl-yandex", "placementName": "Яндекс Сейв", "rate": 14, "amount": 120000},
        {"holdingId": "h-pillow-sber", "placementId": "pl-sber", "placementName": "Сбер", "rate": 12, "amount": 30000}
      ]
    }
  ],
  "totals": {
    "allocatedFromIncome": 130000,
    "calculatedBalance": 226500,
    "actual": 225000,
    "difference": -1500
  },
  "data_completeness": {
    "allAccountsHaveActual": true,
    "unknownActualAccountIds": []
  }
}
```

(В ответе также присутствуют `read_at`, `placements`, `holdings`, `source`, `source_revisions` и остальные счета; полный ожидаемый набор проверяется тестом `backend/tests/test_read_contract.py`.)

## Семантика

| Показатель | Формула |
|---|---|
| Из распределений | взносы из приходов по выбранный период включительно |
| Расчётный остаток | начальный остаток + распределения + корректировки со знаком |
| Факт | сумма текущих размещений счёта; `null`, если размещений нет |
| Разница | факт − расчётный остаток (опциональна, не доказывает расход) |
| Сводка | историческая, по распределениям и корректировкам; факт размещений в неё не входит |

## Запись

Все изменяющие операции требуют `expected_rev` (ревизию CouchDB из последнего чтения), поддерживают `dry_run` и `Idempotency-Key`/`idempotency_key`. Устаревшая ревизия возвращает `409 conflict` с `current_rev`; повтор с тем же ключом и телом возвращает сохранённый результат, с другим телом — `409`. Удаление через API/MCP отсутствует.

Доступные изменения: `update_placement`, `set_holding`, `adjust_savings`, `create_budget_period`, `set_allocations`, `set_daily_expense`; симуляции: `simulate_budget`, `simulate_expense`.

## Границы бюджетного периода

Список и карточка периода в REST и MCP возвращают `date`, `plannedEndDate` и `endDate` в формате YYYY-MM-DD. Обе границы входят в период. При наличии следующего периода фактическое окончание приходится на день до его начала. Если последний период истёк, список возвращает `current_period_id: null`.

При создании можно передать `plannedEndDate` в REST или `planned_end_date` в MCP. Без него сервис рассчитывает окончание по финансовому циклу Бюджета. Окончание раньше начала отклоняется.

## Дневные факты Пульса

В списке периодов доступны `account_id`, `account_name`, `expense_source` и число непривязанных старых периодов `unassigned_count` на уровне ответа. У `get_daily_budget` и `GET /api/v1/pulse/daily-budget` есть параметр `account_id`. Если на дату подходит несколько периодов, ответ содержит `available=false` и причину.

В ручном режиме `days[].fact` равен `null` для пустого дня. Для записи передавайте в `expected_rev` значение `days[].factRev` конкретной даты, включая `null` при создании. Поле `revisions.facts` относится только к дню запроса. В режиме `spending` пустой день даёт 0, компенсация может сделать итог отрицательным. `pending` показывает число не до конца разобранных операций по банковской дате. Ручная запись и её предварительный расчёт через `set_daily_expense` закрыты. Отдельная симуляция гипотетической траты остаётся доступна.
