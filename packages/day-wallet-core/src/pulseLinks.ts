import type { BudgetPeriodData } from './budget/types.ts'
import { periodBounds, isIsoDate } from './budget/periods.ts'
import { roundMoney } from './budget/calc.ts'
import { overlappingPeriod, type PulsePeriod } from './pulseFacts.ts'

export type AllocationPeriod = BudgetPeriodData & { _id: string }
export const allocationNodes = (p: AllocationPeriod) => p.categories.flatMap(c => [
    { id: c.id, originId: c.originId, label: c.name, leaves: c.children.length ? c.children.map(s => s.id) : [c.id] },
    ...c.children.map(s => ({ id: s.id, originId: s.originId, label: c.name + ' / ' + s.name, leaves: [s.id] })),
])

export function resolvePulse<T extends PulsePeriod>(doc: T, budgets: AllocationPeriod[]) {
    const dates = budgets.find(b => b._id === doc.datesId)
    const period = { ...doc }
    let error = ''
    if (dates && isIsoDate(dates.date)) {
        period.from_date = dates.date.split('-').reverse().join('.')
        period.to_date = periodBounds(dates, budgets).endDate.split('-').reverse().join('.')
    } else if (doc.datesId) error = 'Период для дат недоступен. Выберите другой или отвяжите даты.'
    const contributions: { incomeId: string, income: string, id: string, label: string, amount: number }[] = []
    let amount: number | undefined
    const link = doc.allocation
    if (link) {
        const budget = budgets.find(b => b._id === link.periodId)
        const nodes = budget ? allocationNodes(budget) : []
        const selected = link.ids.map(id => nodes.find(n => n.id === id))
        if (!budget || !selected.length || selected.some(n => !n)) {
            error = 'Выберите доступный период и статьи Распределений для бюджета.'
        } else {
            const leaves = new Set(selected.flatMap(n => n!.leaves))
            let total = 0
            const labels = new Map(nodes.map(n => [n.id, n.label]))
            for (const income of budget.incomes) {
                for (const id of leaves) {
                    const value = income.allocations[id] ?? 0
                    contributions.push({ incomeId: income.id, income: income.name, id, label: labels.get(id)!, amount: value })
                    total += value
                }
            }
            amount = roundMoney(total)
        }
    }
    return { period, amount, error, contributions }
}

export function planPulseChange(docs: PulsePeriod[], budgets: AllocationPeriod[], created?: AllocationPeriod) {
    const next: PulsePeriod[] = []
    const resolved = docs.filter(d => d.accountId && d.source).map(d => resolvePulse(d, budgets).period)
    const previous = created && budgets.filter(b => b.date < created.date).sort((a,b) => b.date.localeCompare(a.date))[0]
    if (created && previous) {
        for (const p of resolved.filter(d => d.autoNext && d.datesId === previous._id)) {
            let allocation: PulsePeriod['allocation'] = null
            if (p.allocation) {
                const base = budgets.find(b => b._id === p.allocation!.periodId)
                const old = base ? allocationNodes(base) : []
                const nodes = allocationNodes(created)
                const ids: string[] = []
                for (const id of p.allocation.ids) {
                    const node = old.find(n => n.id === id)
                    const matches = nodes.filter(n => n.originId === (node?.originId || id))
                    if (!node || matches.length !== 1 || ids.includes(matches[0]!.id))
                        return { next: [], error: 'Пульс «' + p.name + '» — проверьте связь статьи «' + (node?.label ?? id) + '» с каталогом или отключите автосоздание.' }
                    ids.push(matches[0]!.id)
                }
                allocation = { periodId: created._id, ids }
            }
            next.push(resolvePulse({
                name: created.label, accountId: p.accountId, source: p.source,
                datesId: created._id, autoNext: true, allocation, from_date: '', to_date: '',
            }, budgets).period)
        }
    }
    const all = [...resolved, ...next]
    for (const p of all) {
        if (!p.datesId) continue
        const conflict = overlappingPeriod(all.filter(other => other !== p), p)
        if (conflict) return { next: [], error: 'В Пульсе пересекутся «' + p.name + '» и «' + conflict.name + '». Измените границы или настройки связи.' }
    }
    return { next, error: '' }
}
