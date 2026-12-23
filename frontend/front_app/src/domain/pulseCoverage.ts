import type { PulseDays } from './pulseFacts.ts'

/** Dates are ordered, scoped to the visible period. A recorded zero is a fact. */
export function pulseCoverage(dates: string[], days: PulseDays, asOf: string) {
    const elapsed = dates.filter(date => date <= asOf)
    const gaps = elapsed.filter(date => days[date]?.manual == null)
    const firstGap = gaps[0]
    const prefix = firstGap ? elapsed.slice(0, elapsed.indexOf(firstGap)) : elapsed
    return {
        through: prefix.at(-1),
        firstGap,
        missing: gaps.length,
        lastAccrual: elapsed.filter(date => days[date]?.parts.length).at(-1),
        pending: elapsed.filter(date => days[date]?.pending),
    }
}
