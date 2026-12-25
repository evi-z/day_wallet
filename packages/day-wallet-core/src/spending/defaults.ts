import type {
    SpendingDecision,
    JournalFilter,
    SpendingRule,
    SpendingSettingsData,
} from './types.ts'

export const createSpendingId = (prefix = 'spending'): string => {
    const cryptoObj = globalThis.crypto as Crypto | undefined
    if (cryptoObj?.randomUUID) return `${prefix}-${cryptoObj.randomUUID()}`
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const createSpendingTransactionDocId = (id: string): string => `spending_tx:${id}`

export const createReviewDecision = (): SpendingDecision => ({ state: 'review' })

export const defaultAutoTopUpRule = (): SpendingRule => ({
    id: 'rule-auto-top-up',
    name: 'Автопополнение карты',
    enabled: true,
    match: { nature: 'transfer', fromName: 'ПейСейв', toName: 'Карта Пэй' },
    label: 'Автопополнение',
})

export const defaultSpendingRules = (): SpendingRule[] => [defaultAutoTopUpRule()]

export const defaultJournalFilter = (): JournalFilter => ({
    natures: [], effects: [], labels: [], keepReview: true,
})

export const normalizeJournalFilter = (filter?: JournalFilter): JournalFilter => {
    if (!filter) return defaultJournalFilter()
    return {
        natures: filter.natures ? [...new Set(filter.natures)] : undefined,
        effects: filter.effects ? [...new Set(filter.effects)] : undefined,
        labels: filter.labels ? [...new Set(filter.labels)] : [],
        keepReview: filter.keepReview !== false,
        ...(filter.amount ? { amount: filter.amount } : {}),
        ...(filter.kinds ? { kinds: [...new Set(filter.kinds)] } : {}),
        ...(filter.decisions ? { decisions: [...new Set(filter.decisions)] } : {}),
    }
}

export const createDefaultSpendingSettings = (): SpendingSettingsData => ({
    articles: [],
    viewMode: 'table',
    financialAccounts: [],
    rules: defaultSpendingRules(),
})

export const normalizeSpendingSettings = (settings: Partial<SpendingSettingsData> | null | undefined): SpendingSettingsData => ({
    journalFilter: settings?.journalFilter ? normalizeJournalFilter(settings.journalFilter) : undefined,
    articles: settings?.articles ?? [],
    selectedAccountIds: Array.isArray(settings?.selectedAccountIds) ? [...new Set(settings.selectedAccountIds)] : undefined,
    viewMode: settings?.viewMode === 'daily' ? 'daily' : 'table',
    financialAccounts: Array.isArray(settings?.financialAccounts) ? settings.financialAccounts : [],
    rules: Array.isArray(settings?.rules) ? settings.rules : defaultSpendingRules(),
})
