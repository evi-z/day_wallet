import type {
    BudgetCategoryLike,
    BudgetIncome,
    BudgetLeaf,
    BudgetPeriodData,
    BudgetSavingsAccount,
    SavingsHolding,
} from './types'
import { findCurrentPeriodId, sortBudgetPeriods, todayIso } from './periods.ts'

export const roundMoney = (value: number): number => Math.round(value * 100) / 100

const toNumber = (value: unknown): number => {
    const num = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(num) ? num : 0
}

/** Все листья дерева статей: подстатья, а при их отсутствии — сама статья. */
export const listLeaves = (categories: BudgetCategoryLike[]): BudgetLeaf[] => {
    const leaves: BudgetLeaf[] = []
    for (const category of categories) {
        if (category.children.length) {
            for (const child of category.children) {
                leaves.push({
                    id: child.id,
                    name: child.name,
                    categoryId: category.id,
                    categoryName: category.name,
                    subcategoryId: child.id,
                    savingsAccountId: child.savingsAccountId,
                })
            }
        } else {
            leaves.push({
                id: category.id,
                name: category.name,
                categoryId: category.id,
                categoryName: category.name,
                savingsAccountId: category.savingsAccountId,
            })
        }
    }
    return leaves
}

/** Свободный остаток прихода: доход минус все распределения. */
export const calcIncomeFreeAmount = (income: BudgetIncome): number => {
    const allocated = Object.values(income.allocations ?? {})
        .reduce((sum, value) => sum + toNumber(value), 0)
    return roundMoney(toNumber(income.amount) - allocated)
}

/**
 * Направляет свободный остаток прихода в лист (например, статью сберегательного
 * счёта). Возвращает фактически направленную сумму; при отсутствии остатка — 0.
 */
export const sendIncomeRemainderToLeaf = (income: BudgetIncome, leafId: string): number => {
    const free = calcIncomeFreeAmount(income)
    if (free <= 0.004) return 0
    if (!income.allocations) income.allocations = {}
    income.allocations[leafId] = roundMoney((income.allocations[leafId] ?? 0) + free)
    return free
}

/** Листья, связанные со сберегательными счетами; при accountId — только его. */
export const listSavingsLeaves = (
    categories: BudgetCategoryLike[],
    accountId?: string,
): BudgetLeaf[] => listLeaves(categories)
    .filter(leaf => !!leaf.savingsAccountId && (!accountId || leaf.savingsAccountId === accountId))

export type BudgetIncomeTotals = {
    amount: number
    allocated: number
    free: number
    /** Суммы по статьям, которых уже нет в дереве */
    orphaned: number
}

/** Итоги одного прихода. Нераспознанные статьи не прячутся: они попадают в orphaned. */
export const calcIncomeTotals = (
    period: BudgetPeriodData,
    income: BudgetIncome,
): BudgetIncomeTotals => {
    const leafIds = new Set(listLeaves(period.categories).map(leaf => leaf.id))
    let allocated = 0
    let orphaned = 0

    for (const [leafId, value] of Object.entries(income.allocations || {})) {
        const amount = toNumber(value)
        if (!amount) continue
        allocated += amount
        if (!leafIds.has(leafId)) orphaned += amount
    }

    const amount = toNumber(income.amount)
    return {
        amount: roundMoney(amount),
        allocated: roundMoney(allocated),
        free: roundMoney(amount - allocated),
        orphaned: roundMoney(orphaned),
    }
}

export type BudgetPeriodTotals = {
    incomeTotal: number
    allocatedTotal: number
    freeTotal: number
    orphanedTotal: number
    /** Распределения по каждому листу за весь период */
    byLeaf: Record<string, number>
    /** Итоги по статьям верхнего уровня, включая подстатьи */
    byCategory: Record<string, number>
}

export const calcPeriodTotals = (period: BudgetPeriodData): BudgetPeriodTotals => {
    const totals: BudgetPeriodTotals = {
        incomeTotal: 0,
        allocatedTotal: 0,
        freeTotal: 0,
        orphanedTotal: 0,
        byLeaf: {},
        byCategory: {},
    }

    for (const income of period.incomes) {
        totals.incomeTotal += toNumber(income.amount)
        for (const [leafId, value] of Object.entries(income.allocations || {})) {
            const amount = toNumber(value)
            if (!amount) continue
            totals.allocatedTotal += amount
            totals.byLeaf[leafId] = roundMoney((totals.byLeaf[leafId] ?? 0) + amount)
        }
    }

    for (const leaf of listLeaves(period.categories)) {
        const leafTotal = totals.byLeaf[leaf.id] ?? 0
        if (!leafTotal) continue
        totals.byCategory[leaf.categoryId] = roundMoney(
            (totals.byCategory[leaf.categoryId] ?? 0) + leafTotal,
        )
    }

    const leafIds = new Set(listLeaves(period.categories).map(leaf => leaf.id))
    for (const [leafId, amount] of Object.entries(totals.byLeaf)) {
        if (!leafIds.has(leafId)) totals.orphanedTotal += amount
    }

    totals.incomeTotal = roundMoney(totals.incomeTotal)
    totals.allocatedTotal = roundMoney(totals.allocatedTotal)
    totals.freeTotal = roundMoney(totals.incomeTotal - totals.allocatedTotal)
    totals.orphanedTotal = roundMoney(totals.orphanedTotal)
    return totals
}

/** Сколько этот период распределил на конкретный сберегательный счёт. */
export const calcSavingsAllocatedInPeriod = (
    period: BudgetPeriodData,
    accountId: string,
): number => {
    const totals = calcPeriodTotals(period)
    let allocated = 0
    for (const leaf of listLeaves(period.categories)) {
        if (leaf.savingsAccountId !== accountId) continue
        allocated += totals.byLeaf[leaf.id] ?? 0
    }
    return roundMoney(allocated)
}

export const calcSavingsDeltaInPeriod = (
    period: BudgetPeriodData,
    accountId: string,
): number => roundMoney(toNumber(period.savingsDeltas?.[accountId]))

/** Счета, у которых в этом периоде есть движение: распределение или ручное пополнение. */
export const listActiveSavingsAccountIds = (period: BudgetPeriodData): Set<string> => {
    const active = new Set<string>()
    const totals = calcPeriodTotals(period)

    for (const leaf of listLeaves(period.categories)) {
        if (!leaf.savingsAccountId) continue
        if (Math.abs(totals.byLeaf[leaf.id] ?? 0) > 0.004) active.add(leaf.savingsAccountId)
    }

    for (const [accountId, amount] of Object.entries(period.savingsDeltas ?? {})) {
        if (Math.abs(toNumber(amount)) > 0.004) active.add(accountId)
    }

    return active
}

export type BudgetSavingsHistoryEntry = {
    periodId: string
    label: string
    date: string
    allocated: number
    delta: number
    balance: number
}

export type BudgetSavingsBalance = {
    accountId: string
    balance: number
    allocatedInPeriod?: number
    deltaInPeriod?: number
    history: BudgetSavingsHistoryEntry[]
}

/**
 * Остаток сберегательного счёта: начальный остаток плюс распределения
 * из приходов и ручные корректировки. Периоды применяются по дате.
 */
export const calcSavingsBalance = (
    periods: Array<BudgetPeriodData & { _id?: string }>,
    account: BudgetSavingsAccount,
    currentPeriod?: BudgetPeriodData & { _id?: string },
): BudgetSavingsBalance => {
    const ordered = sortBudgetPeriods(periods)
    const history: BudgetSavingsHistoryEntry[] = []
    let balance = roundMoney(toNumber(account.initialBalance))

    for (const period of ordered) {
        const allocated = calcSavingsAllocatedInPeriod(period, account.id)
        const delta = calcSavingsDeltaInPeriod(period, account.id)
        if (!allocated && !delta) continue
        balance = roundMoney(balance + allocated + delta)
        history.push({
            periodId: period._id ?? '',
            label: period.label,
            date: period.date,
            allocated,
            delta,
            balance,
        })
    }

    const result: BudgetSavingsBalance = { accountId: account.id, balance, history }
    if (currentPeriod) {
        result.allocatedInPeriod = calcSavingsAllocatedInPeriod(currentPeriod, account.id)
        result.deltaInPeriod = calcSavingsDeltaInPeriod(currentPeriod, account.id)
    }
    return result
}

/** Итоги сбережений по всем периодам для всех счетов. */
export const calcAllSavingsBalances = (
    periods: Array<BudgetPeriodData & { _id?: string }>,
    accounts: BudgetSavingsAccount[],
    currentPeriod?: BudgetPeriodData & { _id?: string },
): Record<string, BudgetSavingsBalance> => {
    const result: Record<string, BudgetSavingsBalance> = {}
    for (const account of accounts) {
        result[account.id] = calcSavingsBalance(periods, account, currentPeriod)
    }
    return result
}

/** Остаток сберегательного счёта на конец указанного периода. */
export const calcSavingsBalanceUpTo = (
    periods: Array<BudgetPeriodData & { _id?: string }>,
    account: BudgetSavingsAccount,
    periodId: string,
): number => {
    const ordered = sortBudgetPeriods(periods)
    const index = ordered.findIndex(period => period._id === periodId)
    if (index === -1) return calcSavingsBalance(ordered, account).balance
    return calcSavingsBalance(ordered.slice(0, index + 1), account).balance
}

/**
 * Остаток «сейчас»: начальный остаток плюс движения по текущий финансовый
 * период включительно. Будущие периоды не учитываются.
 */
export const calcSavingsBalanceNow = (
    periods: Array<BudgetPeriodData & { _id?: string }>,
    account: BudgetSavingsAccount,
    today = todayIso(),
): number => {
    const currentPeriodId = findCurrentPeriodId(periods, today)
    if (!currentPeriodId) return roundMoney(toNumber(account.initialBalance))
    return calcSavingsBalanceUpTo(periods, account, currentPeriodId)
}

/** Остатки для Сводки и графика, включая периоды без движения. */
export const savingsBalancesByPeriod = (
    periods: Array<BudgetPeriodData & { _id: string }>,
    accounts: BudgetSavingsAccount[],
) => {
    const ordered = sortBudgetPeriods(periods)
    const balances = new Map<string, Map<string, number>>()
    for (const account of accounts) {
        let balance = roundMoney(account.initialBalance)
        const byPeriod = new Map<string, number>()
        for (const period of ordered) {
            balance = roundMoney(balance + calcSavingsAllocatedInPeriod(period, account.id)
                + calcSavingsDeltaInPeriod(period, account.id))
            byPeriod.set(period._id, balance)
        }
        balances.set(account.id, byPeriod)
    }
    return balances
}

/** Размещения показывают только текущий факт. Ноль и отсутствие данных различаются. */
export const calcSavingsOverview = (
    periods: Array<BudgetPeriodData & { _id: string }>,
    accounts: BudgetSavingsAccount[],
    holdings: SavingsHolding[],
    today: string,
) => {
    const ordered = sortBudgetPeriods(periods)
    const currentId = findCurrentPeriodId(ordered, today)
    const throughToday = ordered.slice(0, ordered.findIndex(p => p._id === currentId) + 1)
    const actuals = new Map<string, number>()
    for (const { accountId, amount } of holdings) {
        actuals.set(accountId, roundMoney((actuals.get(accountId) ?? 0) + amount))
    }
    return accounts.map(account => {
        const { balance, history } = calcSavingsBalance(throughToday, account)
        const allocated = roundMoney(history.reduce((sum, item) => sum + item.allocated, 0))
        const delta = roundMoney(history.reduce((sum, item) => sum + item.delta, 0))
        const actual = actuals.get(account.id)
        const difference = actual === undefined ? undefined : roundMoney(actual - balance)
        return { account, allocated, delta, balance, actual, difference }
    })
}

/** Проверяет, есть ли по листу распределения хотя бы в одном приходе. */
export const hasLeafAllocations = (period: BudgetPeriodData, leafId: string): boolean => {
    return period.incomes.some(income => Math.abs(toNumber(income.allocations?.[leafId])) > 0.004)
}

/** Используется ли сберегательный счёт хотя бы в одном периоде */
export const isSavingsAccountUsed = (
    periods: BudgetPeriodData[],
    accountId: string,
): boolean => {
    return periods.some(period => {
        if (Math.abs(calcSavingsAllocatedInPeriod(period, accountId)) > 0.004) return true
        return Math.abs(calcSavingsDeltaInPeriod(period, accountId)) > 0.004
    })
}
