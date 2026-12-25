import test from 'node:test'
import assert from 'node:assert/strict'
import { accountNameError, moveExpenseAccount, selectedExpenseAccountIds } from '../src/domain/accounts.ts'

import { chooseTransaction, complex, groupDays, mergeInlineTransaction } from '../src/domain/spending/table.ts'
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
import { createDefaultSpendingSettings, defaultSpendingRules, normalizeSpendingSettings } from '../src/domain/spending/defaults.ts'
import {
    hasIncompleteSpendingSides,
    isInternalTransfer,
    normalizeSpendingTransaction,
    resolveSpendingLabels,
    suggestSpendingEffect,
} from '../src/domain/spending/normalize.ts'
import { spendingDecisionStateLabel } from '../src/domain/spending/labels.ts'
import { sideLabel, sidesSummary, movement } from '../src/domain/spending/presentation.ts'
import type {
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
    effect: SpendingPart['effect'],
    amount: number,
    accrualDate: string,
    accountId?: string,
    extra: Partial<SpendingPart> = {},
): SpendingPart => ({ id, effect, amount, accrualDate, ...(accountId ? { accountId } : {}), ...extra })

const tx = (
    id: string,
    date: string,
    amount: number,
    extra: Partial<SpendingTransactionData> = {},
): SpendingTransactionData => ({
    id,
    date,
    title: `Операция ${id}`,
    amount,
    currency: 'RUB',
    schemaVersion: 2,
    nature: amount < 0 ? 'purchase' : 'refund',
    reviewState: 'review',
    ...extra,
})

const resolved = (
    source: SpendingTransactionData,
    parts: SpendingPart[],
    remainder?: 'exclude' | 'review',
): SpendingTransactionData => ({
    ...source,
    reviewState: remainder === 'review' ? 'partial' : 'resolved',
    effect: undefined,
    parts,
    ...(remainder ? { remainder } : {}),
})

test('старые документы v1 читаются без изменения расчёта', () => {
    const legacyPurchase: SpendingTransactionData = {
        id: 'old-buy', date: '2026-12-10', title: 'Пятёрочка', amount: -800, currency: 'RUB', kind: 'purchase',
        decision: { state: 'resolved', parts: [{ id: 'p1', action: 'expense', amount: 800, accrualDate: '2026-12-10', accountId: 'life' }] },
    }
    const legacyTransfer: SpendingTransactionData = {
        id: 'old-topup', date: '2026-12-10', title: 'ПейСейв → Карта Пэй', amount: 5000, currency: 'RUB', kind: 'card_top_up',
        decision: { state: 'transfer', parts: [{ id: 'ignored', action: 'expense', amount: 5000, accrualDate: '2026-12-10', accountId: 'life' }] },
    }
    const legacyReview: SpendingTransactionData = {
        id: 'old-review', date: '2026-12-11', title: 'Непонятно', amount: -100, currency: 'RUB', kind: 'purchase',
        decision: { state: 'review' },
    }
    const normalized = normalizeSpendingTransaction(legacyTransfer)
    assert.equal(normalized.reviewState, 'resolved')
    assert.equal(normalized.effect, 'none')
    assert.equal(normalized.parts.length, 0)
    assert.equal(normalizeSpendingTransaction(legacyPurchase).nature, 'purchase')
    assert.equal(suggestSpendingEffect(normalizeSpendingTransaction(legacyReview)), 'expense')

    const summary = calcSpendingSummary([legacyPurchase, legacyTransfer, legacyReview], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.unreviewedDebits, 100)
    assert.equal(summary.unreviewedCount, 1)
})

test('ручная покупка v2 сохраняется без банка и счёта, эффект выбирается отдельно', () => {
    const purchase = tx('manual', '2026-12-10', -800, { title: 'Пятёрочка', nature: 'purchase' })
    assert.equal(purchase.sides, undefined)
    assert.equal(purchase.bankId, undefined)
    assert.equal(purchase.bankName, undefined)
    assert.equal(spendingDecisionStateLabel(purchase), 'К разбору')
    const pending = calcSpendingSummary([purchase], accounts, { accountIds: ['life'] })
    assert.equal(pending.totals.expenses, 0)
    assert.equal(pending.totals.unreviewedDebits, 800)

    const done = resolved(purchase, [part('p1', 'expense', 800, '2026-12-10', 'life')])
    const summary = calcSpendingSummary([done], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.net, 800)
    assert.equal(summary.unreviewedCount, 0)
})

test('внутренний перевод предлагает без влияния, правило даёт метку и не меняет итог', () => {
    const transfer = tx('topup', '2026-12-10', 1000, {
        title: 'ПейСейв → Карта Пэй',
        nature: 'transfer',
        sides: { from: { role: 'own', name: 'ПейСейв' }, to: { role: 'own', name: 'Карта Пэй' } },
    })
    assert.equal(isInternalTransfer(transfer), true)
    assert.equal(suggestSpendingEffect(transfer), 'none')
    const labels = resolveSpendingLabels(transfer, defaultSpendingRules())
    assert.deepEqual(labels.map(label => label.name), ['Автопополнение'])
    const none = { ...transfer, reviewState: 'resolved' as const, effect: 'none' as const }
    assert.equal(calcSpendingSummary([{ ...none, labels }], accounts).totals.net, 0)
    const overridden = resolved(transfer, [part('p1', 'expense', 1000, '2026-12-10', 'life')])
    assert.equal(calcSpendingSummary([overridden], accounts).totals.expenses, 1000)
})

test('направление перевода задают стороны; входящие не считаются доходом автоматически', () => {
    const outgoing = tx('out', '2026-12-10', -850, {
        title: 'Иван', nature: 'transfer',
        sides: { from: { role: 'own', name: 'Карта' }, to: { role: 'external', name: 'Иван' } },
    })
    const incoming = tx('in', '2026-12-10', 850, {
        title: 'Иван', nature: 'transfer',
        sides: { from: { role: 'external', name: 'Иван' }, to: { role: 'own', name: 'Карта' } },
    })
    assert.equal(outgoing.nature, incoming.nature)
    assert.notDeepEqual(outgoing.sides, incoming.sides)
    assert.equal(sidesSummary(outgoing), 'Карта → Иван')
    assert.equal(sidesSummary(incoming), 'Иван → Карта')
    assert.equal(suggestSpendingEffect(incoming), undefined)
    const summary = calcSpendingSummary([resolved(incoming, [part('p1', 'income', 850, '2026-12-10')])], accounts)
    assert.equal(summary.totals.income, 850)
    assert.equal(summary.totals.expenses, 0)
})

test('положительный перевод как расход: обе величины сохраняются, знак отличается', () => {
    const transfer = resolved(tx('transfer-in', '2026-12-12', 1000, { kind: undefined, nature: 'transfer' }), [
        part('p1', 'expense', 1000, '2026-12-12', 'life'),
    ])
    assert.equal(hasSpendingSignMismatch(transfer, transfer.parts![0]!), true)
    assert.equal(transactionHasSignMismatch(transfer), true)
    assert.equal(transfer.amount, 1000)
    const summary = calcSpendingSummary([transfer], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 1000)
    assert.equal(summary.days[0]!.accounts['life']!.parts[0]!.signMismatch, true)
})

test('возврат уменьшает расходы, зарплата и проценты учитываются как доход', () => {
    const purchase = resolved(tx('buy', '2026-12-10', -1000), [part('p1', 'expense', 1000, '2026-12-10', 'life')])
    const refundReceived = resolved(tx('refund', '2026-12-12', 300, { nature: 'refund' }), [
        part('p2', 'compensation', 300, '2026-12-12', 'life'),
    ])
    const refundMoved = resolved(tx('refund-moved', '2026-12-12', 300, { nature: 'refund' }), [
        part('p3', 'compensation', 300, '2026-12-10', 'life'),
    ])
    const salary = resolved(tx('salary', '2026-12-18', 2000, { nature: 'other', title: 'Зарплата' }), [
        part('p4', 'income', 2000, '2026-12-18'),
    ])
    const interest = tx('interest', '2026-12-18', 20, { nature: 'interest' })
    assert.equal(suggestSpendingEffect(refundReceived), 'compensation')
    assert.equal(suggestSpendingEffect(interest), 'income')
    const interestDone = resolved(interest, [part('p5', 'income', 20, '2026-12-18')])

    const separateDays = calcSpendingSummary([purchase, refundReceived, salary, interestDone], accounts, { accountIds: ['life'] })
    assert.equal(separateDays.totals.expenses, 1000)
    assert.equal(separateDays.totals.compensations, 300)
    assert.equal(separateDays.totals.net, 700)
    assert.equal(separateDays.totals.income, 2020)
    const sameDay = calcSpendingSummary([purchase, refundMoved], accounts, { accountIds: ['life'] })
    assert.equal(sameDay.days.length, 1)
    assert.equal(sameDay.days[0]!.accounts['life']!.net, 700)
})

test('платёж за компанию делится на расход и будущую компенсацию без изменения банковской суммы', () => {
    const payment = tx('company', '2026-12-10', -1000, { title: 'Платёж за компанию' })
    const split = resolved(payment, [
        part('p1', 'expense', 600, '2026-12-10', 'life'),
        part('p2', 'compensation', 400, '2026-12-20', 'life'),
    ])
    assert.equal(split.amount, -1000)
    assert.equal(sumSpendingParts(split.parts), 1000)
    assert.equal(transactionRemainder(split), 0)
    const now = calcSpendingSummary([split], accounts, { from: '2026-12-10', to: '2026-12-19' })
    assert.equal(now.totals.expenses, 600)
    const later = calcSpendingSummary([split], accounts, { from: '2026-12-20', to: '2026-12-31' })
    assert.equal(later.totals.compensations, 400)
    assert.equal(later.totals.net, -400)
})

test('неизвестная сторона не получает выдуманных имени, счёта и банка', () => {
    const unknown = tx('unknown', '2026-12-10', -100, {
        nature: 'transfer',
        sides: { from: { role: 'unknown' }, to: { role: 'own', name: 'Карта' } },
    })
    const normalized = normalizeSpendingTransaction(unknown)
    assert.deepEqual(normalized.sides.from, { role: 'unknown' })
    assert.equal(sideLabel(normalized.sides.from), '')
    assert.equal(sidesSummary(normalized), '? → Карта')
    assert.equal(hasIncompleteSpendingSides(normalized), true)
    assert.equal(movement(normalized).tone, 'external')
})

test('состояние разбора отделено от эффекта; частичный зачёт и явное исключение остатка', () => {
    const partial = resolved(tx('partial', '2026-12-17', -1000), [
        part('p1', 'expense', 400, '2026-12-17', 'life'),
    ], 'review')
    const excluded = resolved(tx('excluded', '2026-12-17', -1000), [
        part('p2', 'expense', 400, '2026-12-17', 'life'),
    ], 'exclude')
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

test('сводка и журнал фильтруют по датам, счетам, природе, эффекту и метке', () => {
    const november = resolved(tx('nov', '2026-11-30', -100), [part('p1', 'expense', 100, '2026-11-30', 'life')])
    const decemberMoved = resolved(tx('dec', '2026-12-02', 500, { nature: 'refund' }), [
        part('p2', 'compensation', 500, '2026-11-30', 'life'),
    ])
    const december = resolved(tx('dec-ops', '2026-12-03', -700, { nature: 'fee' }), [
        part('p3', 'expense', 700, '2026-12-03', 'ops'),
    ])
    const transfer = resolved(tx('topup', '2026-12-04', 500, {
        title: 'ПейСейв → Карта Пэй', nature: 'transfer',
        sides: { from: { role: 'own', name: 'ПейСейв' }, to: { role: 'own', name: 'Карта Пэй' } },
    }), [])
    transfer.effect = 'none'
    const label = resolveSpendingLabels(transfer, defaultSpendingRules())
    const all = [november, decemberMoved, december, { ...transfer, labels: label }]

    const lifeInDecember = calcSpendingSummary(all, accounts, {
        from: '2026-12-01', to: '2026-12-31', accountIds: ['life'],
    })
    assert.equal(lifeInDecember.totals.expenses, 0)
    assert.equal(lifeInDecember.totals.compensations, 0)
    const allInDecember = calcSpendingSummary(all, accounts, {
        from: '2026-12-01', to: '2026-12-31', accountIds: ['life', 'ops'],
    })
    assert.equal(allInDecember.totals.expenses, 700)
    assert.deepEqual(listSpendingJournal(all, { from: '2026-12-01', to: '2026-12-31' }).map(item => item.id), ['topup', 'dec-ops', 'dec'])
    const filter = {
        natures: ['fee' as const], effects: ['none' as const], labels: ['Автопополнение'], keepReview: true,
    }
    assert.equal(hiddenInJournal(december, filter, defaultSpendingRules()), true)
    assert.equal(hiddenInJournal(transfer, filter, defaultSpendingRules()), true)
    assert.equal(hiddenInJournal(november, filter, defaultSpendingRules()), false)
    assert.deepEqual(listSpendingJournal(all, { filter, rules: defaultSpendingRules() }).map(item => item.id), ['dec', 'nov'])
    assert.equal(calcSpendingSummary(all, accounts).totals.net, calcSpendingSummary(all, accounts).totals.net)
})

test('быстрый учёт v2 сохраняет банковскую сумму и реквизиты части', () => {
    const operation = tx('a', '2026-12-02', 1000, { nature: 'transfer' })
    const updated = chooseTransaction(operation, 'expense', 'ops')
    assert.equal(updated.amount, 1000)
    assert.equal(updated.reviewState, 'resolved')
    assert.equal(updated.parts?.[0]?.effect, 'expense')
    assert.equal(updated.parts?.[0]?.accountId, 'ops')
    assert.equal(transactionHasSignMismatch(updated), true)
    const old = { ...updated.parts![0]!, articleId: 'home', accrualDate: '2026-11-30' }
    const changed = chooseTransaction({ ...operation, reviewState: 'resolved', parts: [old] }, 'compensation', 'life')
    assert.equal(changed.parts?.[0]?.effect, 'compensation')
    assert.equal(changed.parts?.[0]?.articleId, 'home')
    assert.equal(changed.parts?.[0]?.accountId, 'ops')
    const review = chooseTransaction(updated, 'review')
    assert.deepEqual([review.reviewState, review.parts, review.effect], ['review', [], undefined])
    const none = chooseTransaction(updated, 'none')
    assert.deepEqual([none.reviewState, none.parts, none.effect], ['resolved', [], 'none'])
    const income = chooseTransaction(operation, 'income', 'life')
    assert.equal(income.parts?.[0]?.accountId, undefined)
})

test('быстрый учёт защищает разделение и остаток', () => {
    const a = part('a', 'expense', 50, '2026-12-01', 'life')
    const b = part('b', 'expense', 50, '2026-12-01', 'ops')
    const cases: SpendingTransactionData[] = [
        resolved(tx('a', '2026-12-01', -100), [a, b]),
        resolved(tx('a', '2026-12-01', -100), [a], 'exclude'),
        resolved(tx('a', '2026-12-01', -100), [a], 'review'),
    ]
    for (const operation of cases) {
        assert.equal(complex(operation), true)
        const next = chooseTransaction(operation, 'none')
        assert.equal(next.reviewState === 'partial' || next.parts!.length >= 1, true)
    }
})

test('секции сохраняют день банка и создают день зачёта без банковских операций', () => {
    const refund = resolved(tx('r', '2026-12-05', 60, { nature: 'refund' }), [
        part('p', 'compensation', 60, '2026-12-01', 'life'),
    ])
    const summary = calcSpendingSummary([refund], accounts)
    const days = groupDays([refund], summary, false, false)
    assert.deepEqual(days.map(d => [d.date, d.items.length, d.net]), [['2026-12-01', 0, -60], ['2026-12-05', 1, 0]])
    assert.equal(days[0]!.incoming[0]!.transactionId, 'r')
    assert.equal(days[1]!.outgoing[0]!.accrualDate, '2026-12-01')
    assert.equal(groupDays([refund], summary, true, false)[0]!.date, '2026-12-05')
})

test('фильтр строк оставляет полный итог дня, остаток и поступления отдельно', () => {
    const date = '2026-12-05'
    const waiting = resolved(tx('r', date, -200), [part('1', 'expense', 80, date, 'life')], 'review')
    const total = calcSpendingSummary([
        waiting,
        resolved(tx('x', date, -40), [part('2', 'expense', 40, date)]),
        resolved(tx('y', date, 20, { nature: 'other' }), [part('3', 'income', 20, date)]),
    ], accounts)
    const day = groupDays([waiting], total, false, true)[0]!
    assert.deepEqual([day.count, day.net, day.debits, day.credits, day.income], [1, 120, 120, 0, 20])
    assert.deepEqual(groupDays([], total, true, true), [])
})

test('быстрая правка следующей ячейки сохраняет уже записанную статью', () => {
    const original = part('a', 'expense', 50, '2026-12-01', 'life')
    const base = resolved(tx('a', '2026-12-01', -50), [original])
    const saved = resolved(tx('a', '2026-12-01', -50), [{ ...original, articleId: 'home' }])
    const next = resolved(tx('a', '2026-12-01', -50), [{ ...original, accountId: 'ops' }])
    const merged = mergeInlineTransaction(base, next, saved)
    assert.deepEqual(merged.parts, [{ ...original, articleId: 'home', accountId: 'ops' }])
    assert.equal(mergeInlineTransaction(base, base, saved).parts?.[0]?.articleId, 'home')
})

test('настройки v2 по умолчанию, правила и необязательные финансовые счета', () => {
    const defaults = createDefaultSpendingSettings()
    assert.equal(defaults.selectedAccountIds, undefined)
    assert.equal(defaults.viewMode, 'table')
    assert.deepEqual(defaults.financialAccounts, [])
    assert.deepEqual(defaults.rules?.map(rule => rule.label), ['Автопополнение'])
    assert.equal(defaults.rules?.[0]?.match.fromName, 'ПейСейв')

    const normalized = normalizeSpendingSettings({
        selectedAccountIds: ['ops', 'missing', 'ops', 'old'],
        viewMode: 'daily',
        financialAccounts: [{ id: 'card', name: 'Карта Пэй', kind: 'card', links: { budgetAccountId: 'life' } }],
        rules: [],
    })
    assert.deepEqual(normalized.selectedAccountIds, ['ops', 'missing', 'old'])
    assert.equal(normalized.viewMode, 'daily')
    assert.equal(normalized.financialAccounts?.[0]?.links?.budgetAccountId, 'life')
    assert.deepEqual(normalized.rules, [])
    const empty = normalizeSpendingSettings({})
    assert.equal(empty.selectedAccountIds, undefined)
    assert.equal(empty.viewMode, 'table')
    assert.equal(empty.rules?.length, 1)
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

test('статьи сохраняются в настройках, комментарий общий для частей операции', () => {
    const articles = [{ id: 'food', name: 'Еда', archived: true }]
    assert.deepEqual(normalizeSpendingSettings({ articles }).articles, articles)
    const date = '2026-12-05'
    const purchase = resolved(tx('a', date, -500, { comment: 'Обед' }), [
        part('one', 'expense', 150, date, 'life', { articleId: 'food' }),
        part('two', 'expense', 350, date, 'life'),
    ])
    const summary = calcSpendingSummary([purchase], accounts)
    const items = summary.accounts[0]!.bucket.parts
    assert.deepEqual(items.map(item => item.transactionComment), ['Обед', 'Обед'])
    assert.equal(items[0]!.part.articleId, 'food')
    assert.equal(summary.totals.net, 500)
})

test('старые решения transfer/ignore переносятся в эффект без влияния и не считаются дважды', () => {
    const legacy: SpendingTransactionData[] = [
        {
            id: 't', date: '2026-12-01', title: 'Перевод', amount: 500, currency: 'RUB', kind: 'between_own',
            decision: { state: 'transfer', parts: [{ id: 'x', action: 'expense', amount: 500, accrualDate: '2026-12-01', accountId: 'life' }] },
        },
        {
            id: 'i', date: '2026-12-01', title: 'Не учитывать', amount: -500, currency: 'RUB', kind: 'purchase',
            decision: { state: 'ignore' },
        },
    ]
    const summary = calcSpendingSummary(legacy, accounts)
    assert.equal(summary.totals.expenses, 0)
    assert.equal(summary.totals.unreviewedCount, 0)
    assert.equal(spendingDecisionStateLabel(legacy[0]!), 'Без влияния')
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
    const rows = [resolved(tx('purchase', day, -100), [part('1', 'expense', 100, day, 'old')])]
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
