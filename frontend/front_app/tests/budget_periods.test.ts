import test from 'node:test'
import assert from 'node:assert/strict'

import {
    assignPeriodDates,
    findCurrentPeriodId,
    findDefaultExpandedPeriodId,
    formatPeriodDate,
    hasPeriodDate,
    isIsoDate,
    parsePeriodLabelDate,
    periodBounds,
    periodDays,
    suggestPeriodEnd,
    sortBudgetPeriods,
    suggestNextPeriodDate,
    suggestPeriodLabel,
    todayIso,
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

test('текущий период — последний начавшийся', () => {
    const periods = [
        { _id: 'jul', date: '2026-07-15' },
        { _id: 'nov', date: '2026-11-15' },
        { _id: 'dec', date: '2026-12-15' },
    ]
    assert.equal(todayIso(new Date(2026, 10, 22)), '2026-11-22')
    assert.equal(findCurrentPeriodId(periods, '2026-11-22'), 'nov')
    assert.equal(findCurrentPeriodId(periods, '2026-07-01'), undefined)
    assert.equal(findCurrentPeriodId(periods, '2026-12-20'), 'dec')
})

test('по умолчанию раскрывается текущий период, а не самый поздний', () => {
    const periods = [
        { _id: 'jul', date: '2026-07-15' },
        { _id: 'nov', date: '2026-11-15' },
        { _id: 'dec', date: '2026-12-15' },
        { _id: 'apr', date: '2027-04-15' },
    ]
    assert.equal(findDefaultExpandedPeriodId(periods, '2026-12-06'), 'nov')
    // Пока ни один период не начался — раскрываем ближайший будущий.
    assert.equal(findDefaultExpandedPeriodId(periods, '2026-01-01'), 'jul')
    // Без периодов раскрывать нечего.
    assert.equal(findDefaultExpandedPeriodId([], '2026-12-06'), undefined)
})

test('дата периода не должна повторяться', () => {
    const periods = [
        { _id: 'a', date: '2026-11-15' },
        { _id: 'b', date: '2026-12-15' },
    ]
    assert.equal(hasPeriodDate(periods, '2026-11-15'), true)
    assert.equal(hasPeriodDate(periods, '2026-11-15', 'a'), false)
    assert.equal(hasPeriodDate(periods, '2027-01-15'), false)
})

test('следующая дата пропускает уже занятые месяцы', () => {
    assert.equal(suggestNextPeriodDate([
        { date: '2026-11-15' },
        { date: '2026-12-15' },
    ]), '2027-01-15')
})

test('последний период заканчивается включительно и не продлевается автоматически', () => {
    const first = { _id: 'a', date: '2026-11-13', plannedEndDate: '2026-12-10' }
    assert.equal(findCurrentPeriodId([first], '2026-12-10'), 'a')
    assert.equal(findCurrentPeriodId([first], '2026-12-11'), undefined)
    assert.equal(suggestNextPeriodDate([first], 25), '2026-12-11')
    assert.equal(periodDays(first.date, first.plannedEndDate), 28)
    assert.equal(periodDays(first.date, first.date), 1)
    assert.equal(periodDays(first.date, '2026-11-12'), 0)
})

test('следующий старт задаёт единую границу, удаление возвращает плановое окончание', () => {
    const a = { _id: 'a', date: '2026-11-15', plannedEndDate: '2026-12-14' }
    const b = { _id: 'b', date: '2026-12-13', plannedEndDate: '2027-01-14' }
    assert.equal(periodBounds(a, [b, a]).endDate, '2026-12-12')
    assert.equal(findCurrentPeriodId([b, a], '2026-12-13'), 'b')
    b.date = '2026-12-17'
    assert.equal(periodBounds(a, [a, b]).endDate, '2026-12-16')
    assert.equal(findCurrentPeriodId([a, b], '2026-12-16'), 'a')
    assert.equal(periodBounds(a, [a]).endDate, '2026-12-14')
    assert.equal(findDefaultExpandedPeriodId([a, b], '2027-03-01'), 'b')
})

test('финансовый цикл возвращается к обычному числу после сдвига и коротких месяцев', () => {
    assert.equal(suggestPeriodEnd('2026-11-13', 15), '2026-12-14')
    assert.equal(suggestPeriodEnd('2026-12-17', 15), '2027-01-14')
    assert.equal(suggestPeriodEnd('2026-01-31', 31), '2026-02-27')
    assert.equal(suggestPeriodEnd('2028-01-31', 31), '2028-02-28')
    assert.equal(suggestPeriodEnd('2028-02-29', 31), '2028-03-30')
    assert.equal(suggestPeriodEnd('2028-02-01', 1), '2028-02-29')
    assert.equal(suggestNextPeriodDate([], 31, '2026-03-03'), '2026-02-28')
    assert.equal(suggestNextPeriodDate([], 15, '2026-01-11'), '2025-12-15')
})
