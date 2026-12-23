import {
    calcPeriodTotals,
    calcSavingsAllocatedInPeriod,
    calcSavingsDeltaInPeriod,
    calcSavingsOverview,
    listLeaves,
    roundMoney,
    savingsBalancesByPeriod,
} from './budget/calc.ts'
import { readSavingsBook } from './budget/placements.ts'
import { findCurrentPeriodId, periodBounds, sortBudgetPeriods, todayIso } from './budget/periods.ts'
import {
    SUMMARY_VIEW_WORKING,
    calcBudgetSummaryTable,
    createDefaultSummaryColumns,
    createSummaryRuleColumns,
    parseSummaryViewSelection,
} from './budget/summary.ts'
import { pulseDays, pulseValue, type PulseFact, type PulsePeriod } from './pulseFacts.ts'
import type { SpendingTransactionData } from './spending/types.ts'
import { calculatePeriod, type PulseFunding } from './pulse.ts'
import type {
    BudgetPeriodData,
    BudgetSavingsAccount,
    BudgetSettingsData,
    BudgetSummaryColumn,
    BudgetTemplateData,
} from './budget/types.ts'

export type BudgetPeriodDocument = BudgetPeriodData & {
    _id: string
    _rev?: string
    updated_at?: string
}

export type SavingsDocument = BudgetSettingsData & {
    _rev?: string
    updated_at?: string
}

export type SavingsOverviewInput = {
    periods: BudgetPeriodDocument[]
    settings: SavingsDocument
    today?: string
}

export type SavingsAccountOverview = {
    id: string
    name: string
    initialBalance: number
    allocatedFromIncome: number
    calculatedBalance: number
    actual: number | null
    actualKnown: boolean
    difference: number | null
    placements: Array<{
        holdingId: string
        placementId: string
        placementName: string
        rate?: number
        amount: number
    }>
}

export type SavingsOverview = {
    today: string
    currency: 'RUB'
    accounts: SavingsAccountOverview[]
    placements: Array<{ id: string; name: string; rate?: number }>
    holdings: Array<{ id: string; accountId: string; placementId: string; amount: number }>
    totals: {
        allocatedFromIncome: number
        calculatedBalance: number
        actual: number | null
        difference: number | null
    }
    dataCompleteness: {
        allAccountsHaveActual: boolean
        unknownActualAccountIds: string[]
    }
}

const periodsWithIds = (periods: BudgetPeriodDocument[]) => periods.filter(period => !!period._id)

/** Текущая фактическая картина сбережений. Факт берётся только из размещений. */
export const buildSavingsOverview = (input: SavingsOverviewInput): SavingsOverview => {
    const today = input.today ?? todayIso()
    const periods = periodsWithIds(input.periods)
    const accounts = input.settings.savingsAccounts ?? []
    const book = readSavingsBook(input.settings)
    const overview = calcSavingsOverview(periods, accounts, book.holdings, today)
    const placementById = new Map(book.placements.map(item => [item.id, item]))
    const holdingsByAccount = new Map<string, typeof book.holdings>()
    for (const holding of book.holdings) {
        const list = holdingsByAccount.get(holding.accountId) ?? []
        list.push(holding)
        holdingsByAccount.set(holding.accountId, list)
    }

    const resultAccounts: SavingsAccountOverview[] = overview.map(row => {
        const placements = (holdingsByAccount.get(row.account.id) ?? []).map(holding => {
            const placement = placementById.get(holding.placementId)
            return {
                holdingId: holding.id,
                placementId: holding.placementId,
                placementName: placement?.name ?? 'Размещение удалено',
                ...(placement?.rate != null ? { rate: placement.rate } : {}),
                amount: roundMoney(holding.amount),
            }
        })
        return {
            id: row.account.id,
            name: row.account.name,
            initialBalance: roundMoney(row.account.initialBalance),
            allocatedFromIncome: row.allocated,
            calculatedBalance: row.balance,
            actual: row.actual ?? null,
            actualKnown: row.actual !== undefined,
            difference: row.difference ?? null,
            placements,
        }
    })

    const unknown = resultAccounts.filter(account => !account.actualKnown).map(account => account.id)
    const allKnown = unknown.length === 0
    return {
        today,
        currency: 'RUB',
        accounts: resultAccounts,
        placements: book.placements.map(item => ({
            id: item.id,
            name: item.name,
            ...(item.rate != null ? { rate: item.rate } : {}),
        })),
        holdings: book.holdings.map(item => ({
            id: item.id,
            accountId: item.accountId,
            placementId: item.placementId,
            amount: roundMoney(item.amount),
        })),
        totals: {
            allocatedFromIncome: roundMoney(resultAccounts.reduce((sum, item) => sum + item.allocatedFromIncome, 0)),
            calculatedBalance: roundMoney(resultAccounts.reduce((sum, item) => sum + item.calculatedBalance, 0)),
            actual: allKnown ? roundMoney(resultAccounts.reduce((sum, item) => sum + (item.actual ?? 0), 0)) : null,
            difference: allKnown ? roundMoney(resultAccounts.reduce((sum, item) => sum + (item.difference ?? 0), 0)) : null,
        },
        dataCompleteness: {
            allAccountsHaveActual: allKnown,
            unknownActualAccountIds: unknown,
        },
    }
}

export const buildSavingsHistory = (input: { periods: BudgetPeriodDocument[]; settings: SavingsDocument; today?: string }) => {
    const ordered = sortBudgetPeriods(periodsWithIds(input.periods))
    const accounts = input.settings.savingsAccounts ?? []
    const balances = savingsBalancesByPeriod(ordered, accounts)
    const today = input.today ?? todayIso()
    return {
        today,
        currency: 'RUB' as const,
        accounts: accounts.map(account => ({ id: account.id, name: account.name, initialBalance: account.initialBalance })),
        periods: ordered.map(period => {
            const accountValues: Record<string, { allocated: number; delta: number; flow: number; balance: number }> = {}
            for (const account of accounts) {
                const allocated = calcSavingsAllocatedInPeriod(period, account.id)
                const delta = calcSavingsDeltaInPeriod(period, account.id)
                accountValues[account.id] = {
                    allocated,
                    delta,
                    flow: roundMoney(allocated + delta),
                    balance: balances.get(account.id)?.get(period._id) ?? 0,
                }
            }
            return {
                periodId: period._id,
                label: period.label,
                date: period.date,
                isFuture: period.date > today,
                accounts: accountValues,
            }
        }),
    }
}

export const resolveSummaryColumnsForSettings = (
    settings: BudgetSettingsData,
    catalog: BudgetTemplateData['categories'],
    overrideView?: string,
): { viewId: string; columns: BudgetSummaryColumn[] } => {
    const viewId = overrideView ?? settings.summaryViewId ?? SUMMARY_VIEW_WORKING
    const selection = parseSummaryViewSelection(viewId)
    const accounts = settings.savingsAccounts ?? []
    if (selection.kind === 'rule') {
        return {
            viewId,
            columns: createSummaryRuleColumns(
                selection.ruleId,
                accounts,
                catalog,
                settings.summaryViewOverrides?.[selection.ruleId],
            ),
        }
    }
    if (selection.kind === 'view') {
        const view = (settings.summaryViews ?? []).find(item => item.id === selection.viewId)
        if (view) return { viewId, columns: view.columns }
    }
    return {
        viewId,
        columns: settings.summaryColumns ?? createDefaultSummaryColumns(accounts),
    }
}

export const buildBudgetSummary = (input: {
    periods: BudgetPeriodDocument[]
    settings: SavingsDocument
    template: BudgetTemplateData
    viewId?: string
    today?: string
}) => {
    const periods = periodsWithIds(input.periods)
    const accounts = input.settings.savingsAccounts ?? []
    const catalog = input.template.categories ?? []
    const today = input.today ?? todayIso()
    const currentPeriodId = findCurrentPeriodId(periods, today)
    const resolved = resolveSummaryColumnsForSettings(input.settings, catalog, input.viewId)
    const table = calcBudgetSummaryTable(periods, accounts, catalog, resolved.columns, currentPeriodId)
    return {
        today,
        currency: 'RUB' as const,
        viewId: resolved.viewId,
        currentPeriodId: currentPeriodId ?? null,
        ...table,
    }
}

export const buildBudgetPeriodView = (input: {
    periods?: BudgetPeriodDocument[]
    period: BudgetPeriodDocument
    settings: SavingsDocument
    template?: BudgetTemplateData
    today?: string
}) => {
    const period = input.period
    const totals = calcPeriodTotals(period)
    const leaves = listLeaves(period.categories).map(leaf => ({
        ...leaf,
        allocated: totals.byLeaf[leaf.id] ?? 0,
    }))
    const accounts = input.settings.savingsAccounts ?? []
    return {
        today: input.today ?? todayIso(),
        currency: 'RUB' as const,
        period: {
            id: period._id,
            rev: period._rev ?? null,
            label: period.label,
            ...periodBounds(period, input.periods ?? []),
            notes: period.notes ?? '',
            updatedAt: period.updated_at ?? null,
            incomes: period.incomes.map(income => ({
                id: income.id,
                name: income.name,
                amount: income.amount,
                allocations: income.allocations ?? {},
            })),
            categories: period.categories,
            savingsDeltas: period.savingsDeltas ?? {},
        },
        totals: {
            incomeTotal: totals.incomeTotal,
            allocatedTotal: totals.allocatedTotal,
            freeTotal: totals.freeTotal,
            orphanedTotal: totals.orphanedTotal,
            byLeaf: totals.byLeaf,
            byCategory: totals.byCategory,
        },
        leaves,
        savings: accounts.map(account => ({
            accountId: account.id,
            allocated: calcSavingsAllocatedInPeriod(period, account.id),
            delta: calcSavingsDeltaInPeriod(period, account.id),
            flow: roundMoney(calcSavingsAllocatedInPeriod(period, account.id) + calcSavingsDeltaInPeriod(period, account.id)),
        })),
    }
}

export const simulateBudget = (input: {
    period: BudgetPeriodDocument
    incomeId: string
    allocations: Record<string, number>
    mode?: 'merge' | 'replace'
}) => {
    const before = calcPeriodTotals(input.period)
    const income = input.period.incomes.find(item => item.id === input.incomeId)
    if (!income) throw new Error(`Income not found: ${input.incomeId}`)
    const proposedPeriod: BudgetPeriodDocument = {
        ...input.period,
        incomes: input.period.incomes.map(item => item.id === input.incomeId
            ? {
                ...item,
                allocations: input.mode === 'replace'
                    ? { ...input.allocations }
                    : { ...(item.allocations ?? {}), ...input.allocations },
            }
            : item),
    }
    const after = calcPeriodTotals(proposedPeriod)
    const changedLeafIds = new Set([
        ...Object.keys(input.allocations),
        ...Object.keys(income.allocations ?? {}),
    ])
    return {
        currency: 'RUB' as const,
        periodId: input.period._id,
        incomeId: input.incomeId,
        before: {
            incomeTotal: before.incomeTotal,
            allocatedTotal: before.allocatedTotal,
            freeTotal: before.freeTotal,
        },
        after: {
            incomeTotal: after.incomeTotal,
            allocatedTotal: after.allocatedTotal,
            freeTotal: after.freeTotal,
        },
        changes: [...changedLeafIds].sort().map(leafId => ({
            leafId,
            before: income.allocations?.[leafId] ?? 0,
            after: (input.mode === 'replace' ? input.allocations[leafId] : { ...(income.allocations ?? {}), ...input.allocations }[leafId]) ?? 0,
        })),
    }
}

const parseFriendly = (value: string): { iso: string; friendly: string; isWeekend: boolean } => {
    const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value)
    if (!match) throw new Error(`Invalid friendly date: ${value}`)
    const day = Number(match[1])
    const month = Number(match[2])
    const year = Number(match[3])
    const date = new Date(Date.UTC(year, month - 1, day))
    const weekday = date.getUTCDay()
    return {
        iso: `${match[3]}-${match[2]}-${match[1]}`,
        friendly: value,
        isWeekend: weekday === 0 || weekday === 6,
    }
}

const toFriendly = (iso: string): string => {
    const [year, month, day] = iso.split('-')
    if (!year || !month || !day) throw new Error(`Invalid ISO date: ${iso}`)
    return `${day}.${month}.${year}`
}

export type PulseDocumentInput = PulseFunding & {
    document: PulsePeriod & { _id: string; _rev?: string }
    mainValues?: { total_budget?: number; weekend_plan?: number; _rev?: string } | null
    facts: PulseFact[]
    transactions?: SpendingTransactionData[]
    todayIso?: string
    /** Временные изменения фактов для прикидки/симуляции, не сохраняются. */
    extraFacts?: Record<string, number>
}

export const buildPulseView = (input: PulseDocumentInput) => {
    const todayIsoValue = input.todayIso ?? todayIso()
    const start = parseFriendly(input.document.from_date)
    const end = parseFriendly(input.document.to_date)
    const days: ReturnType<typeof parseFriendly>[] = []
    for (let cursor = start.iso; cursor <= end.iso;) {
        const [year, month, day] = cursor.split('-').map(Number)
        const date = new Date(Date.UTC(year!, month! - 1, day!))
        const weekday = date.getUTCDay()
        const friendly = toFriendly(cursor)
        days.push({ iso: cursor, friendly, isWeekend: weekday === 0 || weekday === 6 })
        date.setUTCDate(date.getUTCDate() + 1)
        cursor = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    }
    if (input.document.source === 'spending' && !input.transactions) throw new Error('Не загружены Траты')
    const ledger = pulseDays(input.document.accountId, input.facts, input.transactions ?? [])
    const facts: Record<string, number> = {}
    for (const day of days) {
        const value = pulseValue(ledger[day.iso], input.document.source)
        if (typeof value === 'number' && Number.isFinite(value)) facts[day.friendly] = value
    }
    for (const [friendly, delta] of Object.entries(input.extraFacts ?? {})) {
        if (!Number.isFinite(delta)) throw new Error('Проверьте сумму пробной покупки')
        facts[friendly] = roundMoney((facts[friendly] ?? 0) + delta)
    }
    const budget = Number(input.mainValues?.total_budget ?? 0) || 0
    const weekendPlan = Number(input.mainValues?.weekend_plan ?? 0) || 0
    const result = calculatePeriod({
        days, budget, weekendPlan, facts, todayIso: todayIsoValue,
        adjustments: input.adjustments, activeScenario: input.activeScenario,
    })
    const todayIndex = days.findIndex(day => day.iso === todayIsoValue)
    return {
        today: todayIsoValue,
        currency: 'RUB' as const,
        document: {
            id: input.document._id,
            rev: input.document._rev ?? null,
            name: input.document.name,
            accountId: input.document.accountId,
            source: input.document.source,
            fromDate: input.document.from_date,
            toDate: input.document.to_date,
        },
        budget,
        weekendPlan,
        facts: Object.fromEntries(Object.entries(facts)),
        days: days.map((day, index) => ({
            ...day,
            plan: result.plans[index] ?? 0,
            fact: facts[day.friendly] ?? null,
            pending: input.document.source === 'spending' ? ledger[day.iso]?.pending ?? 0 : 0,
            factRev: input.document.source === 'manual' ? ledger[day.iso]?.rev ?? null : null,
        })),
        summary: result.summary,
        parts: result.parts,
        current: todayIndex >= 0 ? {
            date: days[todayIndex]!.iso,
            plan: result.plans[todayIndex] ?? 0,
            spent: facts[days[todayIndex]!.friendly] ?? 0,
            recorded: facts[days[todayIndex]!.friendly] !== undefined,
            pending: input.document.source === 'spending' ? ledger[todayIsoValue]?.pending ?? 0 : 0,
            remaining: roundMoney((result.plans[todayIndex] ?? 0) - (facts[days[todayIndex]!.friendly] ?? 0)),
        } : null,
        revisions: {
            document: input.document._rev ?? null,
            mainValues: input.mainValues?._rev ?? null,
            facts: input.document.source === 'manual' ? ledger[todayIsoValue]?.rev ?? null : null,
        },
    }
}

export const simulateExpense = (input: PulseDocumentInput & { amount: number; isoDate?: string }) => {
    const today = input.isoDate ?? input.todayIso ?? todayIso()
    const before = buildPulseView({ ...input, todayIso: today })
    const day = before.days.find(item => item.iso === today)
    if (!day) {
        return {
            applicable: false,
            reason: 'Дата вне окна «Пульса»',
            date: today,
            currency: 'RUB' as const,
            before: before.summary,
            after: before.summary,
        }
    }
    const amount = roundMoney((day.fact ?? 0) + input.amount)
    const result = calculatePeriod({
        adjustments: input.adjustments, activeScenario: input.activeScenario,
        days: before.days, budget: before.budget, weekendPlan: before.weekendPlan,
        facts: { ...before.facts, [day.friendly]: amount }, todayIso: today,
    })
    return {
        applicable: true,
        date: today,
        currency: 'RUB' as const,
        amount: input.amount,
        before: before.summary,
        after: result.summary,
        afterDays: result.plans.map((plan, index) => ({ ...before.days[index]!, plan })),
        beforeTodayRemaining: before.current?.remaining ?? 0,
        afterTodayRemaining: result.summary.remainingToday,
    }
}

export const demoPeriodDocumentId = 'budget_period:demo-2026-11'
export const demoPulseDocumentId = 'demo-pulse-2026-11'

/** Небольшой синтетический набор для проверки контракта без реальных данных. */
export const createSyntheticDemoData = () => {
    const accounts: BudgetSavingsAccount[] = [
        { id: 'acc-pillow', name: 'Подушка', initialBalance: 100000, createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'acc-car', name: 'Авто', initialBalance: 0, createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'acc-health', name: 'Медицина', initialBalance: 0, createdAt: '2026-01-01T00:00:00.000Z' },
    ]
    const periods: BudgetPeriodDocument[] = [
        {
            _id: 'budget_period:demo-2026-09',
            _rev: '1-demo-sep',
            label: 'Сентябрь 2026',
            date: '2026-09-15',
            incomes: [{ id: 'inc-sep', name: 'Зарплата', amount: 150000, allocations: { 'cat-pillow': 50000, 'cat-health': 5000 } }],
            categories: [
                { id: 'cat-pillow', name: 'Подушка', children: [], savingsAccountId: 'acc-pillow' },
                { id: 'cat-life', name: 'Жизнь', children: [] },
                { id: 'cat-car', name: 'Авто', children: [], savingsAccountId: 'acc-car' },
                { id: 'cat-health', name: 'Медицина', children: [], savingsAccountId: 'acc-health' },
            ],
            savingsDeltas: { 'acc-pillow': 1500 },
            notes: 'Синтетический пример',
        },
        {
            _id: 'budget_period:demo-2026-10',
            _rev: '1-demo-oct',
            label: 'Октябрь 2026',
            date: '2026-10-15',
            incomes: [{ id: 'inc-oct', name: 'Зарплата', amount: 160000, allocations: { 'cat-pillow': 30000, 'cat-car': 10000 } }],
            categories: [
                { id: 'cat-pillow', name: 'Подушка', children: [], savingsAccountId: 'acc-pillow' },
                { id: 'cat-life', name: 'Жизнь', children: [] },
                { id: 'cat-car', name: 'Авто', children: [], savingsAccountId: 'acc-car' },
                { id: 'cat-health', name: 'Медицина', children: [], savingsAccountId: 'acc-health' },
            ],
            savingsDeltas: { 'acc-pillow': -5000 },
            notes: 'Отрицательная корректировка',
        },
        {
            _id: 'budget_period:demo-2026-11',
            _rev: '1-demo-nov',
            label: 'Ноябрь 2026',
            date: '2026-11-15',
            incomes: [{ id: 'inc-nov', name: 'Зарплата', amount: 160000, allocations: { 'cat-pillow': 25000, 'cat-health': 10000 } }],
            categories: [
                { id: 'cat-pillow', name: 'Подушка', children: [], savingsAccountId: 'acc-pillow' },
                { id: 'cat-life', name: 'Жизнь', children: [] },
                { id: 'cat-car', name: 'Авто', children: [], savingsAccountId: 'acc-car' },
                { id: 'cat-health', name: 'Медицина', children: [], savingsAccountId: 'acc-health' },
            ],
            savingsDeltas: {},
            notes: 'Текущий пример без движения по Авто',
        },
    ]
    const settings: SavingsDocument = {
        _rev: '1-demo-settings',
        savingsAccounts: accounts,
        savingsBook: {
            placements: [
                { id: 'pl-cash', name: 'Наличные' },
                { id: 'pl-yandex', name: 'Яндекс Сейв', rate: 14 },
                { id: 'pl-sber', name: 'Сбер', rate: 12 },
            ],
            holdings: [
                { id: 'h-pillow-cash', accountId: 'acc-pillow', placementId: 'pl-cash', amount: 50000 },
                { id: 'h-pillow-yandex', accountId: 'acc-pillow', placementId: 'pl-yandex', amount: 120000 },
                { id: 'h-pillow-sber', accountId: 'acc-pillow', placementId: 'pl-sber', amount: 30000 },
                { id: 'h-car-yandex', accountId: 'acc-car', placementId: 'pl-yandex', amount: 10000 },
                { id: 'h-health-sber', accountId: 'acc-health', placementId: 'pl-sber', amount: 15000 },
            ],
        },
        showSavingsDifference: true,
    }
    const template: BudgetTemplateData = {
        categories: [
            { id: 'tmpl-pillow', name: 'Подушка', inDefault: true, children: [], savingsAccountId: 'acc-pillow' },
            { id: 'tmpl-life', name: 'Жизнь', inDefault: true, children: [] },
            { id: 'tmpl-car', name: 'Авто', inDefault: true, children: [], savingsAccountId: 'acc-car' },
            { id: 'tmpl-health', name: 'Медицина', inDefault: true, children: [], savingsAccountId: 'acc-health' },
        ],
    }
    const pulse = {
        document: { _id: demoPulseDocumentId, accountId: 'pocket-life', source: 'manual' as const, name: 'Ноябрь 2026', from_date: '13.11.2026', to_date: '15.12.2026' },
        mainValues: { total_budget: 42000, weekend_plan: 2000 },
        facts: Object.entries({
            '13.11.2026': 0, '14.11.2026': 2957.96, '15.11.2026': 2098,
            '16.11.2026': 250, '17.11.2026': 1366.98, '18.11.2026': 1791.92,
            '19.11.2026': 1858, '20.11.2026': 1107, '21.11.2026': 1811.01,
        }).map(([date, amount]) => ({ accountId: 'pocket-life', date: date.split('.').reverse().join('-'), amount })),
    }
    return { accounts, periods, settings, template, pulse }
}
