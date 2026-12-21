import { formatMoney } from 'src/domain/budget/format'
import { SPENDING_ACTION_LABELS } from 'src/domain/spending/labels'
import {
    isUnreviewedTransaction,
    roundSpendingMoney,
    sumSpendingParts,
    transactionHasSignMismatch,
    transactionRemainder,
} from 'src/domain/spending/calc'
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

export const formatPartAmount = (part: SpendingPart): string => formatMoney(part.amount)

export const partSummary = (part: SpendingPart, pocketName: string): string => {
    const action = SPENDING_ACTION_LABELS[part.action]
    const amount = formatMoney(part.amount)
    if (part.action === 'income' && !part.pocketId) return `${action} · ${amount}`
    return `${action} · ${pocketName} · ${amount}`
}

export const decisionSummary = (
    transaction: SpendingTransactionData,
    pocketNameById: Map<string, string>,
): {
    lead: string
    amount?: number
    tail: string
    tooltip: string
    tone: 'review' | 'muted' | 'resolved'
    mismatch: boolean
    hasComment: boolean
} => {
    const decision = transaction.decision ?? { state: 'review' }
    const parts = decision.parts ?? []
    const mismatch = transactionHasSignMismatch(transaction)
    const hasComment = parts.some(part => !!part.comment?.trim())
    const pocketName = (part: SpendingPart) => part.pocketId
        ? (pocketNameById.get(part.pocketId) ?? 'Карман недоступен')
        : 'Без счёта'

    if (decision.state === 'review') {
        return {
            lead: 'К разбору', tail: '', tooltip: 'Операция ждёт решения',
            tone: 'review', mismatch, hasComment,
        }
    }
    if (decision.state === 'transfer') {
        return {
            lead: 'Перевод себе', tail: '', tooltip: 'Перевод себе не входит в расходы',
            tone: 'muted', mismatch, hasComment,
        }
    }
    if (decision.state === 'ignore') {
        return {
            lead: 'Не учитывать', tail: '', tooltip: 'Операция исключена из итогов',
            tone: 'muted', mismatch, hasComment,
        }
    }
    if (!parts.length) {
        return {
            lead: 'К разбору', tail: '', tooltip: 'Операция ждёт решения',
            tone: 'review', mismatch, hasComment,
        }
    }
    if (decision.state === 'partial' && transactionRemainder(transaction) > 0.004) {
        const total = sumSpendingParts(parts)
        const remainder = transactionRemainder(transaction)
        return {
            lead: `Частично · ${parts.length} ${parts.length === 1 ? 'часть' : 'части'}`,
            amount: total,
            tail: ` · осталось ${formatMoney(remainder)}`,
            tooltip: `${parts.map(part => partSummary(part, pocketName(part))).join(' + ')} · остаток ${formatMoney(remainder)} к разбору`,
            tone: 'review',
            mismatch,
            hasComment,
        }
    }

    if (parts.length === 1) {
        const part = parts[0]!
        const moved = part.accrualDate && part.accrualDate !== transaction.date
        const extra: string[] = []
        if (moved) extra.push(`зачтено ${formatShortDate(part.accrualDate)}`)
        if (part.article?.trim()) extra.push(`статья: ${part.article.trim()}`)
        if (part.comment?.trim()) extra.push(`комментарий: ${part.comment.trim()}`)
        return {
            lead: part.action === 'income' && !part.pocketId
                ? SPENDING_ACTION_LABELS[part.action]
                : `${SPENDING_ACTION_LABELS[part.action]} · ${pocketName(part)}`,
            amount: part.amount,
            tail: moved ? ` · ${formatShortDate(part.accrualDate)}` : '',
            tooltip: extra.length
                ? `${partSummary(part, pocketName(part))} · ${extra.join(' · ')}`
                : partSummary(part, pocketName(part)),
            tone: 'resolved',
            mismatch,
            hasComment,
        }
    }

    const total = sumSpendingParts(parts)
    const remainder = transactionRemainder(transaction)
    const breakdown = parts.map(part => partSummary(part, pocketName(part))).join(' + ')
    const isPartial = decision.state === 'partial' && remainder > 0.004
    return {
        lead: isPartial ? `Частично · ${parts.length} части` : `${parts.length} части`,
        amount: total,
        tail: isPartial ? ` · осталось ${formatMoney(remainder)}` : '',
        tooltip: `${breakdown}${isPartial ? ` · остаток ${formatMoney(remainder)} к разбору` : ''}`,
        tone: 'resolved',
        mismatch,
        hasComment,
    }
}

export const isUnreviewedRow = (transaction: SpendingTransactionData): boolean =>
    isUnreviewedTransaction(transaction)

export const decisionMismatchText = (
    transaction: SpendingTransactionData,
    parts: SpendingPart[] = transaction.decision?.parts ?? [],
): string => {
    const bank = formatSignedMoney(transaction.amount)
    const actions = [...new Set(parts.map(part => SPENDING_ACTION_LABELS[part.action]))].join(', ')
    return `Банковская сумма ${bank}, а решение «${actions}» противоположно банковскому знаку. Покажем обе величины; проверьте, не учтена ли вторая сторона перевода.`
}
