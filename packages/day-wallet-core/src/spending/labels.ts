import type {
    SpendingBudgetEffect,
    SpendingMovementKind,
    SpendingNature,
    SpendingPartAction,
    SpendingTransactionData,
} from './types.ts'
import { normalizeSpendingTransaction, spendingTransactionEffects, spendingTransactionParts } from './normalize.ts'

/** Подписи старой модели оставлены для чтения исторических выгрузок и миграции. */
export const SPENDING_MOVEMENT_KIND_LABELS: Record<SpendingMovementKind, string> = {
    purchase: 'Покупка',
    external_transfer: 'Внешний перевод',
    between_own: 'Между своими',
    card_top_up: 'Автопополнение карты',
    interest: 'Проценты',
    income: 'Поступление',
    refund: 'Возврат',
    fee: 'Комиссия',
    cash_withdrawal: 'Снятие наличных',
    debit: 'Списание',
}

export const SPENDING_MOVEMENT_KINDS = Object.keys(SPENDING_MOVEMENT_KIND_LABELS) as SpendingMovementKind[]

export const SPENDING_NATURE_LABELS: Record<SpendingNature, string> = {
    purchase: 'Покупка',
    transfer: 'Перевод',
    refund: 'Возврат',
    fee: 'Комиссия',
    interest: 'Проценты',
    cash: 'Наличные',
    other: 'Другое',
}

export const SPENDING_NATURES = Object.keys(SPENDING_NATURE_LABELS) as SpendingNature[]

export const SPENDING_EFFECT_LABELS: Record<SpendingBudgetEffect, string> = {
    expense: 'Расход',
    compensation: 'Компенсация',
    income: 'Доход',
    none: 'Без влияния',
}

export const SPENDING_EFFECTS = Object.keys(SPENDING_EFFECT_LABELS) as SpendingBudgetEffect[]

/** Совместимый экспорт для старых импортов; значения эффектов теперь включают «без влияния». */
export const SPENDING_ACTION_LABELS: Record<SpendingPartAction | SpendingBudgetEffect, string> = SPENDING_EFFECT_LABELS

export const SPENDING_PART_ACTIONS: SpendingPartAction[] = ['expense', 'compensation', 'income']

export const SPENDING_REVIEW_LABELS = {
    review: 'К разбору',
    partial: 'Частично разобрано',
    resolved: 'Разобрано',
} as const

export const SPENDING_SIDE_ROLE_LABELS = {
    own: 'Мой счёт',
    external: 'Внешний участник',
    unknown: 'Неизвестная сторона',
} as const

export const spendingDecisionStateLabel = (tx: SpendingTransactionData): string => {
    const normalized = normalizeSpendingTransaction(tx)
    if (normalized.reviewState === 'review') return SPENDING_REVIEW_LABELS.review
    if (normalized.reviewState === 'partial') return SPENDING_REVIEW_LABELS.partial
    const parts = spendingTransactionParts(normalized)
    if (parts.length > 1) return `${parts.length} части`
    if (parts.length === 1) return SPENDING_EFFECT_LABELS[parts[0]!.effect]
    const effect = normalized.effect ?? spendingTransactionEffects(normalized)[0]
    if (effect) return SPENDING_EFFECT_LABELS[effect]
    return SPENDING_REVIEW_LABELS.resolved
}
