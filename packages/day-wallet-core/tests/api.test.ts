import test from 'node:test'
import assert from 'node:assert/strict'

import {
    buildBudgetPeriodView,
    buildPulseView,
    buildSavingsHistory,
    buildSavingsOverview,
    buildBudgetSummary,
    createSyntheticDemoData,
    resolveSummaryColumnsForSettings,
    simulateBudget,
    simulateExpense,
} from '../src/index.ts'

const demo = createSyntheticDemoData()

test('синтетический контракт сбережений: расчёт, факт и разница', () => {
    const result = buildSavingsOverview({
        periods: demo.periods,
        settings: demo.settings,
        today: '2026-12-21',
    })
    const pillow = result.accounts.find(item => item.id === 'acc-pillow')!
    assert.equal(pillow.allocatedFromIncome, 105000)
    assert.equal(pillow.calculatedBalance, 201500)
    assert.equal(pillow.actual, 200000)
    assert.equal(pillow.difference, -1500)
    assert.equal(pillow.placements.length, 3)
    assert.deepEqual(result.totals, {
        allocatedFromIncome: 130000,
        calculatedBalance: 226500,
        actual: 225000,
        difference: -1500,
    })
    assert.equal(result.dataCompleteness.allAccountsHaveActual, true)
})

test('отсутствие факта отличается от нуля и общего факта', () => {
    const settings = {
        ...demo.settings,
        savingsBook: {
            ...demo.settings.savingsBook!,
            holdings: demo.settings.savingsBook!.holdings.filter(item => item.accountId !== 'acc-health'),
        },
    }
    const result = buildSavingsOverview({ periods: demo.periods, settings, today: '2026-12-21' })
    const health = result.accounts.find(item => item.id === 'acc-health')!
    assert.equal(health.actual, null)
    assert.equal(health.actualKnown, false)
    assert.equal(result.totals.actual, null)
    assert.deepEqual(result.dataCompleteness.unknownActualAccountIds, ['acc-health'])
})

test('история и период используют распределения и корректировки, а не текущий факт', () => {
    const history = buildSavingsHistory({ periods: demo.periods, settings: demo.settings, today: '2026-12-21' })
    assert.equal(history.periods.length, 3)
    assert.equal(history.periods[0]!.accounts['acc-pillow']!.balance, 151500)
    assert.equal(history.periods[1]!.accounts['acc-pillow']!.balance, 176500)
    assert.equal(history.periods[2]!.accounts['acc-pillow']!.balance, 201500)
    assert.equal(history.periods[2]!.isFuture, false)
    const period = buildBudgetPeriodView({ period: demo.periods[2]!, settings: demo.settings, template: demo.template })
    assert.equal(period.totals.incomeTotal, 160000)
    assert.equal(period.totals.allocatedTotal, 35000)
    assert.equal(period.totals.freeTotal, 125000)
    assert.equal(period.savings.find(item => item.accountId === 'acc-pillow')!.flow, 25000)
})

test('сводка и симуляции не меняют исходные данные', () => {
    const summary = buildBudgetSummary({ periods: demo.periods, settings: demo.settings, template: demo.template, today: '2026-12-21' })
    assert.equal(summary.rows.length, 3)
    assert.equal(summary.currentPeriodId, 'budget_period:demo-2026-11')
    const before = JSON.stringify(demo.periods[2])
    const sim = simulateBudget({
        period: demo.periods[2]!,
        incomeId: 'inc-nov',
        allocations: { 'cat-pillow': 30000 },
    })
    assert.equal(sim.after.allocatedTotal, 40000)
    assert.equal(sim.after.freeTotal, 120000)
    assert.equal(JSON.stringify(demo.periods[2]), before)
    const resolved = resolveSummaryColumnsForSettings(demo.settings, demo.template.categories)
    assert.equal(resolved.viewId, 'working')
    assert.ok(resolved.columns.length > 0)
})

test('Пульс считает план и факт дня, симуляция траты не сохраняет', () => {
    const pulse = buildPulseView({
        document: demo.pulse.document,
        mainValues: demo.pulse.mainValues,
        facts: demo.pulse.facts,
        todayIso: '2026-11-15',
    })
    assert.equal(pulse.summary.spentTotal, 5055.96)
    assert.equal(pulse.current?.spent, 2098)
    const sim = simulateExpense({
        document: demo.pulse.document,
        mainValues: demo.pulse.mainValues,
        facts: demo.pulse.facts,
        todayIso: '2026-11-15',
        amount: 500,
    })
    assert.equal(sim.applicable, true)
    assert.equal(sim.before.spentToday, 2098)
    assert.equal(sim.after.spentToday, 2598)
})
