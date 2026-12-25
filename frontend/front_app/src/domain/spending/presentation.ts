import type { SpendingBank, SpendingMovementKind, SpendingTransactionData } from './types.ts'

export type BankDisplay = 'icon' | 'both' | 'name'

export const bankNames: Record<SpendingBank, string> = {
    sber: 'Сбер', tbank: 'Т-Банк', alfa: 'Альфа-Банк', yandex: 'Яндекс Банк', ozon: 'Ozon Банк', wb: 'WB Банк',
}

const movements = {
    purchase: { icon: 'shopping_bag', tone: 'purchase' },
    between_own: { icon: 'swap_horiz', tone: 'internal' },
    card_top_up: { icon: 'add_card', tone: 'internal' },
    income: { icon: 'south', tone: 'credit' },
    interest: { icon: 'percent', tone: 'credit' },
    refund: { icon: 'undo', tone: 'credit' },
    fee: { icon: 'receipt_long', tone: 'debit' },
    cash_withdrawal: { icon: 'payments', tone: 'debit' },
    debit: { icon: 'do_not_disturb_on', tone: 'debit' },
} satisfies Record<Exclude<SpendingMovementKind, 'external_transfer'>, { icon: string, tone: string }>

export function movement(tx: Pick<SpendingTransactionData, 'kind' | 'amount'>) {
    if (tx.kind === 'external_transfer') {
        return tx.amount > 0 ? { icon: 'south_west', tone: 'external' } : { icon: 'north_east', tone: 'external' }
    }
    return movements[tx.kind] ?? { icon: 'help', tone: 'internal' }
}
