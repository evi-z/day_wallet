import test from 'node:test'
import assert from 'node:assert/strict'

import {
    INCOME_CHIP_TOKEN,
    UNALLOCATED_CHIP_TOKEN,
    normalizePeriodChipOrder,
    resolvePeriodChips,
} from '../src/domain/budget/chips.ts'
import type {
    BudgetCategoryDefinition,
    BudgetPeriodChip,
    BudgetPeriodData,
    BudgetSavingsAccount,
} from '../src/domain/budget/types.ts'

const account: BudgetSavingsAccount = {
    id: 'acc-pillow',
    name: 'Подушка',
    initialBalance: 100000,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const catalog: BudgetCategoryDefinition[] = [
    { id: 'def-life', name: 'Жизнь', children: [] },
    { id: 'def-debts', name: 'Долги', children: [{ id: 'def-credit', name: 'Автокредит' }] },
    { id: 'def-pillow', name: 'Подушка', savingsAccountId: 'acc-pillow', children: [] },
    { id: 'def-vacation', name: 'Отпуск', children: [] },
]

const period: BudgetPeriodData = {
    label: 'Ноябрь 2026',
    date: '2026-11-15',
    incomes: [{
        id: 'inc-1',
        name: 'Зарплата',
        amount: 170000,
        allocations: {
            'cat-life': 100000,
            'sub-credit': 30000,
            'cat-pillow': 25500,
        },
    }],
    categories: [
        { id: 'cat-life', name: 'Жизнь', originId: 'def-life', children: [] },
        {
            id: 'cat-debts',
            name: 'Долги (локально)',
            originId: 'def-debts',
            children: [{ id: 'sub-credit', name: 'Автокредит', originId: 'def-credit' }],
        },
        { id: 'cat-pillow', name: 'Подушка', originId: 'def-pillow', savingsAccountId: 'acc-pillow', children: [] },
    ],
    savingsDeltas: { 'acc-pillow': 1500 },
    notes: '',
}

const chip = (overrides: Partial<BudgetPeriodChip>): BudgetPeriodChip => ({
    id: 'chip-1',
    kind: 'savingsAccount',
    targetId: 'acc-pillow',
    color: 'gray',
    ...overrides,
})

test('порядок чипов по умолчанию: доход, не распределено, свои', () => {
    assert.deepEqual(
        normalizePeriodChipOrder(undefined, [chip({ id: 'a' }), chip({ id: 'b' })]),
        [INCOME_CHIP_TOKEN, UNALLOCATED_CHIP_TOKEN, 'a', 'b'],
    )
})

test('служебные и свои чипы можно перемешивать', () => {
    assert.deepEqual(
        normalizePeriodChipOrder(['b', INCOME_CHIP_TOKEN, 'a', UNALLOCATED_CHIP_TOKEN], [
            chip({ id: 'a' }),
            chip({ id: 'b' }),
        ]),
        ['b', INCOME_CHIP_TOKEN, 'a', UNALLOCATED_CHIP_TOKEN],
    )
})

test('порядок отбрасывает устаревшие id и достраивает служебные и свои чипы', () => {
    assert.deepEqual(
        normalizePeriodChipOrder(['stale', 'a'], [chip({ id: 'a' }), chip({ id: 'b' })]),
        [INCOME_CHIP_TOKEN, UNALLOCATED_CHIP_TOKEN, 'a', 'b'],
    )
})

test('чип счёта показывает пополнение за период: распределения + дельта', () => {
    const result = resolvePeriodChips(period, [chip({})], [account], catalog)
    assert.equal(result.length, 1)
    assert.equal(result[0]!.label, 'Подушка')
    assert.equal(result[0]!.value, 27000)
    assert.equal(result[0]!.savings, true)
})

test('чип статьи складывает её подстатьи', () => {
    const result = resolvePeriodChips(period, [chip({ kind: 'category', targetId: 'def-debts' })], [account], catalog)
    assert.equal(result.length, 1)
    // Название берётся из каталога, а не из локального переименования периода.
    assert.equal(result[0]!.label, 'Долги')
    assert.equal(result[0]!.value, 30000)
})

test('чип подстатьи показывает только её распределение', () => {
    const result = resolvePeriodChips(period, [chip({ kind: 'category', targetId: 'def-credit' })], [account], catalog)
    assert.equal(result.length, 1)
    assert.equal(result[0]!.label, 'Автокредит')
    assert.equal(result[0]!.value, 30000)
})

test('старые периоды без originId находятся по id', () => {
    const legacy: BudgetPeriodData = {
        ...period,
        categories: [{ id: 'def-debts', name: 'Долги', children: [{ id: 'sub-credit', name: 'Автокредит' }] }],
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 100000, allocations: { 'sub-credit': 30000 } }],
    }
    const result = resolvePeriodChips(legacy, [chip({ kind: 'category', targetId: 'def-debts' })], [account], catalog)
    assert.equal(result.length, 1)
    assert.equal(result[0]!.value, 30000)
})

test('удалённый счёт или статья не показывается', () => {
    const result = resolvePeriodChips(period, [
        chip({ targetId: 'acc-missing' }),
        chip({ id: 'chip-2', kind: 'category', targetId: 'def-missing' }),
    ], [account], catalog)
    assert.deepEqual(result, [])
})

test('показывается не больше трёх чипов', () => {
    const chips = [
        chip({ id: '1' }),
        chip({ id: '2', kind: 'category', targetId: 'def-life' }),
        chip({ id: '3', kind: 'category', targetId: 'def-debts' }),
        chip({ id: '4', kind: 'category', targetId: 'def-pillow' }),
    ]
    const result = resolvePeriodChips(period, chips, [account], catalog)
    assert.deepEqual(result.map(item => item.id), ['1', '2', '3'])
})

test('чип статьи, которой нет в периоде, показывает ноль', () => {
    const result = resolvePeriodChips(period, [chip({ kind: 'category', targetId: 'def-vacation' })], [account], catalog)
    assert.equal(result[0]!.label, 'Отпуск')
    assert.equal(result[0]!.value, 0)
})
