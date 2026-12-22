import test from 'node:test'
import assert from 'node:assert/strict'

import {
    calcAllSavingsBalances,
    calcIncomeFreeAmount,
    calcIncomeTotals,
    calcPeriodTotals,
    calcSavingsBalance,
    calcSavingsBalanceNow,
    calcSavingsBalanceUpTo,
    calcSavingsOverview,
    savingsBalancesByPeriod,
    hasLeafAllocations,
    listActiveSavingsAccountIds,
    listLeaves,
    listSavingsLeaves,
    sendIncomeRemainderToLeaf,
} from '../src/domain/budget/calc.ts'
import { createDefaultCategories, createPeriodData, suggestNextLabel } from '../src/domain/budget/defaults.ts'
import type { BudgetPeriodData, BudgetSavingsAccount } from '../src/domain/budget/types.ts'

const account: BudgetSavingsAccount = {
    id: 'acc-pillow',
    name: 'Подушка',
    initialBalance: 200000,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const period = (overrides: Partial<BudgetPeriodData> = {}): BudgetPeriodData => ({
    label: 'Ноябрь 2026',
    incomes: [],
    categories: [
        {
            id: 'cat-debts',
            name: 'Долги',
            children: [{ id: 'sub-credit', name: 'Автокредит' }],
        },
        { id: 'cat-life', name: 'Жизнь', children: [] },
        {
            id: 'cat-savings',
            name: 'Буфер НП',
            children: [{ id: 'sub-pillow', name: 'Подушка', savingsAccountId: 'acc-pillow' }],
        },
    ],
    savingsDeltas: {},
    notes: '',
    ...overrides,
    date: overrides.date ?? '2026-11-15',
})

test('листья дерева: подстатья, а без них — сама статья', () => {
    const leaves = listLeaves(period().categories)
    assert.deepEqual(leaves.map(leaf => leaf.id), ['sub-credit', 'cat-life', 'sub-pillow'])
    assert.equal(leaves[2]!.savingsAccountId, 'acc-pillow')
})

test('распределение принадлежит приходу, итог считается по всем приходам', () => {
    const p = period({
        incomes: [
            { id: 'inc-1', name: 'Аванс', amount: 60000, allocations: { 'sub-credit': 20000, 'cat-life': 15000 } },
            { id: 'inc-2', name: 'Зарплата', amount: 110000, allocations: { 'sub-credit': 4000, 'cat-life': 22000 } },
        ],
    })

    const first = calcIncomeTotals(p, p.incomes[0]!)
    assert.equal(first.allocated, 35000)
    assert.equal(first.free, 25000)

    const totals = calcPeriodTotals(p)
    assert.equal(totals.incomeTotal, 170000)
    assert.equal(totals.allocatedTotal, 61000)
    assert.equal(totals.freeTotal, 109000)
    assert.equal(totals.byLeaf['sub-credit'], 24000)
    assert.equal(totals.byLeaf['cat-life'], 37000)
    assert.equal(totals.byCategory['cat-debts'], 24000)
    assert.equal(totals.byCategory['cat-life'], 37000)
})

test('активные счета периода: распределения и ручные пополнения', () => {
    const p = period({
        incomes: [{
            id: 'inc-1',
            name: 'Зарплата',
            amount: 1000,
            allocations: { 'sub-pillow': 100, 'cat-life': 50 },
        }],
        savingsDeltas: { 'acc-car': 700 },
    })

    assert.deepEqual([...listActiveSavingsAccountIds(p)].sort(), ['acc-car', 'acc-pillow'])
})

test('нулевые распределения и пополнения не делают счёт активным', () => {
    const p = period({
        incomes: [{
            id: 'inc-1',
            name: 'Зарплата',
            amount: 1000,
            allocations: { 'sub-pillow': 0 },
        }],
        savingsDeltas: { 'acc-pillow': 0 },
    })

    assert.equal(listActiveSavingsAccountIds(p).size, 0)
})

test('суммы по удалённым статьям не прячутся', () => {
    const p = period({
        incomes: [{
            id: 'inc-1',
            name: 'Зарплата',
            amount: 100000,
            allocations: { 'cat-life': 10000, 'deleted-leaf': 5000 },
        }],
    })

    const totals = calcPeriodTotals(p)
    assert.equal(totals.allocatedTotal, 15000)
    assert.equal(totals.orphanedTotal, 5000)
    assert.equal(totals.freeTotal, 85000)
})

test('сбережения: распределения и ручная дельта складываются в остаток', () => {
    const p = period({
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 170000, allocations: { 'sub-pillow': 20000 } }],
        savingsDeltas: { 'acc-pillow': 1500 },
    })

    const result = calcSavingsBalance([p], account, p)
    assert.equal(result.allocatedInPeriod, 20000)
    assert.equal(result.deltaInPeriod, 1500)
    assert.equal(result.balance, 221500)
    assert.equal(result.history.length, 1)
})

test('дельта не меняет свободный остаток и распределения прихода', () => {
    const p = period({
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 100000, allocations: { 'cat-life': 30000 } }],
        savingsDeltas: { 'acc-pillow': 1500 },
    })

    const totals = calcPeriodTotals(p)
    assert.equal(totals.freeTotal, 70000)
    assert.equal(totals.byLeaf['cat-life'], 30000)
    assert.equal(totals.byCategory['cat-savings'], undefined)
})

test('остаток сбережений накапливается по периодам в порядке дат', () => {
    const first = period({
        label: 'Октябрь 2026',
        date: '2026-10-15',
        incomes: [{ id: 'inc-a', name: 'Зарплата', amount: 100000, allocations: { 'sub-pillow': 10000 } }],
        savingsDeltas: { 'acc-pillow': 500 },
    })
    const second = period({
        label: 'Ноябрь 2026',
        date: '2026-11-15',
        incomes: [{ id: 'inc-b', name: 'Зарплата', amount: 100000, allocations: { 'sub-pillow': 5000 } }],
        savingsDeltas: { 'acc-pillow': 250 },
    })

    const result = calcSavingsBalance([second, first], account, second)
    assert.equal(result.balance, 215750)
    assert.deepEqual(result.history.map(entry => entry.label), ['Октябрь 2026', 'Ноябрь 2026'])
    assert.equal(result.history[1]!.balance, 215750)
})

test('период без пополнений не попадает в историю сбережений', () => {
    const first = period({ date: '2026-11-15' })
    const second = period({ date: '2026-12-15', label: 'Декабрь 2026' })
    assert.deepEqual(calcSavingsBalance([first, second], account).history, [])
})

test('остаток сбережений на конец выбранного периода', () => {
    const first = { ...period({
        date: '2026-10-15',
        incomes: [{ id: 'i1', name: 'Зарплата', amount: 100000, allocations: { 'sub-pillow': 10000 } }],
        savingsDeltas: { 'acc-pillow': 500 },
    }), _id: 'p1' }
    const second = { ...period({
        date: '2026-12-15',
        label: 'Декабрь 2026',
        incomes: [{ id: 'i2', name: 'Зарплата', amount: 100000, allocations: { 'sub-pillow': 5000 } }],
    }), _id: 'p2' }

    assert.equal(calcSavingsBalanceUpTo([first, second], account, 'p1'), 210500)
    assert.equal(calcSavingsBalanceUpTo([first, second], account, 'p2'), 215500)
})

test('остаток «сейчас» не включает будущие периоды', () => {
    const withId = (id: string, date: string, amount: number) => ({
        ...period({
            date,
            incomes: [{
                id: `inc-${id}`,
                name: 'Зарплата',
                amount,
                allocations: { 'sub-pillow': amount },
            }],
        }),
        _id: id,
    })
    const october = withId('p-oct', '2026-10-15', 10000)
    const november = withId('p-nov', '2026-11-15', 5000)
    const december = withId('p-dec', '2026-12-15', 7000)

    // Начальный остаток 200 000 + октябрь и ноябрь; декабрь ещё не начался.
    assert.equal(calcSavingsBalanceNow([october, november, december], account, '2026-12-06'), 215000)
    // До первого периода — только начальный остаток.
    assert.equal(calcSavingsBalanceNow([october, november, december], account, '2026-01-01'), 200000)
    // После всех периодов — полный остаток.
    assert.equal(calcSavingsBalanceNow([october, november, december], account, '2027-01-01'), 222000)
})

test('несколько сберегательных счетов считаются независимо', () => {
    const secondAccount: BudgetSavingsAccount = {
        id: 'acc-car',
        name: 'Авто',
        initialBalance: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
    }
    const p = period({
        categories: [
            { id: 'cat-life', name: 'Жизнь', children: [] },
            {
                id: 'cat-savings',
                name: 'Спецсчета',
                children: [
                    { id: 'sub-pillow', name: 'Подушка', savingsAccountId: 'acc-pillow' },
                    { id: 'sub-car', name: 'Авто', savingsAccountId: 'acc-car' },
                ],
            },
        ],
        incomes: [{
            id: 'inc-1',
            name: 'Зарплата',
            amount: 100000,
            allocations: { 'sub-pillow': 10000, 'sub-car': 5000 },
        }],
        savingsDeltas: { 'acc-car': 700 },
    })

    const balances = calcAllSavingsBalances([p], [account, secondAccount], p)
    assert.equal(balances['acc-pillow']!.balance, 210000)
    assert.equal(balances['acc-car']!.balance, 5700)
    assert.equal(balances['acc-car']!.deltaInPeriod, 700)
})

test('статья из каталога получает новый id и хранит originId определения', () => {
    const template = createDefaultCategories()
    const a = createPeriodData({ label: 'Ноябрь 2026', date: '2026-11-15', categories: template })
    const b = createPeriodData({ label: 'Декабрь 2026', date: '2026-12-15', categories: template })

    assert.notDeepEqual(b.categories.map(c => c.id), a.categories.map(c => c.id))
    assert.deepEqual(b.categories.map(c => c.originId), template.map(c => c.id))
    assert.deepEqual(a.categories.map(c => c.originId), template.map(c => c.id))
    assert.equal(a.incomes.length, 1)
    assert.equal(a.incomes[0]!.name, 'Зарплата')
})

test('подсказка следующего месяца', () => {
    assert.equal(suggestNextLabel([{ label: 'Ноябрь 2026' }]), 'Декабрь 2026')
    assert.equal(suggestNextLabel([{ label: 'Декабрь 2026' }]), 'Январь 2027')
    assert.equal(suggestNextLabel([{ label: 'Не месяц' }]), '')
})

test('направление свободного остатка в статью сберегательного счёта', () => {
    const income = { id: 'inc-1', name: 'Зарплата', amount: 100000, allocations: { 'cat-life': 70000 } }
    assert.equal(calcIncomeFreeAmount(income), 30000)
    assert.equal(sendIncomeRemainderToLeaf(income, 'sub-pillow'), 30000)
    assert.equal(income.allocations['sub-pillow'], 30000)
    assert.equal(calcIncomeFreeAmount(income), 0)
    // Повторный вызов ничего не добавляет
    assert.equal(sendIncomeRemainderToLeaf(income, 'sub-pillow'), 0)
    assert.equal(income.allocations['sub-pillow'], 30000)
})

test('при перерасходе остаток не направляется', () => {
    const income = { id: 'inc-1', name: 'Зарплата', amount: 100, allocations: { 'cat-life': 150 } }
    assert.equal(calcIncomeFreeAmount(income), -50)
    assert.equal(sendIncomeRemainderToLeaf(income, 'sub-pillow'), 0)
    assert.equal(income.allocations['sub-pillow'], undefined)
})

test('листья сберегательных счетов фильтруются по счёту', () => {
    const leaves = listSavingsLeaves(period().categories)
    assert.deepEqual(leaves.map(leaf => leaf.id), ['sub-pillow'])
    assert.deepEqual(listSavingsLeaves(period().categories, 'acc-pillow').map(leaf => leaf.id), ['sub-pillow'])
    assert.deepEqual(listSavingsLeaves(period().categories, 'acc-car'), [])
})

test('проверка распределений по листу', () => {
    const p = period({
        incomes: [{ id: 'inc-1', name: 'Зарплата', amount: 1000, allocations: { 'cat-life': 300 } }],
    })
    assert.equal(hasLeafAllocations(p, 'cat-life'), true)
    assert.equal(hasLeafAllocations(p, 'cat-debts'), false)
})

test('сбережения: факт складывается по счёту независимо от ставки и будущих периодов', () => {
    const current = {
        ...period({
            incomes: [{ id: 'i', name: 'Приход', amount: 30000, allocations: { 'sub-pillow': 10000 } }],
            savingsDeltas: { [account.id]: -15000 },
        }),
        _id: 'now', date: '2026-12-15',
    }
    const future = { ...current, _id: 'later', date: '2027-01-15' }
    const [row] = calcSavingsOverview([future, current], [account], [
        { id: 'a', accountId: account.id, placementId: 'cash', amount: 50000.15 },
        { id: 'b', accountId: account.id, placementId: 'bank', amount: 140000.12 },
        { id: 'c', accountId: 'other', placementId: 'bank', amount: 500 },
    ], '2026-12-21')
    assert.deepEqual(row, { account, allocated: 10000, delta: -15000, balance: 195000, actual: 190000.27, difference: -4999.73 })
    assert.equal(calcPeriodTotals(current).freeTotal, 20000)
})

test('сбережения: отсутствие размещений отличается от нулевого остатка', () => {
    const [empty, zero] = calcSavingsOverview([], [account, { ...account, id: 'zero' }], [
        { id: 'a', accountId: 'zero', placementId: 'cash', amount: 0 },
    ], '2026-12-21')
    assert.equal(empty!.balance, account.initialBalance)
    assert.equal(empty!.actual, undefined)
    assert.equal(empty!.difference, undefined)
    assert.equal(zero!.actual, 0)
    assert.equal(zero!.difference, -account.initialBalance)
})

test('график и Сводка: по дате, с переносом остатка, корректировками и отдельными счетами', () => {
    const other = { ...account, id: 'other', initialBalance: 0 }
    const start = { ...period({
        incomes: [{ id: 'i', name: 'Приход', amount: 500, allocations: { 'sub-pillow': 100.15 } }],
        savingsDeltas: { other: 250 },
    }), _id: 'start', date: '2026-01-01' }
    const gap = { ...period(), _id: 'gap', date: '2026-02-01' }
    const end = { ...period({ savingsDeltas: { [account.id]: -200.13 } }), _id: 'end', date: '2026-03-01' }
    const balances = savingsBalancesByPeriod([end, start, gap], [account, other])
    assert.deepEqual([...balances.get(account.id)!], [['start', 200100.15], ['gap', 200100.15], ['end', 199900.02]])
    assert.deepEqual([...balances.get(other.id)!.values()], [250, 250, 250])
})

test('после окончания последнего периода накопления и корректировки сохраняются', () => {
    const last = { ...period({ savingsDeltas: { [account.id]: -15000 } }),
        _id: 'last', date: '2026-11-15', plannedEndDate: '2026-12-14' }
    assert.equal(calcSavingsBalanceNow([last], account, '2027-02-01'), 185000)
    assert.equal(calcSavingsOverview([last], [account], [], '2027-02-01')[0]?.balance, 185000)
})
