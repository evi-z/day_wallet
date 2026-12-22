import test from 'node:test'
import assert from 'node:assert/strict'
import {
    buildPulseView, pulseConflict, monthToDate, spendingBreakdown, overlappingPeriod, priorPeriod, pulseDays, pulseTotal, simulateExpense,
    type PulsePeriod, type SpendingTransactionData,
} from '../src/index.ts'

const document = {
    _id: 'nov', accountId: 'life', name: 'Ноябрь', source: 'manual' as const,
    from_date: '01.11.2026', to_date: '03.11.2026',
}
const date = '2026-11-02'
const facts = [
    { accountId: 'life', date, amount: 1500, _rev: '1-day' },
    { accountId: 'life', date: '2026-11-01', amount: 0 },
    { accountId: 'other', date, amount: 999 },
]
const purchase: SpendingTransactionData = {
    id: 'a', amount: -2000, kind: 'purchase', title: 'Покупка', date: '2026-11-01', currency: 'RUB',
    decision: { state: 'partial', parts: [
        { id: '1', action: 'expense', amount: 1200, accrualDate: date, accountId: 'life' },
        { id: '2', action: 'expense', amount: 300, accrualDate: date, accountId: 'other' },
        { id: '3', action: 'expense', amount: 100, accrualDate: date },
    ] },
}
const refund: SpendingTransactionData = {
    ...purchase, id: 'r', date: '2026-12-22', amount: 1300, kind: 'refund',
    decision: { state: 'resolved', parts: [
        { id: '4', action: 'compensation', amount: 1300, accrualDate: date, accountId: 'life' },
    ] },
}

test('один источник за период, остаток предупреждает по банковской дате, возврат уменьшает день зачёта', () => {
    const transactions: SpendingTransactionData[] = [purchase, refund,
        { ...purchase, decision: { state: 'transfer', parts: purchase.decision.parts } },
        { ...purchase, decision: { state: 'ignore', parts: purchase.decision.parts } },
        { ...purchase, decision: { state: 'resolved', parts: [
            { id: '5', action: 'income', amount: 1000, accrualDate: date, accountId: 'life' },
        ] } },
    ]
    const input = { document, facts, transactions, todayIso: date }
    const manual = buildPulseView(input)
    assert.deepEqual(manual.days.map(d => d.fact), [0, 1500, null])
    assert.equal(manual.days[1]?.factRev, '1-day')
    assert.equal(manual.summary.spentTotal, 1500)
    const linked = { ...input, document: { ...document, source: 'spending' as const } }
    const view = buildPulseView(linked)
    assert.deepEqual(view.days.map(d => d.fact), [0, -100, 0])
    assert.deepEqual(view.days.map(d => d.pending), [1, 0, 0])
    assert.equal(view.summary.spentTotal, -100)
    assert.equal(simulateExpense({ ...linked, amount: 500 }).after.spentTotal, 400)
    assert.equal(buildPulseView(input).summary.spentTotal, 1500)
    assert.equal(buildPulseView({ ...linked, transactions: [purchase] }).current?.spent, 1200)
    assert.equal(buildPulseView({ ...linked, transactions: [] }).current?.spent, 0)
    assert.throws(() => buildPulseView({ document: linked.document, facts }), /Траты/)
    assert.equal(pulseDays('other', facts, transactions)[date]?.spending, 300)
})

test('проверка границ по счёту и выбор предыдущего источника по дате', () => {
    const next: PulsePeriod = { ...document, _id: 'dec', source: 'spending', from_date: '05.11.2026', to_date: '15.11.2026' }
    assert.equal(overlappingPeriod([document], next), undefined)
    const overlap = { ...next, from_date: document.to_date }
    assert.equal(overlappingPeriod([document], overlap), document)
    assert.equal(overlappingPeriod([document], { ...overlap, accountId: 'other' }), undefined)
    assert.equal(overlappingPeriod([document], document), undefined)
    assert.equal(priorPeriod([next, document], 'life', '2026-11-16')?.source, 'spending')
    assert.equal(priorPeriod([next, document], 'life', '2026-11-04')?.source, 'manual')
    const days = pulseDays('life', facts, [purchase])
    assert.equal(pulseTotal(days, { ...document, to_date: '01.11.2026' }), 0)
    assert.equal(pulseTotal(days, { ...next, from_date: '02.11.2026' }), 1200)
    assert.equal(pulseTotal(days, document), 1500)
})

test('Расшифровка совпадает с Пульсом на выбранную дату и сохраняет банковскую дату возврата', () => {
    const transactions = [purchase, refund]
    const period = { ...document, source: 'spending' as const }
    const days = pulseDays('life', facts, transactions)
    const detail = spendingBreakdown(days, period, date)
    assert.equal(detail.total, buildPulseView({ document: period, facts, transactions, todayIso: date }).summary.spentTotal)
    assert.deepEqual(detail.rows.map(r => [r.date, r.bankDate, r.amount]), [
        [date, '2026-11-01', 1200], [date, '2026-12-22', -1300],
    ])
    assert.deepEqual(detail.pending, ['2026-11-01'])
    assert.equal(spendingBreakdown(days, period, '2026-11-01').rows.length, 0)
    assert.equal(spendingBreakdown(days, period, '2026-11-01', date).total, -100)
    assert.equal(spendingBreakdown(days, { ...period, from_date: '03.11.2026' }, '2026-11-03').total, 0)
})

test('Без Пульса расходы счёта ограничены началом месяца и выбранным днём', () => {
    const period = monthToDate('life', '2026-11-02')
    assert.equal(period.from_date, '01.11.2026')
    assert.equal(period.to_date, '02.11.2026')
    assert.equal(spendingBreakdown(pulseDays('life', [], [purchase]), period, date).total, 1200)
})

test('При переносе конфликтной операции проверяются обе версии, счёт, дата и источник', () => {
    const period = { ...document, source: 'spending' as const }
    const tx = { ...refund, _id: 'spending_tx:r', _rev: '2-one', type: 'spending_transaction' }
    const moved = { ...tx, _rev: '2-two', decision: { state: 'resolved', parts: [
        { action: 'compensation', accountId: 'other', accrualDate: '2026-11-02', amount: 1300 },
    ] } }
    assert.equal(pulseConflict(period, [moved]), false)
    assert.equal(pulseConflict(period, [moved, tx]), true)
    assert.equal(pulseConflict({ ...period, accountId: 'other' }, [moved, tx]), true)
    assert.equal(pulseConflict({ ...period, accountId: 'third' }, [moved, tx]), false)
    assert.equal(pulseConflict(document, [moved, tx]), false)
    assert.equal(pulseConflict({ ...period, to_date: '01.11.2026' }, [tx]), false)
})

test('Конфликт параметров относится к конкретному Пульсу, конфликт факта — только к ручному периоду', () => {
    const params = { _id: 'main', _rev: '2-alt', type: 'document_main_values', document_id: document._id }
    const fact = { _id: 'fact', _rev: '2-alt', type: 'pulse_fact', accountId: 'life', date }
    assert.equal(pulseConflict(document, [params]), true)
    assert.equal(pulseConflict({ ...document, _id: 'dec' }, [params]), false)
    assert.equal(pulseConflict(document, [fact]), true)
    assert.equal(pulseConflict({ ...document, source: 'spending' }, [fact]), false)
})
