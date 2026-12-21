import test from 'node:test'
import assert from 'node:assert/strict'

import {
    BUDGET_SUMMARY_RULES,
    calcBudgetSummaryTable,
    cloneSummaryView,
    createDefaultSummaryColumns,
    createSummaryRuleColumns,
    createSummaryView,
    isSummaryViewNameTaken,
    parseSummaryColumnSource,
    parseSummaryViewSelection,
    summaryManualViewId,
    summaryRuleViewId,
    uniqueSummaryViewName,
    SUMMARY_VIEW_WORKING,
    resolveSummaryColumnLabel,
    summaryColumnSource,
    summaryColumnSupportsPercent,
    updateSummaryView,
} from '../src/domain/budget/summary.ts'
import type {
    BudgetCategoryDefinition,
    BudgetPeriodData,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
} from '../src/domain/budget/types.ts'

const pillow: BudgetSavingsAccount = {
    id: 'acc-pillow',
    name: 'Подушка',
    initialBalance: 100000,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const medicine: BudgetSavingsAccount = {
    id: 'acc-med',
    name: 'Медицина',
    initialBalance: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const catalog: BudgetCategoryDefinition[] = [
    { id: 'cat-life', name: 'Жизнь', children: [] },
    { id: 'cat-home', name: 'Дом', children: [] },
    {
        id: 'cat-savings',
        name: 'Сбережения',
        children: [
            { id: 'sub-pillow', name: 'Подушка', savingsAccountId: pillow.id },
            { id: 'sub-med', name: 'Медицина', savingsAccountId: medicine.id },
        ],
    },
]

const makePeriod = (
    id: string,
    date: string,
    label: string,
    overrides: Partial<BudgetPeriodData> = {},
): BudgetPeriodData & { _id: string } => ({
    _id: id,
    label,
    date,
    incomes: [],
    categories: [],
    savingsDeltas: {},
    notes: '',
    ...overrides,
})

const first = makePeriod('p1', '2026-07-15', 'Июль 2026', {
    incomes: [{
        id: 'i1',
        name: 'Зарплата',
        amount: 100000,
        allocations: {
            'p1-life': 20000,
            'p1-pillow': 10000,
            'one-off': 5000,
        },
    }],
    categories: [
        { id: 'p1-life', originId: 'cat-life', name: 'Жизнь', children: [] },
        {
            id: 'p1-savings',
            originId: 'cat-savings',
            name: 'Сбережения',
            children: [
                {
                    id: 'p1-pillow',
                    originId: 'sub-pillow',
                    name: 'Подушка',
                    savingsAccountId: pillow.id,
                },
            ],
        },
        { id: 'one-off', name: 'Разово', children: [] },
    ],
})

const second = makePeriod('p2', '2026-08-15', 'Август 2026', {
    incomes: [{
        id: 'i2',
        name: 'Зарплата',
        amount: 120000,
        allocations: {
            'p2-life': 25000,
            'p2-pillow': 5000,
            'p2-med': 7000,
        },
    }],
    categories: [
        { id: 'p2-life', originId: 'cat-life', name: 'Жизнь', children: [] },
        {
            id: 'p2-savings',
            originId: 'cat-savings',
            name: 'Сбережения',
            children: [
                {
                    id: 'p2-pillow',
                    originId: 'sub-pillow',
                    name: 'Подушка',
                    savingsAccountId: pillow.id,
                },
                {
                    id: 'p2-med',
                    originId: 'sub-med',
                    name: 'Медицина',
                    savingsAccountId: medicine.id,
                },
            ],
        },
    ],
    savingsDeltas: { 'acc-pillow': 1500 },
})

const columns: BudgetSummaryColumn[] = [
    { id: 'income', kind: 'income' },
    { id: 'allocated', kind: 'allocated' },
    { id: 'free', kind: 'free' },
    { id: 'life', kind: 'category', targetId: 'cat-life' },
    { id: 'savings', kind: 'category', targetId: 'cat-savings' },
    { id: 'pillow-leaf', kind: 'category', targetId: 'sub-pillow' },
    { id: 'pillow-flow', kind: 'savingsFlow', targetId: pillow.id },
    { id: 'pillow-allocated', kind: 'savingsAllocated', targetId: pillow.id },
    { id: 'pillow-delta', kind: 'savingsDelta', targetId: pillow.id },
    { id: 'pillow-balance', kind: 'savingsBalance', targetId: pillow.id },
    { id: 'med-balance', kind: 'savingsBalance', targetId: medicine.id },
    { id: 'missing-category', kind: 'category', targetId: 'cat-deleted' },
]

const table = calcBudgetSummaryTable(
    [second, first],
    [pillow, medicine],
    catalog,
    columns,
    'p2',
)

test('сводка строит периоды строками и складывает показатели', () => {
    assert.deepEqual(table.rows.map(row => row.periodId), ['p1', 'p2'])
    assert.deepEqual(table.rows.map(row => row.isCurrent), [false, true])
    assert.equal(table.rows[0]!.values.income, 100000)
    assert.equal(table.rows[0]!.values.allocated, 35000)
    assert.equal(table.rows[0]!.values.free, 65000)
    assert.equal(table.rows[1]!.values.income, 120000)
    assert.equal(table.rows[1]!.values.allocated, 37000)
    assert.equal(table.rows[1]!.values.free, 83000)
    assert.equal(table.totalIncome, 220000)
})

test('статья верхнего уровня складывает подстатьи, подстатья — только себя', () => {
    assert.equal(table.rows[0]!.values.life, 20000)
    assert.equal(table.rows[0]!.values.savings, 10000)
    assert.equal(table.rows[0]!.values['pillow-leaf'], 10000)
    assert.equal(table.rows[1]!.values.life, 25000)
    assert.equal(table.rows[1]!.values.savings, 12000)
    assert.equal(table.rows[1]!.values['pillow-leaf'], 5000)
})

test('разовые статьи периода не попадают в сводку без колонки каталога', () => {
    assert.equal(table.columns.some(column => column.label === 'Разово'), false)
    assert.equal(table.rows[0]!.values.allocated, 35000)
})

test('движения и остаток счёта считаются по каждому периоду', () => {
    assert.equal(table.rows[0]!.values['pillow-flow'], 10000)
    assert.equal(table.rows[0]!.values['pillow-allocated'], 10000)
    assert.equal(table.rows[0]!.values['pillow-delta'], 0)
    assert.equal(table.rows[0]!.values['pillow-balance'], 110000)

    assert.equal(table.rows[1]!.values['pillow-flow'], 6500)
    assert.equal(table.rows[1]!.values['pillow-allocated'], 5000)
    assert.equal(table.rows[1]!.values['pillow-delta'], 1500)
    assert.equal(table.rows[1]!.values['pillow-balance'], 116500)
    assert.equal(table.rows[1]!.values['med-balance'], 7000)
})

test('итоговая строка суммирует движения, а для остатка берёт последний период', () => {
    const flow = table.columns.find(column => column.id === 'pillow-flow')!
    const balance = table.columns.find(column => column.id === 'pillow-balance')!
    const life = table.columns.find(column => column.id === 'life')!
    assert.equal(flow.total, 16500)
    assert.equal(flow.totalMode, 'sum')
    assert.equal(balance.total, 116500)
    assert.equal(balance.totalMode, 'last')
    assert.equal(life.total, 45000)
})

test('удалённый источник не ломает сводку и помечается', () => {
    const missing = table.columns.find(column => column.id === 'missing-category')!
    assert.equal(missing.missing, true)
    assert.equal(missing.total, 0)
    assert.equal(table.rows[0]!.values['missing-category'], 0)
})

test('колонки по умолчанию: показатели и счета, без статей', () => {
    const defaults = createDefaultSummaryColumns([pillow, medicine])
    assert.deepEqual(defaults.map(column => column.kind), [
        'income',
        'allocated',
        'savingsFlow',
        'savingsFlow',
        'free',
        'savingsBalance',
        'savingsBalance',
    ])
    assert.equal(defaults.some(column => column.kind === 'category'), false)
    assert.equal(defaults.some(column =>
        column.kind === 'savingsFlow' && column.targetId === pillow.id), true)
    assert.equal(defaults.find(column =>
        column.kind === 'savingsFlow' && column.targetId === pillow.id)!.display, 'both')
    assert.equal(defaults.find(column =>
        column.kind === 'savingsFlow' && column.targetId === medicine.id)!.display, 'amount')
    assert.equal(defaults.some(column =>
        column.kind === 'savingsBalance' && column.targetId === medicine.id), true)
    assert.equal(defaults.at(-1)!.kind, 'savingsBalance')
})

test('названия колонок, процент и пользовательское переименование', () => {
    const percent = resolveSummaryColumnLabel({
        id: 'x',
        kind: 'savingsFlow',
        targetId: pillow.id,
        display: 'percent',
    }, catalog, [pillow, medicine])
    assert.equal(percent.label, 'Подушка %')
    assert.match(percent.hint, /доля от дохода/)

    const custom = resolveSummaryColumnLabel({
        id: 'x',
        kind: 'savingsFlow',
        targetId: pillow.id,
        label: 'Резерв',
        display: 'percent',
    }, catalog, [pillow, medicine])
    assert.equal(custom.label, 'Резерв')

    const both = resolveSummaryColumnLabel({
        id: 'x',
        kind: 'savingsFlow',
        targetId: pillow.id,
        display: 'both',
    }, catalog, [pillow, medicine])
    assert.equal(both.label, 'Подушка')
    assert.match(both.hint, /доля от дохода/)

    const balancePercent = resolveSummaryColumnLabel({
        id: 'x',
        kind: 'savingsBalance',
        targetId: pillow.id,
        display: 'percent',
    }, catalog, [pillow, medicine])
    assert.equal(balancePercent.label, 'Подушка · остаток')
    assert.equal(summaryColumnSupportsPercent('savingsBalance'), false)
    assert.equal(summaryColumnSupportsPercent('savingsFlow'), true)

    const bothTable = calcBudgetSummaryTable([first, second], [pillow, medicine], catalog, [
        { id: 'both-flow', kind: 'savingsFlow', targetId: pillow.id, display: 'both' },
        { id: 'both-balance', kind: 'savingsBalance', targetId: pillow.id, display: 'both' },
    ])
    assert.equal(bothTable.columns[0]!.display, 'both')
    assert.equal(bothTable.columns[1]!.display, 'amount')
})

test('готовые правила собирают ожидаемые колонки', () => {
    assert.equal(BUDGET_SUMMARY_RULES.length, 3)
    assert.deepEqual(
        createSummaryRuleColumns('compact', [pillow, medicine], []),
        createDefaultSummaryColumns([pillow, medicine]),
    )

    const savings = createSummaryRuleColumns('savings', [pillow, medicine], [])
    assert.deepEqual(savings.map(column => column.kind), [
        'income', 'free', 'savingsFlow', 'savingsBalance', 'savingsFlow', 'savingsBalance',
    ])
    assert.deepEqual(
        savings.filter(column => column.kind === 'savingsFlow').map(column => column.targetId),
        [pillow.id, medicine.id],
    )
    assert.equal(savings.some(column => column.kind === 'category'), false)

    const articles = createSummaryRuleColumns('articles', [], [
        ...catalog,
        { id: 'cat-old', name: 'Старое', archived: true, children: [] },
        { id: 'cat-blank', name: '   ', children: [] },
    ])
    assert.deepEqual(articles.map(column => column.kind), [
        'income', 'allocated', 'free', 'category', 'category', 'category',
    ])
    assert.deepEqual(
        articles.filter(column => column.kind === 'category').map(column => column.targetId),
        ['cat-life', 'cat-home', 'cat-savings'],
    )
    assert.equal(articles.some(column => column.targetId === 'sub-pillow'), false)
    assert.equal(articles.some(column => column.targetId === 'cat-old'), false)
    assert.equal(articles.some(column => column.targetId === 'cat-blank'), false)
})

test('override меняет порядок и вывод правила, новые слоты идут в конец', () => {
    const savings = createSummaryRuleColumns('savings', [pillow, medicine], [], {
        order: [
            `savings-balance:${medicine.id}`,
            `savings-flow:${pillow.id}`,
            'free',
            'income',
        ],
        display: {
            [`savings-flow:${pillow.id}`]: 'percent',
            [`savings-balance:${medicine.id}`]: 'both',
        },
    })
    assert.deepEqual(savings.map(column => column.id), [
        `savings-balance:${medicine.id}`,
        `savings-flow:${pillow.id}`,
        'free',
        'income',
        `savings-balance:${pillow.id}`,
        `savings-flow:${medicine.id}`,
    ])
    assert.equal(savings.find(column =>
        column.id === `savings-flow:${pillow.id}`)!.display, 'percent')
    assert.equal(savings.find(column =>
        column.id === `savings-balance:${medicine.id}`)!.display, 'amount')
})

test('ручные виды: создание, копия, переименование и проверка имени', () => {
    const view = createSummaryView({
        id: 'view-1',
        name: '  Мой вид  ',
        columns: [{ id: 'income', kind: 'income' }],
        now: '2026-12-06T00:00:00.000Z',
    })
    assert.equal(view.name, 'Мой вид')
    assert.deepEqual(view.columns, [{ id: 'income', kind: 'income' }])
    assert.equal(view.createdAt, view.updatedAt)

    const copy = cloneSummaryView(view, {
        id: 'view-2',
        name: 'Копия',
        now: '2026-12-07T00:00:00.000Z',
    })
    assert.equal(copy.id, 'view-2')
    assert.equal(copy.name, 'Копия')
    assert.deepEqual(copy.columns, view.columns)
    assert.notEqual(copy.updatedAt, view.updatedAt)

    const updated = updateSummaryView(view, {
        name: 'Новый',
        columns: [{ id: 'free', kind: 'free' }],
        now: '2026-12-08T00:00:00.000Z',
    })
    assert.equal(updated.name, 'Новый')
    assert.deepEqual(updated.columns, [{ id: 'free', kind: 'free' }])

    assert.equal(isSummaryViewNameTaken('Мой вид', [view], BUDGET_SUMMARY_RULES), true)
    assert.equal(isSummaryViewNameTaken('Компактный', [], BUDGET_SUMMARY_RULES), true)
    assert.equal(isSummaryViewNameTaken('Мой вид', [view], BUDGET_SUMMARY_RULES, 'view-1'), false)
    assert.equal(isSummaryViewNameTaken('  ', [view], BUDGET_SUMMARY_RULES), true)
})

test('выбор вида и уникальные имена', () => {
    assert.deepEqual(parseSummaryViewSelection(undefined), { kind: 'working' })
    assert.deepEqual(parseSummaryViewSelection(SUMMARY_VIEW_WORKING), { kind: 'working' })
    assert.deepEqual(parseSummaryViewSelection(summaryRuleViewId('savings')), {
        kind: 'rule', ruleId: 'savings',
    })
    assert.deepEqual(parseSummaryViewSelection('rule:unknown'), { kind: 'working' })
    assert.deepEqual(parseSummaryViewSelection(summaryManualViewId('view-1')), {
        kind: 'view', viewId: 'view-1',
    })
    assert.deepEqual(parseSummaryViewSelection('view:'), { kind: 'working' })

    assert.equal(uniqueSummaryViewName('Мой вид', [], BUDGET_SUMMARY_RULES), 'Мой вид')
    assert.equal(uniqueSummaryViewName('Компактный', [], BUDGET_SUMMARY_RULES), 'Компактный 2')
    const view = createSummaryView({
        id: 'view-1', name: 'Мой вид', columns: [], now: '2026-12-06T00:00:00.000Z',
    })
    assert.equal(uniqueSummaryViewName('Мой вид', [view], BUDGET_SUMMARY_RULES), 'Мой вид 2')
})

test('подсказки колонок краткие и без повторов имени', () => {
    const flow = resolveSummaryColumnLabel({
        id: 'x', kind: 'savingsFlow', targetId: pillow.id,
    }, catalog, [pillow, medicine])
    assert.equal(flow.label, 'Подушка')
    assert.equal(flow.hint, 'Изменение за период')

    const balance = resolveSummaryColumnLabel({
        id: 'x', kind: 'savingsBalance', targetId: pillow.id,
    }, catalog, [pillow, medicine])
    assert.equal(balance.hint, 'Остаток на конец периода')

    const article = resolveSummaryColumnLabel({
        id: 'x', kind: 'category', targetId: 'cat-life',
    }, catalog, [pillow, medicine])
    assert.equal(article.label, 'Жизнь')
    assert.equal(article.hint, 'Статья')

    const subarticle = resolveSummaryColumnLabel({
        id: 'x', kind: 'category', targetId: 'sub-pillow',
    }, catalog, [pillow, medicine])
    assert.equal(subarticle.hint, 'Подстатья · Сбережения')
})

test('источник колонки сериализуется и разбирается обратно', () => {
    const source = summaryColumnSource({
        id: 'x',
        kind: 'category',
        targetId: 'cat-life',
    })
    assert.equal(source, 'category:cat-life')
    assert.deepEqual(parseSummaryColumnSource(source), {
        kind: 'category',
        targetId: 'cat-life',
    })
    assert.deepEqual(parseSummaryColumnSource('income'), { kind: 'income' })
    assert.equal(parseSummaryColumnSource('category:'), undefined)
})

test('отрицательная корректировка уменьшает остаток с этого периода, сохраняя распределения', () => {
    const corrected = { ...second, savingsDeltas: { [pillow.id]: -12000 } }
    const { rows } = calcBudgetSummaryTable([first, corrected], [pillow, medicine], catalog, columns, 'p2')
    assert.equal(rows[0]!.values['pillow-balance'], 110000)
    assert.equal(rows[1]!.values['pillow-allocated'], 5000)
    assert.equal(rows[1]!.values['pillow-flow'], -7000)
    assert.equal(rows[1]!.values['pillow-balance'], 103000)
    assert.equal(rows[1]!.values.free, 83000)
})

test('скрытие сохраняет порядок, формат и привязки при копировании вида-правила', () => {
    const key = 'savings-flow:' + pillow.id
    const rule = createSummaryRuleColumns('savings', [pillow, medicine], catalog, {
        order: [key, 'free'], display: { [key]: 'both' }, hidden: [key, 'income'],
    })
    const copy = createSummaryView({ id: 'copy', name: 'Копия', columns: rule })
    const visible = calcBudgetSummaryTable([first], [pillow, medicine], catalog, copy.columns)
    assert.deepEqual(visible.columns.map(c => c.id), ['free', 'savings-balance:' + pillow.id,
        'savings-flow:' + medicine.id, 'savings-balance:' + medicine.id])
    assert.equal(visible.totalIncome, 100000)
    copy.columns[0]!.hidden = false
    const restored = calcBudgetSummaryTable([first], [pillow, medicine], catalog, copy.columns)
    assert.equal(restored.columns[0]!.id, key)
    assert.equal(restored.columns[0]!.display, 'both')
    assert.equal(restored.rows[0]!.values[key], 10000)
    assert.equal(rule[0]!.hidden, true)
})

test('можно скрыть все колонки и восстановить исходный вид без потери данных', () => {
    const hidden = columns.map(column => ({ ...column, hidden: true }))
    const empty = calcBudgetSummaryTable([first], [pillow], catalog, hidden)
    assert.deepEqual(empty.columns, [])
    assert.equal(empty.rows.length, 1)
    assert.equal(calcBudgetSummaryTable([first], [pillow], catalog, columns).columns.length, columns.length)
})
