import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import type { ExpenseAccountsDBData } from 'src/models/database'
import type { ExpenseAccount } from 'src/domain/accounts'
import app from 'src/services/app'
import { useDatabaseDocumentRef } from './base'

export const useExpenseAccounts = () => {
    const db = app.userDb!
    const $q = useQuasar()
    const doc = useDatabaseDocumentRef<ExpenseAccountsDBData>({
        initFn: () => db.loadExpenseAccounts(),
        saveFn: value => db.saveExpenseAccounts(value),
        bindToRemote: db.isSyncActive ? db : undefined,
        autoSaveToDB: false,
    })
    const accounts = computed(() => doc.value.accounts ?? [])
    const busy = ref(false)
    const save = async (next: ExpenseAccount[]) => {
        if (busy.value || !doc.value.accounts) return false
        const previous = accounts.value
        busy.value = true
        try {
            doc.value.accounts = next
            await doc.saveToDB()
            await doc.flush()
            return true
        } catch {
            doc.value.accounts = previous
            $q.notify({ type: 'negative', message: 'Счета не сохранены. Обновите страницу и повторите.' })
            return false
        } finally {
            busy.value = false
        }
    }
    return { accounts, init: doc.initFromDB, busy, save }
}
