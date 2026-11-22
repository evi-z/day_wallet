import test from 'node:test'
import assert from 'node:assert/strict'

import {
    assignPeriodDates,
    formatPeriodDate,
    isIsoDate,
    parsePeriodLabelDate,
    sortBudgetPeriods,
    suggestNextPeriodDate,
    suggestPeriodLabel,
} from '../src/domain/budget/periods.ts'
import type { BudgetPeriodData } from '../src/domain/budget/types.ts'

const legacy = (
    label: string,
    seq: number,
    created_at = '2026-11-01T00:00:00.000Z',
): BudgetPeriodData & { _id: string, created_at: string } => ({
    _id: `period-${seq}`,
    label,
    date: '',
    seq,
    incomes: [],
    categories: [],
    savingsDeltas: {},
    notes: '',
    created_at,
})

test('дата периода выводится из месяца и года', () => {
    assert.equal(parsePeriodLabelDate('Ноябрь 2026'), '2026-11-15')
    assert.equal(parsePeriodLabelDate('Ноябрь-Декабрь 2026'), '2026-11-15')
    assert.equal(parsePeriodLabelDate('15.11.2026'), '2026-11-15')
    assert.equal(parsePeriodLabelDate('Ноябрь', '2026-12-01T00:00:00.000Z'), '2026-11-15')
})

test('старым периодам проставляются даты 15-го числа', () => {
    const { periods, changed } = assignPeriodDates([
        legacy('Ноябрь 2026', 1),
        legacy('Декабрь 2026', 2),
    ])

    assert.deepEqual(periods.map(period => period.date), ['2026-11-15', '2026-12-15'])
    assert.equal(changed.length, 2)
})

test('совпавшие даты разводятся, валидные даты не меняются', () => {
    const valid = { ...legacy('Любое название', 1), date: '2026-11-20' }
    const { periods, changed } = assignPeriodDates([
        valid,
        legacy('Ноябрь 2026', 2),
        legacy('Ноябрь 2026', 3),
    ])

    assert.equal(periods[0]!.date, '2026-11-20')
    assert.equal(periods[1]!.date, '2026-11-15')
    assert.equal(periods[2]!.date, '2026-11-16')
    assert.equal(changed.length, 2)
})

test('периоды сортируются по дате', () => {
    const ordered = sortBudgetPeriods([
        { _id: 'b', date: '2026-12-15', seq: 1 },
        { _id: 'a', date: '2026-11-15', seq: 2 },
    ])
    assert.deepEqual(ordered.map(period => period._id), ['a', 'b'])
})

test('следующая дата — 15-е число следующего месяца', () => {
    assert.equal(suggestNextPeriodDate([{ date: '2026-11-15' }]), '2026-12-15')
    assert.equal(suggestNextPeriodDate([{ date: '2026-12-15' }]), '2027-01-15')
    assert.ok(isIsoDate(suggestNextPeriodDate([])))
})

test('форматирование и название месяца', () => {
    assert.equal(formatPeriodDate('2026-11-15'), '15 ноя 2026')
    assert.equal(suggestPeriodLabel('2026-11-15'), 'Ноябрь 2026')
    assert.equal(isIsoDate('2026-02-30'), false)
})
