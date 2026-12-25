import type {
    SpendingDecision,
    JournalFilter,
    SpendingSettingsData,
} from './types.ts'

export const createSpendingId = (prefix = 'spending'): string => {
    const cryptoObj = globalThis.crypto as Crypto | undefined
    if (cryptoObj?.randomUUID) return `${prefix}-${cryptoObj.randomUUID()}`
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const createSpendingTransactionDocId = (id: string): string => `spending_tx:${id}`

export const createReviewDecision = (): SpendingDecision => ({ state: 'review' })

export const defaultJournalFilter = (): JournalFilter => ({
    kinds: [], decisions: [], keepReview: true,
})

export const createDefaultSpendingSettings = (): SpendingSettingsData => ({
    articles: [],
    viewMode: 'table',
})

export const normalizeSpendingSettings = (settings: Partial<SpendingSettingsData> | null | undefined): SpendingSettingsData => ({
    journalFilter: settings?.journalFilter,
    articles: settings?.articles ?? [],
    selectedAccountIds: Array.isArray(settings?.selectedAccountIds) ? [...new Set(settings.selectedAccountIds)] : undefined,
    viewMode: settings?.viewMode === 'daily' ? 'daily' : 'table',
})
