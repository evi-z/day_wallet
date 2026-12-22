import { Dialog, Notify } from 'quasar'
import { pulseDays, pulseIso, pulseTotal, pulseValue, type AllocationPeriod } from 'src/domain/pulseFacts'
import { formatMoney as money } from 'src/domain/budget/format'
import app from 'src/services/app'

export async function confirmPulseImpact(change: AllocationPeriod | null, id: string) {
    const db = app.userDb!
    try {
        const { moved, next } = await db.pulseImpact(change, id)
        if (!moved.length && !next.length) return true
        const [facts, journal, directory] = await Promise.all([
            db.fetchPulseFacts(), db.fetchSpendingTransactions(), db.loadExpenseAccounts(),
        ])
        const name = (id: string) => directory?.accounts.find(a => a.id === id)?.name ?? id
        const formatMoney = (value: number) => document.documentElement.classList.contains('dw-money-blur') ? '•••' : money(value)
        const lines = moved.map(({ old, updated }) => {
            const days = pulseDays(old.accountId, facts, journal)
            const mode = old.source === 'manual' ? 'вручную' : 'из Трат'
            return name(old.accountId) + ' · ' + old.name + ' (' + mode + '): ' +
                old.from_date + ' — ' + old.to_date + ' → ' + updated.from_date + ' — ' + updated.to_date +
                ', расходы ' + formatMoney(pulseTotal(days, old)) + ' → ' + formatMoney(pulseTotal(days, updated))
        })
        // Для дней на стыке двух режимов покажем замену факта непосредственно.
        for (const { old } of moved) {
            const days = pulseDays(old.accountId, facts, journal)
            const contains = (p: typeof old, date: string) => pulseIso(p.from_date) <= date && date <= pulseIso(p.to_date)
            const changes = Object.keys(days).sort().flatMap(date => {
                if (!contains(old, date)) return []
                const target = moved.find(({ updated }) => updated.accountId === old.accountId && contains(updated, date))?.updated
                if (!target || target.source === old.source) return []
                const before = pulseValue(days[date], old.source)
                const after = pulseValue(days[date], target.source)
                const show = (n?: number) => n === undefined ? '—' : formatMoney(n)
                return before === after ? [] : [date.split('-').reverse().join('.') + ' · ' + show(before) + ' → ' + show(after)]
            })
            if (changes.length) lines.push(name(old.accountId) + ' · смена источника за ' + changes.length +
                ' дн. — ' + changes.slice(0, 5).join(', ') + (changes.length > 5 ? '…' : ''))
        }
        for (const p of next) lines.push('Создастся Пульс «' + p.name + '» · ' + name(p.accountId) +
            ' · ' + p.from_date + ' — ' + p.to_date + (p.source === 'manual' ? ' · вручную' : ' · из Трат'))
        return await new Promise<boolean>(resolve => {
            Dialog.create({ title: 'Изменения в Пульсе', message: lines.join('. ') + '. Дневные записи сохранятся.',
                ok: 'Продолжить', cancel: 'Отмена' }).onOk(() => resolve(true)).onDismiss(() => resolve(false))
        })
    } catch (error) {
        Notify.create({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось проверить связи Пульса' })
        return false
    }
}
