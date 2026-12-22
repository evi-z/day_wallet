import { formatMoney } from 'src/domain/budget/format'
import { SPENDING_ACTION_LABELS } from 'src/domain/spending/labels'
import { roundSpendingMoney } from 'src/domain/spending/calc'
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
    parts: SpendingPart[] = transaction.decision?.parts ?? [],
): string => {
    const bank = formatSignedMoney(transaction.amount)
    const actions = [...new Set(parts.map(part => SPENDING_ACTION_LABELS[part.action]))].join(', ')
    return `Банковская сумма ${bank}, а решение «${actions}» противоположно банковскому знаку. Покажем обе величины; проверьте, не учтена ли вторая сторона перевода.`
}
