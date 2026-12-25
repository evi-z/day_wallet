import { formatMoney } from 'src/domain/budget/format'
import { SPENDING_EFFECT_LABELS } from 'src/domain/spending/labels'
import { roundSpendingMoney } from 'src/domain/spending/calc'
import { normalizeSpendingTransaction, spendingPartEffect } from 'src/domain/spending/normalize'
import type {
    SpendingPart,
    SpendingTransactionData,
} from 'src/domain/spending/types'

export const formatSignedMoney = (value: number): string => {
    const rounded = roundSpendingMoney(value)
    if (rounded > 0) return `+${formatMoney(rounded)}`
    if (rounded < 0) return `−${formatMoney(Math.abs(rounded))}`
    return formatMoney(0)
}

export const formatShortDate = (iso?: string): string => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
    const [, month, day] = iso.split('-')
    return `${day}.${month}`
}

const MONTHS_GENITIVE = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
]

export const formatDayTitle = (iso?: string): string => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
    const [year, month, day] = iso.split('-').map(Number)
    const monthName = MONTHS_GENITIVE[(month ?? 1) - 1] ?? ''
    return `${day} ${monthName} ${year}`
}

export const formatDayShort = (iso?: string): string => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
    const [year, month, day] = iso.split('-').map(Number)
    const monthName = MONTHS_GENITIVE[(month ?? 1) - 1] ?? ''
    return `${day} ${monthName}`
}

export const decisionMismatchText = (
    transaction: SpendingTransactionData,
    parts: SpendingPart[] = normalizeSpendingTransaction(transaction).parts ?? [],
): string => {
    const normalized = normalizeSpendingTransaction(transaction)
    const bank = formatSignedMoney(normalized.amount)
    const effects = [...new Set(parts.map(part => SPENDING_EFFECT_LABELS[spendingPartEffect(part)]))].join(', ')
    return `Банковская сумма ${bank}, а решение «${effects}» противоположно банковскому знаку. Покажем обе величины; проверьте, не учтена ли вторая сторона перевода.`
}
