import test from 'node:test'
import assert from 'node:assert/strict'
import { readSavingsBook } from '../src/domain/budget/placements.ts'

test('старые суммы с одинаковым размещением получают одну ссылку, в том числе на разных счетах', () => {
    const settings = { savingsAccounts: [], savingsPlacements: [
        { id: 'a', accountId: 'car', location: 'Сейв', rate: 14, amount: 50.15 },
        { id: 'b', accountId: 'cash', location: ' сейв ', rate: 14, amount: 20 },
        { id: 'c', accountId: 'car', location: 'Сейв', rate: 12, amount: 30 },
        { id: 'd', accountId: 'car', location: 'Сейв', amount: 0 },
        { id: 'e', accountId: 'car', location: 'Сейв', rate: 0, amount: 10 },
    ] }
    const book = readSavingsBook(settings)
    assert.deepEqual(book.placements.map(p => p.rate), [14, 12, undefined, 0])
    assert.deepEqual(book.holdings.map(h => h.placementId), ['a', 'a', 'c', 'd', 'e'])
    assert.deepEqual(book.holdings.map(h => h.amount), [50.15, 20, 30, 0, 10])
    assert.deepEqual(readSavingsBook(settings), book)
    book.placements[0]!.rate = 16
    assert.equal(readSavingsBook({ ...settings, savingsBook: book }).placements[0]!.rate, 16)
    assert.equal(settings.savingsPlacements[0]!.rate, 14)
})

test('у бюджета без размещений пустой список и нет фактических остатков', () => {
    assert.deepEqual(readSavingsBook({ savingsAccounts: [] }), { placements: [], holdings: [] })
})
