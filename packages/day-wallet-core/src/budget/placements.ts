import type { BudgetSettingsData, SavingsBook, SavingsPlacement } from './types'

export const samePlacement = (a: SavingsPlacement, b: SavingsPlacement) =>
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && a.rate === b.rate

/** Стабильные ссылки даже до первого сохранения нового формата на разных устройствах. */
export const readSavingsBook = (settings: BudgetSettingsData): SavingsBook => {
    if (settings.savingsBook) return settings.savingsBook
    const placements: SavingsPlacement[] = []
    const holdings = (settings.savingsPlacements ?? []).map(({ id, accountId, location, amount, rate }) => {
        const candidate: SavingsPlacement = { id, name: location.trim() }
        if (rate != null) candidate.rate = rate
        const existing = placements.find(p => samePlacement(p, candidate))
        if (!existing) placements.push(candidate)
        return { id, accountId, placementId: existing?.id ?? id, amount }
    })
    return { placements, holdings }
}
