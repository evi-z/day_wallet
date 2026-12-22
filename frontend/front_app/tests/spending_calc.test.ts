import test from 'node:test'
import assert from 'node:assert/strict'

import { chooseDecision, groupDays, mergeInlineDecision } from '../src/domain/spending/table.ts'
import {
    calcSpendingSummary,
    parseSpendingAmount,
    hasSpendingSignMismatch,
    isTechnicalTransaction,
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
    SpendingPocket,
    SpendingTransactionData,
} from '../src/domain/spending/types.ts'

const pockets: SpendingPocket[] = [
    { id: 'life', name: 'Жизнь', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ops', name: 'Операционка', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'old', name: 'Старый карман', archived: true, createdAt: '2026-01-01T00:00:00Z' },
]

const part = (
    id: string,
    action: SpendingPart['action'],
    amount: number,
    accrualDate: string,
    pocketId?: string,
    extra: Partial<SpendingPart> = {},
): SpendingPart => ({ id, action, amount, accrualDate, ...(pocketId ? { pocketId } : {}), ...extra })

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

    assert.equal(isTechnicalTransaction(topUp), true)
    assert.equal(isTechnicalTransaction(fee), true)
    assert.equal(isTechnicalTransaction(interest), true)
    assert.equal(isTechnicalTransaction(purchase), false)

    const all = listSpendingJournal([topUp, purchase, fee, interest], {})
    assert.deepEqual(all.map(item => item.id), ['fee', 'interest', 'buy', 'topup'])
    const visible = listSpendingJournal([topUp, purchase, fee, interest], { hideTechnical: true })
    assert.deepEqual(visible.map(item => item.id), ['buy'])

    const summary = calcSpendingSummary([topUp, purchase], pockets, { pocketIds: ['life'] })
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

    const summary = calcSpendingSummary([transfer, secondSide], pockets, { pocketIds: ['life'] })
    assert.equal(summary.totals.expenses, 1000)
    assert.equal(summary.totals.net, 1000)
    assert.equal(summary.days[0]!.pockets['life']!.parts[0]!.signMismatch, true)
    assert.equal(summary.days[0]!.pockets['life']!.parts[0]!.bankAmount, 1000)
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

    const separateDays = calcSpendingSummary([purchase, refundReceived], pockets, { pocketIds: ['life'] })
    assert.deepEqual(separateDays.days.map(day => day.date), ['2026-12-12', '2026-12-10'])
    assert.equal(separateDays.days[0]!.pockets['life']!.net, -300)
    assert.equal(separateDays.days[1]!.pockets['life']!.expenses, 1000)
    assert.equal(separateDays.totals.net, 700)

    const sameDay = calcSpendingSummary([purchase, refundMoved], pockets, { pocketIds: ['life'] })
    assert.deepEqual(sameDay.days.map(day => day.date), ['2026-12-10'])
    assert.equal(sameDay.days[0]!.pockets['life']!.expenses, 1000)
    assert.equal(sameDay.days[0]!.pockets['life']!.compensations, 300)
    assert.equal(sameDay.days[0]!.pockets['life']!.net, 700)
})

test('деление между двумя карманами: родитель не считается, части идут в свои карманы', () => {
    const split = tx('split', '2026-12-15', -1500, resolved([
        part('p1', 'expense', 1000, '2026-12-15', 'life'),
        part('p2', 'expense', 500, '2026-12-15', 'ops'),
    ]), { title: 'Большая покупка' })

    const summary = calcSpendingSummary([split], pockets, { pocketIds: ['life', 'ops'] })
    assert.equal(summary.totals.expenses, 1500)
    assert.equal(summary.pockets.find(item => item.id === 'life')!.bucket.expenses, 1000)
    assert.equal(summary.pockets.find(item => item.id === 'ops')!.bucket.expenses, 500)
    assert.equal(summary.days[0]!.pockets['life']!.parts.length, 1)
    assert.equal(summary.days[0]!.pockets['ops']!.parts.length, 1)
    assert.equal(sumSpendingParts(split.decision.parts), 1500)
    assert.equal(transactionRemainder(split), 0)
})

test('неразобранное и расход без счёта показываются отдельно', () => {
    const debit = tx('unknown-debit', '2026-12-16', -400, { state: 'review' })
    const credit = tx('unknown-credit', '2026-12-16', 250, { state: 'review' })
    const withoutPocket = tx('no-pocket', '2026-12-16', -300, resolved([
        part('p1', 'expense', 300, '2026-12-16'),
    ]))
    const all = [debit, credit, withoutPocket]
    const summary = calcSpendingSummary(all, pockets, { pocketIds: ['life'] })

    assert.equal(summary.totals.expenses, 300)
    assert.equal(summary.withoutPocket.net, 300)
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

    const summary = calcSpendingSummary([partial, excluded], pockets, { pocketIds: ['life'] })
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

    const summary = calcSpendingSummary([salary, expense], pockets, { pocketIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.net, 800)
    assert.equal(summary.totals.income, 2000)
    assert.equal(summary.income, 2000)
    assert.equal(summary.days[0]!.income, 2000)
    assert.equal(summary.days[0]!.pockets['life']!.net, 800)
})

test('сводка и журнал фильтруют по датам, карманам и режиму просмотра', () => {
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

    const lifeInDecember = calcSpendingSummary(all, pockets, {
        from: '2026-12-01', to: '2026-12-31', pocketIds: ['life'],
    })
    assert.equal(lifeInDecember.totals.expenses, 0)
    assert.equal(lifeInDecember.totals.compensations, 0)
    assert.equal(lifeInDecember.pocketIds.join(','), 'life')

    const allInDecember = calcSpendingSummary(all, pockets, {
        from: '2026-12-01', to: '2026-12-31', pocketIds: ['life', 'ops'],
    })
    assert.equal(allInDecember.totals.expenses, 700)
    assert.equal(allInDecember.pockets.find(item => item.id === 'ops')!.bucket.net, 700)
    assert.deepEqual(listSpendingJournal(all, { from: '2026-12-01', to: '2026-12-31' }).map(item => item.id), ['dec-ops', 'dec'])
})

test('настройки по умолчанию и нормализация не зависят от «Плана» и «Пульса»', () => {
    const defaults = createDefaultSpendingSettings()
    assert.equal(defaults.pockets.length, 1)
    assert.equal(defaults.pockets[0]!.name, 'Жизнь')
    assert.deepEqual(defaults.selectedPocketIds, [defaults.pockets[0]!.id])
    assert.equal(defaults.viewMode, 'journal')

    const normalized = normalizeSpendingSettings({
        pockets,
        selectedPocketIds: ['ops', 'missing', 'ops', 'old'],
        viewMode: 'daily',
    })
    assert.deepEqual(normalized.selectedPocketIds, ['ops', 'old'])
    assert.equal(normalized.viewMode, 'daily')

    const empty = normalizeSpendingSettings({})
    assert.deepEqual(empty.pockets, [])
    assert.deepEqual(empty.selectedPocketIds, [])
    assert.equal(empty.viewMode, 'journal')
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
    assert.equal(decision.parts![0]!.pocketId, 'ops')
    assert.equal(transactionHasSignMismatch({ ...operation, decision }), true)
    const old = { ...decision.parts![0]!, articleId: 'home', accrualDate: '2026-11-30' }
    const changed = chooseDecision({ ...operation, decision: resolved([old]) }, 'compensation', 'life')
    assert.deepEqual(changed.parts, [{ ...old, action: 'compensation' }])
    assert.deepEqual(chooseDecision(operation, 'transfer'), { state: 'transfer' })
    assert.equal(chooseDecision(operation, 'income', 'life').parts![0]!.pocketId, undefined)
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
    const summary = calcSpendingSummary([refund], pockets)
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
        tx('y', date, 20, resolved([part('3','income',20,date)]))], pockets)
    const day = groupDays([waiting], total, false, true)[0]!
    assert.deepEqual([day.count, day.net, day.debits, day.credits, day.income], [1, 120, 120, 0, 20])
    assert.deepEqual(groupDays([], total, true, true), [])
})

test('быстрая правка следующей ячейки сохраняет уже записанную статью', () => {
    const original = part('a', 'expense', 50, '2026-12-01', 'life')
    const base = resolved([original])
    const saved = resolved([{ ...original, articleId: 'home' }])
    const next = resolved([{ ...original, pocketId: 'ops' }])
    assert.deepEqual(mergeInlineDecision(base, next, saved).parts, [{ ...original, articleId: 'home', pocketId: 'ops' }])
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
    const summary = calcSpendingSummary([purchase], pockets)
    const items = summary.pockets[0]!.bucket.parts
    assert.deepEqual(items.map(item => item.transactionComment), ['Обед', 'Обед'])
    assert.equal(items[0]!.part.articleId, 'food')
    assert.equal(summary.totals.net, 500)
})
