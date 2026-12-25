/**
 * Модель домена «Траты».
 *
 * v2 разделяет независимые слои:
 * - движение денег: необязательные стороны from / to, банковская природа;
 * - решение пользователя: состояние разбора, бюджетный эффект и части;
 * - метки и правила: не влияют на расчёты.
 *
 * Старые документы без `schemaVersion: 2` поддерживаются на чтении через
 * normalizeSpendingTransaction и переносятся мигратором.
 */

export type { ExpenseAccount } from '../accounts.ts'

export type SpendingViewMode = 'table' | 'daily'

export type SpendingArticle = { id: string; name: string; archived?: boolean }

export type SpendingNature =
    | 'purchase'
    | 'transfer'
    | 'refund'
    | 'fee'
    | 'interest'
    | 'cash'
    | 'other'

export type SpendingBudgetEffect = 'expense' | 'compensation' | 'income' | 'none'

export type SpendingPartAction = 'expense' | 'compensation' | 'income'

export type SpendingReviewState = 'review' | 'partial' | 'resolved'

export type SpendingSideRole = 'own' | 'external' | 'unknown'

export type SpendingBank = 'sber' | 'tbank' | 'alfa' | 'yandex' | 'ozon' | 'wb'

export type SpendingSide = {
    /** Роль необязательна: неизвестная сторона не получает роль по догадке. */
    role?: SpendingSideRole
    name?: string
    bankId?: SpendingBank
    bankName?: string
    /** Явная необязательная ссылка на финансовый счёт. Не выводится по имени. */
    financialAccountId?: string
}

export type SpendingSides = {
    from?: SpendingSide
    to?: SpendingSide
}

export type SpendingPart = {
    id: string
    /** Бюджетный эффект части. Для старых документов на чтении берётся из action. */
    effect?: SpendingBudgetEffect
    /** Устаревший синоним effect для совместимости со старыми документами. */
    action?: SpendingPartAction
    /** Положительная величина доли в рублях */
    amount: number
    /** Дата зачёта в формате YYYY-MM-DD */
    accrualDate: string
    /** Счёт (бюджет); отсутствие означает «Без счёта» */
    accountId?: string
    /** Описательная статья, не влияет на математику */
    articleId?: string
}

export type NormalizedSpendingPart = SpendingPart & { effect: SpendingBudgetEffect }

export type SpendingDecisionState = 'review' | 'transfer' | 'ignore' | 'resolved' | 'partial'

export type SpendingRemainderHandling = 'exclude' | 'review'

/** Устаревшее решение v1; сохраняется в legacy-снимке миграции. */
export type SpendingDecision = {
    state: SpendingDecisionState
    parts?: SpendingPart[]
    remainder?: SpendingRemainderHandling
}

/** Устаревший банковский тип v1; после миграции остаётся только в legacy. */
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

export type SpendingLabelSource = 'user' | 'rule' | 'migration'

export type SpendingLabel = {
    id: string
    name: string
    source?: SpendingLabelSource
    ruleId?: string
}

export type SpendingRuleMatch = {
    nature?: SpendingNature
    fromName?: string
    toName?: string
    /** Необязательная устойчивая привязка к финансовым счетам. */
    fromFinancialAccountId?: string
    toFinancialAccountId?: string
}

/** Прозрачное правило метки. Оно не меняет бюджетный эффект и не связывает сущности. */
export type SpendingRule = {
    id: string
    name: string
    enabled?: boolean
    match: SpendingRuleMatch
    label: string
}

export type SpendingFinancialAccountKind = 'card' | 'checking' | 'savings' | 'cash' | 'other'

/** Явные необязательные ID связей финансового счёта с другими разделами. */
export type SpendingFinancialAccountLinks = {
    budgetAccountId?: string
    budgetArticleId?: string
    savingsAccountId?: string
    placementId?: string
}

/** Пользовательский финансовый счёт без обязательного остатка и синхронизации. */
export type SpendingFinancialAccount = {
    id: string
    name: string
    kind?: SpendingFinancialAccountKind
    bankId?: SpendingBank
    bankName?: string
    archived?: boolean
    links?: SpendingFinancialAccountLinks
}

export type SpendingLegacySnapshot = {
    kind?: SpendingMovementKind
    route?: string
    bankId?: SpendingBank
    bankName?: string
    decision?: SpendingDecision
}

export type JournalFilter = {
    /** Новый фильтр по банковской природе. */
    natures?: SpendingNature[]
    /** Новый фильтр по бюджетному эффекту. */
    effects?: SpendingBudgetEffect[]
    /** Фильтр по имени или ID метки. */
    labels?: string[]
    amount?: { limit: number, direction: 'both' | 'in' | 'out' }
    keepReview: boolean
    /** Совместимость со старыми сохранёнными настройками. */
    kinds?: SpendingMovementKind[]
    decisions?: ('transfer' | 'ignore')[]
}

export type SpendingSettingsData = {
    journalFilter?: JournalFilter
    articles?: SpendingArticle[]
    /** Нет фильтра — все активные. Пустой список — только без счёта. */
    selectedAccountIds?: string[]
    /** Последний открытый режим: журнал или сводка по дням */
    viewMode?: SpendingViewMode
    financialAccounts?: SpendingFinancialAccount[]
    rules?: SpendingRule[]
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
    /** Как запись попала в журнал. Старые записи могут не иметь источника. */
    source?: 'manual' | 'google-sheets' | 'demo' | 'Демо'
    /** Заметка к банковской операции, в том числе без распределения. */
    comment?: string
    /** Идентификатор операции в исходной системе */
    externalId?: string

    /** Признак документа модели v2. */
    schemaVersion?: 2
    sides?: SpendingSides
    nature?: SpendingNature
    reviewState?: SpendingReviewState
    /** Бюджетный эффект для операции без частей (например, «без влияния»). */
    effect?: SpendingBudgetEffect
    parts?: SpendingPart[]
    remainder?: SpendingRemainderHandling
    labels?: SpendingLabel[]
    /** Исходные поля v1, сохранённые мигратором для аудита и обратимости. */
    legacy?: SpendingLegacySnapshot

    /** Поля v1 для чтения старых документов. Новые сохранения их не пишут. */
    kind?: SpendingMovementKind
    route?: string
    bankId?: SpendingBank
    bankName?: string
    decision?: SpendingDecision
}

export type NormalizedSpendingTransaction = SpendingTransactionData & {
    schemaVersion: 2
    sides: SpendingSides
    nature: SpendingNature
    reviewState: SpendingReviewState
    parts: NormalizedSpendingPart[]
    labels: SpendingLabel[]
}
