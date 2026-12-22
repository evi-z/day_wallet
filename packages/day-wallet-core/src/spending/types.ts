/**
 * Модель домена «Траты».
 *
 * Банковское движение и решение пользователя разделены. Исходная дата, знак
 * суммы, валюта, тип и маршрут сохраняются как есть; решение описывает, как
 * операция попадает в дневные итоги. Импорт выгрузок и связь с «Пульсом»
 * подключаются отдельными этапами и не меняют эту модель.
 */

/** Карман — условный бюджет («Жизнь», «Операционка»), а не банковский счёт. */
export type SpendingPocket = {
    id: string
    name: string
    /** Архив скрывает карман из выбора, но сохраняет историю операций */
    archived?: boolean
    createdAt: string
}

export type SpendingViewMode = 'journal' | 'daily'

export type SpendingArticle = { id: string; name: string; archived?: boolean }

export type SpendingSettingsData = {
    articles?: SpendingArticle[]
    pockets: SpendingPocket[]
    /** Выбранные карманы; порядок задаёт колонки сводки */
    selectedPocketIds: string[]
    /** Последний открытый режим: журнал или сводка по дням */
    viewMode?: SpendingViewMode
}

/** Тип банковского движения. Сохраняется отдельно от решения пользователя. */
export type SpendingMovementKind =
    | 'purchase'
    | 'external_transfer'
    | 'between_own'
    | 'card_top_up'
    | 'interest'
    | 'income'
    | 'refund'
    | 'fee'
    | 'cash_withdrawal'
    | 'debit'

export type SpendingPartAction = 'expense' | 'compensation' | 'income'

export type SpendingPart = {
    id: string
    action: SpendingPartAction
    /** Положительная величина доли в рублях */
    amount: number
    /** Дата зачёта в формате YYYY-MM-DD */
    accrualDate: string
    /** Карман (бюджет); отсутствие означает «Без счёта» */
    pocketId?: string
    /** Описательная статья, не влияет на математику */
    articleId?: string
}

export type SpendingDecisionState = 'review' | 'transfer' | 'ignore' | 'resolved' | 'partial'

export type SpendingRemainderHandling = 'exclude' | 'review'

export type SpendingDecision = {
    state: SpendingDecisionState
    parts?: SpendingPart[]
    /**
     * Для resolved с неполной суммой — явно исключённый остаток.
     * Для partial — остаток оставлен к разбору.
     */
    remainder?: SpendingRemainderHandling
}

export type SpendingTransactionData = {
    /** Идентификатор операции внутри spending; документ получает префикс spending_tx: */
    id: string
    /** Оригинальная дата банковской операции YYYY-MM-DD */
    date: string
    /** Название продавца или маршрут */
    title: string
    /** Банковская сумма со знаком, рубли */
    amount: number
    currency: 'RUB'
    /** Тип банковского движения */
    kind: SpendingMovementKind
    /** Источник строки: выгрузка или ручной ввод */
    source?: string
    /** Счёт, карта или маршрут операции */
    route?: string
    /** Заметка к банковской операции, в том числе без распределения. */
    comment?: string
    decision: SpendingDecision
    /** Внешний идентификатор появится при подключении импорта */
    externalId?: string
}
