import test from 'node:test'
import assert from 'node:assert/strict'
import { planPulseChange, resolvePulse, type AllocationPeriod } from '../src/pulseLinks.ts'
import { pulseTotal, type PulsePeriod } from '../src/pulseFacts.ts'

const base: AllocationPeriod = {
    _id: 'a', label: 'A', date: '2026-11-15', plannedEndDate: '2026-12-14',
    categories: [{ id: 'group', originId: 'catalog', name: 'Еда', children: [
        { id: 'one', name: 'Кафе', originId: 'cafe' }, { id: 'two', name: 'Дом' },
    ] }],
    incomes: [10, 20].map(amount => ({ id: String(amount), amount, name: '', allocations: { one: amount, two: 5 } })),
    savingsDeltas: {}, notes: '',
}
const later = { ...base, _id: 'b', date: '2026-12-12', plannedEndDate: '2027-01-14', label: 'B' }
const pulse: PulsePeriod = {
    _id: '1', accountId: 'x', name: 'A', source: 'manual', from_date: '01.11.2026', to_date: '30.11.2026',
    allocation: { periodId: 'a', ids: ['group', 'one'] }, datesId: 'a', autoNext: true,
}

test('Все приходы, пересекающийся выбор и независимые источники', () => {
    const row = resolvePulse({ ...pulse, datesId: null }, [base])
    assert.equal(row.amount, 40)
    assert.equal(row.period.from_date, pulse.from_date)
    assert.equal(resolvePulse({ ...pulse, allocation: null }, [base]).amount, undefined)
    assert.ok(resolvePulse(pulse, []).error)
    assert.ok(resolvePulse(pulse, [{ ...base, categories: [] }]).error)
})

test('Сдвиг границы меняет источник дня, исходные факты доступны после отвязки', () => {
    const second: PulsePeriod = { ...pulse, _id: '2', datesId: 'b', source: 'spending' }
    const days = { '2026-12-12': { manual: 1500, spending: 1200, parts: [], pending: 0 } }
    const totals = (date: string) => [pulse, second].map(p =>
        pulseTotal(days, resolvePulse(p, [base, { ...later, date }]).period))
    assert.deepEqual(totals('2026-12-13'), [1500, 0])
    assert.deepEqual(totals('2026-12-12'), [0, 1200])
    const detached = { ...resolvePulse(pulse, [base, later]).period, datesId: null }
    assert.equal(resolvePulse(detached, [base]).period.to_date, '11.12.2026')
    assert.equal(days['2026-12-12'].manual, 1500)
})

test('Продолжение по каталогу, запрет неоднозначного выбора и конфликта дат', () => {
    const created = { ...later, categories: [{ id: 'new', name: 'Питание', originId: 'catalog',
        children: [{ id: 'sub', name: 'Кофе', originId: 'cafe' }] }] }
    const plan = (docs: PulsePeriod[]) => planPulseChange(docs, [base, created], created)
    const [next] = plan([pulse]).next
    assert.deepEqual(next?.allocation, { periodId: 'b', ids: ['new', 'sub'] })
    assert.equal(next?.autoNext, true)
    assert.equal(plan([{ ...pulse, autoNext: false }]).next.length, 0)
    assert.ok(planPulseChange([pulse], [base, { ...created, categories: [] }], { ...created, categories: [] }).error)
    assert.ok(plan([pulse, { ...pulse, _id: 'other', datesId: null, from_date: '12.12.2026', to_date: '15.12.2026' }]).error)
    assert.equal(plan([pulse, { ...pulse, _id: 'other', accountId: 'y' }]).next.length, 2)
})

test('Состав бюджета сохраняет приход и путь статьи, подстатьи не дублируются', () => {
    const { contributions, amount } = resolvePulse(pulse, [base])
    assert.equal(contributions.length, 4)
    assert.equal(contributions.reduce((sum, row) => sum + row.amount, 0), amount)
    assert.deepEqual(contributions.filter(row => row.id === 'one').map(row => [row.incomeId, row.label, row.amount]),
        [['10', 'Еда / Кафе', 10], ['20', 'Еда / Кафе', 20]])
    assert.deepEqual(resolvePulse(pulse, []).contributions, [])
})
