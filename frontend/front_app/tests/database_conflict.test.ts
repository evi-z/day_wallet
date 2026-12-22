import test from 'node:test'
import assert from 'node:assert/strict'

import { useDatabaseDocumentRef } from '../src/services/database/wrappers/base.ts'

type Doc = { _id: string; _rev?: string; notes: string; label: string }

function createHarness(initial: Doc) {
    let server = { ...initial }
    let conflicts = 0
    const ref = useDatabaseDocumentRef<Doc>({
        autoSaveToDB: false,
        initFn: async () => ({ ...server }),
        saveFn: async (doc: Doc) => {
            if (doc._rev !== server._rev) {
                conflicts += 1
                throw { status: 409 }
            }
            server = { ...doc, _rev: `3-saved-${conflicts}` }
            return { ok: true, id: doc._id, rev: server._rev! }
        },
    })
    return {
        ref,
        getServer: () => ({ ...server }),
        setServer: (value: Doc) => { server = { ...value } },
        getConflicts: () => conflicts,
    }
}

test('409 с независимыми изменениями сливает поля, не затирая чужие правки', async () => {
    const harness = createHarness({ _id: 'doc', _rev: '1-base', notes: 'old', label: 'Old' })
    await harness.ref.initFromDB()
    // другое устройство изменило notes
    harness.setServer({ _id: 'doc', _rev: '2-remote', notes: 'server edit', label: 'Old' })
    // локально изменили label
    harness.ref.value.label = 'Local edit'
    await harness.ref.saveToDB()
    const saved = harness.getServer()
    assert.equal(harness.getConflicts(), 1)
    assert.equal(saved.notes, 'server edit')
    assert.equal(saved.label, 'Local edit')
    assert.notEqual(saved._rev, '1-base')
})

test('409 с изменением того же поля не перезаписывает сервер и сообщает конфликт', async () => {
    const harness = createHarness({ _id: 'doc', _rev: '1-base', notes: 'old', label: 'Old' })
    await harness.ref.initFromDB()
    harness.setServer({ _id: 'doc', _rev: '2-remote', notes: 'old', label: 'Server edit' })
    harness.ref.value.label = 'Local edit'
    await harness.ref.saveToDB()
    assert.equal(harness.getConflicts(), 1)
    assert.equal(harness.getServer().label, 'Server edit')
    await assert.rejects(() => harness.ref.flush(), (error: unknown) => {
        return (error as { status?: number; code?: string }).status === 409
            && (error as { code?: string }).code === 'conflict'
    })
})

test('правка во время записи сохраняется после конфликта со следующим изменением сервера', async () => {
    let server: Doc = { _id: 'doc', _rev: '1', notes: 'old', label: 'Old' }
    const ref = useDatabaseDocumentRef<Doc>({
        autoSaveToDB: false,
        initFn: async () => ({ ...server }),
        saveFn: async doc => {
            if (doc._rev !== server._rev) throw { status: 409 }
            if (doc._rev === '1') ref.value.notes = 'new local note'
            server = { ...doc, _rev: 'saved' }
            return { ok: true, id: doc._id, rev: 'saved' }
        },
    })
    await ref.initFromDB()
    ref.value.label = 'First edit'
    await ref.saveToDB()
    server = { ...server, _rev: 'remote', label: 'Remote label' }
    await ref.saveToDB()
    await ref.flush()
    assert.equal(server.notes, 'new local note')
    assert.equal(server.label, 'Remote label')
})

test('Выбор по устаревшему списку версий не удаляет новое изменение', async () => {
    const { keepVersion } = await import('../src/services/database/conflicts.ts')
    const current = { _id: 'pulse_fact:life:2026-11-18', type: 'pulse_fact', _rev: '2-a', amount: 700 }
    const shown = [current, { ...current, _rev: '2-b', amount: 800 }]
    let writes = 0
    const db = {
        get: async () => ({ ...current, _conflicts: ['2-b', '2-c'] }),
        put: async () => { writes++ },
        remove: async () => { writes++ },
    } as unknown as PouchDB.Database
    await assert.rejects(keepVersion(db, current, shown), /Версии изменились/)
    assert.equal(writes, 0)
})
