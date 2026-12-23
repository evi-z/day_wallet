import test from 'node:test'
import assert from 'node:assert/strict'

import {
    adaptPulseScenarioToPeriod,
    buildPulseView,
    calculatePeriod,
    carryoverSuggestion,
    pulseScenarioDocId,
    pulseTargetLimit,
    reconcilePulseBalance,
    resolveActiveScenario,
    reverseDailyEstimate,
    simulateExpense,
    validateCarryover,
    validatePulseScenario,
    type PeriodCalcDay,
    type PulsePeriod,
} from '../src/index.ts'

const day = (iso: string): PeriodCalcDay => {
    const [year, month, date] = iso.split('-').map(Number)
    const weekday = new Date(Date.UTC(year!, month! - 1, date!)).getUTCDay()
    return { iso, friendly: `${String(date).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`, isWeekend: weekday === 0 || weekday === 6 }
}

test('Перенос остатка предлагает полный или частичный остаток и проверяет источник', () => {
    const suggestion = carryoverSuggestion({ funds: { limitRemaining: 12000, reserve: 3000 } })
    assert.deepEqual(suggestion, { remaining: 12000, reserve: 3000, withReserve: 15000, hasReserve: true })
    assert.deepEqual(carryoverSuggestion({ funds: { limitRemaining: -500, reserve: -2 } }),
        { remaining: 0, reserve: 0, withReserve: 0, hasReserve: false })
    assert.deepEqual(carryoverSuggestion({ funds: { limitRemaining: -500, reserve: 2000 } }),
        { remaining: 0, reserve: 1500, withReserve: 1500, hasReserve: true })
    assert.deepEqual(carryoverSuggestion({ funds: { limitRemaining: 5000, reserve: -2000 } }),
        { remaining: 3000, reserve: 0, withReserve: 3000, hasReserve: false })
    const source: PulsePeriod = {
        _id: 'sep', accountId: 'life', source: 'manual', name: 'Сентябрь',
        from_date: '15.09.2026', to_date: '14.10.2026',
    }
    const target: PulsePeriod = {
        _id: 'oct', accountId: 'life', source: 'manual', name: 'Октябрь',
        from_date: '15.10.2026', to_date: '14.11.2026',
    }
    assert.equal(validateCarryover({ target, source, amount: 5000 }), 5000)
    assert.throws(() => validateCarryover({ target: { ...target, accountId: 'other' }, source, amount: 5000 }))
    assert.throws(() => validateCarryover({ target: { ...target, from_date: '10.10.2026' }, source, amount: 5000 }))
    assert.throws(() => validateCarryover({ target, source, amount: 0 }))
})

test('Три способа задать прикидку дают один лимит, а поправки меняют доступное', () => {
    const input = { available: 20000, spent: 5000 }
    assert.equal(pulseTargetLimit({ mode: 'limit', amount: 17000, ...input }), 17000)
    assert.equal(pulseTargetLimit({ mode: 'spend', amount: 12000, ...input }), 17000)
    assert.equal(pulseTargetLimit({ mode: 'leave', amount: 3000, ...input }), 17000)
    assert.throws(() => pulseTargetLimit({ mode: 'limit', amount: NaN, ...input }))

    const inputView = {
        document: {
            _id: 'jan', accountId: 'life', source: 'manual' as const, name: 'Январь',
            from_date: '11.01.2027', to_date: '13.01.2027',
        },
        todayIso: '2027-01-12',
        mainValues: { total_budget: 19000 },
        adjustments: [1000],
        activeScenario: { limit: 17000 },
        facts: [
            { accountId: 'life', date: '2027-01-11', amount: 4000 },
            { accountId: 'life', date: '2027-01-12', amount: 1000 },
        ],
    }
    const before = buildPulseView(inputView)
    assert.equal(before.summary.funds.available, 20000)
    assert.equal(before.current?.plan, 6500)
    assert.equal(before.current?.remaining, 5500)
    assert.equal(before.days[2]?.plan, 12000)
    const simulated = simulateExpense({ ...inputView, amount: 500 })
    assert.equal(simulated.after.planForToday, 6500)
    assert.equal(simulated.after.remainingToday, 5000)
    assert.equal(simulated.after.totalRemaining, 11500)
    assert.equal(simulated.afterDays[2]?.plan, 11500)
    assert.equal(simulated.beforeTodayRemaining, 5500)
})

test('Сценарий проверяет части, сумму лимитов и резервы', () => {
    const valid = validatePulseScenario({
        fromIso: '2027-01-01', toIso: '2027-01-06',
        scenario: {
            limit: 3400, weekendPlan: 500,
            parts: [
                { id: 'second', start: '2027-01-04', limit: 1800, weekendPlan: 0 },
                { id: 'first', start: '2027-01-01', limit: 1600, weekendPlan: null },
            ],
            reserves: [{ id: 'gift', title: 'Подарок', date: '2027-01-05', amount: 300 }],
        },
    })
    assert.deepEqual(valid.parts.map(part => [part.id, part.start]), [['first', '2027-01-01'], ['second', '2027-01-04']])
    const validate = (scenario: Parameters<typeof validatePulseScenario>[0]['scenario']) =>
        validatePulseScenario({ fromIso: '2027-01-01', toIso: '2027-01-06', scenario })
    assert.throws(() => validate({ limit: 3400, parts: [
        { id: 'a', start: '2027-01-01', limit: 1600, weekendPlan: null },
        { id: 'b', start: '2027-01-04', limit: 1700, weekendPlan: null },
    ] }), /Сумма лимитов/)
    assert.throws(() => validate({ limit: 3400, parts: [
        { id: 'a', start: '2027-01-02', limit: 3400, weekendPlan: null },
    ] }), /начала периода/)
    assert.throws(() => validate({ limit: null, parts: [
        { id: 'a', start: '2027-01-01', limit: 3400, weekendPlan: null },
    ] }), /общий лимит/)
    assert.throws(() => validate({ limit: 3400, reserves: [
        { id: 'a', title: '', date: '2027-02-01', amount: 100 },
    ] }), /вне периода/)
    const scenarioDoc = { _id: pulseScenarioDocId('p', 'holiday'), periodId: 'p', name: 'Праздники',
        limit: 3400, parts: valid.parts, reserves: valid.reserves }
    const period: PulsePeriod = { _id: 'p', accountId: 'life', source: 'manual', name: 'Январь',
        from_date: '01.01.2027', to_date: '06.01.2027' }
    assert.equal(resolveActiveScenario(period, [scenarioDoc], 'holiday')?.parts.length, 2)
    assert.equal(resolveActiveScenario(period, [scenarioDoc], 'missing'), null)
})

test('Подпериоды делят границу, наследуют выходные и не обещают перерасход', () => {
    const days = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06'].map(day)
    const scenario = {
        limit: 3400,
        weekendPlan: 500,
        parts: [
            { id: 'p1', start: '2027-01-01', limit: 1600, weekendPlan: null },
            { id: 'p2', start: '2027-01-04', limit: 1800, weekendPlan: 0 },
        ],
    }
    const plain = calculatePeriod({ days, budget: 0, weekendPlan: 100, facts: {}, todayIso: '2026-12-31', activeScenario: scenario })
    assert.deepEqual(plain.parts.map(part => part.weekendPlan), [500, 0])
    assert.deepEqual(plain.plans, [600, 500, 500, 600, 600, 600])
    const inherited = calculatePeriod({
        days, budget: 0, weekendPlan: 100, facts: {}, todayIso: '2026-12-31',
        activeScenario: { ...scenario, parts: [scenario.parts[0]!, { ...scenario.parts[1]!, weekendPlan: null }] },
    })
    assert.deepEqual(inherited.parts.map(part => part.weekendPlan), [500, 500])
    const scenarioInherited = calculatePeriod({
        days, budget: 0, weekendPlan: 100, facts: {}, todayIso: '2026-12-31',
        activeScenario: { ...scenario, weekendPlan: 300, parts: [scenario.parts[0]!, { ...scenario.parts[1]!, weekendPlan: null }] },
    })
    assert.deepEqual(scenarioInherited.parts.map(part => part.weekendPlan), [300, 300])
    const zero = calculatePeriod({
        days, budget: 0, weekendPlan: 500, facts: {}, todayIso: '2026-12-31',
        activeScenario: { ...scenario, weekendPlan: 500, parts: [scenario.parts[0]!, { ...scenario.parts[1]!, weekendPlan: 0 }] },
    })
    assert.equal(zero.parts[1]?.weekendPlan, 0)

    const facts = { '03.01.2027': 100, '04.01.2027': 200 }
    const boundary = calculatePeriod({ days, budget: 0, weekendPlan: 0, facts, todayIso: '2027-01-04', activeScenario: scenario })
    assert.deepEqual(boundary.parts.map(part => [part.spentOnWeekdays, part.spentOnWeekends]), [[0, 100], [200, 0]])
    assert.equal(boundary.parts[0]?.spent, 100)
    assert.equal(boundary.parts[1]?.spent, 200)
    assert.equal(boundary.summary.spentTotal, 300)
    assert.equal(boundary.summary.totalRemaining, 3100)

    const overspent = calculatePeriod({
        days, budget: 0, weekendPlan: 0, facts: { '01.01.2027': 2000 }, todayIso: '2027-01-04', activeScenario: scenario,
    })
    assert.equal(overspent.parts[0]?.remaining, -400)
    assert.equal(overspent.parts[1]?.effectiveLimit, 1400)
    assert.equal(overspent.parts[1]?.remaining, 1400)
    assert.equal(overspent.summary.totalRemaining, 1400)
    assert.ok(overspent.parts[1]!.remaining < 1800)
})

test('Сдвиг границ связанного периода сохраняет части и не ломает расчёт', () => {
    const scenario = {
        limit: 3400,
        parts: [
            { id: 'p1', start: '2027-01-01', limit: 1600, weekendPlan: null },
            { id: 'p2', start: '2027-01-04', limit: 1800, weekendPlan: 0 },
        ],
    }
    const shiftedStart = adaptPulseScenarioToPeriod({
        fromIso: '2026-12-31', toIso: '2027-01-06', scenario,
    })
    assert.equal(shiftedStart.parts?.[0]?.start, '2026-12-31')
    assert.equal(shiftedStart.parts?.[1]?.start, '2027-01-04')
    const shortened = adaptPulseScenarioToPeriod({
        fromIso: '2027-01-02', toIso: '2027-01-03', scenario,
    })
    assert.deepEqual(shortened.parts, [])
    assert.equal(shortened.limit, 3400)
    const days = ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06'].map(day)
    const result = calculatePeriod({
        days, budget: 0, weekendPlan: 0, facts: {}, todayIso: '2026-12-31',
        activeScenario: shiftedStart,
    })
    assert.equal(result.parts.length, 2)
    assert.equal(result.parts[0]?.start, '2026-12-31')
    assert.equal(result.parts[1]?.start, '2027-01-04')
    assert.equal(result.summary.funds.limit, 3400)
    const uniform = calculatePeriod({
        days, budget: 0, weekendPlan: 0, facts: {}, todayIso: '2026-12-31',
        activeScenario: { ...scenario },
    })
    assert.equal(uniform.parts.length, 2)
})

test('Резерв на дату удерживается до даты и не вычитается второй раз покупкой', () => {
    const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'].map(day)
    const activeScenario = {
        limit: 1000,
        reserves: [{ id: 'r1', title: 'Подарок', date: '2027-01-07', amount: 300 }],
    }
    const before = calculatePeriod({ days, budget: 0, weekendPlan: 0, facts: {}, todayIso: '2027-01-04', activeScenario })
    assert.equal(before.summary.reservedTotal, 300)
    assert.deepEqual(before.plans, [140, 175, 175, 475, 175])
    assert.equal(before.plans.slice(1).reduce((a, b) => a + b, 0), 1000)
    const spent = calculatePeriod({
        days, budget: 0, weekendPlan: 0,
        facts: { '07.01.2027': 300 }, todayIso: '2027-01-07', activeScenario,
    })
    assert.equal(spent.summary.planForToday, 650)
    assert.equal(spent.summary.reservedTotal, 0)
    assert.equal(spent.summary.spentTotal, 300)
    assert.equal(spent.summary.totalRemaining, 700)
    assert.notEqual(spent.summary.totalRemaining, 400)
})

test('Обратный расчёт темпа и сверка остатка не создают фиктивных расходов', () => {
    const saved = reverseDailyEstimate({
        limit: 10000, spentTotal: 2000, remainingWeekdays: 6, remainingWeekends: 2,
        dailyPlan: 1000, weekendPlan: 500,
    })
    assert.equal(saved.weekdaySpend, 6000)
    assert.equal(saved.weekendSpend, 1000)
    assert.equal(saved.expectedSpend, 7000)
    assert.equal(saved.expectedTotal, 9000)
    assert.equal(saved.savings, 1000)
    assert.equal(saved.overspend, 0)
    const over = reverseDailyEstimate({
        limit: 10000, spentTotal: 2000, remainingWeekdays: 6, remainingWeekends: 2,
        dailyPlan: 1500, weekendPlan: 500,
    })
    assert.equal(over.savings, -2000)
    assert.equal(over.overspend, 2000)
    assert.deepEqual(reconcilePulseBalance({ calculatedRemaining: 14000, knownRemaining: 13500 }),
        { calculatedRemaining: 14000, knownRemaining: 13500, adjustment: -500, matches: false })
    assert.equal(reconcilePulseBalance({ calculatedRemaining: 14000, knownRemaining: 14000 }).matches, true)
})

test('Резерв удерживается ровно один раз в своей части, в том числе на границе', () => {
    const days = [21,22,23,24].map(n => day('2026-12-' + n))
    const parts = [0,2].map(i => ({ id: String(i), start: days[i]!.iso, limit: 2000, weekendPlan: null }))
    for (const index of [2,3]) {
        const reserves = [{ id: 'r', title: 'Покупка', date: days[index]!.iso, amount: 1000 }]
        const input = { days, budget: 4000, weekendPlan: 0, facts: {}, todayIso: '2026-12-20' }
        const split = calculatePeriod({ ...input, activeScenario: { limit: 4000, parts, reserves } })
        assert.deepEqual(split.plans, [1000,1000,500,500].map((n, i) => i === index ? n + 1000 : n))
        assert.equal(split.summary.reservedTotal, 1000)
        assert.deepEqual(calculatePeriod({ ...input, activeScenario: { limit: 4000, reserves } }).plans, [750,750,750,750].map((n, i) => i === index ? n + 1000 : n))
        assert.throws(() => validatePulseScenario({ fromIso: days[0]!.iso, toIso: days[3]!.iso,
            scenario: { limit: 4000, parts: [{ ...parts[0]!, limit: -100 }, { ...parts[1]!, limit: 4100 }] } }), /отрицательным/)
    }
})

test('Прикидка заменяет расходы дня и выделяет будущие суммы только в прогнозе', () => {
    const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'].map(day)
    const input = { days, budget: 4000, weekendPlan: 0, todayIso: '2027-01-05',
        facts: { '04.01.2027': 500, '07.01.2027': 900 } }
    const preview = calculatePeriod({ ...input, trialDays: { '2027-01-04': 0, '2027-01-07': 1800 } })
    assert.equal(preview.summary.spentTotal, 1800)
    assert.equal(preview.summary.totalRemaining, 2200)
    assert.deepEqual(preview.plans, [1000, 1100, 2200, 1800])
    assert.equal(calculatePeriod(input).summary.spentTotal, 500)
})

test('Пробные выходные и будущие части не меняют исходные факты и соседние планы', () => {
    const days = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'].map(day)
    const input = {
        days, budget: 3000, weekendPlan: 200, facts: { '02.01.2027': 700 }, todayIso: '2027-01-01',
        activeScenario: { limit: 3000, parts: [
            { id: 'a', start: '2027-01-01', limit: 1500, weekendPlan: null },
            { id: 'b', start: '2027-01-03', limit: 1500, weekendPlan: null },
        ] },
    }
    const preview = calculatePeriod({ ...input, trialDays: { '2027-01-02': 500, '2027-01-04': 0 } })
    assert.deepEqual(preview.plans, [1000, 500, 200, 0])
    assert.deepEqual(preview.parts.map(part => part.remaining), [1000, 1500])
    assert.equal(preview.summary.spentOnWeekends, 500)
    assert.equal(input.facts['02.01.2027'], 700)
    assert.deepEqual(calculatePeriod(input).plans, [1300, 200, 200, 1300])
})

test('Резервы одного выходного складываются, пробная сумма заменяет весь день', () => {
    const days = ['2027-01-01','2027-01-02','2027-01-03','2027-01-04'].map(day)
    const input = { days, budget: 2000, weekendPlan: 100, todayIso: '2026-12-31', facts: {},
        activeScenario: { limit: null, reserves: [300, 200].map((amount, i) =>
            ({ id: String(i), title: 'Покупка', date: '2027-01-02', amount })) } }
    const before = calculatePeriod(input)
    assert.deepEqual(before.plans, [650, 600, 100, 650])
    assert.deepEqual(before.ordinaryPlans, [650, 100, 100, 650])
    assert.equal(before.summary.spentTotal, 0)
    const trial = calculatePeriod({ ...input, trialDays: { '2027-01-02': 600 } })
    assert.deepEqual(trial.plans, before.plans)
    assert.equal(trial.summary.reservedTotal, 0)
    assert.equal(trial.summary.totalRemaining, 1400)
})
