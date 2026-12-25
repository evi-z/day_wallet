import test from 'node:test'
import assert from 'node:assert/strict'
import {
    calcSpendingSummary,
    compareSpendingMigration,
    createDefaultSpendingSettings,
    defaultSpendingRules,
    hiddenInJournal,
    hasIncompleteSpendingSides,
    isInternalTransfer,
    listSpendingJournal,
    migrateSpendingTransaction,
    normalizeSpendingSettings,
    normalizeSpendingTransaction,
    resolveSpendingLabels,
    spendingDecisionStateLabel,
    suggestSpendingEffect,
    type ExpenseAccount,
    type SpendingPart,
    type SpendingTransactionData,
} from '../src/spending/index.ts'

const accounts: ExpenseAccount[] = [
    { id: 'life', name: 'Жизнь', color: '#147d69', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ops', name: 'Операционка', color: '#3970c3', createdAt: '2026-01-01T00:00:00Z' },
]

const core = (overrides: Partial<SpendingTransactionData>): SpendingTransactionData => ({
    id: 'tx',
    date: '2026-12-10',
    title: 'Операция',
    amount: -100,
    currency: 'RUB',
    schemaVersion: 2,
    reviewState: 'review',
    nature: 'purchase',
    ...overrides,
})

const resolved = (tx: SpendingTransactionData, effect: NonNullable<SpendingTransactionData['effect']>): SpendingTransactionData => ({
    ...tx,
    reviewState: 'resolved',
    effect: effect === 'none' ? 'none' : undefined,
    parts: effect === 'none' ? [] : [{
        id: 'part-1',
        effect,
        amount: Math.abs(tx.amount),
        accrualDate: tx.date,
        ...(effect === 'income' ? {} : { accountId: 'life' }),
    }],
})

test('v2: ручная покупка сохраняется без банка и финансового счёта', () => {
    const purchase = core({
        id: 'manual-purchase',
        title: 'Пятёрочка',
        amount: -800,
        nature: 'purchase',
        reviewState: 'review',
    })
    assert.equal(purchase.sides, undefined)
    assert.equal(purchase.bankId, undefined)
    assert.equal(purchase.bankName, undefined)

    const normalized = normalizeSpendingTransaction(purchase)
    assert.equal(normalized.nature, 'purchase')
    assert.equal(normalized.reviewState, 'review')
    assert.equal(suggestSpendingEffect(normalized), 'expense')

    const pending = calcSpendingSummary([purchase], accounts, { accountIds: ['life'] })
    assert.equal(pending.totals.expenses, 0)
    assert.equal(pending.totals.unreviewedDebits, 800)
    assert.equal(pending.unreviewedCount, 1)

    const done = resolved(purchase, 'expense')
    const summary = calcSpendingSummary([done], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 800)
    assert.equal(summary.totals.net, 800)
    assert.equal(summary.unreviewedCount, 0)
    assert.equal(done.amount, -800)
})

test('v2: внутренний перевод предлагает без влияния, метка по правилу не меняет расчёт', () => {
    const transfer = core({
        id: 'topup',
        title: 'ПейСейв → Карта Пэй',
        amount: 1000,
        nature: 'transfer',
        sides: {
            from: { role: 'own', name: 'ПейСейв' },
            to: { role: 'own', name: 'Карта Пэй' },
        },
    })
    assert.equal(isInternalTransfer(transfer), true)
    assert.equal(suggestSpendingEffect(transfer), 'none')

    const labels = resolveSpendingLabels(transfer, defaultSpendingRules())
    assert.deepEqual(labels.map(label => label.name), ['Автопополнение'])
    const expected = calcSpendingSummary([resolved(transfer, 'none')], accounts)
    const withLabels = calcSpendingSummary([{ ...resolved(transfer, 'none'), labels }], accounts)
    assert.deepEqual(withLabels.totals, expected.totals)
    assert.equal(expected.totals.expenses, 0)
    assert.equal(expected.totals.net, 0)

    const overridden = calcSpendingSummary([resolved(transfer, 'expense')], accounts, { accountIds: ['life'] })
    assert.equal(overridden.totals.expenses, 1000)
    assert.equal(overridden.totals.net, 1000)
})

test('v2: направление перевода задают стороны, а не отдельный тип', () => {
    const outgoing = core({
        id: 'out',
        title: 'Иван',
        amount: -850,
        nature: 'transfer',
        sides: { from: { role: 'own', name: 'Карта' }, to: { role: 'external', name: 'Иван' } },
    })
    const incoming = core({
        id: 'in',
        title: 'Иван',
        amount: 850,
        nature: 'transfer',
        sides: { from: { role: 'external', name: 'Иван' }, to: { role: 'own', name: 'Карта' } },
    })
    assert.equal(outgoing.nature, incoming.nature)
    assert.notDeepEqual(outgoing.sides, incoming.sides)
    assert.equal(suggestSpendingEffect(incoming), undefined, 'входящие деньги не считаются доходом автоматически')
    const incomingIncome = calcSpendingSummary([resolved(incoming, 'income')], accounts)
    assert.equal(incomingIncome.totals.income, 850)
    assert.equal(incomingIncome.totals.expenses, 0)
})

test('v2: возврат уменьшает расходы, зарплата и проценты учитываются как доход', () => {
    const purchase = resolved(core({ id: 'buy', title: 'Книги', amount: -1000 }), 'expense')
    const refund = resolved(core({ id: 'refund', title: 'Возврат', amount: 300, nature: 'refund' }), 'compensation')
    const salary = resolved(core({ id: 'salary', title: 'Зарплата', amount: 5000, nature: 'other' }), 'income')
    const interest = core({ id: 'interest', title: 'Проценты', amount: 12, nature: 'interest' })
    assert.equal(suggestSpendingEffect(refund), 'compensation')
    assert.equal(suggestSpendingEffect(interest), 'income')
    const interestDone = resolved(interest, 'income')

    const summary = calcSpendingSummary([purchase, refund, salary, interestDone], accounts, { accountIds: ['life'] })
    assert.equal(summary.totals.expenses, 1000)
    assert.equal(summary.totals.compensations, 300)
    assert.equal(summary.totals.net, 700)
    assert.equal(summary.totals.income, 5012)
})

test('v2: платёж за компанию делится на расход и будущую компенсацию без изменения банковской суммы', () => {
    const payment = core({ id: 'company', title: 'Платёж за компанию', amount: -1000 })
    const parts: SpendingPart[] = [
        { id: 'p1', effect: 'expense', amount: 600, accrualDate: '2026-12-10', accountId: 'life' },
        { id: 'p2', effect: 'compensation', amount: 400, accrualDate: '2026-12-20', accountId: 'life' },
    ]
    const split: SpendingTransactionData = { ...payment, reviewState: 'resolved', parts }
    assert.equal(split.amount, -1000)
    const today = calcSpendingSummary([split], accounts, { from: '2026-12-10', to: '2026-12-19' })
    assert.equal(today.totals.expenses, 600)
    assert.equal(today.totals.compensations, 0)
    const later = calcSpendingSummary([split], accounts, { from: '2026-12-20', to: '2026-12-31' })
    assert.equal(later.totals.compensations, 400)
    assert.equal(later.totals.net, -400)
    assert.equal(split.amount, -1000)
})

test('v2: неизвестная сторона остаётся без выдуманных имени, счёта и банка', () => {
    const tx = core({
        id: 'unknown',
        title: 'Без описания',
        nature: 'transfer',
        sides: { from: { role: 'unknown' }, to: { role: 'own', name: 'Карта' } },
    })
    const normalized = normalizeSpendingTransaction(tx)
    assert.deepEqual(normalized.sides.from, { role: 'unknown' })
    assert.equal(normalized.sides.from?.name, undefined)
    assert.equal(normalized.sides.from?.bankId, undefined)
    assert.equal(normalized.sides.from?.financialAccountId, undefined)
    assert.equal(hasIncompleteSpendingSides(normalized), true)
})

test('v2: состояние разбора отделено от бюджетного эффекта', () => {
    const review = core({ id: 'r', reviewState: 'review', effect: undefined })
    assert.equal(spendingDecisionStateLabel(review), 'К разбору')
    const none = core({ id: 'n', reviewState: 'resolved', effect: 'none', parts: [] })
    assert.equal(spendingDecisionStateLabel(none), 'Без влияния')
    const partial = core({
        id: 'p',
        reviewState: 'partial',
        parts: [{ id: '1', effect: 'expense', amount: 40, accrualDate: '2026-12-10', accountId: 'life' }],
        remainder: 'review',
    })
    assert.equal(spendingDecisionStateLabel(partial), 'Частично разобрано')
    const summary = calcSpendingSummary([partial], accounts)
    assert.equal(summary.totals.expenses, 40)
    assert.equal(summary.totals.unreviewedDebits, 60)
})

test('v2: фильтры по природе, эффекту и метке не меняют сводку', () => {
    const transfer = resolved(core({
        id: 'topup',
        amount: 500,
        nature: 'transfer',
        sides: { from: { role: 'own', name: 'ПейСейв' }, to: { role: 'own', name: 'Карта Пэй' } },
    }), 'none')
    const purchase = resolved(core({ id: 'buy', amount: -300, nature: 'purchase' }), 'expense')
    const label = resolveSpendingLabels(transfer, defaultSpendingRules())
    const rows = [{ ...transfer, labels: label }, purchase]
    const summaryAll = calcSpendingSummary(rows, accounts)
    const filter = { natures: ['purchase' as const], effects: ['none' as const], labels: ['Автопополнение'], keepReview: true }
    const filtered = listSpendingJournal(rows, { filter, rules: defaultSpendingRules() })
    assert.deepEqual(filtered, [])
    assert.equal(hiddenInJournal(rows[1]!, filter, defaultSpendingRules()), true)
    assert.equal(hiddenInJournal(rows[0]!, filter, defaultSpendingRules()), true)
    assert.equal(hiddenInJournal(rows[1]!, { natures: [], effects: [], keepReview: true }), false)
    assert.equal(hiddenInJournal(rows[0]!, { natures: ['transfer'], effects: [], keepReview: true }), true)
    const labelOnly = listSpendingJournal(rows, { filter: { natures: [], effects: [], labels: ['Автопополнение'], keepReview: true }, rules: defaultSpendingRules() })
    assert.deepEqual(labelOnly.map(tx => tx.id), ['buy'])
    assert.deepEqual(calcSpendingSummary(rows, accounts).totals, summaryAll.totals)
})

test('v2: необязательные финансовые счета и явные связи сохраняются в настройках', () => {
    const defaults = createDefaultSpendingSettings()
    assert.deepEqual(defaults.financialAccounts, [])
    assert.equal(defaults.rules?.length, 1)
    const normalized = normalizeSpendingSettings({
        financialAccounts: [{ id: 'card-pay', name: 'Карта Пэй', kind: 'card', links: { budgetAccountId: 'life' } }],
        rules: [],
    })
    assert.equal(normalized.financialAccounts?.[0]?.links?.budgetAccountId, 'life')
    assert.deepEqual(normalized.rules, [])
    assert.deepEqual(normalizeSpendingSettings({}).rules?.map(rule => rule.id), ['rule-auto-top-up'])
})

test('миграция v1 → v2: переносит поля, стороны, природу, эффект и исходный снимок', () => {
    const cardTopUp = migrateSpendingTransaction({
        id: 'topup', date: '2026-12-10', title: 'ПейСейв → Карта Пэй', amount: 1000, currency: 'RUB',
        kind: 'card_top_up', route: 'ПейСейв → Карта Пэй', source: 'google-sheets',
        decision: { state: 'transfer' },
    })
    assert.equal(cardTopUp.issues.some(issue => issue.ambiguous), false)
    assert.equal(cardTopUp.transaction.schemaVersion, 2)
    assert.equal(cardTopUp.transaction.nature, 'transfer')
    assert.equal(cardTopUp.transaction.reviewState, 'resolved')
    assert.equal(cardTopUp.transaction.effect, 'none')
    assert.deepEqual(cardTopUp.transaction.sides, {
        from: { role: 'own', name: 'ПейСейв' },
        to: { role: 'own', name: 'Карта Пэй' },
    })
    assert.ok(cardTopUp.transaction.labels?.some(label => label.name === 'Автопополнение'))
    assert.equal(cardTopUp.transaction.legacy?.kind, 'card_top_up')
    assert.equal(cardTopUp.transaction.legacy?.route, 'ПейСейв → Карта Пэй')
    assert.deepEqual(cardTopUp.transaction.legacy?.decision, { state: 'transfer' })

    const external = migrateSpendingTransaction({
        id: 'ext', date: '2026-12-11', title: 'Т-Банк · Иван → Карта Пэй', amount: 150, currency: 'RUB',
        kind: 'external_transfer', route: 'Карта Пэй', bankId: 'tbank',
        decision: { state: 'resolved', parts: [{ id: '1', action: 'compensation', amount: 150, accrualDate: '2026-12-11', accountId: 'life' }] },
    })
    assert.equal(external.issues.some(issue => issue.ambiguous), false)
    assert.equal(external.transaction.nature, 'transfer')
    assert.equal(external.transaction.sides?.from?.role, 'external')
    assert.equal(external.transaction.sides?.from?.bankId, 'tbank')
    assert.equal(external.transaction.sides?.to?.role, 'own')
    assert.equal(external.transaction.parts?.[0]?.effect, 'compensation')

    const review = migrateSpendingTransaction({
        id: 'rev', date: '2026-12-12', title: 'Неизвестно', amount: -50, currency: 'RUB',
        kind: 'purchase', decision: { state: 'review' },
    })
    assert.equal(review.transaction.reviewState, 'review')
    assert.equal(review.issues.some(issue => issue.ambiguous), true)

    const unknown = migrateSpendingTransaction({
        id: 'unknown', date: '2026-12-12', title: 'Неизвестно', amount: -50, currency: 'RUB',
        kind: 'purchase', decision: { state: 'mystery' as never },
    })
    assert.equal(unknown.transaction.reviewState, 'review')
    assert.equal(unknown.issues.some(issue => issue.code === 'unknown_decision_state' && issue.ambiguous), true)
})

test('миграция v1 → v2: сравнение старого и нового расчёта, включая Пульс', () => {
    const transactions: SpendingTransactionData[] = [
        {
            id: 'a', date: '2026-11-01', title: 'Покупка', amount: -1000, currency: 'RUB', kind: 'purchase',
            decision: { state: 'resolved', parts: [{ id: '1', action: 'expense', amount: 1000, accrualDate: '2026-11-01', accountId: 'life' }] },
        },
        {
            id: 'b', date: '2026-11-02', title: 'Возврат', amount: 300, currency: 'RUB', kind: 'refund',
            decision: { state: 'resolved', parts: [{ id: '2', action: 'compensation', amount: 300, accrualDate: '2026-11-02', accountId: 'life' }] },
        },
        {
            id: 'c', date: '2026-11-03', title: 'ПейСейв → Карта Пэй', amount: 500, currency: 'RUB', kind: 'card_top_up',
            route: 'ПейСейв → Карта Пэй', decision: { state: 'transfer' },
        },
        {
            id: 'd', date: '2026-11-04', title: 'К разбору', amount: -70, currency: 'RUB', kind: 'purchase',
            decision: { state: 'review' },
        },
        {
            id: 'e', date: '2026-11-05', title: 'Проценты', amount: 10, currency: 'RUB', kind: 'interest',
            decision: { state: 'resolved', parts: [{ id: '3', action: 'income', amount: 10, accrualDate: '2026-11-05' }] },
        },
    ]
    const results = transactions.map(migrateSpendingTransaction)
    const migrated = results.map(result => result.transaction)
    const facts = [{ accountId: 'life', date: '2026-11-01', amount: 1000 }]
    const periods = [{ _id: 'p', accountId: 'life', name: 'Ноябрь', source: 'spending' as const, from_date: '01.11.2026', to_date: '30.11.2026' }]
    const comparison = compareSpendingMigration(transactions, migrated, accounts, { facts, periods })
    assert.equal(comparison.ok, true)
    assert.equal(comparison.summary.oldTotals.expenses, comparison.summary.newTotals.expenses)
    assert.equal(comparison.summary.differences.length, 0)
    assert.equal(comparison.pulse.differences.length, 0)
    assert.equal(results[2]!.transaction.reviewState, 'resolved')
    assert.equal(results[3]!.transaction.reviewState, 'review')

    const broken = migrated.map(tx => tx.id === 'a' ? { ...tx, parts: [{ ...tx.parts![0]!, amount: 999 }] } : tx)
    assert.equal(compareSpendingMigration(transactions, broken, accounts).ok, false)
})

test('миграция v1 → v2 идемпотентна для уже перенесённой записи', () => {
    const first = migrateSpendingTransaction({
        id: 'x', date: '2026-12-01', title: 'Кофейня', amount: -320, currency: 'RUB',
        kind: 'purchase', decision: { state: 'resolved', parts: [{ id: '1', action: 'expense', amount: 320, accrualDate: '2026-12-01', accountId: 'life' }] },
    })
    const second = migrateSpendingTransaction(first.transaction)
    assert.equal(second.issues.length, 0)
    assert.deepEqual(second.transaction.parts, first.transaction.parts)
    assert.equal(second.transaction.reviewState, 'resolved')
})

test('миграция внешнего перевода без стрелки не выдумывает имя получателя', () => {
    const result = migrateSpendingTransaction({
        id: 'ambiguous-transfer', date: '2026-12-20', title: 'Перевод', amount: -100,
        currency: 'RUB', kind: 'external_transfer', route: 'Карта Пэй', bankId: 'tbank',
        decision: { state: 'transfer' },
    })
    assert.equal(result.transaction.sides?.from?.name, 'Карта Пэй')
    assert.equal(result.transaction.sides?.to?.role, 'unknown')
    assert.equal(result.transaction.sides?.to?.name, undefined)
    assert.equal(result.issues.some(issue => issue.code === 'inferred_transfer_sides' && issue.ambiguous), true)
    assert.equal(hasIncompleteSpendingSides(result.transaction), true)
})

test('правило метки может ссылаться на финансовые счета, а имена остаются fallback', () => {
    const tx = core({
        nature: 'transfer', amount: -100,
        sides: {
            from: { role: 'own', name: 'Старое имя', financialAccountId: 'save' },
            to: { role: 'own', name: 'Карта', financialAccountId: 'card' },
        },
    })
    const labels = resolveSpendingLabels(tx, [{
        id: 'rule-account', name: 'Автопополнение', label: 'Автопополнение', enabled: true,
        match: { nature: 'transfer', fromFinancialAccountId: 'save', toFinancialAccountId: 'card' },
    }])
    assert.equal(labels.some(label => label.name === 'Автопополнение'), true)
})
