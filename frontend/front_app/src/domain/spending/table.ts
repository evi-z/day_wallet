import { isUnreviewedTransaction, roundSpendingMoney, transactionMagnitude } from './calc.ts'
import { createSpendingId } from './defaults.ts'
import { normalizeSpendingTransaction, spendingTransactionParts as partsOf } from './normalize.ts'
import type {
    SpendingBudgetEffect,
    SpendingPart,
    SpendingTransactionData as Tx,
} from './types.ts'
import type { SpendingSummary } from './calc.ts'

export const optionalColumns = {
    nature: 'Банковская природа', article: 'Статья', date: 'Дата зачёта', comment: 'Комментарий',
}
export type Column = keyof typeof optionalColumns
export type Choice = SpendingBudgetEffect | 'review'

export const complex = (tx: Tx) => {
    const normalized = normalizeSpendingTransaction(tx)
    return normalized.reviewState === 'partial'
        || !!normalized.remainder
        || partsOf(normalized).length > 1
}

export const chooseTransaction = (tx: Tx, choice: Choice, primary?: string): Tx => {
    const normalized = normalizeSpendingTransaction(tx)
    if (complex(normalized)) return normalized
    if (choice === 'review') {
        return { ...normalized, reviewState: 'review', effect: undefined, parts: [], remainder: undefined }
    }
    if (choice === 'none') {
        return { ...normalized, reviewState: 'resolved', effect: 'none', parts: [], remainder: undefined }
    }
    const existing = partsOf(normalized)[0]
    const part: SpendingPart = existing
        ? { ...existing, effect: choice, action: undefined }
        : {
            id: createSpendingId('part'), effect: choice, amount: transactionMagnitude(normalized),
            accrualDate: normalized.date, ...(choice !== 'income' && primary ? { accountId: primary } : {}),
        }
    if (part.effect === 'income') delete part.accountId
    else if (existing?.effect === 'income' && primary) part.accountId = primary
    return { ...normalized, reviewState: 'resolved', effect: undefined, parts: [part], remainder: undefined }
}

// Фильтры журнала влияют только на строки. Итог берётся по дате зачёта за весь день.
export function groupDays(rows: Tx[], summary: SpendingSummary, descending: boolean, filtered: boolean) {
    const groups = new Map<string, Tx[]>()
    for (const tx of rows) {
        if (!groups.has(tx.date)) groups.set(tx.date, [])
        groups.get(tx.date)!.push(tx)
    }
    const totals = new Map(summary.days.map(day => [day.date, day]))
    if (!filtered) {
        for (const day of summary.days) if (!groups.has(day.date)) groups.set(day.date, [])
    }
    return [...groups].sort(([a], [b]) => descending ? b.localeCompare(a) : a.localeCompare(b))
        .map(([date, items]) => {
            const day = totals.get(date)
            const buckets = summary.accounts.map(p => ({ name: p.name, bucket: day?.accounts[p.id] }))
            buckets.push({ name: 'Без счёта', bucket: day?.withoutAccount })
            const breakdown = buckets.flatMap(({ name, bucket }) => bucket?.parts.length
                ? [{ name, net: bucket.net }] : [])
            const incoming = buckets.flatMap(b => b.bucket?.parts ?? []).filter(p => p.transactionDate !== date)
            const outgoing = items.flatMap(tx => partsOf(tx)).filter(p =>
                p.accrualDate !== date && p.effect !== 'income' && p.effect !== 'none' && (!p.accountId || summary.accountIds.includes(p.accountId)))
            return {
                date, items, breakdown, incoming, outgoing,
                net: roundSpendingMoney(breakdown.reduce((n, b) => n + b.net, 0)),
                count: items.filter(isUnreviewedTransaction).length,
                debits: day?.unreviewedDebits ?? 0, credits: day?.unreviewedCredits ?? 0,
                income: day?.income ?? 0,
            }
        })
}

// При быстром Tab следующий редактор мог открыться до сохранения предыдущей
// ячейки. Переносим только изменённые поля той же части поверх свежей версии.
export function mergeInlineTransaction(base: Tx, next: Tx, saved: Tx): Tx {
    if (base === next) return normalizeSpendingTransaction(saved)
    const baseN = normalizeSpendingTransaction(base)
    const nextN = normalizeSpendingTransaction(next)
    const savedN = normalizeSpendingTransaction(saved)
    const before = partsOf(baseN)[0]
    const after = partsOf(nextN)[0]
    const latest = partsOf(savedN)[0]
    if (!before || !after || !latest || before.id !== after.id || after.id !== latest.id ||
        [baseN, nextN, savedN].some(d => d.reviewState !== 'resolved' || d.remainder || partsOf(d).length !== 1)) {
        return nextN
    }
    const merged = { ...latest }
    for (const key of ['articleId', 'accountId', 'accrualDate', 'amount', 'effect'] as const) {
        if (before[key] === after[key]) continue
        if (after[key] === undefined) delete merged[key]
        else Object.assign(merged, { [key]: after[key] })
    }
    return { ...nextN, parts: [merged] }
}

export const mergeInlineDecision = mergeInlineTransaction
