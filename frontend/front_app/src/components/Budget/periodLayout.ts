import { inject, provide } from 'vue'
import type { BudgetSettingsData } from 'src/domain/budget/types'
import { budgetStateKey, usePersistentState } from './useBudgetPageState'

const layoutKey = Symbol('periodLayout')

export function providePeriodLayout(settings: { value: BudgetSettingsData }, options?: { openLabelSettings?: () => void }) {
    const { state: width } = usePersistentState({
        key: () => budgetStateKey('panel-width'),
        defaultValue: () => 360,
        parse: raw => Number(raw) >= 280 && Number(raw) <= 520 ? Number(raw) : undefined,
        serialize: String,
    })
    const layout = {
        width,
        get labels() { return settings.value.rowLabels ?? [] },
        openLabelSettings: options?.openLabelSettings ?? (() => {}),
    }
    provide(layoutKey, layout)
    return layout
}

export function usePeriodLayout() {
    const layout = inject<ReturnType<typeof providePeriodLayout>>(layoutKey)
    if (!layout) throw new Error('Missing period layout')
    return layout
}
