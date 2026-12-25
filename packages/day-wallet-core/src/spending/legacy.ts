/**
 * Замороженный расчёт v1 только для сравнения результатов миграции.
 * Основной домен использует calc.ts и normalize.ts.
 */
import type { ExpenseAccount, SpendingTransactionData } from './types.ts'

type V1Part = { id: string; action: 'expense' | 'compensation' | 'income'; amount: number; accrualDate: string; accountId?: string; articleId?: string }
type V1Decision = { state: 'review' | 'transfer' | 'ignore' | 'resolved' | 'partial'; parts?: V1Part[]; remainder?: 'exclude' | 'review' }

const round = (value: number): number => Math.round(value * 100) / 100
const toNumber = (value: unknown): number => {
    const num = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(num) ? num : 0
}
const isIso = (value?: string): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year!, month! - 1, day!)
    return date.getFullYear() === year && date.getMonth() === month! - 1 && date.getDate() === day
}
const magnitude = (tx: Pick<SpendingTransactionData, 'amount'>): number => round(Math.abs(toNumber(tx.amount)))
const sumParts = (parts?: V1Part[]): number => round((parts ?? []).reduce((sum, part) => sum + Math.max(0, toNumber(part.amount)), 0))
const rawParts = (tx: SpendingTransactionData): V1Part[] => {
    const decision = tx.decision as V1Decision | undefined
    return (decision?.parts ?? []) as V1Part[]
}
const countedParts = (tx: SpendingTransactionData): V1Part[] => {
    const decision = tx.decision as V1Decision | undefined
    return decision?.state === 'resolved' || decision?.state === 'partial' ? decision.parts ?? [] : []
}
const remainder = (tx: SpendingTransactionData): number => round(Math.max(0, magnitude(tx) - sumParts(rawParts(tx))))
const isUnreviewed = (tx: SpendingTransactionData): boolean => {
    const decision = tx.decision as V1Decision | undefined
    const state = decision?.state ?? 'review'
    if (state === 'review') return magnitude(tx) > 0
    if (state === 'partial') return remainder(tx) > 0.004
    return false
}
const unreviewed = (tx: SpendingTransactionData): number => {
    if (!isUnreviewed(tx)) return 0
    const state = (tx.decision as V1Decision | undefined)?.state ?? 'review'
    if (state === 'review') return magnitude(tx)
    return remainder(tx)
}

export type BucketSnapshot = { expenses: number; compensations: number; net: number }
export type DaySnapshot = {
    accounts: Record<string, BucketSnapshot>
    withoutAccount: BucketSnapshot
    income: number
    unreviewedDebits: number
    unreviewedCredits: number
    unreviewedCount: number
}
export type SummarySnapshot = {
    accountIds: string[]
    accounts: Record<string, BucketSnapshot>
    withoutAccount: BucketSnapshot
    days: Record<string, DaySnapshot>
    totals: {
        expenses: number
        compensations: number
        net: number
        income: number
        unreviewedDebits: number
        unreviewedCredits: number
        unreviewedCount: number
    }
}

const emptyBucket = (): BucketSnapshot => ({ expenses: 0, compensations: 0, net: 0 })
const applyPart = (bucket: BucketSnapshot, part: V1Part) => {
    const amount = round(Math.max(0, toNumber(part.amount)))
    if (!amount) return
    if (part.action === 'expense') bucket.expenses = round(bucket.expenses + amount)
    else if (part.action === 'compensation') bucket.compensations = round(bucket.compensations + amount)
    else return
    bucket.net = round(bucket.expenses - bucket.compensations)
}

export const calcLegacySummarySnapshot = (
    transactions: SpendingTransactionData[],
    accounts: ExpenseAccount[],
    options: { from?: string; to?: string; accountIds?: string[] } = {},
): SummarySnapshot => {
    const accountById = new Map(accounts.map(account => [account.id, account]))
    const selectedIds = options.accountIds
        ? [...new Set(options.accountIds)].filter(id => accountById.has(id))
        : accounts.filter(account => account.archived !== true).map(account => account.id)
    const selectedSet = new Set(selectedIds)
    const inRange = (date: string) => (!options.from || date >= options.from) && (!options.to || date <= options.to)

    const daysMap = new Map<string, DaySnapshot>()
    const getDay = (date: string) => {
        let day = daysMap.get(date)
        if (!day) {
            day = {
                accounts: Object.fromEntries(selectedIds.map(id => [id, emptyBucket()])),
                withoutAccount: emptyBucket(),
                income: 0,
                unreviewedDebits: 0,
                unreviewedCredits: 0,
                unreviewedCount: 0,
            }
            daysMap.set(date, day)
        }
        return day
    }

    const sorted = [...transactions].sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id))
    let incomeTotal = 0

    for (const tx of sorted) {
        for (const part of countedParts(tx)) {
            const amount = round(Math.max(0, toNumber(part.amount)))
            if (!amount) continue
            if (!isIso(part.accrualDate) || !inRange(part.accrualDate)) continue
            if (part.action === 'income') {
                const day = getDay(part.accrualDate)
                day.income = round(day.income + amount)
                incomeTotal = round(incomeTotal + amount)
                continue
            }
            const accountKey = part.accountId ?? ''
            if (accountKey && !selectedSet.has(accountKey)) continue
            const day = getDay(part.accrualDate)
            const bucket = accountKey ? day.accounts[accountKey]! : day.withoutAccount
            applyPart(bucket, part)
        }
        const pending = unreviewed(tx)
        if (pending > 0 && inRange(tx.date)) {
            const day = getDay(tx.date)
            const bank = round(toNumber(tx.amount))
            if (bank < 0) day.unreviewedDebits = round(day.unreviewedDebits + pending)
            else if (bank > 0) day.unreviewedCredits = round(day.unreviewedCredits + pending)
            day.unreviewedCount += 1
        }
    }

    const accountsSnapshot: Record<string, BucketSnapshot> = Object.fromEntries(selectedIds.map(id => [id, emptyBucket()]))
    const withoutAccount = emptyBucket()
    let expenses = 0
    let compensations = 0
    let income = 0
    let unreviewedDebits = 0
    let unreviewedCredits = 0
    let unreviewedCount = 0
    const days: Record<string, DaySnapshot> = {}

    for (const [date, day] of [...daysMap.entries()].sort(([left], [right]) => right.localeCompare(left))) {
        for (const id of selectedIds) {
            const target = accountsSnapshot[id]!
            const source = day.accounts[id] ?? emptyBucket()
            target.expenses = round(target.expenses + source.expenses)
            target.compensations = round(target.compensations + source.compensations)
            target.net = round(target.expenses - target.compensations)
            expenses = round(expenses + source.expenses)
            compensations = round(compensations + source.compensations)
        }
        withoutAccount.expenses = round(withoutAccount.expenses + day.withoutAccount.expenses)
        withoutAccount.compensations = round(withoutAccount.compensations + day.withoutAccount.compensations)
        withoutAccount.net = round(withoutAccount.expenses - withoutAccount.compensations)
        expenses = round(expenses + day.withoutAccount.expenses)
        compensations = round(compensations + day.withoutAccount.compensations)
        income = round(income + day.income)
        unreviewedDebits = round(unreviewedDebits + day.unreviewedDebits)
        unreviewedCredits = round(unreviewedCredits + day.unreviewedCredits)
        unreviewedCount += day.unreviewedCount
        days[date] = day
    }

    return {
        accountIds: selectedIds,
        accounts: accountsSnapshot,
        withoutAccount,
        days,
        totals: {
            expenses,
            compensations,
            net: round(expenses - compensations),
            income,
            unreviewedDebits,
            unreviewedCredits,
            unreviewedCount,
        },
    }
}

export type LegacyPulseDay = {
    manual?: number
    rev?: string
    spending: number
    pending: number
}
export type LegacyPulseDays = Record<string, LegacyPulseDay>

export const legacyPulseDays = (
    accountId: string,
    facts: Array<{ accountId: string; date: string; amount: number | null; _rev?: string }>,
    transactions: SpendingTransactionData[],
): LegacyPulseDays => {
    const result: LegacyPulseDays = {}
    const day = (date: string): LegacyPulseDay => result[date] ??= { spending: 0, pending: 0 }
    for (const fact of facts) {
        if (fact.accountId !== accountId || !isIso(fact.date)) continue
        const row = day(fact.date)
        if (fact._rev) row.rev = fact._rev
        if (typeof fact.amount === 'number' && Number.isFinite(fact.amount)) row.manual = fact.amount
    }
    for (const tx of transactions) {
        if (unreviewed(tx) > 0 && isIso(tx.date)) day(tx.date).pending += 1
        for (const part of countedParts(tx)) {
            if (part.accountId !== accountId || !isIso(part.accrualDate) || part.action === 'income') continue
            const amount = round(Math.max(0, toNumber(part.amount)))
            if (!amount) continue
            const net = part.action === 'expense' ? amount : part.action === 'compensation' ? -amount : 0
            if (!net) continue
            const row = day(part.accrualDate)
            row.spending = round(row.spending + net)
        }
    }
    return result
}

export const legacyPulseTotal = (
    days: LegacyPulseDays,
    period: { from_date: string; to_date: string; source: 'manual' | 'spending' },
): number => {
    const iso = (date: string) => date.split('.').reverse().join('-')
    const start = iso(period.from_date)
    const end = iso(period.to_date)
    return round(Object.entries(days).reduce((sum, [date, row]) => {
        if (date < start || date > end) return sum
        const value = period.source === 'spending' ? row.spending : row.manual
        return sum + (value ?? 0)
    }, 0))
}
