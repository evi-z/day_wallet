# Модель «Трат» v2

Модель пересобрана вокруг движения денег. Банковская природа, принадлежность сторон,
состояние разбора и бюджетный эффект больше не смешиваются в одном `kind` или в
списке решений. Старые документы v1 читаются без потери результата и переносятся
мигратором на копию базы.

## Сущности

Источник истины типов — `packages/day-wallet-core/src/spending/types.ts`.

### Движение денег (`spending_transaction`)

Обязательные и совместимые поля v1 остаются на месте: `id`, `date`, `title`, `amount`
(знак банковской суммы), `currency`, `source`, `comment`, `externalId`.

Новые слои v2:

- `schemaVersion: 2`;
- `sides: { from?: SpendingSide, to?: SpendingSide }` — стороны необязательны;
- `nature` — банковская природа: `purchase`, `transfer`, `refund`, `fee`, `interest`,
  `cash`, `other`;
- `reviewState` — состояние разбора: `review`, `partial`, `resolved`;
- `effect?` — бюджетный эффект неразделённой операции без частей: `expense`,
  `compensation`, `income`, `none`;
- `parts?` — части операции: `{ id, effect, amount, accrualDate, accountId?, articleId? }`;
- `remainder?` — для частичного или исключённого остатка (`review` или `exclude`);
- `labels?` — метки записи; метки не меняют расчёты;
- `legacy?` — исходные `kind`, `route`, `bankId`, `bankName`, `decision` после миграции.

### Сторона (`SpendingSide`)

```ts
type SpendingSide = {
    role?: 'own' | 'external' | 'unknown'
    name?: string
    bankId?: SpendingBank
    bankName?: string
    financialAccountId?: string
}
```

Неизвестная сторона не получает придуманное имя, счёт или банк. Роль, имя и банк
необязательны. Направление перевода задают `from` и `to`: «моя карта → Иван» и
«Иван → моя карта» различаются сторонами, а не отдельными типами.

### Бюджетный эффект и разбор

`reviewState` и `effect` независимы. «К разбору» — состояние, а не эффект.
`none` («Без влияния») сохраняет запись в журнале и не меняет расходы и доходы.
Внутренний перевод, где обе стороны имеют роль `own`, предлагается как `none`,
но пользователь может выбрать расход, компенсацию или доход.

Части хранят `amount`, `accrualDate`, бюджетный `accountId` и `articleId`. Один платёж
можно разделить на несколько эффектов, в том числе на расход и будущую компенсацию,
не меняя банковскую сумму операции. Неполные и частично разобранные операции
сохраняются и видны как неполные.

### Метки и правила (`spending_settings.rules`)

Правило добавляет метку по банковской природе и точным названиям сторон. Правило
не связывает сущности по совпадению имён и не меняет бюджетный эффект. По умолчанию
есть правило «Автопополнение» для перевода `ПейСейв → Карта Пэй`; его можно
отключить или изменить в настройках. В миграции старый `card_top_up` получает
метку «Автопополнение», а не новый базовый тип.

### Финансовые счета (`spending_settings.financialAccounts`)

Необязательный справочник мест хранения денег: карта, счёт, накопления, наличные,
другое. Остатки и синхронизация банков не обязательны. Ссылки на бюджетный счёт,
статью, сберегательный счёт или Размещение хранятся только как явные необязательные
ID в `links`; по совпадению названий ничего не связывается.

## Совместимость со старой моделью

| Старое поле v1 | Новое представление v2 | Что сохраняется |
| --- | --- | --- |
| `kind: purchase/refund/fee/interest/cash_withdrawal` | `nature` | знак, дата, сумма, источник |
| `kind: external_transfer/between_own/card_top_up` | `nature: transfer` + `sides` | стороны из явной стрелки `→` и полей title/route/bank; без связи со справочниками |
| `kind: income/debit` | `nature: other` | исходный `kind` остаётся в `legacy` |
| `decision.state: resolved` c `parts[].action` | `reviewState: resolved` + `parts[].effect` | части, даты, счета, статьи |
| `decision.state: partial` | `reviewState: partial` + `remainder: review` | части и остаток к разбору |
| `decision.state: review` | `reviewState: review` | запись остаётся к разбору |
| `decision.state: transfer/ignore` | `reviewState: resolved`, `effect: none` | финансовый результат не меняется |
| `route`, `bankId`, `bankName`, `decision` | стороны и/или `legacy` | исходные поля доступны для аудита и отката |

Новые сохранения пишут канонические поля v2 и при необходимости переносят исходные
поля v1 в `legacy`. Старые документы без `schemaVersion: 2` поддерживаются на чтении
через `normalizeSpendingTransaction` в общем ядре и не требуют немедленной миграции
для работы интерфейса.

## Миграция

CLI: `scripts/migrate_spending_v2.mjs`. По умолчанию выполняется dry-run; запись
требует явного `--apply` и обратимого снимка `--snapshot`. При несовпадении старого
и нового расчётов запись останавливается.

```bash
# Dry-run по базе или экспорту
node scripts/migrate_spending_v2.mjs --env-file .env --db <db> --report report.json
node scripts/migrate_spending_v2.mjs --input export.json --report report.json

# Изолированная копия и перенос на неё
node scripts/migrate_spending_v2.mjs --env-file .env \
  --copy-from <source-db> --db <copy-db> --apply \
  --snapshot snapshot.json --report report.json

# Откат из снимка на копию
node scripts/migrate_spending_v2.mjs --env-file .env --db <copy-db> --restore snapshot.json
```

Правила переноса:

- старые `resolved` части получают `effect` из `action`;
- `transfer` и `ignore` становятся `resolved` с `effect: none`;
- `card_top_up` получает `nature: transfer` и метку «Автопополнение», стороны
  выводятся только из явной стрелки, иначе остаются пустыми;
- `between_own` получает стороны `own` из явной стрелки или без имён;
- `external_transfer` выводит стороны из явной стрелки и знака; без стрелки
  внешняя сторона остаётся неизвестной, а отчёт помечает запись для проверки;
- `review` и `partial` остаются к разбору/частично разобранными и попадают в отчёт
  неоднозначностей; неизвестные старые значения также остаются к разбору;
- исходные поля сохраняются в `legacy` и в снимке.

Правила меток могут дополнительно ссылаться на необязательные
`fromFinancialAccountId` и `toFinancialAccountId`. Текстовые `fromName` и `toName`
сохраняются как совместимый fallback. Переименование финансового счёта поэтому
не обязано ломать правило.

Отчёт содержит количества, неоднозначности, неполные стороны и сравнение старого и
нового расчёта: расходы, компенсации, доходы, дневные итоги, счета и результаты
`pulseDays`/периодов Пульса. Для приёмки сравнение выполняется отдельно по всем
операциям и по импортированным строкам `google-sheets`.

## Проверка

```bash
node --test packages/day-wallet-core/tests/*.test.ts
(cd frontend/front_app && node --test tests/*.test.ts && pnpm run typecheck && pnpm run build)
(cd backend && uv run pytest -q)
node scripts/check_spending_journal.cjs
node scripts/check_pulse_lab.cjs
bash scripts/check_pulse_sync.sh
```

Миграция, отчёт и снимок на реальной копии не входят в Git; снимок хранится отдельно
с правами `0600`. Выкладка на прод и переключение Пульса на источник «Из Трат» требуют
отдельного решения Игоря.
