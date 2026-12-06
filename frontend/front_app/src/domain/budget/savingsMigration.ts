import {
    calcIncomeFreeAmount,
    calcSavingsDeltaInPeriod,
    listSavingsLeaves,
    roundMoney,
} from './calc.ts'
import { createBudgetId } from './defaults.ts'
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetPeriodData,
    BudgetSavingsAccount,
} from './types'

/**
 * Одноразовое превращение сберегательного счёта в верхнеуровневую статью.
 *
 * Историческая причина: при импорте книги регулярные взносы в Подушку
 * записали как ручную дельту (`delta = свободный остаток + Δ`), поэтому
 * «Свободно» показывало деньги, которые уже лежали в сбережениях.
 * Миграция переносит свободный остаток из дельты в распределение по статье,
 * оставляя настоящую Δ как ручное пополнение. Баланс счёта не меняется.
 */

export type SavingsArticleMigrationChange = {
    periodId: string
    label: string
    deltaBefore: number
    deltaAfter: number
    freeConverted: number
}

export type SavingsArticleMigrationPlan = {
    account: BudgetSavingsAccount
    definition: BudgetCategoryDefinition
    definitionIsNew: boolean
    changes: SavingsArticleMigrationChange[]
    convertedTotal: number
    remainingDeltaTotal: number
}

type PeriodWithId = BudgetPeriodData & { _id: string }

const hasLinkedLeaf = (period: BudgetPeriodData, accountId: string): boolean =>
    listSavingsLeaves(period.categories, accountId).length > 0

/** Есть ли в периодах распределения, ссылающиеся на определение каталога. */
const definitionHasAllocations = (
    periods: PeriodWithId[],
    definitionId: string,
): boolean => periods.some(period => {
    const leafIds = new Set<string>()
    for (const category of period.categories) {
        if (category.originId === definitionId) leafIds.add(category.id)
        for (const child of category.children) {
            if (child.originId === definitionId) leafIds.add(child.id)
        }
    }
    if (!leafIds.size) return false
    return period.incomes.some(income => Object.entries(income.allocations ?? {})
        .some(([leafId, value]) => leafIds.has(leafId) && Math.abs(Number(value)) > 0.004))
})

/** Статья сбережений встаёт после «Буфера НП» и перед «Спецсчетами». */
const savingsArticleIndex = (categories: Array<{ name: string }>): number => {
    const savingsIndex = categories.findIndex(category =>
        category.name.trim().toLowerCase() === 'спецсчета')
    if (savingsIndex !== -1) return savingsIndex
    const bufferIndex = categories.findIndex(category =>
        category.name.trim().toLowerCase() === 'буфер нп')
    if (bufferIndex !== -1) return bufferIndex + 1
    return categories.length
}

/** Счета, у которых есть ручная дельта, свободный остаток и ещё нет связанной статьи. */
export const listSavingsArticleMigrationCandidates = (
    periods: PeriodWithId[],
    accounts: BudgetSavingsAccount[],
): BudgetSavingsAccount[] => accounts.filter(account => periods.some(period => {
    if (hasLinkedLeaf(period, account.id)) return false
    if (calcSavingsDeltaInPeriod(period, account.id) <= 0.004) return false
    return period.incomes.some(income => calcIncomeFreeAmount(income) > 0.004)
}))

/** Сумма ручных дельт, которые ещё не представлены статьёй. */
export const sumUnrepresentedSavingsDelta = (
    periods: PeriodWithId[],
    accountId: string,
): number => roundMoney(periods.reduce((total, period) =>
    hasLinkedLeaf(period, accountId)
        ? total
        : total + calcSavingsDeltaInPeriod(period, accountId), 0))

/** Строит предпросмотр миграции; undefined, если переносить нечего. */
export const buildSavingsArticleMigration = (
    periods: PeriodWithId[],
    catalog: BudgetCategoryDefinition[],
    account: BudgetSavingsAccount,
): SavingsArticleMigrationPlan | undefined => {
    const linkedDefinition = catalog.find(definition => definition.savingsAccountId === account.id)
    const sameName = catalog.find(definition =>
        definition.name.trim().toLowerCase() === account.name.trim().toLowerCase())

    let definition: BudgetCategoryDefinition
    let definitionIsNew = false
    if (linkedDefinition) {
        definition = linkedDefinition
    } else if (sameName && !sameName.savingsAccountId && !definitionHasAllocations(periods, sameName.id)) {
        // Одноимённая обычная статья без распределений: используем её, чтобы не плодить дубль.
        definition = sameName
    } else {
        definition = {
            id: createBudgetId(),
            name: account.name,
            inDefault: true,
            children: [],
        }
        definitionIsNew = true
    }

    const changes: SavingsArticleMigrationChange[] = []
    for (const period of periods) {
        if (hasLinkedLeaf(period, account.id)) continue
        const deltaBefore = calcSavingsDeltaInPeriod(period, account.id)
        if (deltaBefore <= 0.004) continue

        const freeTotal = roundMoney(period.incomes.reduce((sum, income) =>
            sum + Math.max(0, calcIncomeFreeAmount(income)), 0))
        const freeConverted = roundMoney(Math.min(freeTotal, deltaBefore))
        if (freeConverted <= 0.004) continue

        changes.push({
            periodId: period._id,
            label: period.label,
            deltaBefore,
            deltaAfter: roundMoney(deltaBefore - freeConverted),
            freeConverted,
        })
    }

    if (!changes.length) return undefined

    return {
        account,
        definition,
        definitionIsNew,
        changes,
        convertedTotal: roundMoney(changes.reduce((sum, change) => sum + change.freeConverted, 0)),
        remainingDeltaTotal: roundMoney(changes.reduce((sum, change) => sum + change.deltaAfter, 0)),
    }
}

/**
 * Применяет миграцию к переданным объектам и возвращает изменённые периоды.
 * Вызывающий код отвечает за сохранение каталога и периодов в БД.
 */
export const applySavingsArticleMigration = <T extends PeriodWithId>(
    plan: SavingsArticleMigrationPlan,
    periods: T[],
    catalog: BudgetCategoryDefinition[],
): T[] => {
    let definition = catalog.find(item => item.id === plan.definition.id)
    if (!definition) {
        definition = {
            ...plan.definition,
            savingsAccountId: plan.account.id,
            archived: false,
        }
        catalog.splice(savingsArticleIndex(catalog), 0, definition)
    } else {
        definition.savingsAccountId = plan.account.id
        definition.archived = false
        if (definition.inDefault === undefined) definition.inDefault = true
    }

    const changed: T[] = []
    for (const change of plan.changes) {
        const period = periods.find(item => item._id === change.periodId)
        if (!period) continue

        let leaf = listSavingsLeaves(period.categories, plan.account.id)[0]
        if (!leaf) {
            const category: BudgetCategory = {
                id: createBudgetId(),
                name: plan.account.name,
                originId: definition.id,
                savingsAccountId: plan.account.id,
                children: [],
            }
            period.categories.splice(savingsArticleIndex(period.categories), 0, category)
            leaf = {
                id: category.id,
                name: category.name,
                categoryId: category.id,
                categoryName: category.name,
                savingsAccountId: plan.account.id,
            }
        }

        let remaining = change.freeConverted
        for (const income of period.incomes) {
            if (remaining <= 0.004) break
            const free = Math.max(0, calcIncomeFreeAmount(income))
            if (free <= 0.004) continue
            const take = roundMoney(Math.min(free, remaining))
            if (!income.allocations) income.allocations = {}
            income.allocations[leaf.id] = roundMoney((income.allocations[leaf.id] ?? 0) + take)
            remaining = roundMoney(remaining - take)
        }

        if (!period.savingsDeltas) period.savingsDeltas = {}
        const deltaAfter = roundMoney(change.deltaAfter)
        if (deltaAfter) period.savingsDeltas[plan.account.id] = deltaAfter
        else delete period.savingsDeltas[plan.account.id]

        changed.push(period)
    }

    return changed
}
