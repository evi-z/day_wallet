import type { BudgetPeriodData } from './types'

const MONTHS_NOMINATIVE = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]

const MONTHS_SHORT = [
    'янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек',
]

const MONTH_STEMS: Array<[RegExp, number]> = [
    [/январ/i, 1],
    [/феврал/i, 2],
    [/март/i, 3],
    [/апрел/i, 4],
    [/ма[йя]/i, 5],
    [/июн/i, 6],
    [/июл/i, 7],
    [/август/i, 8],
    [/сентябр/i, 9],
    [/октябр/i, 10],
    [/ноябр/i, 11],
    [/декабр/i, 12],
]

const pad = (value: number) => String(value).padStart(2, '0')
const toIso = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`

export const isIsoDate = (value?: string): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year!, month! - 1, day!)
    return date.getFullYear() === year && date.getMonth() === month! - 1 && date.getDate() === day
}

export const formatPeriodDate = (value?: string): string => {
    if (!isIsoDate(value)) return ''
    const [year, month, day] = value.split('-').map(Number)
    return `${day} ${MONTHS_SHORT[month! - 1]} ${year}`
}

export const suggestPeriodLabel = (value: string): string => {
    if (!isIsoDate(value)) return ''
    const [year, month] = value.split('-').map(Number)
    return `${MONTHS_NOMINATIVE[month! - 1]} ${year}`
}

/** Локальная дата в формате YYYY-MM-DD. */
export const todayIso = (date = new Date()): string =>
    toIso(date.getFullYear(), date.getMonth() + 1, date.getDate())

const createdAtParts = (value?: string): { year: number, month: number } | undefined => {
    if (!value) return undefined
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return undefined
    return { year: date.getFullYear(), month: date.getMonth() + 1 }
}

/** Приблизительная дата из названия периода: 15-е число первого месяца. */
export const parsePeriodLabelDate = (label: string, createdAt?: string): string | undefined => {
    const value = label.trim()
    if (!value) return undefined

    const iso = value.match(/\d{4}-\d{2}-\d{2}/)?.[0]
    if (iso && isIsoDate(iso)) return iso

    const dotted = value.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/)
    if (dotted) {
        const date = toIso(Number(dotted[3]), Number(dotted[2]), Number(dotted[1]))
        if (isIsoDate(date)) return date
    }

    const yearMatch = value.match(/(?:19|20)\d{2}/)?.[0]
    const year = yearMatch ? Number(yearMatch) : undefined
    const month = MONTH_STEMS.find(([pattern]) => pattern.test(value))?.[1]
    const fallback = createdAtParts(createdAt)

    if (month && year) return toIso(year, month, 15)
    if (month) return toIso(fallback?.year ?? new Date().getFullYear(), month, 15)
    if (year) return toIso(year, fallback?.month ?? 1, 15)
    return undefined
}

const fallbackDate = (createdAt?: string): string => {
    const fallback = createdAtParts(createdAt)
    const now = new Date()
    return toIso(
        fallback?.year ?? now.getFullYear(),
        fallback?.month ?? now.getMonth() + 1,
        15,
    )
}

const addDays = (value: string, days: number): string => {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year!, month! - 1, day! + days)
    return toIso(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

/**
 * Проставляет даты старым периодам: из названия, иначе из created_at, иначе
 * текущий месяц. Для совпавших дат добавляет дни, чтобы порядок был однозначным.
 */
export const assignPeriodDates = <T extends BudgetPeriodData & { created_at?: string }>(
    periods: T[],
): { periods: T[], changed: T[] } => {
    const used = new Set<string>()
    const changed: T[] = []

    const normalized = periods.map(period => {
        if (isIsoDate(period.date)) {
            used.add(period.date)
            return period
        }

        const baseDate = parsePeriodLabelDate(period.label, period.created_at)
            ?? fallbackDate(period.created_at)
        let date = baseDate
        let offset = 0
        while (used.has(date)) {
            offset += 1
            date = addDays(baseDate, offset)
        }

        used.add(date)
        const next = { ...period, date }
        changed.push(next)
        return next
    })

    return { periods: normalized, changed }
}

export const sortBudgetPeriods = <T extends { date?: string, seq?: number, _id?: string }>(
    periods: T[],
): T[] => [...periods].sort((left, right) => {
    const leftDate = isIsoDate(left.date) ? left.date : '9999-12-31'
    const rightDate = isIsoDate(right.date) ? right.date : '9999-12-31'
    if (leftDate !== rightDate) return leftDate.localeCompare(rightDate)
    const seqDiff = (left.seq ?? 0) - (right.seq ?? 0)
    if (seqDiff) return seqDiff
    return (left._id ?? '').localeCompare(right._id ?? '')
})

type PeriodDates = { date?: string, plannedEndDate?: string, _id?: string }

export const cycleDay = (value?: number) =>
    value && Number.isInteger(value) && value >= 1 && value <= 31 ? value : 1

const cycleStart = (date: string, offset: number, day: number) => {
    const [year, month] = date.split('-').map(Number)
    const last = new Date(year!, month! + offset, 0)
    last.setDate(Math.min(cycleDay(day), last.getDate()))
    return todayIso(last)
}

/** Разовый сдвиг старта не меняет обычный день следующего месяца. */
export const suggestPeriodEnd = (date: string, day: number) =>
    isIsoDate(date) ? addDays(cycleStart(date, 1, day), -1) : ''

export const plannedEnd = (period: PeriodDates) => {
    if (!isIsoDate(period.date)) return ''
    // Для документов без окончания сохраняем месячный ритм их собственной даты.
    return period.plannedEndDate ?? suggestPeriodEnd(period.date, Number(period.date.slice(-2)))
}

export const periodBounds = (period: PeriodDates, periods: PeriodDates[]) => {
    const date = period.date ?? ''
    let next: string | undefined
    for (const item of periods) {
        if (item.date && item.date > date && (!next || item.date < next) && isIsoDate(item.date)) next = item.date
    }
    const plannedEndDate = plannedEnd(period)
    const endDate = next ? addDays(next, -1) : plannedEndDate
    return { date, plannedEndDate, endDate }
}

export const periodDays = (start: string, end: string) =>
    isIsoDate(start) && isIsoDate(end) && end >= start
        ? (Date.parse(end) - Date.parse(start)) / 86400000 + 1 : 0

/** Сбережения учитывают все начавшиеся периоды, в том числе завершённые. */
export const lastStartedPeriodId = (periods: PeriodDates[], today = todayIso()) =>
    sortBudgetPeriods(periods).filter(p => isIsoDate(p.date) && p.date <= today).at(-1)?._id

export const findCurrentPeriodId = (periods: PeriodDates[], today = todayIso()) => {
    const id = lastStartedPeriodId(periods, today)
    const period = periods.find(p => p._id === id)
    if (!period || !id) return undefined
    const { endDate } = periodBounds(period, periods)
    return isIsoDate(endDate) && today <= endDate ? id : undefined
}

export const findDefaultExpandedPeriodId = (periods: PeriodDates[], today = todayIso()) =>
    lastStartedPeriodId(periods, today) ?? sortBudgetPeriods(periods)[0]?._id

export const hasPeriodDate = (
    periods: Array<{ date?: string, _id?: string }>,
    date: string,
    excludeId?: string,
): boolean => periods.some(period =>
    period.date === date && (!excludeId || period._id !== excludeId),
)

export const suggestNextPeriodDate = (periods: PeriodDates[], day = 1, today = todayIso()) => {
    const latest = sortBudgetPeriods(periods).filter(p => isIsoDate(p.date)).at(-1)
    if (latest) return addDays(plannedEnd(latest), 1)
    const start = cycleStart(today, 0, day)
    return start <= today ? start : cycleStart(today, -1, day)
}
