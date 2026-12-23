import test from 'node:test'
import assert from 'node:assert/strict'
import { expenseAccountInUse } from '../src/accounts.ts'

test('Пустой счёт можно удалить независимо от фильтра и операций других счетов', () => {
    assert.equal(expenseAccountInUse('life', []), false)
    assert.equal(expenseAccountInUse('life', [
        { type: 'spending_settings' },
        { type: 'document', accountId: 'other' },
        { type: 'spending_transaction', decision: { parts: [{}, { accountId: 'other' }] } },
    ]), false)
})

test('Период без расходов и отдельный дневной факт защищают счёт от удаления', () => {
    for (const type of ['document', 'pulse_fact']) {
        assert.equal(expenseAccountInUse('life', [{ type, accountId: 'life' }]), true)
    }
})

test('Любая часть операции защищает счёт, в том числе до миграции pocketId', () => {
    for (const part of [{ accountId: 'life' }, { pocketId: 'life' }]) {
        assert.equal(expenseAccountInUse('life', [
            { type: 'spending_transaction', decision: { parts: [{ accountId: 'other' }, part] } },
        ]), true)
    }
})
