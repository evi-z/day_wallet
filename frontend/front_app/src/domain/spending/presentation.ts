import type { SpendingBank, SpendingSide, SpendingTransactionData } from './types.ts'
import { isInternalTransfer, normalizeSpendingTransaction, spendingPartEffect, hasIncompleteSpendingSides } from './normalize.ts'
import type { SpendingPart } from './types.ts'

export type BankDisplay = 'icon' | 'both' | 'name'

export const bankNames: Record<SpendingBank, string> = {
    sber: 'Сбер', tbank: 'Т-Банк', alfa: 'Альфа-Банк', yandex: 'Яндекс Банк', ozon: 'Ozon Банк', wb: 'WB Банк',
}

const natureIcons = {
    purchase: { icon: 'shopping_bag', tone: 'purchase' },
    transfer: { icon: 'swap_horiz', tone: 'internal' },
    refund: { icon: 'undo', tone: 'credit' },
    fee: { icon: 'receipt_long', tone: 'debit' },
    interest: { icon: 'percent', tone: 'credit' },
    cash: { icon: 'payments', tone: 'debit' },
    other: { icon: 'help', tone: 'internal' },
} as const

export function movement(tx: SpendingTransactionData) {
    const normalized = normalizeSpendingTransaction(tx)
    if (normalized.nature === 'transfer' && !isInternalTransfer(normalized)) {
        return normalized.amount > 0 ? { icon: 'south_west', tone: 'external' } : { icon: 'north_east', tone: 'external' }
    }
    return natureIcons[normalized.nature] ?? natureIcons.other
}

export const sideLabel = (side?: SpendingSide): string => {
    if (!side) return ''
    if (side.name) return side.name
    if (side.financialAccountId) return 'Финансовый счёт'
    if (side.role === 'own') return 'Мой счёт'
    if (side.role === 'external') return 'Внешний участник'
    return ''
}

export const sidesSummary = (tx: SpendingTransactionData): string => {
    const normalized = normalizeSpendingTransaction(tx)
    const from = sideLabel(normalized.sides.from)
    const to = sideLabel(normalized.sides.to)
    if (!from && !to) return ''
    const transfer = normalized.nature === 'transfer'
    if (transfer || normalized.sides.from?.role === 'unknown' || normalized.sides.to?.role === 'unknown') {
        return `${from || '?'} → ${to || '?'}`
    }
    return [from, to].filter(Boolean).join(' → ')
}

export const sidesIncomplete = (tx: SpendingTransactionData): boolean => hasIncompleteSpendingSides(tx)

export const sideBank = (side?: SpendingSide): { label: string, bankId?: SpendingBank, bankName?: string } | undefined => {
    if (!side) return undefined
    if (side.bankId) return { label: bankNames[side.bankId] ?? side.bankId, bankId: side.bankId }
    if (side.bankName) return { label: side.bankName, bankName: side.bankName }
    return undefined
}

export const partEffect = (part: SpendingPart) => spendingPartEffect(part)
