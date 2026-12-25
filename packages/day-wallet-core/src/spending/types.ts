/**
 * Модель домена «Траты».
 *
 * Банковское движение и решение пользователя разделены. Исходная дата, знак
 * суммы, валюта, тип и маршрут сохраняются как есть; решение описывает, как
 * операция попадает в дневные итоги. Импорт выгрузок и связь с «Пульсом»
 * подключаются отдельными этапами и не меняют эту модель.
 */

export type { ExpenseAccount } from '../accounts.ts'

export type SpendingViewMode = 'table' | 'daily'

export type SpendingArticle = { id: string; name: string; archived?: boolean }

export type JournalFilter = {
    kinds: SpendingMovementKind[]
    decisions: ('transfer' | 'ignore')[]
    amount?: { limit: number, direction: 'both' | 'in' | 'out' }
    keepReview: boolean
}

export type SpendingSettingsData = {
    journalFilter?: JournalFilter
    articles?: SpendingArticle[]
    /** Нет фильтра — все активные. Пустой список — только без счёта. */
    selectedAccountIds?: string[]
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
    /** Счёт (бюджет); отсутствие означает «Без счёта» */
    accountId?: string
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

export type SpendingBank = 'sber' | 'tbank' | 'alfa' | 'yandex' | 'ozon' | 'wb'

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
    /** Как запись попала в журнал. Старые записи могут не иметь источника. */
    source?: 'manual' | 'google-sheets' | 'demo' | 'Демо'
    /** Счёт, карта или маршрут операции */
    route?: string
    /** Для внешнего перевода — банк контрагента. Не определяет способ учёта. */
    bankId?: SpendingBank
    /** Свободное название банка, только если нет bankId. */
    bankName?: string
    /** Заметка к банковской операции, в том числе без распределения. */
    comment?: string
    decision: SpendingDecision
    /** Идентификатор операции в исходной системе */
    externalId?: string
}
