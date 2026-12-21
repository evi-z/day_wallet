# Бюджетирование

- `list_budget_periods` — периоды с итогами; `current_period_id` определяется по дате периода относительно `as_of`.
- `get_budget_period` — приходы, статьи, распределения, `savingsDeltas`, итоги `incomeTotal/allocatedTotal/freeTotal`.
- `get_budget_catalog` — постоянные статьи и подстатьи; статьи периода могут быть связаны с каталогом через `originId`.
- `get_budget_summary` — таблица по выбранному `view` (`working`, `rule:compact`, `rule:savings`, `rule:articles` или `view:<id>`).
- `simulate_budget` — сценарий изменения `allocations` прихода без сохранения.
- `create_budget_period` — новый период; `from_period_id` копирует статьи-заготовки, создавая новые id.
- `set_allocations` — изменение распределений; `mode=merge` дополняет, `replace` заменяет карту прихода.
