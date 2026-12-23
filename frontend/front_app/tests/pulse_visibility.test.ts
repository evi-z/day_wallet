import test from 'node:test'
import assert from 'node:assert/strict'
import { hiddenPeriods, saveVisibility } from '../src/services/database/pulseVisibility.ts'

function fixture() {
    type Doc = { _id: string, _rev?: string, hidden: boolean }
    const docs = new Map<string, Doc>()
    const db = {
        async allDocs() {
            return { rows: [...docs].map(([id, doc]) => ({ id, doc })) }
        },
        async bulkDocs(batch: Doc[]) {
            return batch.map(doc => {
                if (doc._rev !== docs.get(doc._id)?._rev) return { error: 'conflict' }
                docs.set(doc._id, { ...doc, _rev: String(Number(doc._rev ?? 0) + 1) })
                return { ok: true }
            })
        },
    } as unknown as PouchDB.Database
    return { db, docs }
}

test('Смена видимости одного периода сохраняет выбор для остальных периодов и счетов', async () => {
    const { db, docs } = fixture()
    await saveVisibility(db, new Map([['a', true], ['b', true]]))
    await saveVisibility(db, new Map([['a', false]]))
    assert.deepEqual(await hiddenPeriods(db), new Set(['b']))
    assert.equal(docs.get('pulse_visibility:b')?._rev, '1')
})

test('Старый список с другого устройства не скрывает заново уже открытые периоды', async () => {
    const { db } = fixture()
    await saveVisibility(db, new Map([['a', true]]), true)
    await saveVisibility(db, new Map([['a', false]]))
    await saveVisibility(db, new Map([['a', true], ['b', true]]), true)
    assert.deepEqual(await hiddenPeriods(db), new Set(['b']))
})

test('Частичный сбой групповой записи не считается успешным сохранением', async () => {
    const db = { bulkDocs: async () => [{ ok: true }, { error: 'conflict' }], allDocs: async () => ({ rows: [] }) }
    await assert.rejects(saveVisibility(db as unknown as PouchDB.Database, new Map([['a', true], ['b', true]])))
})
