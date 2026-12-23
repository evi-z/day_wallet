import { applyPartToBucket, countedParts, emptySpendingBucket, isSpendingIsoDate, roundSpendingMoney, unreviewedAmount } from './spending/calc.ts'
import type { SpendingTransactionData } from './spending/types.ts'

export type PulseSource = 'manual' | 'spending'
export type PulseFact = { accountId: string, date: string, amount: number | null, _rev?: string }
export type PulsePeriod = {
    datesId?: string | null
    allocation?: { periodId: string, ids: string[] } | null
    autoNext?: boolean
    _id?: string, accountId: string, source: PulseSource, name: string, from_date: string, to_date: string
}
export const pulseFactId = (accountId: string, date: string) => `pulse_fact:${accountId}:${date}`
export const pulseIso = (date: string) => date.split('.').reverse().join('-')

export const overlappingPeriod = (periods: PulsePeriod[], candidate: PulsePeriod) =>
    periods.find(p => p.accountId === candidate.accountId && (!candidate._id || p._id !== candidate._id)
        && pulseIso(p.from_date) <= pulseIso(candidate.to_date)
        && pulseIso(candidate.from_date) <= pulseIso(p.to_date))

export const priorPeriod = (periods: PulsePeriod[], accountId: string, start: string) =>
    periods.filter(p => p.accountId === accountId && pulseIso(p.to_date) < start)
        .sort((a,b) => pulseIso(b.to_date).localeCompare(pulseIso(a.to_date)))[0]

export type PulsePart = { id: string, title: string, bankDate: string, amount: number }
export type PulseDay = {
    manual?: number, rev?: string, spending: number, parts: PulsePart[], pending: number
}
export type PulseDays = Record<string, PulseDay>

/** Снимок по счёту. Входящие возвраты могут быть за пределами банковского диапазона. */
export const pulseDays = (accountId: string, facts: PulseFact[], transactions: SpendingTransactionData[]): PulseDays => {
    const result: PulseDays = {}
    const day = (date: string): PulseDay => result[date] ??= { spending: 0, parts: [], pending: 0 }
    for (const fact of facts) {
        if (fact.accountId !== accountId || !isSpendingIsoDate(fact.date)) continue
        const row = day(fact.date)
        if (fact._rev) row.rev = fact._rev
        if (typeof fact.amount === 'number' && Number.isFinite(fact.amount)) row.manual = fact.amount
    }
    for (const tx of transactions) {
        if (unreviewedAmount(tx) > 0 && isSpendingIsoDate(tx.date)) day(tx.date).pending++
        for (const part of countedParts(tx)) {
            if (part.accountId !== accountId || !isSpendingIsoDate(part.accrualDate)) continue
            const bucket = emptySpendingBucket()
            applyPartToBucket(bucket, part)
            if (!bucket.net) continue
            const row = day(part.accrualDate)
            row.spending = roundSpendingMoney(row.spending + bucket.net)
            row.parts.push({ id: tx.id, title: tx.title, bankDate: tx.date, amount: bucket.net })
        }
    }
    return result
}

export const pulseValue = (row: PulseDay | undefined, source: PulseSource) =>
    source === 'spending' ? row?.spending ?? 0 : row?.manual

export const pulseTotal = (days: PulseDays, period: PulsePeriod) => {
    const start = pulseIso(period.from_date)
    const end = pulseIso(period.to_date)
    return roundSpendingMoney(Object.entries(days).reduce((sum, [date, row]) =>
        date >= start && date <= end ? sum + (pulseValue(row, period.source) ?? 0) : sum, 0))
}

/** Те же дни, что в «Потрачено». Из календаря можно открыть и отдельный будущий день. */
export function spendingBreakdown(days: PulseDays, period: PulsePeriod, today: string, day?: string) {
    const start = pulseIso(period.from_date)
    const end = pulseIso(period.to_date)
    const dates = Object.keys(days).filter(date => date >= start && date <= end &&
        (day ? date === day : date <= today)).sort().reverse()
    const rows = dates.flatMap(date => days[date]!.parts.map(part => ({ ...part, date })))
    const pending = dates.filter(date => days[date]!.pending)
    return { rows, pending, total: roundSpendingMoney(dates.reduce((sum, date) => sum + days[date]!.spending, 0)) }
}

export const monthToDate = (accountId: string, asOf: string): PulsePeriod => ({
    accountId, name: 'С начала месяца', source: 'spending',
    from_date: (asOf.slice(0, 8) + '01').split('-').reverse().join('.'),
    to_date: asOf.split('-').reverse().join('.'),
})

/** Все живые версии, включая выбранную CouchDB. При перемещении расхода важны обе даты и оба счёта. */
export type SyncRevision = {
    _id: string, _rev: string, type: string, document_id?: string, accountId?: string,
    date?: string, title?: string, name?: string, label?: string, amount?: number | null,
    total_budget?: number, weekend_plan?: number, from_date?: string, to_date?: string,
    periodId?: string, activeId?: string | null, kind?: string, sourcePeriodId?: string | null,
    limit?: number | null, parts?: unknown[], reserves?: unknown[],
}

export function pulseConflict(p: PulsePeriod, versions: SyncRevision[]) {
    const start = pulseIso(p.from_date)
    const end = pulseIso(p.to_date)
    const within = (date?: string) => !!date && start <= date && date <= end
    return versions.some(v => {
        switch (v.type) {
            case 'document': return v._id === p._id || (v.accountId === p.accountId &&
                !!v.from_date && !!v.to_date && pulseIso(v.from_date) <= end && start <= pulseIso(v.to_date))
            case 'document_main_values': return v.document_id === p._id
            case 'budget_period':
                // Любой новый старт может сдвинуть конец связанного периода.
                return v._id === p.allocation?.periodId || (!!p.datesId && (v._id === p.datesId || within(v.date)))
            case 'pulse_fact': return p.source === 'manual' && v.accountId === p.accountId && within(v.date)
            case 'spending_transaction':
                return p.source === 'spending' && Object.keys(pulseDays(p.accountId, [], [v as unknown as SpendingTransactionData])).some(within)
            case 'pulse_adjustment':
            case 'pulse_scenario':
            case 'pulse_scenario_state':
                return v.periodId === p._id || v._id === `pulse_scenario_state:${p._id}`
            default: return false
        }
    })
}
