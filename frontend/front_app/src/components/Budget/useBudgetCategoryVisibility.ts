import { computed, ref } from 'vue'
import type { BudgetCategory, BudgetIncome } from 'src/domain/budget/types'
import {
    budgetStateKey,
    legacyIncomeShowEmptyKey,
    usePersistentBoolean,
} from './useBudgetPageState'

/** Видимость строк прихода: по умолчанию скрываем статьи без сумм. */
export const useBudgetCategoryVisibility = (options: {
    categories: () => BudgetCategory[],
    income: () => BudgetIncome | undefined,
    hasLabel: (leafId: string) => boolean,
    amountOf: (leafId: string) => number,
}) => {
    const hasAllocations = () => Object.values(options.income()?.allocations ?? {})
        .some(value => Number(value) !== 0)

    const { state: showEmpty } = usePersistentBoolean({
        key: () => budgetStateKey('income', options.income()?.id ?? 'unknown', 'show-empty'),
        fallbackKey: () => legacyIncomeShowEmptyKey(options.income()?.id ?? 'unknown'),
        defaultValue: () => !hasAllocations(),
    })
    const focusedLeafId = ref<string>()

    const leafVisible = (leafId: string) => {
        if (!options.income() || showEmpty.value) return true
        return Boolean(options.income()?.comments?.[leafId]?.trim() || options.hasLabel(leafId))
            || options.amountOf(leafId) !== 0 || focusedLeafId.value === leafId
    }

    const categoryVisible = (category: BudgetCategory) => {
        if (!options.income() || showEmpty.value) return true
        if (category.children.length) return leafVisible(category.id) || category.children.some(child => leafVisible(child.id))
        return leafVisible(category.id)
    }

    const visibleCategories = computed(() => {
        if (!options.income() || showEmpty.value) return options.categories()
        return options.categories().filter(categoryVisible)
    })

    const visibleChildren = (category: BudgetCategory) => {
        if (!options.income() || showEmpty.value) return category.children
        return category.children.filter(child => leafVisible(child.id))
    }

    const hiddenCount = computed(() => {
        if (!options.income() || showEmpty.value) return 0
        let count = 0
        for (const category of options.categories()) {
            if (category.children.length) {
                count += category.children.filter(child => !leafVisible(child.id)).length
            } else if (!leafVisible(category.id)) {
                count += 1
            }
        }
        return count
    })

    const toggleShowEmpty = () => {
        showEmpty.value = !showEmpty.value
    }

    return {
        showEmpty,
        focusedLeafId,
        visibleCategories,
        visibleChildren,
        hiddenCount,
        toggleShowEmpty,
        leafVisible,
    }
}
