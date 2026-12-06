import {
    calcPeriodTotals,
    calcSavingsAllocatedInPeriod,
    calcSavingsDeltaInPeriod,
    roundMoney,
} from './calc.ts'
import { findDefinitionDeep } from './catalog.ts'
import { sortBudgetPeriods } from './periods.ts'
import type {
    BudgetCategoryDefinition,
    BudgetPeriodData,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryColumnDisplay,
    BudgetSummaryColumnKind,
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
} from './types'

export type BudgetSummaryColumnView = {
    id: string
    kind: BudgetSummaryColumnKind
    label: string
    hint: string
    display: 'amount' | 'percent' | 'both'
    /** Итоговая строка суммирует движения, а для остатка берёт последний период. */
    totalMode: 'sum' | 'last'
    missing: boolean
    savings: boolean
    total: number
}

export type BudgetSummaryRow = {
    periodId: string
    label: string
    date: string
    isCurrent: boolean
    income: number
    values: Record<string, number>
}

export type BudgetSummaryTable = {
    columns: BudgetSummaryColumnView[]
    rows: BudgetSummaryRow[]
    totalIncome: number
}

export type ResolvedSummaryColumnLabel = {
    label: string
    hint: string
    missing: boolean
    savings: boolean
}

const TARGET_KINDS = new Set<BudgetSummaryColumnKind>([
    'category',
    'savingsAllocated',
    'savingsDelta',
    'savingsFlow',
    'savingsBalance',
])

/** Строковое представление источника колонки для выбора в настройках. */
export const summaryColumnSource = (column: BudgetSummaryColumn): string => {
    if (!TARGET_KINDS.has(column.kind)) return column.kind
    return `${column.kind}:${column.targetId ?? ''}`
}

/** Разбирает источник колонки обратно в вид и цель. */
export const parseSummaryColumnSource = (
    source: string,
): Pick<BudgetSummaryColumn, 'kind' | 'targetId'> | undefined => {
    const separator = source.indexOf(':')
    const kind = (separator === -1 ? source : source.slice(0, separator)) as BudgetSummaryColumnKind
    if (kind === 'income' || kind === 'allocated' || kind === 'free') {
        return { kind }
    }
    if (!TARGET_KINDS.has(kind)) return undefined
    const targetId = separator === -1 ? '' : source.slice(separator + 1)
    if (!targetId) return undefined
    return { kind, targetId }
}

/** Доля от дохода имеет смысл для движений, но не для остатка и самого дохода. */
export const summaryColumnSupportsPercent = (kind: BudgetSummaryColumnKind): boolean =>
    kind !== 'income' && kind !== 'savingsBalance'

const savingsLabel = (kind: BudgetSummaryColumnKind, name: string): string => {
    if (kind === 'savingsAllocated') return `${name} · взнос`
    if (kind === 'savingsDelta') return `${name} · Δ`
    if (kind === 'savingsBalance') return `${name} · остаток`
    return name
}

const savingsHint = (kind: BudgetSummaryColumnKind, name: string): string => {
    if (kind === 'savingsAllocated') return `Счёт · ${name} · распределено из приходов`
    if (kind === 'savingsDelta') return `Счёт · ${name} · ручное пополнение за период`
    if (kind === 'savingsBalance') {
        return `Счёт · ${name} · остаток на конец периода; в итоговой строке — на конец последнего периода`
    }
    return `Счёт · ${name} · всего пополнено за период`
}

/**
 * Название и подсказка колонки. Пользовательское название важнее источника;
 * для процентной колонки без своего названия добавляется «%».
 */
export const resolveSummaryColumnLabel = (
    column: BudgetSummaryColumn,
    catalog: BudgetCategoryDefinition[],
    accounts: BudgetSavingsAccount[],
): ResolvedSummaryColumnLabel => {
    const custom = column.label?.trim()
    let label = ''
    let hint = ''
    let missing = false
    let savings = false

    if (column.kind === 'income') {
        label = 'Доход'
        hint = 'Сумма приходов периода'
    } else if (column.kind === 'allocated') {
        label = 'Распределено'
        hint = 'Все распределения периода'
    } else if (column.kind === 'free') {
        label = 'Свободно'
        hint = 'Доход минус все распределения периода'
    } else if (column.kind === 'category') {
        const found = column.targetId ? findDefinitionDeep(catalog, column.targetId) : undefined
        if (!found) {
            label = 'Статья удалена'
            hint = 'Статья не найдена в каталоге постоянных статей'
            missing = true
        } else {
            label = found.definition.name
            hint = found.parent
                ? `Подстатья · ${found.parent.name} · ${found.definition.name}`
                : `Статья · ${found.definition.name}`
            savings = !!found.definition.savingsAccountId
        }
    } else {
        savings = true
        const account = accounts.find(item => item.id === column.targetId)
        if (!account) {
            label = 'Счёт удалён'
            hint = 'Сберегательный счёт не найден'
            missing = true
        } else {
            label = savingsLabel(column.kind, account.name)
            hint = savingsHint(column.kind, account.name)
        }
    }

    const percent = column.display === 'percent'
        && summaryColumnSupportsPercent(column.kind)
        && !missing
    const withPercent = (column.display === 'percent' || column.display === 'both')
        && summaryColumnSupportsPercent(column.kind)
    return {
        label: custom || `${label}${percent ? ' %' : ''}`,
        hint: withPercent ? `${hint}; доля от дохода периода` : hint,
        missing,
        savings,
    }
}

export type BudgetSummaryRule = {
    id: BudgetSummaryRuleId
    name: string
    hint: string
}

export const BUDGET_SUMMARY_RULES: BudgetSummaryRule[] = [
    { id: 'compact', name: 'Компактный', hint: 'Доход, распределено, свободно и сбережения' },
    { id: 'savings', name: 'Сбережения', hint: 'Доход, свободно, пополнения и остатки счетов' },
    { id: 'articles', name: 'Статьи', hint: 'Доход, распределено, свободно и постоянные статьи' },
]

export const SUMMARY_VIEW_WORKING = 'working'

export const summaryRuleViewId = (ruleId: BudgetSummaryRuleId): string => `rule:${ruleId}`
export const summaryManualViewId = (viewId: string): string => `view:${viewId}`

export type SummaryViewSelection =
    | { kind: 'working' }
    | { kind: 'rule'; ruleId: BudgetSummaryRuleId }
    | { kind: 'view'; viewId: string }

export const parseSummaryViewSelection = (value?: string): SummaryViewSelection => {
    if (value?.startsWith('rule:')) {
        const ruleId = value.slice('rule:'.length) as BudgetSummaryRuleId
        if (BUDGET_SUMMARY_RULES.some(rule => rule.id === ruleId)) {
            return { kind: 'rule', ruleId }
        }
    }
    if (value?.startsWith('view:')) {
        const viewId = value.slice('view:'.length)
        if (viewId) return { kind: 'view', viewId }
    }
    return { kind: 'working' }
}

/** Уникальное имя для нового ручного вида: «Мой вид», «Мой вид 2», … */
export const uniqueSummaryViewName = (
    base: string,
    views: BudgetSummaryView[],
    rules: BudgetSummaryRule[],
): string => {
    const normalize = (value: string) => value.trim().toLocaleLowerCase()
    const taken = new Set([
        ...rules.map(rule => normalize(rule.name)),
        ...views.map(view => normalize(view.name)),
    ])
    const root = base.trim() || 'Мой вид'
    if (!taken.has(normalize(root))) return root
    let index = 2
    while (taken.has(normalize(`${root} ${index}`))) index += 1
    return `${root} ${index}`
}

/** Один слот правила. Ключ стабилен и используется в настройках порядка. */
export type BudgetSummaryRuleSlot = {
    key: string
    column: BudgetSummaryColumn
}

const ruleSlot = (
    key: string,
    kind: BudgetSummaryColumnKind,
    targetId?: string,
    display: BudgetSummaryColumnDisplay = 'amount',
): BudgetSummaryRuleSlot => ({
    key,
    column: { id: key, kind, targetId, display },
})

const compactRuleSlots = (accounts: BudgetSavingsAccount[]): BudgetSummaryRuleSlot[] => {
    const slots: BudgetSummaryRuleSlot[] = [
        ruleSlot('income', 'income'),
        ruleSlot('allocated', 'allocated'),
    ]
    accounts.forEach((account, index) => {
        slots.push(ruleSlot(
            `savings-flow:${account.id}`,
            'savingsFlow',
            account.id,
            index === 0 ? 'both' : 'amount',
        ))
    })
    slots.push(ruleSlot('free', 'free'))
    accounts.forEach((account) => {
        slots.push(ruleSlot(`savings-balance:${account.id}`, 'savingsBalance', account.id))
    })
    return slots
}

const savingsRuleSlots = (accounts: BudgetSavingsAccount[]): BudgetSummaryRuleSlot[] => {
    const slots: BudgetSummaryRuleSlot[] = [
        ruleSlot('income', 'income'),
        ruleSlot('free', 'free'),
    ]
    accounts.forEach((account) => {
        slots.push(ruleSlot(`savings-flow:${account.id}`, 'savingsFlow', account.id))
        slots.push(ruleSlot(`savings-balance:${account.id}`, 'savingsBalance', account.id))
    })
    return slots
}

const articlesRuleSlots = (catalog: BudgetCategoryDefinition[]): BudgetSummaryRuleSlot[] => {
    const slots: BudgetSummaryRuleSlot[] = [
        ruleSlot('income', 'income'),
        ruleSlot('allocated', 'allocated'),
        ruleSlot('free', 'free'),
    ]
    for (const definition of catalog) {
        if (definition.archived === true || !definition.name.trim()) continue
        slots.push(ruleSlot(`category:${definition.id}`, 'category', definition.id))
    }
    return slots
}

/** Слоты готового вида-правила для текущих счетов и каталога. */
export const resolveSummaryRuleSlots = (
    ruleId: BudgetSummaryRuleId,
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
): BudgetSummaryRuleSlot[] => {
    if (ruleId === 'compact') return compactRuleSlots(accounts)
    if (ruleId === 'savings') return savingsRuleSlots(accounts)
    return articlesRuleSlots(catalog)
}

/**
 * Материализует готовый вид-правило в колонки. Порядок и вывод берутся
 * из override, новые слоты (новые счета/статьи) добавляются в конец.
 */
export const createSummaryRuleColumns = (
    ruleId: BudgetSummaryRuleId,
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    override?: BudgetSummaryRuleOverride,
): BudgetSummaryColumn[] => {
    const slots = resolveSummaryRuleSlots(ruleId, accounts, catalog)
    const order = override?.order ?? []
    const orderIndex = new Map(order.map((key, index) => [key, index]))
    const ordered = slots
        .map((slot, index) => ({ slot, index }))
        .sort((left, right) => {
            const leftIndex = orderIndex.get(left.slot.key)
            const rightIndex = orderIndex.get(right.slot.key)
            if (leftIndex === undefined && rightIndex === undefined) return left.index - right.index
            if (leftIndex === undefined) return 1
            if (rightIndex === undefined) return -1
            return leftIndex - rightIndex
        })
        .map(item => item.slot)

    const display = override?.display ?? {}
    return ordered.map(({ key, column }) => {
        const next = { ...column }
        const requested = display[key]
        if (requested && summaryColumnSupportsPercent(next.kind)) next.display = requested
        return next
    })
}

/**
 * Колонки по умолчанию: доход, распределено, пополнения по счетам,
 * свободный остаток и остатки счетов. Статьи пользователь добавляет сам.
 */
export const createDefaultSummaryColumns = (
    accounts: BudgetSavingsAccount[],
): BudgetSummaryColumn[] => createSummaryRuleColumns('compact', accounts, [])

/** Ручной вид сводки: снимок конкретных колонок. */
export const createSummaryView = (input: {
    id: string
    name: string
    columns: BudgetSummaryColumn[]
    now?: string
}): BudgetSummaryView => {
    const now = input.now ?? new Date().toISOString()
    return {
        id: input.id,
        name: input.name.trim(),
        columns: input.columns.map(column => ({ ...column })),
        createdAt: now,
        updatedAt: now,
    }
}

export const updateSummaryView = (
    view: BudgetSummaryView,
    input: { name?: string; columns?: BudgetSummaryColumn[]; now?: string },
): BudgetSummaryView => ({
    ...view,
    name: input.name?.trim() ?? view.name,
    columns: input.columns ? input.columns.map(column => ({ ...column })) : view.columns,
    updatedAt: input.now ?? new Date().toISOString(),
})

export const cloneSummaryView = (
    view: BudgetSummaryView,
    input: { id: string; name: string; now?: string },
): BudgetSummaryView => createSummaryView({
    id: input.id,
    name: input.name,
    columns: view.columns,
    now: input.now,
})

/** Имена ручных видов не должны совпадать с другими видами и готовыми правилами. */
export const isSummaryViewNameTaken = (
    name: string,
    views: BudgetSummaryView[],
    rules: BudgetSummaryRule[],
    excludeId?: string,
): boolean => {
    const normalized = name.trim().toLocaleLowerCase()
    if (!normalized) return true
    if (rules.some(rule => rule.name.toLocaleLowerCase() === normalized)) return true
    return views.some(view =>
        view.id !== excludeId
        && view.name.trim().toLocaleLowerCase() === normalized)
}

/**
 * Сводка по периодам: строки — периоды, колонки — выбранные показатели.
 * Учитываются только статьи, связанные с каталогом постоянных статей;
 * разовые статьи периода в сводку не попадают.
 */
export const calcBudgetSummaryTable = (
    periods: Array<BudgetPeriodData & { _id: string }>,
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    columns: BudgetSummaryColumn[],
    currentPeriodId?: string,
): BudgetSummaryTable => {
    const ordered = sortBudgetPeriods(periods)
    const totalsByPeriod = new Map(ordered.map(period => [period._id, calcPeriodTotals(period)]))

    const rows: BudgetSummaryRow[] = ordered.map((period) => {
        const totals = totalsByPeriod.get(period._id)!
        return {
            periodId: period._id,
            label: period.label,
            date: period.date,
            isCurrent: period._id === currentPeriodId,
            income: totals.incomeTotal,
            values: {},
        }
    })

    // Остаток счёта на конец каждого периода: начальный остаток плюс движения.
    const balancesByAccount = new Map<string, Map<string, number>>()
    for (const account of accounts) {
        let balance = roundMoney(account.initialBalance)
        const byPeriod = new Map<string, number>()
        for (const period of ordered) {
            balance = roundMoney(
                balance
                + calcSavingsAllocatedInPeriod(period, account.id)
                + calcSavingsDeltaInPeriod(period, account.id),
            )
            byPeriod.set(period._id, balance)
        }
        balancesByAccount.set(account.id, byPeriod)
    }

    const columnViews: BudgetSummaryColumnView[] = columns.map((column) => {
        const display = (column.display === 'percent' || column.display === 'both')
            && summaryColumnSupportsPercent(column.kind)
            ? column.display
            : 'amount'
        const resolved = resolveSummaryColumnLabel({ ...column, display }, catalog, accounts)
        const found = column.kind === 'category' && column.targetId
            ? findDefinitionDeep(catalog, column.targetId)
            : undefined
        const account = TARGET_KINDS.has(column.kind)
            ? accounts.find(item => item.id === column.targetId)
            : undefined
        const totalMode = column.kind === 'savingsBalance' ? 'last' : 'sum'
        let total = 0

        ordered.forEach((period, index) => {
            const totals = totalsByPeriod.get(period._id)!
            let value = 0

            if (column.kind === 'income') {
                value = totals.incomeTotal
            } else if (column.kind === 'allocated') {
                value = totals.allocatedTotal
            } else if (column.kind === 'free') {
                value = totals.freeTotal
            } else if (column.kind === 'category') {
                value = found
                    ? categoryValue(period, totals, found)
                    : 0
            } else if (account) {
                if (column.kind === 'savingsAllocated') {
                    value = calcSavingsAllocatedInPeriod(period, account.id)
                } else if (column.kind === 'savingsDelta') {
                    value = calcSavingsDeltaInPeriod(period, account.id)
                } else if (column.kind === 'savingsFlow') {
                    value = roundMoney(
                        calcSavingsAllocatedInPeriod(period, account.id)
                        + calcSavingsDeltaInPeriod(period, account.id),
                    )
                } else if (column.kind === 'savingsBalance') {
                    value = balancesByAccount.get(account.id)?.get(period._id) ?? 0
                }
            }

            rows[index]!.values[column.id] = value
            total = totalMode === 'last' ? value : roundMoney(total + value)
        })

        return {
            id: column.id,
            kind: column.kind,
            label: resolved.label,
            hint: resolved.hint,
            display,
            totalMode,
            missing: resolved.missing,
            savings: resolved.savings,
            total,
        }
    })

    const totalIncome = roundMoney(rows.reduce((sum, row) => sum + row.income, 0))
    return { columns: columnViews, rows, totalIncome }
}

/**
 * Значение статьи или подстатьи в периоде по связи с каталогом.
 * Для статьи верхнего уровня складываются все её листья, включая подстатьи.
 */
const categoryValue = (
    period: BudgetPeriodData,
    totals: ReturnType<typeof calcPeriodTotals>,
    found: NonNullable<ReturnType<typeof findDefinitionDeep>>,
): number => {
    const definition = found.definition
    if (!found.parent) {
        const category = period.categories.find(item =>
            (item.originId ?? item.id) === definition.id,
        )
        return category ? totals.byCategory[category.id] ?? 0 : 0
    }

    let category = period.categories.find(item =>
        (item.originId ?? item.id) === found.parent!.id,
    )
    if (!category) {
        category = period.categories.find(item =>
            item.children.some(child => (child.originId ?? child.id) === definition.id),
        )
    }
    if (!category) return 0

    const child = category.children.find(item =>
        (item.originId ?? item.id) === definition.id,
    )
    return child ? totals.byLeaf[child.id] ?? 0 : 0
}
