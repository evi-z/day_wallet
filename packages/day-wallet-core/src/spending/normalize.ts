import type {
    SpendingBank,
    SpendingBudgetEffect,
    SpendingFinancialAccount,
    SpendingMovementKind,
    SpendingNature,
    SpendingReviewState,
    SpendingLabel,
    SpendingSide,
    SpendingSideRole,
    SpendingSides,
    SpendingRule,
    SpendingTransactionData,
    NormalizedSpendingTransaction,
    SpendingPart,
    SpendingPartAction,
} from './types.ts'

export const legacyKindToNature = (kind?: SpendingMovementKind): SpendingNature => {
    switch (kind) {
        case 'purchase': return 'purchase'
        case 'external_transfer':
        case 'between_own':
        case 'card_top_up': return 'transfer'
        case 'refund': return 'refund'
        case 'fee': return 'fee'
        case 'interest': return 'interest'
        case 'cash_withdrawal': return 'cash'
        case 'income':
        case 'debit':
        default: return 'other'
    }
}

export const legacyActionToEffect = (action?: SpendingPartAction): SpendingBudgetEffect => {
    if (action === 'expense' || action === 'compensation' || action === 'income') return action
    return 'none'
}

export const isV2SpendingTransaction = (raw: SpendingTransactionData): boolean =>
    raw.schemaVersion === 2
    || raw.nature !== undefined
    || raw.reviewState !== undefined
    || raw.sides !== undefined
    || raw.effect !== undefined
    || raw.legacy !== undefined

const cleanText = (value?: string): string | undefined => {
    const text = value?.trim()
    return text ? text : undefined
}

export const normalizeSpendingSide = (side?: SpendingSide): SpendingSide | undefined => {
    if (!side) return undefined
    const result: SpendingSide = {}
    if (side.role) result.role = side.role
    const name = cleanText(side.name)
    if (name) result.name = name
    if (side.bankId) result.bankId = side.bankId
    const bankName = cleanText(side.bankName)
    if (bankName) result.bankName = bankName
    if (side.financialAccountId) result.financialAccountId = side.financialAccountId
    if (!Object.keys(result).length) result.role = 'unknown'
    return result
}

export const normalizeSpendingSides = (sides?: SpendingSides): SpendingSides => {
    const from = normalizeSpendingSide(sides?.from)
    const to = normalizeSpendingSide(sides?.to)
    return {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
    }
}

export const normalizeSpendingPart = (part: SpendingPart): SpendingPart & { effect: SpendingBudgetEffect } => {
    const effect = part.effect ?? legacyActionToEffect(part.action)
    return {
        ...part,
        effect,
    }
}

export const parseLegacyArrow = (text?: string): { fromName: string, toName: string } | undefined => {
    const value = cleanText(text)
    if (!value || !value.includes('→')) return undefined
    const parts = value.split('→').map(item => item.trim())
    if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined
    return { fromName: parts[0], toName: parts[1] }
}

const withLegacyBank = (side: SpendingSide, raw: SpendingTransactionData): SpendingSide => ({
    ...side,
    ...(raw.bankId ? { bankId: raw.bankId } : {}),
    ...(cleanText(raw.bankName) ? { bankName: cleanText(raw.bankName) } : {}),
})

/**
 * Осторожно выводит стороны только из явных полей старой записи.
 * Совпадение имён со справочниками не используется.
 */
export const inferLegacySides = (raw: SpendingTransactionData): SpendingSides => {
    const title = cleanText(raw.title)
    const route = cleanText(raw.route)
    const arrow = parseLegacyArrow(title) ?? parseLegacyArrow(route)

    if (raw.kind === 'external_transfer') {
        if (arrow) {
            const outgoing = raw.amount < 0
            const incoming = raw.amount > 0
            if (outgoing) {
                return {
                    from: { role: 'own', name: arrow.fromName },
                    to: withLegacyBank({ role: 'external', name: arrow.toName }, raw),
                }
            }
            if (incoming) {
                return {
                    from: withLegacyBank({ role: 'external', name: arrow.fromName }, raw),
                    to: { role: 'own', name: arrow.toName },
                }
            }
            return {
                from: { role: 'external', name: arrow.fromName },
                to: withLegacyBank({ role: 'external', name: arrow.toName }, raw),
            }
        }
        const outgoing = raw.amount < 0
        const incoming = raw.amount > 0
        if (outgoing) {
            return {
                from: { role: 'own', ...(route ? { name: route } : {}) },
                // Старый title часто был просто текстом операции. Не выдаём его
                // за имя получателя без явной стрелки.
                to: withLegacyBank({ role: 'unknown' }, raw),
            }
        }
        if (incoming) {
            return {
                from: withLegacyBank({ role: 'unknown' }, raw),
                to: { role: 'own', ...(route ? { name: route } : {}) },
            }
        }
        return {
            from: withLegacyBank({ role: 'unknown' }, raw),
            to: { role: 'own', ...(route ? { name: route } : {}) },
        }
    }

    if (raw.kind === 'between_own') {
        if (arrow) {
            return {
                from: { role: 'own', name: arrow.fromName },
                to: { role: 'own', name: arrow.toName },
            }
        }
        return { from: { role: 'own' }, to: { role: 'own' } }
    }

    if (raw.kind === 'card_top_up') {
        if (arrow) {
            return {
                from: { role: 'own', name: arrow.fromName },
                to: { role: 'own', name: arrow.toName },
            }
        }
        // Без данных о сторонах не утверждаем внутренний перевод.
        return {}
    }

    // Для остальных банковских типов сторона из route сохраняется без роли:
    // банковский тип не доказывает принадлежность денег.
    if (!route) return {}
    if (raw.amount < 0) return { from: { name: route } }
    if (raw.amount > 0) return { to: { name: route } }
    return {}
}

const legacyLabelAutoTopUp = () => ({
    id: 'label-auto-top-up',
    name: 'Автопополнение',
    source: 'migration' as const,
})

const normalizeLabels = (labels: SpendingTransactionData['labels']) =>
    (labels ?? [])
        .filter((label): label is NonNullable<typeof label> => !!label && typeof label === 'object' && !!label.name)
        .map(label => ({ ...label, name: label.name.trim() }))
        .filter(label => !!label.name)

export const normalizeSpendingTransaction = (
    raw: SpendingTransactionData,
): NormalizedSpendingTransaction => {
    if (isV2SpendingTransaction(raw)) {
        const nature = raw.nature ?? legacyKindToNature(raw.kind ?? raw.legacy?.kind)
        const parts = (raw.parts ?? []).map(normalizeSpendingPart)
        let reviewState: SpendingReviewState = raw.reviewState
            ?? (raw.decision ? legacyDecisionReviewState(raw.decision.state) : (raw.effect || parts.length ? 'resolved' : 'review'))
        let effect = raw.effect
        if (reviewState === 'review') {
            effect = undefined
        } else if (reviewState === 'resolved' && !parts.length && effect === undefined) {
            effect = 'none'
        }
        return {
            ...raw,
            schemaVersion: 2,
            sides: normalizeSpendingSides(raw.sides),
            nature,
            reviewState,
            ...(effect !== undefined ? { effect } : {}),
            parts,
            labels: normalizeLabels(raw.labels),
        }
    }

    // Чтение документа v1 без изменения исходных полей.
    const nature = legacyKindToNature(raw.kind)
    const decision = raw.decision ?? { state: 'review' as const }
    const sides = normalizeSpendingSides(raw.sides ?? inferLegacySides(raw))
    const rawParts = (decision.parts ?? []).map(normalizeSpendingPart)
    let reviewState: SpendingReviewState
    let effect: SpendingBudgetEffect | undefined
    let remainder = decision.remainder

    switch (decision.state) {
        case 'review':
            reviewState = 'review'
            break
        case 'partial':
            reviewState = 'partial'
            remainder = 'review'
            break
        case 'resolved':
            reviewState = 'resolved'
            if (!rawParts.length) effect = 'none'
            break
        case 'transfer':
        case 'ignore':
            reviewState = 'resolved'
            effect = 'none'
            remainder = undefined
            break
        default:
            reviewState = 'review'
            effect = undefined
            remainder = undefined
    }

    const labels = normalizeLabels(raw.labels)
    if (raw.kind === 'card_top_up' && !labels.some(label => label.name === 'Автопополнение')) {
        labels.push(legacyLabelAutoTopUp())
    }

    const legacyEffectNone = decision.state === 'transfer' || decision.state === 'ignore'
    const normalizedParts = reviewState === 'review' || legacyEffectNone ? [] : rawParts

    return {
        ...raw,
        schemaVersion: 2,
        sides,
        nature,
        reviewState,
        ...(effect !== undefined ? { effect } : {}),
        parts: normalizedParts,
        labels,
        ...(remainder ? { remainder } : {}),
    }
}

const legacyDecisionReviewState = (state: NonNullable<SpendingTransactionData['decision']>['state']): SpendingReviewState => {
    if (state === 'review') return 'review'
    if (state === 'partial') return 'partial'
    if (state === 'resolved') return 'resolved'
    return 'resolved'
}

export const spendingPartEffect = (part: SpendingPart): SpendingBudgetEffect =>
    part.effect ?? legacyActionToEffect(part.action)

export const spendingTransactionParts = (tx: SpendingTransactionData): Array<SpendingPart & { effect: SpendingBudgetEffect }> => {
    const normalized = normalizeSpendingTransaction(tx)
    if (normalized.reviewState === 'review') return []
    if (normalized.parts.length) return normalized.parts as Array<SpendingPart & { effect: SpendingBudgetEffect }>
    if (normalized.reviewState === 'resolved' && normalized.effect && normalized.effect !== 'none') {
        return [{
            id: `implicit-${normalized.id}`,
            effect: normalized.effect,
            amount: Math.round(Math.abs(Number(normalized.amount) || 0) * 100) / 100,
            accrualDate: normalized.date,
        }]
    }
    return []
}

export const spendingTransactionEffects = (tx: SpendingTransactionData): SpendingBudgetEffect[] => {
    const normalized = normalizeSpendingTransaction(tx)
    if (normalized.reviewState === 'review') return []
    const effects = new Set<SpendingBudgetEffect>()
    for (const part of spendingTransactionParts(normalized)) effects.add(part.effect)
    if (normalized.reviewState === 'resolved' && !normalized.parts.length && normalized.effect) {
        effects.add(normalized.effect)
    }
    return [...effects]
}

export const isOwnSide = (side?: SpendingSide): boolean => side?.role === 'own'

export const isInternalTransfer = (tx: SpendingTransactionData): boolean => {
    const normalized = normalizeSpendingTransaction(tx)
    return normalized.nature === 'transfer'
        && isOwnSide(normalized.sides.from)
        && isOwnSide(normalized.sides.to)
}

const isKnownSide = (side?: SpendingSide): boolean => {
    if (!side) return false
    if (side.role === 'unknown') return false
    if (side.name || side.financialAccountId || side.bankId || side.bankName) return true
    return side.role === 'own' || side.role === 'external'
}

/** Неполные стороны важны для перевода и явно неизвестной стороны. */
export const hasIncompleteSpendingSides = (tx: SpendingTransactionData): boolean => {
    const normalized = normalizeSpendingTransaction(tx)
    const from = normalized.sides.from
    const to = normalized.sides.to
    const explicitlyIncomplete = from?.role === 'unknown' || to?.role === 'unknown'
    if (normalized.nature === 'transfer') {
        return explicitlyIncomplete || !isKnownSide(from) || !isKnownSide(to)
    }
    return explicitlyIncomplete || (!!from !== !!to && (!!from || !!to) && !isKnownSide(from ?? to))
}

/**
 * Предложение бюджетного эффекта. Это не запись решения: пользователь видит
 * предложение в редакторе и может выбрать другой эффект до сохранения.
 */
export const suggestSpendingEffect = (tx: SpendingTransactionData): SpendingBudgetEffect | undefined => {
    const normalized = normalizeSpendingTransaction(tx)
    if (isInternalTransfer(normalized)) return 'none'
    if (normalized.nature === 'refund' && normalized.amount > 0) return 'compensation'
    if (normalized.nature === 'interest' && normalized.amount > 0) return 'income'
    if (normalized.nature === 'purchase' && normalized.amount < 0) return 'expense'
    if (normalized.nature === 'fee' && normalized.amount < 0) return 'expense'
    return undefined
}

export const spendingV2PersistedFields = (tx: SpendingTransactionData) => {
    const normalized = normalizeSpendingTransaction(tx)
    return {
        schemaVersion: 2 as const,
        sides: normalized.sides,
        nature: normalized.nature,
        reviewState: normalized.reviewState,
        ...(normalized.effect !== undefined ? { effect: normalized.effect } : {}),
        parts: normalized.parts.map(part => ({
            id: part.id,
            effect: spendingPartEffect(part),
            amount: part.amount,
            accrualDate: part.accrualDate,
            ...(part.accountId ? { accountId: part.accountId } : {}),
            ...(part.articleId ? { articleId: part.articleId } : {}),
        })),
        ...(normalized.remainder ? { remainder: normalized.remainder } : {}),
        labels: normalized.labels,
        ...(normalized.comment !== undefined ? { comment: normalized.comment } : {}),
    }
}

export const resolveSpendingLabels = (
    tx: SpendingTransactionData,
    rules?: SpendingRule[],
): SpendingLabel[] => {
    const normalized = normalizeSpendingTransaction(tx)
    const labels = [...normalized.labels]
    const seen = new Set(labels.map(label => label.name.trim().toLowerCase()))
    const norm = (value?: string) => value?.trim().toLowerCase() ?? ''
    for (const rule of rules ?? []) {
        if (rule.enabled === false) continue
        const match = rule.match ?? {}
        if (match.nature && normalized.nature !== match.nature) continue
        if (match.fromName && norm(normalized.sides.from?.name) !== norm(match.fromName)) continue
        if (match.toName && norm(normalized.sides.to?.name) !== norm(match.toName)) continue
        if (match.fromFinancialAccountId && normalized.sides.from?.financialAccountId !== match.fromFinancialAccountId) continue
        if (match.toFinancialAccountId && normalized.sides.to?.financialAccountId !== match.toFinancialAccountId) continue
        const labelText = rule.label?.trim()
        if (!labelText || seen.has(labelText.toLowerCase())) continue
        seen.add(labelText.toLowerCase())
        labels.push({ id: `rule:${rule.id}`, name: labelText, source: 'rule', ruleId: rule.id })
    }
    return labels
}

export const bankLabel = (side: SpendingSide): string | undefined =>
    side.bankName ?? side.bankId

export const financialAccountById = (
    accounts: SpendingFinancialAccount[] | undefined,
    id?: string,
): SpendingFinancialAccount | undefined =>
    id ? accounts?.find(account => account.id === id) : undefined
