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

        const definition = catalog.find(item => item.id === chip.targetId)
        const category = period.categories.find(item =>
            item.originId === chip.targetId || item.id === chip.targetId)
        if (!definition && !category) continue

        result.push({
            id: chip.id,
            kind: chip.kind,
            targetId: chip.targetId,
            label: definition?.name ?? category!.name,
            value: category ? totals.byCategory[category.id] ?? 0 : 0,
            color: chip.color,
            savings: !!category?.savingsAccountId,
        })
    }

    return result
}
