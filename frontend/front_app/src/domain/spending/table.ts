import { isUnreviewedTransaction, roundSpendingMoney, transactionMagnitude } from './calc.ts'
import { createSpendingId } from './defaults.ts'
import type { SpendingDecision, SpendingPartAction, SpendingTransactionData as Tx } from './types.ts'
import type { SpendingSummary } from './calc.ts'

export const optionalColumns = {
    kind: 'Тип движения', article: 'Статья', date: 'Дата зачёта', comment: 'Комментарий',
}
export type Column = keyof typeof optionalColumns
export type Choice = SpendingPartAction | 'review' | 'transfer' | 'ignore'

export const complex = (tx: Tx) => tx.decision.state === 'partial' ||
    !!tx.decision.remainder || (tx.decision.parts?.length ?? 0) > 1

export const chooseDecision = (tx: Tx, choice: Choice, primary?: string): SpendingDecision => {
    if (complex(tx)) return tx.decision
    if (choice === 'review' || choice === 'transfer' || choice === 'ignore') return { state: choice }
    const existing = tx.decision.parts?.[0]
    const part = existing ? { ...existing, action: choice } : {
        id: createSpendingId('part'), action: choice, amount: transactionMagnitude(tx),
        accrualDate: tx.date, ...(primary ? { accountId: primary } : {}),
    }
    if (choice === 'income') delete part.accountId
    else if (existing?.action === 'income' && primary) part.accountId = primary
    return { state: 'resolved', parts: [part] }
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
            const outgoing = items.flatMap(tx => tx.decision.parts ?? []).filter(p =>
                p.accrualDate !== date && p.action !== 'income' && (!p.accountId || summary.accountIds.includes(p.accountId)))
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
export function mergeInlineDecision(base: SpendingDecision, next: SpendingDecision, saved: SpendingDecision) {
    if (base === next) return saved
    const before = base.parts?.[0]
    const after = next.parts?.[0]
    const latest = saved.parts?.[0]
    if (!before || !after || !latest || before.id !== after.id || after.id !== latest.id ||
        [base, next, saved].some(d => d.parts?.length !== 1 || d.state !== 'resolved' || d.remainder)) return next
    const merged = { ...latest }
    for (const key of ['articleId', 'accountId', 'accrualDate', 'amount', 'action'] as const) {
        if (before[key] === after[key]) continue
        if (after[key] === undefined) delete merged[key]
        else Object.assign(merged, { [key]: after[key] })
    }
    return { ...next, parts: [merged] }
}
