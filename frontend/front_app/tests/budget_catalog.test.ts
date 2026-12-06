import test from 'node:test'
import assert from 'node:assert/strict'

import {
    countPeriodsUsingDefinition,
    missingCatalogChildren,
    promotePeriodCategory,
} from '../src/domain/budget/catalog.ts'
import { instantiateDefaultCategories } from '../src/domain/budget/defaults.ts'
import { calcBudgetSummaryTable } from '../src/domain/budget/summary.ts'
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetPeriodData,
} from '../src/domain/budget/types.ts'

const period = (
    id: string,
    seq: number,
    categories: BudgetCategory[],
    allocations: Record<string, number>,
): BudgetPeriodData & { _id: string } => ({
    _id: id,
    label: `Период ${seq}`,
    date: `2026-${String(seq + 9).padStart(2, '0')}-15`,
    incomes: [{ id: `income-${id}`, name: 'Доход', amount: 100000, allocations }],
    categories,
    savingsDeltas: {},
    notes: '',
})

test('в новый период попадают только активные статьи набора по умолчанию', () => {
    const definitions: BudgetCategoryDefinition[] = [
        { id: 'def-life', name: 'Жизнь', inDefault: true, children: [] },
        { id: 'def-ops', name: 'Операционные', inDefault: false, children: [] },
        { id: 'def-archive', name: 'Архив', archived: true, children: [] },
        {
            id: 'def-buffer',
            name: 'Буфер',
            inDefault: true,
            children: [
                { id: 'def-pillow', name: 'Подушка', savingsAccountId: 'acc-pillow' },
                { id: 'def-old', name: 'Старое', archived: true },
            ],
        },
    ]

    const categories = instantiateDefaultCategories(definitions)
    assert.deepEqual(categories.map(category => category.name), ['Жизнь', 'Буфер'])
    assert.deepEqual(categories.map(category => category.originId), ['def-life', 'def-buffer'])
    assert.notEqual(categories[0]!.id, 'def-life')
    assert.equal(categories[1]!.children.length, 1)
    assert.equal(categories[1]!.children[0]!.originId, 'def-pillow')
})

test('локальная статья сохраняется в каталог один раз и переиспользуется по имени', () => {
    const definitions: BudgetCategoryDefinition[] = []
    const local: BudgetCategory = {
        id: 'period-life',
        name: 'Жизнь',
        children: [{ id: 'period-food', name: 'Еда' }],
    }

    const first = promotePeriodCategory(local, definitions)
    assert.equal(first.created, true)
    assert.equal(definitions.length, 1)
    assert.equal(local.originId, first.definition.id)
    assert.equal(local.children[0]!.originId, first.definition.children[0]!.id)

    const second = promotePeriodCategory(local, definitions)
    assert.equal(second.created, false)
    assert.equal(definitions.length, 1)

    const duplicate: BudgetCategory = { id: 'other-life', name: 'Жизнь', children: [] }
    const third = promotePeriodCategory(duplicate, definitions, { reuseSameName: true })
    assert.equal(third.created, false)
    assert.equal(duplicate.originId, first.definition.id)

    const separate: BudgetCategory = { id: 'third-life', name: 'Жизнь', children: [] }
    const fourth = promotePeriodCategory(separate, definitions)
    assert.equal(fourth.created, true)
    assert.equal(definitions.length, 2)
    assert.notEqual(separate.originId, first.definition.id)
})

test('использование определения считается и для старых id, и для originId', () => {
    const definitions: BudgetCategoryDefinition[] = [
        { id: 'def-life', name: 'Жизнь', children: [] },
        { id: 'def-ops', name: 'Операционные', children: [{ id: 'def-vas', name: 'Василевес' }] },
    ]

    const legacy = period('p1', 1, [{ id: 'def-life', name: 'Жизнь', children: [] }], {})
    const current = period('p2', 2, [
        { id: 'period-life', originId: 'def-life', name: 'Жизнь', children: [] },
    ], {})
    const childUsage = period('p3', 3, [{
        id: 'period-ops',
        originId: 'def-ops',
        name: 'Операционные',
        children: [{ id: 'period-vas', originId: 'def-vas', name: 'Василевес' }],
    }], {})

    assert.equal(countPeriodsUsingDefinition([legacy, current, childUsage], 'def-life', definitions), 2)
    assert.equal(countPeriodsUsingDefinition([childUsage], 'def-ops', definitions), 1)
})

test('локальная подстатья добавляется в уже связанное определение', () => {
    const definitions: BudgetCategoryDefinition[] = [{
        id: 'def-ops',
        name: 'Операционные',
        children: [{ id: 'def-vas', name: 'Василевес' }],
    }]
    const linked: BudgetCategory = {
        id: 'period-ops',
        originId: 'def-ops',
        name: 'Операционные',
        children: [
            { id: 'period-vas', originId: 'def-vas', name: 'Василевес' },
            { id: 'period-new', name: 'Новая' },
        ],
    }

    const result = promotePeriodCategory(linked, definitions)
    assert.equal(result.created, true)
    assert.equal(definitions.length, 1)
    assert.equal(definitions[0]!.children.length, 2)
    assert.equal(linked.children[1]!.originId, definitions[0]!.children[1]!.id)
})

test('из каталога предлагаются только отсутствующие подстатьи', () => {
    const definitions: BudgetCategoryDefinition[] = [{
        id: 'def-ops',
        name: 'Операционные',
        children: [
            { id: 'def-vas', name: 'Василевес' },
            { id: 'def-other', name: 'Прочее' },
            { id: 'def-old', name: 'Старое', archived: true },
        ],
    }]
    const category: BudgetCategory = {
        id: 'period-ops',
        originId: 'def-ops',
        name: 'Операционные',
        children: [{ id: 'period-vas', originId: 'def-vas', name: 'Василевес' }],
    }

    assert.deepEqual(missingCatalogChildren(category, definitions).map(child => child.id), ['def-other'])
})

test('сводка склеивает статьи и подстатьи по originId, а не по id периода', () => {
    const first = period('p1', 1, [
        { id: 'p1-life', originId: 'def-life', name: 'Жизнь', children: [] },
        {
            id: 'p1-ops',
            originId: 'def-ops',
            name: 'Операционные',
            children: [{ id: 'p1-vas', originId: 'def-vas', name: 'Василевес' }],
        },
    ], { 'p1-life': 10000, 'p1-vas': 5000 })
    const second = period('p2', 2, [
        { id: 'p2-life', originId: 'def-life', name: 'Жизнь', children: [] },
        {
            id: 'p2-ops',
            originId: 'def-ops',
            name: 'Операционные',
            children: [{ id: 'p2-vas', originId: 'def-vas', name: 'Василевес' }],
        },
    ], { 'p2-life': 12000, 'p2-vas': 7000 })

    const definitions: BudgetCategoryDefinition[] = [
        { id: 'def-life', name: 'Жизнь', children: [] },
        {
            id: 'def-ops',
            name: 'Операционные',
            children: [{ id: 'def-vas', name: 'Василевес' }],
        },
    ]
    const columns = [
        { id: 'life', kind: 'category' as const, targetId: 'def-life' },
        { id: 'ops', kind: 'category' as const, targetId: 'def-ops' },
        { id: 'vas', kind: 'category' as const, targetId: 'def-vas' },
    ]

    const summary = calcBudgetSummaryTable([first, second], [], definitions, columns)
    assert.equal(summary.rows[0]!.values.life, 10000)
    assert.equal(summary.rows[1]!.values.life, 12000)
    assert.equal(summary.rows[0]!.values.ops, 5000)
    assert.equal(summary.rows[1]!.values.ops, 7000)
    assert.equal(summary.rows[0]!.values.vas, 5000)
    assert.equal(summary.rows[1]!.values.vas, 7000)
})

test('локальные статьи с разными id не склеиваются в сводке', () => {
    const first = period('p1', 1, [{ id: 'local-a', name: 'Еда', children: [] }], { 'local-a': 100 })
    const second = period('p2', 2, [{ id: 'local-b', name: 'Еда', children: [] }], { 'local-b': 200 })

    const summary = calcBudgetSummaryTable([first, second], [], [], [
        { id: 'life', kind: 'category', targetId: 'def-life' },
    ])
    assert.equal(summary.columns.length, 1)
    assert.equal(summary.rows[0]!.values.life, 0)
    assert.equal(summary.rows[1]!.values.life, 0)
})
