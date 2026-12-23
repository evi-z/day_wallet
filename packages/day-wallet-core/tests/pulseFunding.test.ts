import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPulseView, simulateExpense, type PulseDocumentInput } from '../src/api.ts'

const input: PulseDocumentInput = {
    document: {
        _id: 'jan', accountId: 'life', source: 'manual', name: 'Январь',
        from_date: '11.01.2027', to_date: '13.01.2027',
    },
    todayIso: '2027-01-12',
    mainValues: { total_budget: 19000 },
    facts: [
        { accountId: 'life', date: '2027-01-11', amount: 4000 },
        { accountId: 'life', date: '2027-01-12', amount: 1000 },
        { accountId: 'life', date: '2027-01-13', amount: 800 },
    ],
}

test('Старый период совпадает с основным сценарием по доступной сумме', () => {
    const view = buildPulseView(input)
    assert.deepEqual(view, buildPulseView({ ...input, adjustments: [], activeScenario: { limit: null } }))
    assert.equal(view.summary.totalRemaining, 14000)
    assert.equal(view.current?.plan, 7500)
    assert.equal(view.current?.remaining, 6500)
    assert.equal(view.summary.funds.reserve, 0)
    const updated = buildPulseView({ ...input, adjustments: [1300.75, -300.5] })
    assert.equal(updated.summary.funds.limit, 20000.25)
    assert.equal(updated.summary.totalRemaining, 15000.25)
    assert.equal(updated.budget, 19000)
})

test('Лимит определяет календарь, покупка уменьшает оба остатка один раз', () => {
    const scenario = { ...input, adjustments: [1000], activeScenario: { limit: 17000 } }
    const view = buildPulseView(scenario)
    assert.deepEqual(view.summary.funds, {
        base: 19000, adjustments: 1000, available: 20000, limit: 17000, limitMode: 'fixed',
        limitRemaining: 12000, availableRemaining: 15000, reserve: 3000,
    })
    assert.equal(view.summary.totalRemaining, 12000)
    assert.equal(view.current?.plan, 6500)
    const { before, after } = simulateExpense({ ...scenario, amount: 500 })
    assert.deepEqual(before, view.summary)
    assert.equal(after.planForToday, 6500)
    assert.equal(after.remainingToday, 5000)
    assert.equal(after.funds.limitRemaining, 11500)
    assert.equal(after.funds.availableRemaining, 14500)
    assert.equal(after.funds.reserve, 3000)
})

test('Нулевой лимит, нехватка и недопустимые суммы', () => {
    const zero = buildPulseView({ ...input, activeScenario: { limit: 0 } })
    assert.equal(zero.summary.totalRemaining, -5000)
    assert.equal(zero.summary.funds.availableRemaining, 14000)
    const deficit = buildPulseView({ ...input, activeScenario: { limit: 20000 } })
    assert.equal(deficit.summary.funds.reserve, -1000)
    assert.throws(() => buildPulseView({ ...input, adjustments: [NaN] }))
    assert.throws(() => buildPulseView({ ...input, activeScenario: { limit: Infinity } }))
})
