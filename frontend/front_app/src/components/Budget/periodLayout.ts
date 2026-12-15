import { inject, provide } from 'vue'
import type { BudgetSettingsData, RowLabel } from 'src/domain/budget/types'
import { budgetStateKey, usePersistentState } from './useBudgetPageState'

const layoutKey = Symbol('periodLayout')

export function providePeriodLayout(settings: { value: BudgetSettingsData }) {
    const { state: width } = usePersistentState({
        key: () => budgetStateKey('panel-width'),
        defaultValue: () => 360,
        parse: raw => Number(raw) >= 280 && Number(raw) <= 520 ? Number(raw) : undefined,
        serialize: String,
    })
    const layout = {
        width,
        get labels() { return settings.value.rowLabels ?? [] },
        add(label: RowLabel) { (settings.value.rowLabels ??= []).push(label) },
    }
    provide(layoutKey, layout)
    return layout
}

export function usePeriodLayout() {
    const layout = inject<ReturnType<typeof providePeriodLayout>>(layoutKey)
    if (!layout) throw new Error('Missing period layout')
    return layout
}
