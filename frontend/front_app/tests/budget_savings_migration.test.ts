import test from 'node:test'
import assert from 'node:assert/strict'

import { calcIncomeFreeAmount, calcSavingsBalance } from '../src/domain/budget/calc.ts'
import {
    applySavingsArticleMigration,
    buildSavingsArticleMigration,
    listSavingsArticleMigrationCandidates,
    sumUnrepresentedSavingsDelta,
} from '../src/domain/budget/savingsMigration.ts'
import type {
    BudgetCategoryDefinition,
    BudgetPeriodData,
    BudgetSavingsAccount,
} from '../src/domain/budget/types.ts'

const account: BudgetSavingsAccount = {
    id: 'acc-pillow',
    name: 'Подушка',
    initialBalance: 200000,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const catalog = (): BudgetCategoryDefinition[] => [
    { id: 'def-debts', name: 'Долги', inDefault: true, children: [] },
    { id: 'def-life', name: 'Жизнь', inDefault: true, children: [] },
    { id: 'def-buffer', name: 'Буфер НП', inDefault: true, children: [] },
    { id: 'def-special', name: 'Спецсчета', inDefault: true, children: [] },
]

type PeriodWithId = BudgetPeriodData & { _id: string }

const period = (overrides: Partial<BudgetPeriodData> = {}, id = 'p1'): PeriodWithId => ({
    _id: id,
    label: 'Ноябрь 2026',
    date: '2026-11-15',
    incomes: [{
        id: 'inc-1',
        name: 'Зарплата',
        amount: 170000,
        allocations: { 'cat-life': 144500 },
    }],
    categories: [
        { id: 'cat-debts', name: 'Долги', children: [] },
        { id: 'cat-life', name: 'Жизнь', children: [] },
        { id: 'cat-buffer', name: 'Буфер НП', children: [] },
        { id: 'cat-special', name: 'Спецсчета', children: [] },
    ],
    savingsDeltas: { 'acc-pillow': 27000 },
    notes: '',
    ...overrides,
})

test('свободный остаток прихода считается от суммы распределений', () => {
    assert.equal(calcIncomeFreeAmount({ id: 'i', name: 'Доход', amount: 170000, allocations: { a: 144500 } }), 25500)
    assert.equal(calcIncomeFreeAmount({ id: 'i', name: 'Доход', amount: 170000, allocations: {} }), 170000)
    assert.equal(calcIncomeFreeAmount({ id: 'i', name: 'Доход', amount: 100, allocations: { a: 150 } }), -50)
})

test('миграция переносит свободный остаток из дельты в статью, сохраняя баланс', () => {
    const periods = [period()]
    const definitions = catalog()
    const before = calcSavingsBalance(periods, account).balance

    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    assert.ok(plan)
    assert.equal(plan.definition.name, 'Подушка')
    assert.equal(plan.definitionIsNew, true)
    assert.equal(plan.changes.length, 1)
    assert.equal(plan.changes[0]!.freeConverted, 25500)
    assert.equal(plan.changes[0]!.deltaAfter, 1500)
    assert.equal(plan.convertedTotal, 25500)
    assert.equal(plan.remainingDeltaTotal, 1500)

    const changed = applySavingsArticleMigration(plan, periods, definitions)
    assert.equal(changed.length, 1)

    const definition = definitions.find(item => item.name === 'Подушка')!
    assert.equal(definition.savingsAccountId, 'acc-pillow')
    assert.equal(definition.inDefault, true)
    // Статья должна встать после «Буфера НП» и перед «Спецсчетами».
    assert.deepEqual(definitions.map(item => item.name), ['Долги', 'Жизнь', 'Буфер НП', 'Подушка', 'Спецсчета'])

    const leaf = periods[0]!.categories.find(category => category.name === 'Подушка')!
    assert.equal(leaf.originId, definition.id)
    assert.equal(leaf.savingsAccountId, 'acc-pillow')
    assert.equal(periods[0]!.incomes[0]!.allocations[leaf.id], 25500)
    assert.equal(periods[0]!.savingsDeltas['acc-pillow'], 1500)

    const after = calcSavingsBalance(periods, account).balance
    assert.equal(after, before)
    assert.equal(calcIncomeFreeAmount(periods[0]!.incomes[0]!), 0)
})

test('несколько приходов: остаток распределяется по очереди, лишнее остаётся свободным', () => {
    const periods = [period({
        incomes: [
            { id: 'inc-1', name: 'Аванс', amount: 60000, allocations: { 'cat-life': 50000 } },
            { id: 'inc-2', name: 'Зарплата', amount: 40000, allocations: { 'cat-life': 20000 } },
        ],
        savingsDeltas: { 'acc-pillow': 25000 },
    })]
    const definitions = catalog()
    const before = calcSavingsBalance(periods, account).balance

    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    assert.equal(plan.changes[0]!.freeConverted, 25000)
    applySavingsArticleMigration(plan, periods, definitions)

    const leaf = periods[0]!.categories.find(category => category.name === 'Подушка')!
    assert.equal(periods[0]!.incomes[0]!.allocations[leaf.id], 10000)
    assert.equal(periods[0]!.incomes[1]!.allocations[leaf.id], 15000)
    assert.equal(periods[0]!.savingsDeltas['acc-pillow'], undefined)
    // Во втором приходе осталось 5 000, которые не были отложены.
    assert.equal(calcIncomeFreeAmount(periods[0]!.incomes[1]!), 5000)

    assert.equal(calcSavingsBalance(periods, account).balance, before)
})

test('если статья уже связана со счётом, миграция не нужна', () => {
    const periods = [period({
        categories: [
            { id: 'cat-life', name: 'Жизнь', children: [] },
            { id: 'cat-pillow', name: 'Подушка', savingsAccountId: 'acc-pillow', children: [] },
        ],
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 170000, allocations: { 'cat-pillow': 25500 } }],
        savingsDeltas: { 'acc-pillow': 1500 },
    })]
    assert.equal(buildSavingsArticleMigration(periods, catalog(), account), undefined)
    assert.deepEqual(listSavingsArticleMigrationCandidates(periods, [account]), [])
})

test('после миграции повторный предпросмотр пуст', () => {
    const periods = [period()]
    const definitions = catalog()
    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    applySavingsArticleMigration(plan, periods, definitions)
    assert.equal(buildSavingsArticleMigration(periods, definitions, account), undefined)
})

test('одноимённая обычная статья без распределений переиспользуется', () => {
    const definitions = catalog()
    definitions.push({ id: 'def-pillow', name: 'Подушка', inDefault: false, children: [] })
    const periods = [period()]
    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    assert.equal(plan.definition.id, 'def-pillow')
    assert.equal(plan.definitionIsNew, false)
    applySavingsArticleMigration(plan, periods, definitions)
    assert.equal(definitions.filter(item => item.name === 'Подушка').length, 1)
    assert.equal(definitions.find(item => item.id === 'def-pillow')!.savingsAccountId, 'acc-pillow')
})

test('одноимённая статья с распределениями не переиспользуется', () => {
    const definitions = catalog()
    definitions.push({ id: 'def-pillow', name: 'Подушка', inDefault: false, children: [] })
    const periods = [period({
        categories: [
            { id: 'cat-pillow', name: 'Подушка', originId: 'def-pillow', children: [] },
            { id: 'cat-life', name: 'Жизнь', children: [] },
        ],
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 170000, allocations: { 'cat-pillow': 10000 } }],
        savingsDeltas: { 'acc-pillow': 27000 },
    })]
    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    assert.equal(plan.definitionIsNew, true)
    assert.notEqual(plan.definition.id, 'def-pillow')
})

test('дельта без свободного остатка не предлагается к миграции', () => {
    const periods = [period({
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 170000, allocations: { 'cat-life': 170000 } }],
    })]
    assert.deepEqual(listSavingsArticleMigrationCandidates(periods, [account]), [])
    assert.equal(buildSavingsArticleMigration(periods, catalog(), account), undefined)
})

test('кандидаты и сумма непредставленных дельт', () => {
    const periods = [
        period({}, 'p1'),
        period({ date: '2026-12-15', label: 'Декабрь 2026' }, 'p2'),
    ]
    assert.deepEqual(listSavingsArticleMigrationCandidates(periods, [account]), [account])
    assert.equal(sumUnrepresentedSavingsDelta(periods, 'acc-pillow'), 54000)

    const definitions = catalog()
    const plan = buildSavingsArticleMigration(periods, definitions, account)!
    applySavingsArticleMigration(plan, periods, definitions)
    assert.deepEqual(listSavingsArticleMigrationCandidates(periods, [account]), [])
})
