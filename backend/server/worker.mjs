import readline from 'node:readline'
import {
    buildBudgetPeriodView,
    buildBudgetSummary,
    buildPulseView, pulseConflict, resolvePulse, planPulseChange, overlappingPeriod,
    buildSavingsHistory,
    buildSavingsOverview,
    calcPeriodTotals,
    resolveSummaryColumnsForSettings,
    simulateBudget,
    simulateExpense,
    sortBudgetPeriods,
    findCurrentPeriodId,
    cycleDay,
    periodBounds,
    suggestPeriodEnd,
    todayIso,
    roundMoney,
    pulseIso,
    validatePulseScenario,
    adaptPulseScenarioToPeriod,
    pulseTargetLimit,
} from '../../packages/day-wallet-core/src/index.ts'

const CONTRACT_VERSION = '2026-12-23.1'
const CORE_VERSION = '0.1.0'

const ops = {
    health: () => ({ contractVersion: CONTRACT_VERSION, coreVersion: CORE_VERSION }),
    'savings.overview': payload => buildSavingsOverview(payload),
    'savings.history': payload => buildSavingsHistory(payload),
    'budget.summary': payload => buildBudgetSummary(payload),
    'budget.suggestEnd': payload => ({ plannedEndDate: suggestPeriodEnd(payload.date, cycleDay(payload.cycleStartDay)) }),
    'budget.period': payload => buildBudgetPeriodView(payload),
    'budget.periods': payload => {
        const today = payload.today ?? todayIso()
        const ordered = sortBudgetPeriods(payload.periods ?? [])
        return {
            today,
            currency: 'RUB',
            currentPeriodId: findCurrentPeriodId(ordered, today) ?? null,
            periods: ordered.map(period => {
                const totals = calcPeriodTotals(period)
                return {
                    id: period._id,
                    rev: period._rev ?? null,
                    label: period.label,
                    ...periodBounds(period, ordered),
                    updatedAt: period.updated_at ?? null,
                    incomeTotal: totals.incomeTotal,
                    allocatedTotal: totals.allocatedTotal,
                    freeTotal: totals.freeTotal,
                    orphanedTotal: totals.orphanedTotal,
                    incomeCount: period.incomes?.length ?? 0,
                }
            }),
        }
    },
    'pulse.resolve': ({ documents, budgets, conflicts = [] }) => {
        const rows = documents.map(doc => resolvePulse(doc, budgets))
        const periods = rows.map(row => row.period)
        for (const row of rows) {
            row.conflict = pulseConflict(row.period, conflicts)
            if (overlappingPeriod(periods, row.period)) row.error = 'Пересечение периодов Пульса'
        }
        return rows
    },
    'pulse.plan': ({ documents, budgets, created }) => planPulseChange(documents, [...budgets, created], created),
    'pulse.view': payload => buildPulseView(payload),
    'pulse.scenario.validate': ({ period, scenario }) => validatePulseScenario({
        fromIso: pulseIso(period.from_date), toIso: pulseIso(period.to_date), scenario,
    }),
    'pulse.scenario.adapt': ({ period, scenario }) => adaptPulseScenarioToPeriod({
        fromIso: pulseIso(period.from_date), toIso: pulseIso(period.to_date), scenario,
    }),
    'pulse.targetLimit': payload => pulseTargetLimit(payload),
    'simulate.budget': payload => simulateBudget(payload),
    'simulate.expense': payload => simulateExpense(payload),
    'summary.columns': payload => {
        const settings = payload.settings
        const catalog = payload.template?.categories ?? []
        const accounts = settings.savingsAccounts ?? []
        const resolved = resolveSummaryColumnsForSettings(settings, catalog, payload.viewId)
        return {
            viewId: resolved.viewId,
            columns: resolved.columns,
            __note: 'Use budget.summary for the table',
            accountIds: accounts.map(a => a.id),
            catalogCount: catalog.length,
        }
    },
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
let chain = Promise.resolve()

const handleLine = async line => {
    if (!line.trim()) return
    let request
    try {
        request = JSON.parse(line)
    } catch (error) {
        process.stdout.write(JSON.stringify({ id: null, error: { code: 'bad_request', message: 'Invalid JSON' } }) + '\n')
        return
    }
    const { id, version, op, payload } = request
    if (version !== CONTRACT_VERSION) {
        process.stdout.write(JSON.stringify({
            id,
            error: { code: 'contract_version_mismatch', message: `Expected ${CONTRACT_VERSION}, got ${version}` },
        }) + '\n')
        return
    }
    const fn = ops[op]
    if (!fn) {
        process.stdout.write(JSON.stringify({ id, error: { code: 'unknown_op', message: `Unknown operation: ${op}` } }) + '\n')
        return
    }
    try {
        const result = fn(payload ?? {})
        process.stdout.write(JSON.stringify({ id, result }) + '\n')
    } catch (error) {
        process.stdout.write(JSON.stringify({
            id,
            error: { code: 'core_error', message: error instanceof Error ? error.message : String(error) },
        }) + '\n')
    }
}

rl.on('line', line => {
    chain = chain.then(() => handleLine(line))
})
