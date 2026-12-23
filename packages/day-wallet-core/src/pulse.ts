/**
 * Чистый расчёт периода Day Wallet.
 *
 * Модуль не зависит от Vue, PouchDB и браузера, поэтому его можно
 * проверять обычными unit-тестами. Все суммы считаются в рублях,
 * планы — в целых рублях.
 */

export type PeriodCalcDay = {
    /** ISO-дата YYYY-MM-DD — по ней сравниваем дни */
    iso: string,
    /** Дата в формате DD.MM.YYYY — ключ в расчётной таблице */
    friendly: string,
    isWeekend: boolean,
}

export type PulseScenarioPart = {
    id: string,
    title?: string,
    /** Начало части включительно, ISO-дата */
    start: string,
    limit: number,
    /** null — наследовать план выходных у сценария/периода */
    weekendPlan: number | null,
}

export type PulseReserve = {
    id: string,
    title: string,
    date: string,
    amount: number,
}

export type PulseScenarioConfig = {
    /** null — лимит следует за доступной суммой */
    limit: number | null,
    weekendPlan?: number | null,
    parts?: readonly PulseScenarioPart[],
    reserves?: readonly PulseReserve[],
}

export type PulseFunding = {
    /** Подтверждённые поправки со знаком, отдельно от Распределений. */
    adjustments?: readonly number[],
    /** Без сохранённых настроек действует сценарий по доступной сумме. */
    activeScenario?: PulseScenarioConfig,
}

export type PeriodCalcInput = PulseFunding & {
    days: PeriodCalcDay[],
    budget: number,
    weekendPlan: number,
    facts: Record<string, number | undefined>,
    /** Временные суммы за день по ISO. В том числе за будущие дни, без записи фактов. */
    trialDays?: Readonly<Record<string, number>>,
    /** Сегодняшняя ISO-дата */
    todayIso: string,
}

export type PeriodCalcPartResult = {
    id: string,
    title: string,
    start: string,
    end: string,
    /** Номинальный лимит части. */
    limit: number,
    /** Лимит после учёта перерасхода предыдущих частей. */
    effectiveLimit: number,
    weekendPlan: number,
    days: number,
    plans: number[],
    spent: number,
    spentOnWeekends: number,
    spentOnWeekdays: number,
    remaining: number,
    daysRemaining: number,
    isCurrent: boolean,
}

export type PeriodCalcSummary = {
    funds: ReturnType<typeof pulseFunds>,
    totalDays: number,
    weekendDays: number,
    weekdayDays: number,
    totalWeekendsBudget: number,
    totalWeekdaysBudget: number,
    initialPlan: number,

    daysRemaining: number,
    weekendsRemaining: number,
    weekdaysRemaining: number,
    spentTotal: number,
    spentOnWeekends: number,
    spentOnWeekdays: number,
    spentToday: number,
    totalRemaining: number,
    remainingForWeekends: number,
    remainingForWeekdays: number,
    planForToday: number,
    remainingToday: number,
    /** Резервы, которые ещё не наступили и удерживаются из свободного лимита. */
    reservedTotal: number,
}

export type PeriodCalcResult = {
    /** План по каждому дню периода, в том же порядке, что и input.days */
    plans: number[],
    /** Обычная часть плана без целевых резервов. */
    ordinaryPlans: number[],
    summary: PeriodCalcSummary,
    /** Разбивка сценария на части; пустой массив, если сценарий равномерный. */
    parts: PeriodCalcPartResult[],
}

const toFiniteNumber = (value: unknown): number => {
    const num = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(num) ? num : 0
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const assertFinite = (value: unknown, message: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(message)
    return value
}

export const pulseFunds = (input: PeriodCalcInput, spent = 0) => {
    const base = toFiniteNumber(input.budget)
    const adjustments = roundMoney((input.adjustments ?? []).reduce((sum, amount) => {
        if (!Number.isFinite(amount)) throw new Error('Проверьте сумму поправки Пульса')
        return sum + amount
    }, 0))
    const available = adjustments === 0 ? base : roundMoney(base + adjustments)
    const customLimit = input.activeScenario?.limit
    if (customLimit != null && !Number.isFinite(customLimit)) throw new Error('Проверьте лимит Пульса')
    const limit = customLimit == null ? available : roundMoney(customLimit)
    return {
        base, adjustments, available, limit,
        limitMode: customLimit == null ? 'available' as const : 'fixed' as const,
        limitRemaining: roundMoney(limit - spent),
        availableRemaining: roundMoney(available - spent),
        reserve: roundMoney(available - limit),
    }
}

/** Проверяет сценарий и возвращает нормализованные части и резервы. */
export const validatePulseScenario = (input: {
    fromIso: string,
    toIso: string,
    scenario: PulseScenarioConfig,
}): { limit: number | null, weekendPlan: number | null, parts: PulseScenarioPart[], reserves: PulseReserve[] } => {
    const { fromIso, toIso, scenario } = input
    if (!ISO_DATE.test(fromIso) || !ISO_DATE.test(toIso) || fromIso > toIso) throw new Error('Проверьте границы периода')
    const limit = scenario.limit == null ? null : roundMoney(assertFinite(scenario.limit, 'Проверьте лимит Пульса'))
    const weekendPlan = scenario.weekendPlan == null
        ? null
        : roundMoney(assertFinite(scenario.weekendPlan, 'Проверьте план выходных'))
    const parts = [...(scenario.parts ?? [])].map((part, index) => {
        if (!part || typeof part.id !== 'string' || !part.id.trim()) throw new Error('У части периода нет идентификатора')
        if (!ISO_DATE.test(part.start) || part.start < fromIso || part.start > toIso)
            throw new Error('Начало части вне периода')
        const partLimit = roundMoney(assertFinite(part.limit, 'Проверьте лимит части'))
        if (partLimit < 0) throw new Error('Лимит части не может быть отрицательным. Проверьте распределение суммы между частями.')
        if (part.weekendPlan != null) assertFinite(part.weekendPlan, 'Проверьте план выходных части')
        return {
            id: part.id,
            ...(part.title?.trim() ? { title: part.title.trim() } : {}),
            start: part.start,
            limit: partLimit,
            weekendPlan: part.weekendPlan == null ? null : roundMoney(part.weekendPlan),
            _index: index,
        }
    }).sort((a, b) => a.start.localeCompare(b.start) || a._index - b._index)
    if (new Set(parts.map(part => part.id)).size !== parts.length) throw new Error('Части периода должны иметь разные идентификаторы')
    if (parts.length) {
        if (limit == null) throw new Error('Для разбивки периода задайте общий лимит')
        if (parts[0]!.start !== fromIso) throw new Error('Первая часть должна начинаться с начала периода')
        for (let i = 1; i < parts.length; i++) {
            if (parts[i]!.start <= parts[i - 1]!.start) throw new Error('Части периода должны начинаться в разные дни')
        }
        const total = roundMoney(parts.reduce((sum, part) => sum + part.limit, 0))
        if (Math.abs(total - limit) > 0.005) throw new Error('Сумма лимитов частей должна совпадать с общим лимитом')
    }
    const reserves = (scenario.reserves ?? []).map(reserve => {
        if (!reserve || typeof reserve.id !== 'string' || !reserve.id.trim()) throw new Error('У резерва нет идентификатора')
        if (!ISO_DATE.test(reserve.date) || reserve.date < fromIso || reserve.date > toIso)
            throw new Error('Дата резерва вне периода')
        const amount = roundMoney(assertFinite(reserve.amount, 'Проверьте сумму резерва'))
        if (amount <= 0) throw new Error('Сумма резерва должна быть положительной')
        return { id: reserve.id, title: reserve.title?.trim() || 'Резерв', date: reserve.date, amount }
    })
    if (new Set(reserves.map(reserve => reserve.id)).size !== reserves.length) throw new Error('Резервы должны иметь разные идентификаторы')
    return {
        limit,
        weekendPlan,
        parts: parts.map(({ _index, ...part }) => part),
        reserves,
    }
}

const emptySummary = (input: PeriodCalcInput): PeriodCalcSummary => ({
    funds: pulseFunds(input, 0),
    totalDays: 0,
    weekendDays: 0,
    weekdayDays: 0,
    totalWeekendsBudget: 0,
    totalWeekdaysBudget: 0,
    initialPlan: 0,
    daysRemaining: 0,
    weekendsRemaining: 0,
    weekdaysRemaining: 0,
    spentTotal: 0,
    spentOnWeekends: 0,
    spentOnWeekdays: 0,
    spentToday: 0,
    totalRemaining: 0,
    remainingForWeekends: 0,
    remainingForWeekdays: 0,
    planForToday: 0,
    remainingToday: 0,
    reservedTotal: 0,
})

/** Считает планы одного непрерывного отрезка дней. */
const planDays = (input: {
    days: PeriodCalcDay[],
    limit: number,
    weekendPlan: number,
    factOf: (day: PeriodCalcDay) => number,
    todayIso: string,
    reserves: readonly PulseReserve[],
    trialDays?: PeriodCalcInput["trialDays"],
}) => {
    const { days, limit, weekendPlan, factOf, todayIso } = input
    const totalDays = days.length
    const todayIndex = days.findIndex(day => day.iso === todayIso)
    const firstDay = days[0]
    const lastDay = days[totalDays - 1]
    const isBeforePeriod = todayIndex === -1 && !!firstDay && !!lastDay && todayIso < firstDay.iso
    const isAfterPeriod = todayIndex === -1 && !!firstDay && !!lastDay && todayIso > lastDay.iso
    const cutoffIndex = todayIndex !== -1 ? todayIndex : (isAfterPeriod ? totalDays - 1 : -1)

    let spentTotal = 0
    for (let index = 0; index <= cutoffIndex; index++) spentTotal += factOf(days[index]!)

    const weekendDays = days.filter(day => day.isWeekend).length
    const weekdayDays = totalDays - weekendDays
    const totalWeekendsBudget = weekendDays * weekendPlan
    const initialPlan = weekdayDays > 0 ? Math.round((limit - totalWeekendsBudget) / weekdayDays) : 0
    const plans: number[] = new Array(totalDays).fill(0)
    const ordinaryPlans: number[] = new Array(totalDays).fill(0)
    // У каждого отрезка свой лимит. Пока резерв не наступил, средства
    // исключены из всего прогноза обычных расходов этого отрезка.
    const reserves = input.reserves.filter(r => r.date >= firstDay!.iso && r.date <= lastDay!.iso)
    // Резерв входит в план своей даты. Фиксированная пробная сумма уже
    // покрывает весь день, в том числе запланированные на него покупки.
    const reservedOn = new Map<string, number>()
    for (const r of reserves) reservedOn.set(r.date, (reservedOn.get(r.date) ?? 0) + r.amount)
    const heldAfter = (iso: string, project: boolean) => roundMoney(reserves.reduce((total, r) =>
        r.date > iso && !(project && input.trialDays?.[r.date] != null) ? total + r.amount : total, 0))
    // Будущие дни с заданной суммой уже оплачены в прогнозе. Исключаем их
    // из свободных дней, не меняя планы за прошлые даты.
    const fixed = days.filter(day => day.iso > todayIso && input.trialDays?.[day.iso] != null)
    const fixedSpend = fixed.reduce((sum, day) => sum + factOf(day), 0)
    const fixedWeekends = fixed.filter(day => day.isWeekend).length
    let spentBefore = 0
    let weekdaysLeft = weekdayDays
    let weekendsLeft = weekendDays
    for (let index = 0; index < totalDays; index++) {
        const day = days[index]!
        const future = index > cutoffIndex
        if (future && input.trialDays?.[day.iso] != null) {
            plans[index] = factOf(day)
            continue
        }
        const project = day.iso >= todayIso
        const freeWeekends = weekendsLeft - (project ? fixedWeekends : 0)
        const freeWeekdays = weekdaysLeft - (project ? fixed.length - fixedWeekends : 0)
        const dedicated = reservedOn.get(day.iso) ?? 0
        const held = heldAfter(future ? todayIso : day.iso, project) + (future ? 0 : dedicated)
        const ordinary = day.isWeekend ? weekendPlan
            : Math.round((limit - spentBefore - (project ? fixedSpend : 0) - freeWeekends * weekendPlan - held) / freeWeekdays)
        ordinaryPlans[index] = ordinary
        plans[index] = roundMoney(ordinary + dedicated)
        // У будущих дней общий прогноз на текущую дату. Сегодняшний факт
        // включаем только после расчёта сегодняшнего плана.
        if (!future) {
            spentBefore += factOf(day)
            if (day.isWeekend) weekendsLeft--
            else weekdaysLeft--
        }
    }

    const daysRemaining = todayIndex !== -1
        ? totalDays - todayIndex
        : (isBeforePeriod ? totalDays : 0)
    let weekendsRemaining = 0
    if (daysRemaining > 0) {
        const startIndex = todayIndex !== -1 ? todayIndex : 0
        for (let index = startIndex; index < totalDays; index++) {
            if (days[index]!.isWeekend) weekendsRemaining++
        }
    }
    const weekdaysRemaining = daysRemaining - weekendsRemaining
    const spentToday = todayIndex !== -1 ? factOf(days[todayIndex]!) : 0
    const planForToday = todayIndex !== -1
        ? plans[todayIndex]!
        : (isBeforePeriod ? plans[0]! : 0)
    return {
        plans, ordinaryPlans,
        spentTotal, weekdayDays, weekendDays, totalWeekendsBudget, initialPlan,
        daysRemaining, weekendsRemaining, weekdaysRemaining,
        spentToday, planForToday, todayIndex, cutoffIndex,
        isBeforePeriod,
    }
}

/** Подгоняет границы частей при сдвиге связанного периода: первая часть
 *  всегда начинается с периода, границы вне периода сливаются с соседней. */
export const adaptPulseScenarioToPeriod = (input: {
    fromIso: string,
    toIso: string,
    scenario: PulseScenarioConfig,
}) => {
    const { fromIso, toIso, scenario } = input
    const sorted = [...(scenario.parts ?? [])]
        .filter(part => part && typeof part.start === 'string')
        .sort((a, b) => a.start.localeCompare(b.start))
    if (!sorted.length) return { ...scenario, parts: [] }
    const kept: PulseScenarioPart[] = [{ ...sorted[0]!, start: fromIso }]
    for (const part of sorted.slice(1)) {
        const clean = { ...part }
        if (clean.start <= fromIso) {
            kept[0]!.limit = roundMoney(kept[0]!.limit + clean.limit)
        } else if (clean.start > toIso) {
            const last = kept[kept.length - 1]!
            last.limit = roundMoney(last.limit + clean.limit)
        } else {
            kept.push(clean)
        }
    }
    const total = roundMoney(kept.reduce((sum, part) => sum + part.limit, 0))
    return {
        ...scenario,
        limit: scenario.limit == null ? scenario.limit : total,
        parts: kept.length > 1 ? kept : [],
    }
}

/**
 * Считает планы дней и сводку текущего состояния.
 *
 * Границы:
 * - «сегодня» включается в потраченное: факт текущего дня сразу уменьшает остаток;
 * - план дня считается по фактам строго до этого дня, чтобы не вычитать
 *   сегодняшнюю трату дважды;
 * - будущие факты хранятся, но в сводку не попадают;
 * - для закрытого периода учитываются все его факты, включая последний день;
 * - части сценария идут подряд, покрывают весь период и делят его общий лимит;
 * - резерв на будущую дату временно удерживается из дневных планов, но не является фактом.
 */
export const calculatePeriod = (input: PeriodCalcInput): PeriodCalcResult => {
    const days = input.days
    const totalDays = days.length
    const weekendPlan = toFiniteNumber(input.weekendPlan)
    const factOf = (day: PeriodCalcDay): number => toFiniteNumber(input.trialDays?.[day.iso] ?? input.facts[day.friendly])

    if (totalDays === 0) return { plans: [], ordinaryPlans: [], summary: emptySummary(input), parts: [] }

    const scenario = input.activeScenario
    const fromIso = days[0]!.iso
    const toIso = days[totalDays - 1]!.iso
    const preparedScenario = scenario && ((scenario.parts?.length ?? 0) > 0 || (scenario.reserves?.length ?? 0) > 0)
        ? adaptPulseScenarioToPeriod({
            fromIso, toIso,
            scenario: {
                ...scenario,
                weekendPlan: scenario.weekendPlan ?? null,
                parts: scenario.parts ?? [],
                reserves: scenario.reserves ?? [],
            },
        })
        : null
    const validated = preparedScenario
        ? validatePulseScenario({ fromIso, toIso, scenario: preparedScenario })
        : { limit: scenario?.limit ?? null, weekendPlan: scenario?.weekendPlan ?? null, parts: [], reserves: [] }
    const parts = validated.parts
    const reserves = validated.reserves

    const todayIndex = days.findIndex(day => day.iso === input.todayIso)
    const isBeforePeriod = todayIndex === -1 && input.todayIso < fromIso
    const isAfterPeriod = todayIndex === -1 && input.todayIso > toIso
    const cutoffIndex = todayIndex !== -1 ? todayIndex : (isAfterPeriod ? totalDays - 1 : -1)

    const counted = (index: number) => index <= cutoffIndex || input.trialDays?.[days[index]!.iso] != null
    let spentTotal = 0
    let spentOnWeekends = 0
    let spentOnWeekdays = 0
    for (let index = 0; index < totalDays; index++) {
        if (!counted(index)) continue
        const day = days[index]!
        const fact = factOf(day)
        spentTotal += fact
        if (day.isWeekend) spentOnWeekends += fact
        else spentOnWeekdays += fact
    }

    const funds = pulseFunds(input, spentTotal)
    const limit = funds.limit
    const effectiveWeekendPlan = validated.weekendPlan ?? weekendPlan
    const partResults: PeriodCalcPartResult[] = []
    const plans: number[] = new Array(totalDays).fill(0)
    const ordinaryPlans: number[] = new Array(totalDays).fill(0)

    let lastWeekdayPlan = 0
    if (parts.length) {
        const partPlanOffsets = new Map<string, number>()
        for (const part of parts) {
            const startIndex = days.findIndex(day => day.iso === part.start)
            if (startIndex < 0) throw new Error('Начало части вне периода')
            partPlanOffsets.set(part.id, startIndex)
        }
        for (let partIndex = 0; partIndex < parts.length; partIndex++) {
            const part = parts[partIndex]!
            const startIndex = partPlanOffsets.get(part.id)!
            const next = parts[partIndex + 1]
            const endIndex = next ? partPlanOffsets.get(next.id)! - 1 : totalDays - 1
            const partDays = days.slice(startIndex, endIndex + 1)
            let spentBeforePart = 0
            for (let i = 0; i < startIndex; i++) if (counted(i)) spentBeforePart += factOf(days[i]!)
            let spentPart = 0
            let spentWeekend = 0
            for (let index = startIndex; index <= endIndex; index++) {
                if (!counted(index)) continue
                const day = days[index]!
                const amount = factOf(day)
                spentPart += amount
                if (day.isWeekend) spentWeekend += amount
            }
            // Перерасход ранней части уменьшает доступный остаток следующих,
            // но экономия ранней части остаётся запасом, а не автоматически увеличивает следующую.
            const effectiveLimit = roundMoney(Math.min(part.limit, Math.max(0, limit - spentBeforePart)))
            const resolvedWeekend = part.weekendPlan ?? effectiveWeekendPlan
            const partPlan = planDays({
                days: partDays, limit: effectiveLimit, weekendPlan: resolvedWeekend,
                factOf, todayIso: input.todayIso, reserves, trialDays: input.trialDays,
            })
            partPlan.ordinaryPlans.forEach((value, offset) => { ordinaryPlans[startIndex + offset] = value })
            partPlan.plans.forEach((value, offset) => { plans[startIndex + offset] = value })
            lastWeekdayPlan = partPlan.plans.at(-1) ?? lastWeekdayPlan
            partResults.push({
                id: part.id,
                title: part.title || `Часть ${partIndex + 1}`,
                start: partDays[0]!.iso,
                end: partDays.at(-1)!.iso,
                limit: part.limit,
                effectiveLimit,
                weekendPlan: resolvedWeekend,
                days: partDays.length,
                plans: partPlan.plans,
                spent: roundMoney(spentPart),
                spentOnWeekends: roundMoney(spentWeekend),
                spentOnWeekdays: roundMoney(spentPart - spentWeekend),
                remaining: roundMoney(effectiveLimit - spentPart),
                daysRemaining: partPlan.daysRemaining,
                isCurrent: todayIndex >= startIndex && todayIndex <= endIndex,
            })
        }
    } else {
        const single = planDays({
            days, limit, weekendPlan: effectiveWeekendPlan,
            factOf, todayIso: input.todayIso, reserves, trialDays: input.trialDays,
        })
        single.ordinaryPlans.forEach((value, index) => { ordinaryPlans[index] = value })
        single.plans.forEach((value, index) => { plans[index] = value })
        lastWeekdayPlan = single.plans.at(-1) ?? 0
    }

    const weekendDays = days.filter(day => day.isWeekend).length
    const weekdayDays = totalDays - weekendDays
    const totalWeekendsBudget = parts.length
        ? roundMoney(parts.reduce((sum, part, index) => {
            const next = parts[index + 1]
            const startIndex = days.findIndex(day => day.iso === part.start)
            const endIndex = next ? days.findIndex(day => day.iso === next.start) - 1 : totalDays - 1
            const weekendCount = days.slice(startIndex, endIndex + 1).filter(day => day.isWeekend).length
            return sum + weekendCount * (part.weekendPlan ?? effectiveWeekendPlan)
        }, 0))
        : weekendDays * effectiveWeekendPlan
    const totalWeekdaysBudget = roundMoney(limit - totalWeekendsBudget)
    const initialPlan = weekdayDays > 0 ? Math.round(totalWeekdaysBudget / weekdayDays) : 0

    const daysRemaining = todayIndex !== -1
        ? totalDays - todayIndex
        : (isBeforePeriod ? totalDays : 0)

    let weekendsRemaining = 0
    if (daysRemaining > 0) {
        const startIndex = todayIndex !== -1 ? todayIndex : 0
        for (let index = startIndex; index < totalDays; index++) {
            if (days[index]!.isWeekend) weekendsRemaining++
        }
    }
    const weekdaysRemaining = daysRemaining - weekendsRemaining

    const spentToday = todayIndex !== -1 ? factOf(days[todayIndex]!) : 0
    const planForToday = todayIndex !== -1
        ? plans[todayIndex]!
        : (isBeforePeriod ? plans[0]! : 0)

    const totalRemaining = funds.limitRemaining
    const remainingForWeekends = Math.max(
        0,
        Math.min(roundMoney(days.reduce((sum, day, index) =>
            day.isWeekend && day.iso >= input.todayIso ? sum + plans[index]! : sum, 0)), totalRemaining)
    )
    const remainingForWeekdays = roundMoney(totalRemaining - remainingForWeekends)
    const reservedTotal = roundMoney(reserves.reduce((sum, reserve) =>
        reserve.date > input.todayIso && input.trialDays?.[reserve.date] == null ? sum + reserve.amount : sum, 0))

    return {
        plans, ordinaryPlans,
        parts: partResults,
        summary: {
            funds,
            totalDays,
            weekendDays,
            weekdayDays,
            totalWeekendsBudget,
            totalWeekdaysBudget,
            initialPlan,

            daysRemaining,
            weekendsRemaining,
            weekdaysRemaining,
            spentTotal: roundMoney(spentTotal),
            spentOnWeekends: roundMoney(spentOnWeekends),
            spentOnWeekdays: roundMoney(spentOnWeekdays),
            spentToday: roundMoney(spentToday),
            totalRemaining,
            remainingForWeekends,
            remainingForWeekdays,
            planForToday,
            remainingToday: roundMoney(planForToday - spentToday),
            reservedTotal,
        },
    }
}

export type PulseTargetMode = 'limit' | 'spend' | 'leave'

/** Три способа задать лимит: весь период, ещё с этого момента, оставить к концу. */
export const pulseTargetLimit = (input: {
    mode: PulseTargetMode,
    amount: number,
    available: number,
    spent: number,
}): number => {
    const amount = roundMoney(assertFinite(input.amount, 'Проверьте сумму'))
    if (input.mode === 'limit') return amount
    if (input.mode === 'spend') return roundMoney(assertFinite(input.spent, 'Проверьте потраченное') + amount)
    if (input.mode === 'leave') return roundMoney(assertFinite(input.available, 'Проверьте доступную сумму') - amount)
    throw new Error('Неизвестный способ задать лимит')
}

/** Обратный расчёт: желаемый дневной темп -> ожидаемая экономия или нехватка. */
export const reverseDailyEstimate = (input: {
    limit: number,
    spentTotal: number,
    remainingWeekdays: number,
    remainingWeekends: number,
    dailyPlan: number,
    weekendPlan: number,
}) => {
    const dailyPlan = roundMoney(assertFinite(input.dailyPlan, 'Проверьте план на день'))
    const weekendPlan = roundMoney(assertFinite(input.weekendPlan, 'Проверьте план выходных'))
    const weekdaySpend = roundMoney(Math.max(0, input.remainingWeekdays) * dailyPlan)
    const weekendSpend = roundMoney(Math.max(0, input.remainingWeekends) * weekendPlan)
    const expectedSpend = roundMoney(weekdaySpend + weekendSpend)
    const expectedTotal = roundMoney(input.spentTotal + expectedSpend)
    const savings = roundMoney(input.limit - expectedTotal)
    return {
        dailyPlan, weekendPlan, weekdaySpend, weekendSpend, expectedSpend, expectedTotal,
        savings, overspend: savings < 0 ? roundMoney(-savings) : 0,
    }
}

/** Сверка с известным остатком: разница становится явной поправкой, а не фиктивным расходом. */
export const reconcilePulseBalance = (input: { calculatedRemaining: number, knownRemaining: number }) => {
    const calculatedRemaining = roundMoney(assertFinite(input.calculatedRemaining, 'Проверьте расчётный остаток'))
    const knownRemaining = roundMoney(assertFinite(input.knownRemaining, 'Проверьте известный остаток'))
    const adjustment = roundMoney(knownRemaining - calculatedRemaining)
    return { calculatedRemaining, knownRemaining, adjustment, matches: Math.abs(adjustment) < 0.005 }
}
