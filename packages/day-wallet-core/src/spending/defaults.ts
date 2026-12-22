import type {
    SpendingDecision,
    SpendingPocket,
    SpendingSettingsData,
} from './types.ts'

export const createSpendingId = (prefix = 'spending'): string => {
    const cryptoObj = globalThis.crypto as Crypto | undefined
    if (cryptoObj?.randomUUID) return `${prefix}-${cryptoObj.randomUUID()}`
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const createSpendingTransactionDocId = (id: string): string => `spending_tx:${id}`

export const createReviewDecision = (): SpendingDecision => ({ state: 'review' })

export const createLifePocket = (id = createSpendingId('pocket')): SpendingPocket => ({
    id,
    name: 'Жизнь',
    createdAt: new Date().toISOString(),
})

export const createDefaultSpendingSettings = (): SpendingSettingsData => {
    const life = createLifePocket()
    return {
        pockets: [life],
        selectedPocketIds: [life.id],
        viewMode: 'journal',
    }
}

export const normalizeSpendingSettings = (settings: Partial<SpendingSettingsData> | null | undefined): SpendingSettingsData => {
    const pockets = Array.isArray(settings?.pockets) ? settings.pockets : []
    const pocketIds = new Set(pockets.map(pocket => pocket.id))
    const selected = Array.isArray(settings?.selectedPocketIds)
        ? settings.selectedPocketIds.filter(id => pocketIds.has(id))
        : []
    return {
        pockets,
        articles: settings?.articles ?? [],
        selectedPocketIds: [...new Set(selected)],
        viewMode: settings?.viewMode === 'daily' ? 'daily' : 'journal',
    }
}
