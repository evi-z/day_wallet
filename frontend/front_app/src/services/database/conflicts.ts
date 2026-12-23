import { shallowRef } from 'vue'
import type { SyncRevision } from 'src/domain/pulseFacts'

export const canChooseVersion = (type: string) => [
    'spending_transaction', 'pulse_fact', 'document_main_values',
    'pulse_adjustment', 'pulse_scenario', 'pulse_scenario_state',
].includes(type)
export const conflicts = shallowRef<SyncRevision[]>([])

/** Начальный обход и последующие изменения читаются из одной последовательности PouchDB. */
export function watchConflicts(db: PouchDB.Database, failed: (error: unknown) => void) {
    let stopped = false
    const pending = new Map<string, number>()
    let sequence = 0
    const feed = db.changes<SyncRevision>({
        since: 0, live: true, include_docs: true, conflicts: true, return_docs: false,
    }).on('change', async change => {
        if (stopped) return
        const id = change.id
        const doc = change.doc
        const revisions = doc?._conflicts ?? []
        if (!doc || change.deleted || !revisions.length) {
            pending.delete(id)
            if (conflicts.value.some(v => v._id === id)) conflicts.value = conflicts.value.filter(v => v._id !== id)
            return
        }
        const token = ++sequence
        pending.set(id, token)
        try {
            const others = await Promise.all(revisions.map(rev => db.get<SyncRevision>(id, { rev })))
            if (stopped || pending.get(id) !== token) return
            conflicts.value = [...conflicts.value.filter(v => v._id !== id), doc, ...others]
        } catch (error) {
            if (!stopped && pending.get(id) === token) failed(error)
        }
    }).on('error', failed)
    return () => {
        stopped = true
        feed.cancel()
        conflicts.value = []
    }
}

/** Выбор относится только к показанному набору ревизий. Новые ветки не удаляем. */
export async function keepVersion(db: PouchDB.Database, selected: SyncRevision, shown: SyncRevision[]) {
    const current = await db.get<SyncRevision>(selected._id, { conflicts: true })
    const other = current._conflicts ?? []
    const revisions = [current._rev, ...other]
    if (!other.length || shown.length !== revisions.length || !revisions.includes(selected._rev) ||
        !revisions.every(rev => shown.some(v => v._id === selected._id && v._rev === rev)) ||
        !canChooseVersion(current.type) || selected.type !== current.type) {
        throw new Error('Версии изменились')
    }
    const chosen = await db.get<SyncRevision>(current._id, { rev: selected._rev })
    // Сначала делаем выбранное содержимое потомком текущей версии. Даже при
    // прерывании очистки оно останется доступно для повторного сравнения.
    await db.put({ ...chosen, _rev: current._rev })
    for (const rev of other) await db.remove(current._id, rev)
}
