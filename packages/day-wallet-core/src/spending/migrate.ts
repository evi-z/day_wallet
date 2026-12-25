import type {
    ExpenseAccount,
    SpendingBudgetEffect,
    SpendingDecision,
    SpendingLabel,
    SpendingLegacySnapshot,
    SpendingPart,
    SpendingReviewState,
    SpendingTransactionData,
} from './types.ts'
import {
    inferLegacySides,
    isV2SpendingTransaction,
    legacyActionToEffect,
    legacyKindToNature,
    normalizeSpendingTransaction,
    normalizeSpendingSides,
    spendingTransactionParts,
} from './normalize.ts'
import { calcSpendingSummary, isUnreviewedTransaction, roundSpendingMoney, type SpendingSummary } from './calc.ts'
import {
    calcLegacySummarySnapshot,
    legacyPulseDays,
    legacyPulseTotal,
    type LegacyPulseDays,
    type SummarySnapshot,
} from './legacy.ts'
import { pulseDays as calcPulseDays, pulseTotal, type PulseFact, type PulsePeriod } from '../pulseFacts.ts'

export type SpendingMigrationIssue = {
    code: string
    message: string
    ambiguous: boolean
}

export type SpendingMigrationResult = {
    transaction: SpendingTransactionData
    issues: SpendingMigrationIssue[]
}

const clone = <T>(value: T): T => {
    if (value === undefined) return value
    try {
        return structuredClone(value)
    } catch {
        return JSON.parse(JSON.stringify(value)) as T
    }
}

const legacySnapshot = (raw: SpendingTransactionData): SpendingLegacySnapshot | undefined => {
    const hasOldFields = raw.kind !== undefined
        || raw.route !== undefined
        || raw.bankId !== undefined
        || raw.bankName !== undefined
        || raw.decision !== undefined
    if (!hasOldFields) return raw.legacy
    const snapshot: SpendingLegacySnapshot = {}
    if (raw.kind !== undefined) snapshot.kind = raw.kind
    if (raw.route !== undefined) snapshot.route = raw.route
    if (raw.bankId !== undefined) snapshot.bankId = raw.bankId
    if (raw.bankName !== undefined) snapshot.bankName = raw.bankName
    if (raw.decision !== undefined) snapshot.decision = clone(raw.decision)
    return snapshot
}

const stripLegacyTopLevel = (raw: SpendingTransactionData): SpendingTransactionData => {
    const copy = { ...raw }
    delete copy.kind
    delete copy.route
    delete copy.bankId
    delete copy.bankName
    delete copy.decision
    delete copy.parts
    delete copy.effect
    delete copy.reviewState
    delete copy.remainder
    delete copy.labels
    delete copy.sides
    delete copy.nature
    delete copy.schemaVersion
    return copy
}

const canonicalPart = (part: SpendingPart): SpendingPart & { effect: SpendingBudgetEffect } => {
    const effect = part.effect ?? legacyActionToEffect(part.action)
    return {
        id: part.id,
        effect,
        amount: roundSpendingMoney(Math.max(0, Number(part.amount) || 0)),
        accrualDate: part.accrualDate,
        ...(part.accountId ? { accountId: part.accountId } : {}),
        ...(part.articleId ? { articleId: part.articleId } : {}),
    }
}

const autoTopUpLabel = (): SpendingLabel => ({
    id: 'label-auto-top-up',
    name: 'Автопополнение',
    source: 'migration',
})

const hasKnownTransferSides = (raw: SpendingTransactionData, sides: ReturnType<typeof normalizeSpendingSides>): boolean => {
    const from = sides.from
    const to = sides.to
    return !!from && !!to && !(from.role === 'unknown' && !from.name)
        && !(to.role === 'unknown' && !to.name)
}

/**
 * Переносит одну операцию v1 в модель v2, сохраняя исходные поля в legacy.
 * Чистая функция: запись в БД выполняет отдельный CLI-мигратор.
 */
export const migrateSpendingTransaction = (raw: SpendingTransactionData): SpendingMigrationResult => {
    if (isV2SpendingTransaction(raw)) {
        const normalized = normalizeSpendingTransaction(raw)
        return {
            transaction: {
                ...stripLegacyTopLevel(normalized),
                schemaVersion: 2,
                sides: normalized.sides,
                nature: normalized.nature,
                reviewState: normalized.reviewState,
                ...(normalized.effect !== undefined ? { effect: normalized.effect } : {}),
                parts: normalized.parts.map(canonicalPart),
                ...(normalized.remainder ? { remainder: normalized.remainder } : {}),
                labels: normalized.labels,
                ...(raw.legacy ? { legacy: clone(raw.legacy) } : {}),
            },
            issues: [],
        }
    }

    const issues: SpendingMigrationIssue[] = []
    const issue = (code: string, message: string, ambiguous = false) => {
        if (!issues.some(item => item.code === code && item.message === message)) {
            issues.push({ code, message, ambiguous })
        }
    }

    const legacyKind = raw.kind
    if (!legacyKind) {
        issue('missing_kind', 'В старой записи не указан банковский тип', true)
    }
    const nature = legacyKindToNature(legacyKind)
    const sides = normalizeSpendingSides(inferLegacySides(raw))
    const decision = raw.decision as SpendingDecision | undefined
    const decisionState = decision?.state
    let reviewState: SpendingReviewState = 'review'
    let effect: SpendingTransactionData['effect']
    let parts: SpendingPart[] = []
    let remainder: SpendingTransactionData['remainder']
    const labels: SpendingLabel[] = raw.labels ? clone(raw.labels) : []

    // Без явной стрелки старый title не доказывает имя внешней стороны. Оставляем
    // запись рабочей, но явно просим проверить автоматически выведенный маршрут.
    if (legacyKind === 'external_transfer'
        && !raw.title?.includes('→')
        && !raw.route?.includes('→')) {
        issue('inferred_transfer_sides', 'Стороны внешнего перевода выведены из старых полей; проверьте маршрут', true)
    }

    if (!decisionState) {
        issue('missing_decision', 'В старой записи нет решения пользователя; запись оставлена к разбору', true)
        reviewState = 'review'
    } else if (decisionState === 'review') {
        issue('legacy_review', 'Запись уже была к разбору; сохранена к разбору', true)
        reviewState = 'review'
    } else if (decisionState === 'partial') {
        issue('legacy_partial', 'Запись была частично разобрана; остаток оставлен к разбору', true)
        reviewState = 'partial'
        parts = (decision?.parts ?? []).map(canonicalPart)
        remainder = 'review'
    } else if (decisionState === 'resolved') {
        const sourceParts = decision?.parts ?? []
        const mapped = sourceParts.map(part => {
            if (part.action && !['expense', 'compensation', 'income'].includes(part.action)) {
                issue('unknown_part_action', `Неизвестный эффект части ${part.action}; часть не влияет на итог`, true)
            }
            return canonicalPart(part)
        })
        const hasUnknownAction = sourceParts.some(part => part.action && !['expense', 'compensation', 'income'].includes(part.action))
        if (hasUnknownAction) {
            reviewState = 'review'
            parts = []
        } else {
            reviewState = 'resolved'
            parts = mapped
            if (!parts.length) {
                effect = 'none'
                issue('resolved_without_parts', 'Разобранная запись без частей сохранена как «без влияния»', false)
            }
            if (decision?.remainder) remainder = decision.remainder
        }
    } else if (decisionState === 'transfer') {
        reviewState = 'resolved'
        effect = 'none'
        if (legacyKind === 'card_top_up' || legacyKind === 'between_own' || legacyKind === 'external_transfer') {
            if (!hasKnownTransferSides(raw, sides)) {
                issue('incomplete_sides', 'У перевода неполные стороны; эффект «без влияния» сохранён по старому решению', false)
            }
        }
    } else if (decisionState === 'ignore') {
        reviewState = 'resolved'
        effect = 'none'
    } else {
        issue('unknown_decision_state', `Неизвестное состояние решения ${String(decisionState)}; запись оставлена к разбору`, true)
        reviewState = 'review'
    }

    if (legacyKind === 'card_top_up' && !labels.some(label => label.name === 'Автопополнение')) {
        labels.push(autoTopUpLabel())
    }

    const legacy = legacySnapshot(raw)
    const base = stripLegacyTopLevel(raw)
    const transaction: SpendingTransactionData = {
        ...base,
        schemaVersion: 2,
        sides,
        nature,
        reviewState,
        ...(effect !== undefined ? { effect } : {}),
        parts: parts.map(canonicalPart),
        ...(remainder ? { remainder } : {}),
        labels,
        ...(legacy ? { legacy } : {}),
    }
    return { transaction, issues }
}

export const migrateSpendingTransactions = (raws: SpendingTransactionData[]) =>
    raws.map(raw => ({ original: raw, ...migrateSpendingTransaction(raw) }))

const emptyBucket = () => ({ expenses: 0, compensations: 0, net: 0 })

export const snapshotSummary = (summary: SpendingSummary): SummarySnapshot => {
    const accounts = Object.fromEntries(summary.accounts.map(account => [account.id, {
        expenses: roundSpendingMoney(account.bucket.expenses),
        compensations: roundSpendingMoney(account.bucket.compensations),
        net: roundSpendingMoney(account.bucket.net),
    }]))
    const days = Object.fromEntries(summary.days.map(day => [day.date, {
        accounts: Object.fromEntries(summary.accounts.map(account => {
            const bucket = day.accounts[account.id] ?? emptyBucket()
            return [account.id, {
                expenses: roundSpendingMoney(bucket.expenses),
                compensations: roundSpendingMoney(bucket.compensations),
                net: roundSpendingMoney(bucket.net),
            }]
        })),
        withoutAccount: {
            expenses: roundSpendingMoney(day.withoutAccount.expenses),
            compensations: roundSpendingMoney(day.withoutAccount.compensations),
            net: roundSpendingMoney(day.withoutAccount.net),
        },
        income: roundSpendingMoney(day.income),
        unreviewedDebits: roundSpendingMoney(day.unreviewedDebits),
        unreviewedCredits: roundSpendingMoney(day.unreviewedCredits),
        unreviewedCount: day.unreviewedItems.length,
    }]))
    return {
        accountIds: [...summary.accountIds],
        accounts,
        withoutAccount: {
            expenses: roundSpendingMoney(summary.withoutAccount.expenses),
            compensations: roundSpendingMoney(summary.withoutAccount.compensations),
            net: roundSpendingMoney(summary.withoutAccount.net),
        },
        days,
        totals: {
            expenses: roundSpendingMoney(summary.totals.expenses),
            compensations: roundSpendingMoney(summary.totals.compensations),
            net: roundSpendingMoney(summary.totals.net),
            income: roundSpendingMoney(summary.totals.income),
            unreviewedDebits: roundSpendingMoney(summary.totals.unreviewedDebits),
            unreviewedCredits: roundSpendingMoney(summary.totals.unreviewedCredits),
            unreviewedCount: summary.totals.unreviewedCount,
        },
    }
}

const deepDifferences = (left: unknown, right: unknown, path = '', result: string[] = []): string[] => {
    if (result.length >= 25) return result
    if (left === right) return result
    const bothObjects = left && right && typeof left === 'object' && typeof right === 'object' && !Array.isArray(left) && !Array.isArray(right)
    if (bothObjects) {
        const leftObj = left as Record<string, unknown>
        const rightObj = right as Record<string, unknown>
        for (const key of [...new Set([...Object.keys(leftObj), ...Object.keys(rightObj)])].sort()) {
            deepDifferences(leftObj[key], rightObj[key], path ? `${path}.${key}` : key, result)
            if (result.length >= 25) return result
        }
        return result
    }
    if (Array.isArray(left) && Array.isArray(right)) {
        if (left.length !== right.length) {
            result.push(`${path}: длина ${left.length} ≠ ${right.length}`)
            return result
        }
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
            deepDifferences(left[i], right[i], `${path}[${i}]`, result)
            if (result.length >= 25) return result
        }
        return result
    }
    result.push(`${path}: ${JSON.stringify(left)} ≠ ${JSON.stringify(right)}`)
    return result
}

const snapshotPulse = (days: LegacyPulseDays): Record<string, { spending: number; pending: number }> =>
    Object.fromEntries(Object.entries(days).map(([date, day]) => [date, {
        spending: roundSpendingMoney(day.spending),
        pending: day.pending,
    }]))

export type SpendingMigrationComparison = {
    ok: boolean
    summary: {
        ok: boolean
        differences: string[]
        oldTotals: SummarySnapshot['totals']
        newTotals: SummarySnapshot['totals']
    }
    pulse: {
        ok: boolean
        differences: string[]
        accountsChecked: number
        periodsChecked: number
    }
}

export const compareSpendingMigration = (
    oldTransactions: SpendingTransactionData[],
    newTransactions: SpendingTransactionData[],
    accounts: ExpenseAccount[],
    options: {
        facts?: PulseFact[]
        periods?: Array<PulsePeriod & { accountId: string; source: 'manual' | 'spending'; from_date: string; to_date: string }>
    } = {},
): SpendingMigrationComparison => {
    const oldSummary = calcLegacySummarySnapshot(oldTransactions, accounts)
    const newSummary = snapshotSummary(calcSpendingSummary(newTransactions, accounts))
    const summaryDifferences = deepDifferences(oldSummary, newSummary)
    const summaryOk = summaryDifferences.length === 0

    const facts = options.facts ?? []
    const periods = options.periods ?? []
    const accountIds = [...new Set([
        ...accounts.map(account => account.id),
        ...periods.map(period => period.accountId),
    ])]
    const pulseDifferences: string[] = []
    for (const accountId of accountIds) {
        const oldDays = snapshotPulse(legacyPulseDays(accountId, facts, oldTransactions))
        const newDays = snapshotPulse(calcPulseDays(accountId, facts, newTransactions))
        deepDifferences(oldDays, newDays, `pulse[${accountId}]`, pulseDifferences)
        if (pulseDifferences.length >= 25) break
    }
    for (const period of periods) {
        const oldTotal = legacyPulseTotal(legacyPulseDays(period.accountId, facts, oldTransactions), period)
        const newTotal = pulseTotal(calcPulseDays(period.accountId, facts, newTransactions), period)
        if (Math.abs(oldTotal - newTotal) > 0.004) {
            pulseDifferences.push(`period[${period._id ?? period.from_date}:${period.accountId}] total: ${oldTotal} ≠ ${newTotal}`)
            if (pulseDifferences.length >= 25) break
        }
    }

    const pulseOk = pulseDifferences.length === 0
    return {
        ok: summaryOk && pulseOk,
        summary: {
            ok: summaryOk,
            differences: summaryDifferences,
            oldTotals: oldSummary.totals,
            newTotals: newSummary.totals,
        },
        pulse: {
            ok: pulseOk,
            differences: pulseDifferences,
            accountsChecked: accountIds.length,
            periodsChecked: periods.length,
        },
    }
}

/** Краткая сводка для отчёта миграции. */
export const summarizeMigrationIssues = (
    results: Array<{ issues: SpendingMigrationIssue[] }>,
): { ambiguousTransactions: number; issuesByCode: Record<string, number> } => {
    let ambiguousTransactions = 0
    const issuesByCode: Record<string, number> = {}
    for (const result of results) {
        if (result.issues.some(issue => issue.ambiguous)) ambiguousTransactions += 1
        for (const issue of result.issues) {
            issuesByCode[issue.code] = (issuesByCode[issue.code] ?? 0) + 1
        }
    }
    return { ambiguousTransactions, issuesByCode }
}

export const spendingTransactionIsUnreviewed = isUnreviewedTransaction
export const spendingTransactionPartsForMigration = spendingTransactionParts
