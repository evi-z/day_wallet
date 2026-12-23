export type ExpenseAccount = {
    id: string
    name: string
    color: string
    createdAt: string
    archived?: boolean
}

export const accountColors = ['#147d69', '#3970c3', '#9560bc', '#c05472', '#cf7424', '#697c36', '#527281']

export const accountNameError = (accounts: ExpenseAccount[], value: string, id?: string) => {
    const name = value.trim().toLowerCase()
    if (!name) return 'Введите название'
    if (accounts.some(a => a.id !== id && a.name.trim().toLowerCase() === name))
        return 'Такое название уже есть. Проверьте также архив.'
    return ''
}

export const moveExpenseAccount = (accounts: ExpenseAccount[], id: string, step: -1 | 1) => {
    const active = accounts.filter(a => !a.archived)
    const index = active.findIndex(a => a.id === id)
    const other = active[index + step]
    if (index < 0 || !other) return accounts
    return accounts.map(a => a.id === id ? other : a.id === other.id ? active[index]! : a)
}

/** Порядок всегда задаёт справочник. Явный выбор позволяет посмотреть и архив. */
export const selectedExpenseAccountIds = (accounts: ExpenseAccount[], ids?: string[]) =>
    accounts.filter(a => ids ? ids.includes(a.id) : !a.archived).map(a => a.id)

export type ExpenseAccountReference = {
    type?: string
    accountId?: string
    decision?: { parts?: { accountId?: string, pocketId?: string }[] }
}

export function expenseAccountInUse(id: string, docs: ExpenseAccountReference[]) {
    return docs.some(doc => {
        if (doc.type === 'document' || doc.type === 'pulse_fact') return doc.accountId === id
        return doc.type === 'spending_transaction' &&
            doc.decision?.parts?.some(part => (part.accountId ?? part.pocketId) === id)
    })
}
