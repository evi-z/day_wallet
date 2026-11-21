import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetIncome,
    BudgetPeriodData,
    BudgetSubcategory,
    BudgetSubcategoryDefinition,
} from './types'

export const createBudgetId = (): string => {
    const cryptoObj = globalThis.crypto as Crypto | undefined
    if (cryptoObj?.randomUUID) return cryptoObj.randomUUID()
    return `budget-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Стартовый набор статей по мотивам личной книги «Финансовый учёт».
 * Это только названия разделов: суммы и подстатьи пользователь задаёт сам.
 */
export const createDefaultCategories = (): BudgetCategoryDefinition[] => [
    'Долги',
    'Жизнь',
    'Дом и шмот',
    'Операционные',
    'Отпуск',
    'Буфер НП',
    'Спецсчета',
    'Уникальные',
].map(name => ({
    id: createBudgetId(),
    name,
    inDefault: true,
    children: [],
}))

/** Копия подстатьи каталога в период: новый id, ссылка на определение через originId. */
export const instantiateSubcategory = (definition: BudgetSubcategoryDefinition): BudgetSubcategory => ({
    id: createBudgetId(),
    name: definition.name,
    originId: definition.id,
    savingsAccountId: definition.savingsAccountId,
})

/** Копия статьи каталога в период: новые id у статьи и всех подстатей. */
export const instantiateCategory = (definition: BudgetCategoryDefinition): BudgetCategory => ({
    id: createBudgetId(),
    name: definition.name,
    originId: definition.id,
    savingsAccountId: definition.savingsAccountId,
    children: definition.children
        .filter(child => child.archived !== true)
        .map(instantiateSubcategory),
})

/** Все активные статьи каталога, выбранные явно. */
export const instantiateCategories = (definitions: BudgetCategoryDefinition[]): BudgetCategory[] =>
    definitions
        .filter(definition => definition.archived !== true)
        .map(instantiateCategory)

/** Статьи для нового периода: активные и включённые в набор по умолчанию. */
export const instantiateDefaultCategories = (definitions: BudgetCategoryDefinition[]): BudgetCategory[] =>
    definitions
        .filter(definition => definition.archived !== true && definition.inDefault !== false)
        .map(instantiateCategory)

export const createIncome = (name = 'Зарплата', amount = 0): BudgetIncome => ({
    id: createBudgetId(),
    name,
    amount,
    allocations: {},
})

export const createPeriodData = (params: {
    label: string
    seq: number
    categories: BudgetCategoryDefinition[]
    incomeName?: string
    incomeAmount?: number
}): BudgetPeriodData => ({
    label: params.label,
    seq: params.seq,
    incomes: [createIncome(params.incomeName || 'Зарплата', params.incomeAmount || 0)],
    categories: instantiateDefaultCategories(params.categories),
    savingsDeltas: {},
    notes: '',
})

export const nextPeriodSeq = (periods: Array<{ seq?: number }>): number => {
    const max = periods.reduce((acc, period) => Math.max(acc, Number(period.seq) || 0), 0)
    return max + 1
}

/** Следующее название периода: если предыдущий — месяц, предлагаем следующий месяц. */
export const suggestNextLabel = (periods: Array<{ label?: string }>): string => {
    const months = [
        'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
        'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
    ]
    const last = periods[periods.length - 1]?.label?.trim()
    if (!last) return ''

    const match = /^([А-Яа-яЁё]+)\s+(\d{4})$/.exec(last)
    if (!match) return ''

    const monthIndex = months.findIndex(month => month.toLowerCase() === match[1]!.toLowerCase())
    if (monthIndex === -1) return ''

    const year = Number(match[2])
    if (monthIndex === 11) return `${months[0]} ${year + 1}`
    return `${months[monthIndex + 1]} ${year}`
}
