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
    const canRemove = async (account: ExpenseAccount) => {
        if (busy.value) return
        busy.value = true
        try {
            const reason = await db.accountRemovalBlocker(account.id)
            if (reason) {
                $q.notify({ type: 'warning', message: reason })
                return
            }
            if (!accounts.value.some(a => a.archived && a.id === account.id && a.name === account.name)) {
                $q.notify({ type: 'warning', message: 'Список счетов изменился. Проверьте его ещё раз.' })
                return
            }
        } catch {
            $q.notify({ type: 'negative', message: 'Не удалось проверить связи. Счёт сохранён.' })
            return
        } finally {
            busy.value = false
        }
        return true
    }
    const remove = async (account: ExpenseAccount) => {
        if (!await canRemove(account)) return
        $q.dialog({
            title: 'Удалить счёт «' + account.name + '»?',
            message: 'После удаления восстановить счёт будет нельзя.',
            cancel: { label: 'Отмена', flat: true },
            ok: { label: 'Удалить', color: 'negative' },
        }).onOk(async () => {
            // Пока открыто подтверждение, могли прийти новые записи с другого устройства.
            if (await canRemove(account)) await save(accounts.value.filter(a => a.id !== account.id))
        })
    }
    return { accounts, init: doc.initFromDB, busy, save, remove }
}
