import test from 'node:test'
import assert from 'node:assert/strict'
import { pulseCoverage } from '../src/domain/pulseCoverage.ts'

const dates = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']
const empty = { spending: 0, parts: [], pending: 0 }

test('Zero counts, holes break coverage even with later records, future dates are ignored', () => {
    const result = pulseCoverage(dates, {
        '2026-12-16': { ...empty, manual: 0 },
        '2026-12-18': { ...empty, manual: 12 },
    }, '2026-12-18')
    assert.equal(result.through, dates[0])
    assert.equal(result.firstGap, dates[1])
    assert.equal(result.missing, 1)
    assert.equal(pulseCoverage(dates, {}, dates[0]!).through, undefined)
    assert.equal(pulseCoverage(dates, {}, '2026-12-15').missing, 0)
})
test('Accrual, pending review and manual coverage are independent within a part', () => {
    const part = { id: 'x', title: 'x', bankDate: dates[0]!, amount: 1 }
    const result = pulseCoverage(dates.slice(1), {
        '2026-12-16': { ...empty, pending: 1 },
        '2026-12-17': { ...empty, parts: [part, { ...part, amount: -1 }] },
        '2026-12-18': { ...empty, pending: 2 },
        '2026-12-19': { ...empty, parts: [part], pending: 1 },
    }, '2026-12-18')
    assert.equal(result.lastAccrual, dates[1])
    assert.deepEqual(result.pending, [dates[2]])
    assert.equal(result.through, undefined)
})
