import test from 'node:test'
import assert from 'node:assert/strict'
import { accountNameError, moveExpenseAccount, selectedExpenseAccountIds } from '../src/domain/accounts.ts'

import { chooseDecision, groupDays, mergeInlineDecision } from '../src/domain/spending/table.ts'
import {
    calcSpendingSummary,
    parseSpendingAmount,
    hasSpendingSignMismatch,
    hiddenInJournal,
    isUnreviewedTransaction,
    listSpendingJournal,
    sumSpendingParts,
    transactionHasSignMismatch,
    transactionRemainder,
    unreviewedAmount,
} from '../src/domain/spending/calc.ts'
import { createDefaultSpendingSettings, normalizeSpendingSettings } from '../src/domain/spending/defaults.ts'
import type {
    SpendingDecision,
    SpendingPart,
    ExpenseAccount,
    SpendingTransactionData,
} from '../src/domain/spending/types.ts'

const accounts: ExpenseAccount[] = [
    { id: 'life', name: 'Жизнь', color: '#147d69', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ops', name: 'Операционка', color: '#147d69', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'old', name: 'Старый счёт', archived: true, color: '#147d69', createdAt: '2026-01-01T00:00:00Z' },
]

const part = (
    id: string,
    action: SpendingPart['action'],
    amount: number,
    accrualDate: string,
    accountId?: string,
    extra: Partial<SpendingPart> = {},
): SpendingPart => ({ id, action, amount, accrualDate, ...(accountId ? { accountId } : {}), ...extra })

const tx = (
    id: string,
    date: string,
    amount: number,
    decision: SpendingDecision,
    extra: Partial<SpendingTransactionData> = {},
): SpendingTransactionData => ({
    id,
    date,
    title: `Операция ${id}`,
    amount,
    currency: 'RUB',
    kind: amount < 0 ? 'purchase' : 'refund',
    decision,
    ...extra,
})

const resolved = (parts: SpendingPart[], remainder?: SpendingDecision['remainder']): SpendingDecision => ({
    state: 'resolved',
    parts,
    ...(remainder ? { remainder } : {}),
})

test('покупка с автопополнением: техническая строка скрыта, покупка учтена', () => {
    const topUp = tx('topup', '2026-12-10', 5000, { state: 'transfer' }, {
        title: 'Автопополнение карты',
        kind: 'card_top_up',
    })
    const purchase = tx('buy', '2026-12-10', -800, resolved([
        part('p1', 'expense', 800, '2026-12-10', 'life'),
    ]), { title: 'Пятёрочка' })
    const fee = tx('fee', '2026-12-11', -15, { state: 'review' })
    const interest = tx('interest', '2026-12-11', 20, { state: 'review' }, { kind: 'interest' })

    const filter = {
        kinds: ['card_top_up', 'interest'] as SpendingTransactionData['kind'][], decisions: [],
        amount: { limit: 15, direction: 'both' as const }, keepReview: false,
    }
    assert.equal(hiddenInJournal(fee, { ...filter, keepReview: true }), false)
    assert.equal(hiddenInJournal(purchase, filter), false)
    assert.equal(hiddenInJournal(topUp, { kinds: [], decisions: ['transfer'], keepReview: true }), true)
    assert.equal(hiddenInJournal(fee, { ...filter, amount: { limit: 15, direction: 'in' } }), false)
    assert.equal(hiddenInJournal(fee, { ...filter, amount: { limit: 14.99, direction: 'out' } }), false)
    assert.deepEqual(listSpendingJournal([fee, interest, purchase], { filter, onlyReview: true }), [fee, interest])

    const all = listSpendingJournal([topUp, purchase, fee, interest], {})
    assert.deepEqual(all.map(item => item.id), ['fee', 'interest', 'buy', 'topup'])
    const visible = listSpendingJournal([topUp, purchase, fee, interest], { filter })
    assert.deepEqual(visible.map(item => item.id), ['buy'])

    const summary = calcSpendingSummary([topUp, purchase], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.net, 800)
    assert.equal(summary.unreviewedCount, 0)
})

test('положительный перевод как расход: обе величины сохраняются, знак отличается', () => {
    const transfer = tx('transfer-in', '2026-12-12', 1000, resolved([
        part('p1', 'expense', 1000, '2026-12-12', 'life'),
    ]), { title: 'ПейСейв → Карта Пэй', kind: 'external_transfer' })
    const secondSide = tx('transfer-out', '2026-12-13', -1000, { state: 'transfer' }, {
        title: 'ПейСейв → Карта Пэй', kind: 'external_transfer',
    })

    assert.equal(hasSpendingSignMismatch(transfer, transfer.decision.parts![0]!), true)
    assert.equal(transactionHasSignMismatch(transfer), true)
    assert.equal(hasSpendingSignMismatch(secondSide, { action: 'expense' }), false)
    assert.equal(transfer.amount, 1000)

    const summary = calcSpendingSummary([transfer, secondSide], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 1000)
    assert.equal(summary.totals.net, 1000)
    assert.equal(summary.days[0]!.accounts['life']!.parts[0]!.signMismatch, true)
    assert.equal(summary.days[0]!.accounts['life']!.parts[0]!.bankAmount, 1000)
})

test('возврат в другой день: зачёт днём получения или днём покупки', () => {
    const purchase = tx('buy', '2026-12-10', -1000, resolved([
        part('p1', 'expense', 1000, '2026-12-10', 'life'),
    ]))
    const refundReceived = tx('refund', '2026-12-12', 300, resolved([
        part('p2', 'compensation', 300, '2026-12-12', 'life'),
    ]), { kind: 'refund' })
    const refundMoved = tx('refund-moved', '2026-12-12', 300, resolved([
        part('p3', 'compensation', 300, '2026-12-10', 'life'),
    ]), { kind: 'refund' })

    const separateDays = calcSpendingSummary([purchase, refundReceived], accounts, { accountIds: ['life'] })
    assert.deepEqual(separateDays.days.map(day => day.date), ['2026-12-12', '2026-12-10'])
    assert.equal(separateDays.days[0]!.accounts['life']!.net, -300)
    assert.equal(separateDays.days[1]!.accounts['life']!.expenses, 1000)
    assert.equal(separateDays.totals.net, 700)

    const sameDay = calcSpendingSummary([purchase, refundMoved], accounts, { accountIds: ['life'] })
    assert.deepEqual(sameDay.days.map(day => day.date), ['2026-12-10'])
    assert.equal(sameDay.days[0]!.accounts['life']!.expenses, 1000)
    assert.equal(sameDay.days[0]!.accounts['life']!.compensations, 300)
    assert.equal(sameDay.days[0]!.accounts['life']!.net, 700)
})

test('деление между двумя счетами: родитель не считается, части идут в свои счета', () => {
    const split = tx('split', '2026-12-15', -1500, resolved([
        part('p1', 'expense', 1000, '2026-12-15', 'life'),
        part('p2', 'expense', 500, '2026-12-15', 'ops'),
    ]), { title: 'Большая покупка' })

    const summary = calcSpendingSummary([split], accounts, { accountIds: ['life', 'ops'] })
    assert.equal(summary.totals.expenses, 1500)
    assert.equal(summary.accounts.find(item => item.id === 'life')!.bucket.expenses, 1000)
    assert.equal(summary.accounts.find(item => item.id === 'ops')!.bucket.expenses, 500)
    assert.equal(summary.days[0]!.accounts['life']!.parts.length, 1)
    assert.equal(summary.days[0]!.accounts['ops']!.parts.length, 1)
    assert.equal(sumSpendingParts(split.decision.parts), 1500)
    assert.equal(transactionRemainder(split), 0)
})

test('неразобранное и расход без счёта показываются отдельно', () => {
    const debit = tx('unknown-debit', '2026-12-16', -400, { state: 'review' })
    const credit = tx('unknown-credit', '2026-12-16', 250, { state: 'review' })
    const withoutAccount = tx('no-account', '2026-12-16', -300, resolved([
        part('p1', 'expense', 300, '2026-12-16'),
    ]))
    const all = [debit, credit, withoutAccount]
    const summary = calcSpendingSummary(all, accounts, { accountIds: ['life'] })

    assert.equal(summary.totals.expenses, 300)
    assert.equal(summary.withoutAccount.net, 300)
    assert.equal(summary.totals.unreviewedDebits, 400)
    assert.equal(summary.totals.unreviewedCredits, 250)
    assert.equal(summary.totals.unreviewedCount, 2)
    assert.equal(summary.days[0]!.unreviewedItems.length, 2)
    assert.deepEqual(listSpendingJournal(all, { onlyReview: true }).map(item => item.id), ['unknown-credit', 'unknown-debit'])
})

test('частичный зачёт: остаток явно оставляют к разбору или исключают', () => {
    const partial = tx('partial', '2026-12-17', -1000, {
        state: 'partial',
        parts: [part('p1', 'expense', 400, '2026-12-17', 'life')],
        remainder: 'review',
    })
    const excluded = tx('excluded', '2026-12-17', -1000, resolved([
        part('p2', 'expense', 400, '2026-12-17', 'life'),
    ], 'exclude'))

    assert.equal(isUnreviewedTransaction(partial), true)
    assert.equal(unreviewedAmount(partial), 600)
    assert.equal(transactionRemainder(partial), 600)
    assert.equal(isUnreviewedTransaction(excluded), false)
    assert.equal(unreviewedAmount(excluded), 0)

    const summary = calcSpendingSummary([partial, excluded], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.unreviewedDebits, 600)
    assert.equal(summary.totals.unreviewedCount, 1)
})

test('обычные поступления и проценты не уменьшают расходы', () => {
    const salary = tx('income', '2026-12-18', 2000, resolved([
        part('p1', 'income', 2000, '2026-12-18', 'life'),
    ]), { kind: 'income' })
    const expense = tx('expense', '2026-12-18', -800, resolved([
        part('p2', 'expense', 800, '2026-12-18', 'life'),
    ]))

    const summary = calcSpendingSummary([salary, expense], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.net, 800)
    assert.equal(summary.totals.income, 2000)
    assert.equal(summary.income, 2000)
    assert.equal(summary.days[0]!.income, 2000)
    assert.equal(summary.days[0]!.accounts['life']!.net, 800)
})

test('сводка и журнал фильтруют по датам, счетам и режиму просмотра', () => {
    const november = tx('nov', '2026-11-30', -100, resolved([
        part('p1', 'expense', 100, '2026-11-30', 'life'),
    ]))
    const decemberMoved = tx('dec', '2026-12-02', 500, resolved([
        part('p2', 'compensation', 500, '2026-11-30', 'life'),
    ]))
    const december = tx('dec-ops', '2026-12-03', -700, resolved([
        part('p3', 'expense', 700, '2026-12-03', 'ops'),
    ]))
    const all = [november, decemberMoved, december]

    const lifeInDecember = calcSpendingSummary(all, accounts, {
        from: '2026-12-01', to: '2026-12-31', accountIds: ['life'],
    })
    assert.equal(lifeInDecember.totals.expenses, 0)
    assert.equal(lifeInDecember.totals.compensations, 0)
    assert.equal(lifeInDecember.accountIds.join(','), 'life')

    const allInDecember = calcSpendingSummary(all, accounts, {
        from: '2026-12-01', to: '2026-12-31', accountIds: ['life', 'ops'],
    })
    assert.equal(allInDecember.totals.expenses, 700)
    assert.equal(allInDecember.accounts.find(item => item.id === 'ops')!.bucket.net, 700)
    assert.deepEqual(listSpendingJournal(all, { from: '2026-12-01', to: '2026-12-31' }).map(item => item.id), ['dec-ops', 'dec'])
})

test('настройки по умолчанию и нормализация не зависят от «Плана» и «Пульса»', () => {
    const defaults = createDefaultSpendingSettings()
    assert.equal(defaults.selectedAccountIds, undefined)
    assert.equal(defaults.viewMode, 'table')

    const normalized = normalizeSpendingSettings({
        selectedAccountIds: ['ops', 'missing', 'ops', 'old'],
        viewMode: 'daily',
    })
    assert.deepEqual(normalized.selectedAccountIds, ['ops', 'missing', 'old'])
    assert.equal(normalized.viewMode, 'daily')

    const empty = normalizeSpendingSettings({})
    assert.equal(empty.selectedAccountIds, undefined)
    assert.equal(empty.viewMode, 'table')
})

test('ручной ввод принимает банковский минус и разделители тысяч, отклоняет неоднозначные суммы', () => {
    assert.equal(parseSpendingAmount('−800'), -800)
    assert.equal(parseSpendingAmount('−1\u202f234,56'), -1234.56)
    assert.equal(parseSpendingAmount('+1 000'), 1000)
    assert.equal(parseSpendingAmount('-0.01'), -0.01)
    for (const raw of ['0', '1 2', '123,456', '1.2,3', '--1', '']) {
        assert.equal(parseSpendingAmount(raw), undefined)
    }
})

test('быстрый учёт не меняет банковский знак и сохраняет реквизиты части', () => {
    const operation = tx('a', '2026-12-02', 1000, { state: 'review' })
    const decision = chooseDecision(operation, 'expense', 'ops')
    assert.equal(operation.amount, 1000)
    assert.equal(decision.parts![0]!.accountId, 'ops')
    assert.equal(transactionHasSignMismatch({ ...operation, decision }), true)
    const old = { ...decision.parts![0]!, articleId: 'home', accrualDate: '2026-11-30' }
    const changed = chooseDecision({ ...operation, decision: resolved([old]) }, 'compensation', 'life')
    assert.deepEqual(changed.parts, [{ ...old, action: 'compensation' }])
    assert.deepEqual(chooseDecision(operation, 'transfer'), { state: 'transfer' })
    assert.equal(chooseDecision(operation, 'income', 'life').parts![0]!.accountId, undefined)
})

test('быстрый учёт защищает разделение и оба варианта остатка', () => {
    const a = part('a', 'expense', 50, '2026-12-01', 'life')
    const b = part('b', 'expense', 50, '2026-12-01', 'ops')
    const cases: SpendingDecision[] = [
        resolved([a, b]), resolved([a], 'exclude'), { state: 'partial', parts: [a], remainder: 'review' },
    ]
    for (const decision of cases) {
        const operation = tx('a', '2026-12-01', -100, decision)
        assert.equal(chooseDecision(operation, 'ignore'), decision)
    }
})

test('секции сохраняют день банка и создают день зачёта без банковских операций', () => {
    const refund = tx('r', '2026-12-05', 60, resolved([part('p', 'compensation', 60, '2026-12-01', 'life')]))
    const summary = calcSpendingSummary([refund], accounts)
    const days = groupDays([refund], summary, false, false)
    assert.deepEqual(days.map(d => [d.date, d.items.length, d.net]), [['2026-12-01', 0, -60], ['2026-12-05', 1, 0]])
    assert.equal(days[0]!.incoming[0]!.transactionId, 'r')
    assert.equal(days[1]!.outgoing[0]!.accrualDate, '2026-12-01')
    assert.equal(groupDays([refund], summary, true, false)[0]!.date, '2026-12-05')
})

test('фильтр строк оставляет полный итог дня, остаток и поступления отдельно', () => {
    const date = '2026-12-05'
    const waiting = tx('r', date, -200, { state: 'partial', parts: [part('1','expense',80,date,'life')], remainder: 'review' })
    const total = calcSpendingSummary([waiting, tx('x', date, -40, resolved([part('2','expense',40,date)])),
        tx('y', date, 20, resolved([part('3','income',20,date)]))], accounts)
    const day = groupDays([waiting], total, false, true)[0]!
    assert.deepEqual([day.count, day.net, day.debits, day.credits, day.income], [1, 120, 120, 0, 20])
    assert.deepEqual(groupDays([], total, true, true), [])
})

test('быстрая правка следующей ячейки сохраняет уже записанную статью', () => {
    const original = part('a', 'expense', 50, '2026-12-01', 'life')
    const base = resolved([original])
    const saved = resolved([{ ...original, articleId: 'home' }])
    const next = resolved([{ ...original, accountId: 'ops' }])
    assert.deepEqual(mergeInlineDecision(base, next, saved).parts, [{ ...original, articleId: 'home', accountId: 'ops' }])
    assert.equal(mergeInlineDecision(base, base, saved), saved)
})

test('статьи сохраняются в настройках, комментарий общий для частей операции', () => {
    const articles = [{ id: 'food', name: 'Еда', archived: true }]
    assert.deepEqual(normalizeSpendingSettings({ articles }).articles, articles)
    const date = '2026-12-05'
    const purchase = tx('a', date, -500, resolved([
        part('one', 'expense', 150, date, 'life', { articleId: 'food' }),
        part('two', 'expense', 350, date, 'life'),
    ]), { comment: 'Обед' })
    const summary = calcSpendingSummary([purchase], accounts)
    const items = summary.accounts[0]!.bucket.parts
    assert.deepEqual(items.map(item => item.transactionComment), ['Обед', 'Обед'])
    assert.equal(items[0]!.part.articleId, 'food')
    assert.equal(summary.totals.net, 500)
})

test('порядок и архив счетов сохраняют привязку и историю', () => {
    const [life, ops, old] = accounts
    const reordered = moveExpenseAccount([life!, old!, ops!], 'ops', -1)
    assert.deepEqual(reordered.map(a => a.id), ['ops', 'old', 'life'])
    assert.deepEqual(selectedExpenseAccountIds(reordered), ['ops', 'life'])
    assert.deepEqual(selectedExpenseAccountIds(reordered, ['life', 'old', 'ops']), ['ops', 'old', 'life'])
    assert.deepEqual(selectedExpenseAccountIds(reordered, []), [])
    assert.equal(moveExpenseAccount(reordered, 'ops', -1), reordered)
    const day = '2026-12-02'
    const rows = [tx('purchase', day, -100, resolved([part('1', 'expense', 100, day, 'old')]))]
    assert.equal(calcSpendingSummary(rows, reordered).totals.net, 0)
    const history = calcSpendingSummary(rows, reordered, { accountIds: ['old'] })
    assert.equal(history.accounts[0]?.bucket.net, 100)
    assert.equal(history.withoutAccount.net, 0)
    const restored = reordered.map(a => a.id === 'old' ? { ...a, name: 'Дом', archived: false } : a)
    assert.equal(calcSpendingSummary(rows, restored).accounts[1]?.name, 'Дом')
    assert.equal(calcSpendingSummary(rows, restored).totals.net, 100)
})

test('название счёта уникально с учётом архива, текущий счёт можно переименовать', () => {
    assert.ok(accountNameError(accounts, '  '))
    assert.ok(accountNameError(accounts, ' старый СЧЁТ '))
    assert.equal(accountNameError(accounts, ' ЖИЗНЬ ', 'life'), '')
})
