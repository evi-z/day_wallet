import type {
    SpendingPart,
    JournalFilter,
    SpendingPartAction,
    ExpenseAccount,
    SpendingTransactionData,
    SpendingBudgetEffect,
    SpendingNature,
} from './types.ts'
import {
    legacyActionToEffect,
    legacyKindToNature,
    normalizeSpendingPart,
    normalizeSpendingTransaction,
    resolveSpendingLabels,
    spendingTransactionParts,
} from './normalize.ts'

export const roundSpendingMoney = (value: number): number => Math.round(value * 100) / 100

export const parseSpendingAmount = (input: string): number | undefined => {
    const raw = input.trim().replace(/^−/, '-').replace(',', '.')
    if (!/^[+-]?\s*(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.\d{1,2})?$/.test(raw)) return undefined
    const cents = Math.round(Number(raw.replace(/\s/g, '')) * 100)
    return Number.isSafeInteger(cents) && cents !== 0 ? cents / 100 : undefined
}

const toNumber = (value: unknown): number => {
    const num = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(num) ? num : 0
}

export const isSpendingIsoDate = (value?: string): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year!, month! - 1, day!)
    return date.getFullYear() === year && date.getMonth() === month! - 1 && date.getDate() === day
}

export const transactionMagnitude = (
    transaction: Pick<SpendingTransactionData, 'amount'>,
): number => roundSpendingMoney(Math.abs(toNumber(transaction.amount)))

export const sumSpendingParts = (parts: SpendingPart[] | undefined | null): number =>
    roundSpendingMoney((parts ?? []).reduce((sum, part) => sum + Math.max(0, toNumber(part.amount)), 0))

/** Остаток банковской суммы, который ещё не покрыт частями решения. */
export const transactionRemainder = (
    transaction: Pick<SpendingTransactionData, 'amount' | 'decision' | 'parts' | 'effect' | 'reviewState'>,
): number => {
    const normalized = normalizeSpendingTransaction(transaction as SpendingTransactionData)
    const parts = normalized.reviewState === 'review' ? [] : normalized.parts
    const remainder = transactionMagnitude(normalized) - sumSpendingParts(parts)
    return roundSpendingMoney(Math.max(0, remainder))
}

export const isUnreviewedTransaction = (
    transaction: Pick<SpendingTransactionData, 'amount' | 'decision' | 'parts' | 'effect' | 'reviewState'>,
): boolean => {
    const normalized = normalizeSpendingTransaction(transaction as SpendingTransactionData)
    if (normalized.reviewState === 'review') return transactionMagnitude(normalized) > 0
    if (normalized.reviewState === 'partial') return transactionRemainder(normalized) > 0.004
    return false
}

export const unreviewedAmount = (
    transaction: Pick<SpendingTransactionData, 'amount' | 'decision' | 'parts' | 'effect' | 'reviewState'>,
): number => {
    const normalized = normalizeSpendingTransaction(transaction as SpendingTransactionData)
    if (normalized.reviewState === 'review') return transactionMagnitude(normalized)
    if (normalized.reviewState === 'partial') return transactionRemainder(normalized)
    return 0
}

/**
 * Знак решения не совпадает с банковским знаком. Это не запрет: так,
 * входящая сторона перевода может быть расходом, но пользователю нужно
 * показать обе величины и предупредить о возможном повторе.
 */
export const hasSpendingSignMismatch = (
    transaction: Pick<SpendingTransactionData, 'amount'>,
    part: Pick<SpendingPart, 'action' | 'effect'>,
): boolean => {
    const bank = roundSpendingMoney(toNumber(transaction.amount))
    if (bank === 0) return false
    const effect = part.effect ?? legacyActionToEffect(part.action)
    if (effect === 'expense') return bank > 0
    if (effect === 'compensation' || effect === 'income') return bank < 0
    return false
}

export const transactionHasSignMismatch = (
    transaction: Pick<SpendingTransactionData, 'amount' | 'decision' | 'parts' | 'effect' | 'reviewState'>,
): boolean => {
    const normalized = normalizeSpendingTransaction(transaction as SpendingTransactionData)
    return spendingTransactionParts(normalized).some(part => hasSpendingSignMismatch(normalized, part))
}

export const suggestSpendingAction = (
    amount: number,
): Extract<SpendingPartAction, 'expense' | 'compensation'> =>
    roundSpendingMoney(toNumber(amount)) < 0 ? 'expense' : 'compensation'

export type SpendingSummaryPart = {
    transactionId: string
    transactionTitle: string
    transactionComment?: string
    transactionDate: string
    bankAmount: number
    kind: SpendingNature
    part: SpendingPart & { effect: SpendingBudgetEffect }
    signMismatch: boolean
}

export type SpendingSummaryUnreviewedItem = {
    transactionId: string
    transactionTitle: string
    transactionDate: string
    bankAmount: number
    unreviewedAmount: number
    kind: SpendingNature
    partial: boolean
}

export type SpendingSummaryBucket = {
    expenses: number
    compensations: number
    net: number
    parts: SpendingSummaryPart[]
}

export type SpendingSummaryDay = {
    date: string
    accounts: Record<string, SpendingSummaryBucket>
    withoutAccount: SpendingSummaryBucket
    income: number
    incomeParts: SpendingSummaryPart[]
    unreviewedDebits: number
    unreviewedCredits: number
    unreviewedItems: SpendingSummaryUnreviewedItem[]
}

export type SpendingSummaryTotals = {
    expenses: number
    compensations: number
    net: number
    income: number
    unreviewedDebits: number
    unreviewedCredits: number
    unreviewedCount: number
}

export type SpendingSummary = {
    accountIds: string[]
    accounts: Array<{
        id: string
        name: string
        color: string
        archived?: boolean
        bucket: SpendingSummaryBucket
    }>
    withoutAccount: SpendingSummaryBucket
    income: number
    incomeParts: SpendingSummaryPart[]
    unreviewedDebits: number
    unreviewedCredits: number
    unreviewedCount: number
    unreviewedItems: SpendingSummaryUnreviewedItem[]
    days: SpendingSummaryDay[]
    totals: SpendingSummaryTotals
}

export const emptySpendingBucket = (): SpendingSummaryBucket => ({
    expenses: 0,
    compensations: 0,
    net: 0,
    parts: [],
})

export const countedParts = (tx: SpendingTransactionData) =>
    spendingTransactionParts(tx)

export const applyPartToBucket = (bucket: SpendingSummaryBucket, part: SpendingPart): void => {
    const amount = roundSpendingMoney(Math.max(0, toNumber(part.amount)))
    if (!amount) return
    const effect = normalizeSpendingPart(part).effect
    if (effect === 'expense') bucket.expenses = roundSpendingMoney(bucket.expenses + amount)
    else if (effect === 'compensation') bucket.compensations = roundSpendingMoney(bucket.compensations + amount)
    else return
    bucket.net = roundSpendingMoney(bucket.expenses - bucket.compensations)
}

const inRange = (date: string, from?: string, to?: string): boolean => {
    if (from && date < from) return false
    if (to && date > to) return false
    return true
}

export type SpendingSummaryOptions = {
    from?: string
    to?: string
    /**
     * Счета, которые попадут в сводку, в нужном порядке.
     * Без списка берутся все активные счета.
     */
    accountIds?: string[]
}

const createSummaryDay = (date: string, accountIds: string[]): SpendingSummaryDay => ({
    date,
    accounts: Object.fromEntries(accountIds.map(id => [id, emptySpendingBucket()])),
    withoutAccount: emptySpendingBucket(),
    income: 0,
    incomeParts: [],
    unreviewedDebits: 0,
    unreviewedCredits: 0,
    unreviewedItems: [],
})

/**
 * Сводка по дням зачёта. Расходы и компенсации считаются по частям решения;
 * родительская операция при делении не учитывается. Доходы показываются
 * отдельно и не уменьшают расходы. Неразобранное считается по исходной дате
 * операции и показывается отдельными суммами списаний и поступлений.
 */
export const calcSpendingSummary = (
    transactions: SpendingTransactionData[],
    accounts: ExpenseAccount[],
    options: SpendingSummaryOptions = {},
): SpendingSummary => {
    const accountById = new Map(accounts.map(account => [account.id, account]))
    const selectedIds = options.accountIds
        ? [...new Set(options.accountIds)].filter(id => accountById.has(id))
        : accounts.filter(account => account.archived !== true).map(account => account.id)
    const selectedSet = new Set(selectedIds)

    const daysMap = new Map<string, SpendingSummaryDay>()
    const getDay = (date: string) => {
        let day = daysMap.get(date)
        if (!day) {
            day = createSummaryDay(date, selectedIds)
            daysMap.set(date, day)
        }
        return day
    }

    const incomePartsAll: SpendingSummaryPart[] = []
    let incomeTotal = 0
    const unreviewedItemsAll: SpendingSummaryUnreviewedItem[] = []

    const sorted = [...transactions].sort((left, right) =>
        left.date.localeCompare(right.date) || left.id.localeCompare(right.id))

    for (const transaction of sorted) {
        const normalized = normalizeSpendingTransaction(transaction)
        for (const part of spendingTransactionParts(normalized)) {
            const amount = roundSpendingMoney(Math.max(0, toNumber(part.amount)))
            if (!amount) continue
            if (!isSpendingIsoDate(part.accrualDate) || !inRange(part.accrualDate, options.from, options.to)) continue
            const summaryPart: SpendingSummaryPart = {
                transactionId: normalized.id,
                transactionTitle: normalized.title,
                transactionDate: normalized.date,
                bankAmount: roundSpendingMoney(toNumber(normalized.amount)),
                kind: normalized.nature,
                part,
                ...(normalized.comment ? { transactionComment: normalized.comment } : {}),
                signMismatch: hasSpendingSignMismatch(normalized, part),
            }
            if (part.effect === 'none') continue
            if (part.effect === 'income') {
                const day = getDay(part.accrualDate)
                day.income = roundSpendingMoney(day.income + amount)
                day.incomeParts.push(summaryPart)
                incomeTotal = roundSpendingMoney(incomeTotal + amount)
                incomePartsAll.push(summaryPart)
                continue
            }
            const accountKey = part.accountId ?? ''
            if (accountKey && !selectedSet.has(accountKey)) continue
            const day = getDay(part.accrualDate)
            const bucket = accountKey ? day.accounts[accountKey]! : day.withoutAccount
            applyPartToBucket(bucket, part)
            bucket.parts.push(summaryPart)
        }

        const unreviewed = unreviewedAmount(normalized)
        if (unreviewed > 0 && inRange(normalized.date, options.from, options.to)) {
            const day = getDay(normalized.date)
            const bank = roundSpendingMoney(toNumber(normalized.amount))
            if (bank < 0) day.unreviewedDebits = roundSpendingMoney(day.unreviewedDebits + unreviewed)
            else if (bank > 0) day.unreviewedCredits = roundSpendingMoney(day.unreviewedCredits + unreviewed)
            const item: SpendingSummaryUnreviewedItem = {
                transactionId: normalized.id,
                transactionTitle: normalized.title,
                transactionDate: normalized.date,
                bankAmount: bank,
                unreviewedAmount: unreviewed,
                kind: normalized.nature,
                partial: normalized.reviewState === 'partial',
            }
            day.unreviewedItems.push(item)
            unreviewedItemsAll.push(item)
        }
    }

    const days = [...daysMap.values()].sort((left, right) => right.date.localeCompare(left.date))
    const accountBuckets = new Map<string, SpendingSummaryBucket>()
    for (const id of selectedIds) accountBuckets.set(id, emptySpendingBucket())
    const withoutAccount = emptySpendingBucket()
    const incomeParts: SpendingSummaryPart[] = []

    let expenses = 0
    let compensations = 0
    let income = 0
    let unreviewedDebits = 0
    let unreviewedCredits = 0

    for (const day of days) {
        for (const id of selectedIds) {
            const target = accountBuckets.get(id)!
            const source = day.accounts[id] ?? emptySpendingBucket()
            target.expenses = roundSpendingMoney(target.expenses + source.expenses)
            target.compensations = roundSpendingMoney(target.compensations + source.compensations)
            target.net = roundSpendingMoney(target.expenses - target.compensations)
            target.parts.push(...source.parts)
            expenses = roundSpendingMoney(expenses + source.expenses)
            compensations = roundSpendingMoney(compensations + source.compensations)
        }
        withoutAccount.expenses = roundSpendingMoney(withoutAccount.expenses + day.withoutAccount.expenses)
        withoutAccount.compensations = roundSpendingMoney(withoutAccount.compensations + day.withoutAccount.compensations)
        withoutAccount.net = roundSpendingMoney(withoutAccount.expenses - withoutAccount.compensations)
        withoutAccount.parts.push(...day.withoutAccount.parts)
        expenses = roundSpendingMoney(expenses + day.withoutAccount.expenses)
        compensations = roundSpendingMoney(compensations + day.withoutAccount.compensations)
        income = roundSpendingMoney(income + day.income)
        incomeParts.push(...day.incomeParts)
        unreviewedDebits = roundSpendingMoney(unreviewedDebits + day.unreviewedDebits)
        unreviewedCredits = roundSpendingMoney(unreviewedCredits + day.unreviewedCredits)
    }

    const accountEntries = selectedIds
        .map(id => {
            const account = accountById.get(id)!
            return {
                id,
                name: account.name,
                color: account.color,
                ...(account.archived ? { archived: true } : {}),
                bucket: accountBuckets.get(id)!,
            }
        })

    return {
        accountIds: selectedIds,
        accounts: accountEntries,
        withoutAccount,
        income,
        incomeParts,
        unreviewedDebits,
        unreviewedCredits,
        unreviewedCount: unreviewedItemsAll.length,
        unreviewedItems: unreviewedItemsAll,
        days,
        totals: {
            expenses,
            compensations,
            net: roundSpendingMoney(expenses - compensations),
            income,
            unreviewedDebits,
            unreviewedCredits,
            unreviewedCount: unreviewedItemsAll.length,
        },
    }
}

const legacyKindsToNatures = (kinds?: SpendingTransactionData['kind'][]): SpendingNature[] =>
    (kinds ?? []).map(kind => legacyKindToNature(kind))

const legacyDecisionsToEffects = (decisions?: ('transfer' | 'ignore')[]): SpendingBudgetEffect[] =>
    (decisions ?? []).map(() => 'none' as const)

/** Правила объединяются по ИЛИ. Разбор имеет приоритет над скрытием. */
export function hiddenInJournal(
    tx: SpendingTransactionData,
    filter?: JournalFilter,
    rules?: import('./types.ts').SpendingRule[],
): boolean {
    if (!filter || (filter.keepReview && isUnreviewedTransaction(tx))) return false
    const normalized = normalizeSpendingTransaction(tx)
    const filterNatures = filter.natures ?? legacyKindsToNatures(filter.kinds)
    if (filterNatures.includes(normalized.nature)) return true
    if (filter.kinds && normalized.legacy?.kind && filter.kinds.includes(normalized.legacy.kind)) return true
    const filterEffects = filter.effects ?? legacyDecisionsToEffects(filter.decisions)
    const effects = normalized.reviewState === 'review' ? [] : (() => {
        const list = spendingTransactionParts(normalized).map(part => part.effect)
        if (normalized.reviewState === 'resolved' && !normalized.parts.length && normalized.effect) list.push(normalized.effect)
        return list
    })()
    if (filterEffects.some(effect => effects.includes(effect))) return true
    const filterLabels = (filter.labels ?? []).map(label => label.trim().toLowerCase()).filter(Boolean)
    if (filterLabels.length) {
        const labels = resolveSpendingLabels(normalized, rules)
        if (labels.some(label => filterLabels.includes(label.name.trim().toLowerCase()) || filterLabels.includes(label.id.toLowerCase()))) {
            return true
        }
    }
    const rule = filter.amount
    if (!rule || !normalized.amount || transactionMagnitude(normalized) > rule.limit) return false
    return rule.direction === 'both' || (rule.direction === 'in' ? normalized.amount > 0 : normalized.amount < 0)
}

export type SpendingJournalOptions = {
    from?: string
    to?: string
    onlyReview?: boolean
    filter?: JournalFilter
    rules?: import('./types.ts').SpendingRule[]
}

/** Список журнала: фильтр по исходной дате банковской операции, новые сверху. */
export const listSpendingJournal = (
    transactions: SpendingTransactionData[],
    options: SpendingJournalOptions = {},
): SpendingTransactionData[] => [...transactions]
    .filter(transaction => {
        if (!inRange(transaction.date, options.from, options.to)) return false
        return options.onlyReview ? isUnreviewedTransaction(transaction) : !hiddenInJournal(transaction, options.filter, options.rules)
    })
    .sort((left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id))

export const countUnreviewedTransactions = (
    transactions: SpendingTransactionData[],
): number => transactions.filter(isUnreviewedTransaction).length
