// Отдельные документы не меняют ревизии финансовых данных. Два устройства
// могут независимо менять видимость разных периодов, в том числе без сети.
const prefix = 'pulse_visibility:'
type Visibility = { _id: string, _rev?: string, type: 'pulse_visibility', hidden: boolean }

async function read(db: PouchDB.Database) {
    const { rows } = await db.allDocs<Visibility>({ startkey: prefix, endkey: prefix + '\uffff', include_docs: true })
    return new Map(rows.flatMap(row => row.doc ? [[row.id.slice(prefix.length), row.doc] as const] : []))
}

export async function hiddenPeriods(db: PouchDB.Database) {
    const values = await read(db)
    return new Set([...values].filter(([, doc]) => doc.hidden).map(([id]) => id))
}

export async function saveVisibility(db: PouchDB.Database, changes: Map<string, boolean>, migrate = false) {
    if (!changes.size) return
    const existing = await read(db)
    const docs: Visibility[] = []
    for (const [id, hidden] of changes) {
        const previous = existing.get(id)
        // Явное false защищает от повторного скрытия старой настройкой с другого устройства.
        if ((migrate && previous) || previous?.hidden === hidden) continue
        docs.push({ _id: prefix + id, ...(previous ? { _rev: previous._rev } : {}), type: 'pulse_visibility', hidden })
    }
    if (!docs.length) return
    const result = await db.bulkDocs(docs)
    if (result.some(item => !('ok' in item && item.ok))) throw new Error('Не удалось сохранить видимость всех периодов')
}

export async function migrateVisibility(db: PouchDB.Database, key: string) {
    const raw = localStorage.getItem(key)
    if (!raw) return
    let ids: unknown
    try { ids = JSON.parse(raw) } catch { return }
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) return
    await saveVisibility(db, new Map(ids.map(id => [id, true])), true)
    localStorage.removeItem(key)
}
