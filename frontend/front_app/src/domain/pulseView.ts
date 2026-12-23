import { buildPulseView } from '../../../../packages/day-wallet-core/src/api.ts'
import { pulseIso, resolvePulse, type AllocationPeriod, type PulseFact, type PulsePeriod } from './pulseFacts'
import { carryoverSuggestion, resolveActiveScenario } from './pulseScenarios'
import type { PeriodDocumentMainValuesDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, SpendingTransactionDBData } from 'src/models/database'

export { buildPulseView }

/** Одинаковый расчёт для формы создания и уже открытого Пульса. */
export function previousPulseBalance(prev: PulsePeriod | undefined, data: {
    budgets: AllocationPeriod[], mains: Map<string, PeriodDocumentMainValuesDBData>,
    adjustments: PulseAdjustmentDBData[], scenarios: PulseScenarioDBData[], states: PulseScenarioStateDBData[],
    facts: PulseFact[], transactions: SpendingTransactionDBData[],
}) {
    if (!prev?._id) return null
    try {
        const { period, amount, error } = resolvePulse(prev, data.budgets)
        if (error) return null
        const main = data.mains.get(prev._id)
        const activeId = data.states.find(item => item.periodId === prev._id)?.activeId
        const active = resolveActiveScenario(period, data.scenarios, activeId)
        if (activeId && !active) return null
        const view = buildPulseView({
            document: { ...period, _id: prev._id }, todayIso: pulseIso(period.to_date),
            mainValues: { total_budget: amount ?? main?.total_budget ?? 0, weekend_plan: main?.weekend_plan ?? 0 },
            adjustments: data.adjustments.filter(item => item.periodId === prev._id).map(item => item.amount),
            activeScenario: active ?? undefined, facts: data.facts, transactions: data.transactions,
        })
        return carryoverSuggestion(view.summary)
    } catch { return null }
}
