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

/** id последнего периода, который уже начался и ещё не сменился следующим. */
export const findCurrentPeriodId = <T extends { date?: string, _id?: string }>(
    periods: T[],
    today = todayIso(),
): string | undefined => {
    const ordered = sortBudgetPeriods(periods)
    for (let index = ordered.length - 1; index >= 0; index -= 1) {
        const period = ordered[index]!
        if (isIsoDate(period.date) && period.date <= today) return period._id
    }
    return undefined
}

/**
 * Период, который стоит раскрыть при входе: текущий, если он уже начался,
 * иначе ближайший из будущих. Поздние будущие периоды не должны перетягивать
 * внимание с того, в котором пользователь живёт сейчас.
 */
export const findDefaultExpandedPeriodId = <T extends { date?: string, _id?: string }>(
    periods: T[],
    today = todayIso(),
): string | undefined => findCurrentPeriodId(periods, today)
    ?? sortBudgetPeriods(periods)[0]?._id

export const hasPeriodDate = (
    periods: Array<{ date?: string, _id?: string }>,
    date: string,
    excludeId?: string,
): boolean => periods.some(period =>
    period.date === date && (!excludeId || period._id !== excludeId),
)

/** Следующий период — 15-е число месяца после самого позднего периода. */
export const suggestNextPeriodDate = (periods: Array<{ date?: string, label?: string, created_at?: string }>): string => {
    const dates = periods
        .map(period => isIsoDate(period.date)
            ? period.date
            : parsePeriodLabelDate(period.label ?? '', period.created_at))
        .filter((date): date is string => !!date)
        .sort()

    const used = new Set(periods.map(period => period.date).filter(isIsoDate))
    const latest = dates.at(-1)
    const now = new Date()
    let candidate: string
    if (latest) {
        const [year, month] = latest.split('-').map(Number)
        const next = new Date(year!, month!, 15)
        candidate = toIso(next.getFullYear(), next.getMonth() + 1, 15)
    } else {
        candidate = toIso(now.getFullYear(), now.getMonth() + 1, 15)
    }

    let guard = 0
    while (used.has(candidate) && guard < 240) {
        const [year, month] = candidate.split('-').map(Number)
        const next = new Date(year!, month!, 15)
        candidate = toIso(next.getFullYear(), next.getMonth() + 1, 15)
        guard += 1
    }
    return candidate
}
