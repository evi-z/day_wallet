import type {
    SpendingMovementKind,
    SpendingPartAction,
    SpendingTransactionData,
} from './types.ts'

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

export const SPENDING_ACTION_LABELS: Record<SpendingPartAction, string> = {
    expense: 'Расход',
    compensation: 'Компенсация',
    income: 'Поступление',
}

export const SPENDING_PART_ACTIONS: SpendingPartAction[] = ['expense', 'compensation', 'income']

export const spendingDecisionStateLabel = (transaction: SpendingTransactionData): string => {
    const state = transaction.decision?.state ?? 'review'
    if (state === 'review') return 'К разбору'
    if (state === 'transfer') return 'Перевод себе'
    if (state === 'ignore') return 'Не учитывать'
    if (state === 'partial') return 'К разбору частично'
    const parts = transaction.decision?.parts ?? []
    if (!parts.length) return 'К разбору'
    if (parts.length > 1) return `${parts.length} части`
    return SPENDING_ACTION_LABELS[parts[0]!.action]
}
