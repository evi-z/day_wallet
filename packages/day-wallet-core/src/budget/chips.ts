import {
    calcPeriodTotals,
    calcSavingsAllocatedInPeriod,
    calcSavingsDeltaInPeriod,
    roundMoney,
} from './calc.ts'
import type {
    BudgetCategoryDefinition,
    BudgetChipColor,
    BudgetPeriodChip,
    BudgetPeriodData,
    BudgetSavingsAccount,
} from './types'

export const BUDGET_PERIOD_CHIP_LIMIT = 3

/** Служебные чипы шапки; пользовательские чипы используют свои id. */
export const INCOME_CHIP_TOKEN = 'income'
export const UNALLOCATED_CHIP_TOKEN = 'unallocated'

/**
 * Единый порядок чипов шапки: служебные и пользовательские можно перемешивать.
 * Служебные всегда присутствуют, даже если старые настройки их не содержат.
 */
export const normalizePeriodChipOrder = (
    order: string[] | undefined,
    chips: BudgetPeriodChip[],
): string[] => {
    const customIds = new Set(chips.map(chip => chip.id))
    const tokens: string[] = []
    const push = (token: string) => {
        if (!tokens.includes(token)) tokens.push(token)
    }

    for (const token of order ?? []) {
        if (token === INCOME_CHIP_TOKEN || token === UNALLOCATED_CHIP_TOKEN || customIds.has(token)) {
            push(token)
        }
    }

    if (!tokens.includes(INCOME_CHIP_TOKEN)) tokens.unshift(INCOME_CHIP_TOKEN)
    if (!tokens.includes(UNALLOCATED_CHIP_TOKEN)) {
        tokens.splice(tokens.indexOf(INCOME_CHIP_TOKEN) + 1, 0, UNALLOCATED_CHIP_TOKEN)
    }
    for (const chip of chips) push(chip.id)
    return tokens
}

export type ResolvedBudgetPeriodChip = {
    id: string
    kind: BudgetPeriodChip['kind']
    targetId: string
    label: string
    value: number
    color: BudgetChipColor
    savings: boolean
}

/**
 * Значения настраиваемых чипов для конкретного периода.
 * Счёт показывает пополнение за период (распределения + ручная дельта),
 * статья — сумму распределений по ней и её подстатьям.
 */
export const resolvePeriodChips = (
    period: BudgetPeriodData,
    chips: BudgetPeriodChip[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
): ResolvedBudgetPeriodChip[] => {
    const totals = calcPeriodTotals(period)
    const result: ResolvedBudgetPeriodChip[] = []

    for (const chip of chips.slice(0, BUDGET_PERIOD_CHIP_LIMIT)) {
        if (chip.kind === 'savingsAccount') {
            const account = accounts.find(item => item.id === chip.targetId)
            if (!account) continue
            result.push({
                id: chip.id,
                kind: chip.kind,
                targetId: chip.targetId,
                label: account.name,
                value: roundMoney(
                    calcSavingsAllocatedInPeriod(period, account.id)
                    + calcSavingsDeltaInPeriod(period, account.id),
                ),
                color: chip.color,
                savings: true,
            })
            continue
        }

        const topDefinition = catalog.find(item => item.id === chip.targetId)
        const parentDefinition = catalog.find(item =>
            item.children.some(child => child.id === chip.targetId))
        const childDefinition = parentDefinition?.children
            .find(child => child.id === chip.targetId)
        const category = period.categories.find(item =>
            item.originId === chip.targetId || item.id === chip.targetId)

        if (category) {
            result.push({
                id: chip.id,
                kind: chip.kind,
                targetId: chip.targetId,
                label: topDefinition?.name ?? category.name,
                value: totals.byCategory[category.id] ?? 0,
                color: chip.color,
                savings: !!category.savingsAccountId,
            })
            continue
        }

        if (topDefinition) {
            result.push({
                id: chip.id,
                kind: chip.kind,
                targetId: chip.targetId,
                label: topDefinition.name,
                value: 0,
                color: chip.color,
                savings: false,
            })
            continue
        }

        let child: (typeof period.categories)[number]['children'][number] | undefined
        for (const item of period.categories) {
            child = item.children.find(candidate =>
                candidate.originId === chip.targetId || candidate.id === chip.targetId)
            if (child) break
        }

        if (!child && !childDefinition) continue

        result.push({
            id: chip.id,
            kind: chip.kind,
            targetId: chip.targetId,
            label: childDefinition?.name ?? child!.name,
            value: child ? totals.byLeaf[child.id] ?? 0 : 0,
            color: chip.color,
            savings: !!child?.savingsAccountId,
        })
    }

    return result
}
