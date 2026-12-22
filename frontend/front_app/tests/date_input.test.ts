import assert from 'node:assert/strict'
import test from 'node:test'
import { displayDate, parseDate } from '../src/components/DateInput/date.ts'

test('дата отображается в порядке день, месяц, год без пересчёта часового пояса', () => {
    assert.equal(displayDate('2026-12-01'), '01.12.2026')
    assert.equal(parseDate('01.12.2026'), '2026-12-01')
    assert.equal(parseDate('29.02.2024'), '2024-02-29')
    assert.equal(displayDate(''), '')
})

test('невозможные и незавершённые даты не проходят проверку', () => {
    for (const value of ['29.02.2026', '31.04.2026', '00.12.2026', '10.00.2026', '01.12.20', '', '12/31/2026']) {
        assert.equal(parseDate(value), '')
    }
})
