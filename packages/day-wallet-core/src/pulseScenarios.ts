import { roundMoney } from './budget/calc.ts'
import { adaptPulseScenarioToPeriod, validatePulseScenario, type PulseScenarioConfig, type PulseScenarioPart, type PulseReserve } from './pulse.ts'
import { pulseIso, type PulsePeriod } from './pulseFacts.ts'

export type PulseAdjustmentKind = 'manual' | 'carryover' | 'reconcile'

export type PulseAdjustmentData = {
    _id?: string,
    periodId: string,
    amount: number,
    kind: PulseAdjustmentKind,
    sourcePeriodId?: string | null,
    note?: string,
}

export type PulseScenarioData = {
    _id?: string,
    periodId: string,
    name: string,
    limit: number | null,
    weekendPlan?: number | null,
    parts?: PulseScenarioPart[],
    reserves?: PulseReserve[],
}

export type PulseScenarioStateData = {
    _id?: string,
    periodId: string,
    activeId: string | null,
}

export const pulseAdjustmentPrefix = 'pulse_adjustment:'
export const pulseScenarioPrefix = 'pulse_scenario:'
export const pulseScenarioStatePrefix = 'pulse_scenario_state:'

export const pulseAdjustmentDocId = (periodId: string, adjustmentId: string) =>
    `${pulseAdjustmentPrefix}${periodId}:${adjustmentId}`
export const pulseCarryoverAdjustmentDocId = (periodId: string, sourcePeriodId: string) =>
    `${pulseAdjustmentPrefix}${periodId}:carry:${sourcePeriodId}`
export const pulseScenarioDocId = (periodId: string, scenarioId: string) =>
    `${pulseScenarioPrefix}${periodId}:${scenarioId}`
export const pulseScenarioStateDocId = (periodId: string) =>
    `${pulseScenarioStatePrefix}${periodId}`

export const scenarioConfigFromDoc = (doc: PulseScenarioData): PulseScenarioConfig => ({
    limit: doc.limit,
    weekendPlan: doc.weekendPlan ?? null,
    parts: doc.parts ?? [],
    reserves: doc.reserves ?? [],
})

/** Возвращает действующий сценарий и нормализует его части/резервы. */
export const resolveActiveScenario = (period: PulsePeriod, scenarios: PulseScenarioData[], activeId?: string | null) => {
    if (!activeId) return null
    const doc = scenarios.find(item => item._id === pulseScenarioDocId(period._id ?? '', activeId)
        && (!item.periodId || item.periodId === period._id))
    if (!doc) return null
    const fromIso = pulseIso(period.from_date)
    const toIso = pulseIso(period.to_date)
    const validated = validatePulseScenario({
        fromIso, toIso,
        scenario: adaptPulseScenarioToPeriod({ fromIso, toIso, scenario: scenarioConfigFromDoc(doc) }),
    })
    return validated
}

export const carryoverSuggestion = (summary: { funds: { limitRemaining: number, reserve: number } }) => {
    // Перерасход лимита уже уменьшил запас. Лимит выше доступной
    // суммы тоже не создаёт дополнительных средств для переноса.
    const available = roundMoney(Math.max(0, summary.funds.limitRemaining + summary.funds.reserve))
    const remaining = roundMoney(Math.min(available, Math.max(0, summary.funds.limitRemaining)))
    const reserve = roundMoney(available - remaining)
    return {
        remaining,
        reserve,
        withReserve: available,
        hasReserve: reserve > 0,
    }
}

export const validateCarryover = (input: { target: PulsePeriod, source: PulsePeriod, amount: number }) => {
    const { target, source, amount } = input
    if (target.accountId !== source.accountId) throw new Error('Перенести остаток можно только с того же счёта')
    if (target._id && source._id === target._id) throw new Error('Нельзя перенести остаток из того же периода')
    if (pulseIso(source.to_date) >= pulseIso(target.from_date)) throw new Error('Предыдущий период должен закончиться раньше нового')
    if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new Error('Проверьте сумму переноса')
    if (roundMoney(amount) <= 0) throw new Error('Сумма переноса должна быть положительной')
    return roundMoney(amount)
}
