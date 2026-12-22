import { onBeforeUnmount, onMounted } from 'vue'
import app from 'src/services/app'

/** PouchDB сообщает и о локальных записях, и о репликации, включая удалённые документы. */
export function useLedgerChanges(accept: (id: string, type?: string) => boolean,
    refresh: () => Promise<void>, failed: () => void) {
    let feed: { cancel(): void } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    onMounted(() => {
        feed = app.userDb!.db.changes<{ type?: string }>({ since: 'now', live: true, include_docs: true })
            .on('change', change => {
                if (!accept(change.id, change.doc?.type)) return
                clearTimeout(timer)
                timer = setTimeout(() => { void refresh().catch(failed) }, 80)
            }).on('error', failed)
    })
    onBeforeUnmount(() => {
        feed?.cancel()
        clearTimeout(timer)
    })
}
