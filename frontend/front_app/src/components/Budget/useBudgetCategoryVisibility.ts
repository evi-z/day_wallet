import { computed, onMounted, ref, watch } from 'vue'
import type { BudgetCategory, BudgetIncome } from 'src/domain/budget/types'

/** Видимость строк прихода: по умолчанию скрываем статьи без сумм. */
export const useBudgetCategoryVisibility = (options: {
    categories: () => BudgetCategory[],
    income: () => BudgetIncome | undefined,
    amountOf: (leafId: string) => number,
}) => {
    const showEmpty = ref(false)
    const focusedLeafId = ref<string>()

    const storageKey = computed(() => {
        const income = options.income()
        return income ? `day-wallet:budget-show-empty:${income.id}` : ''
    })

    const hasAllocations = () => Object.values(options.income()?.allocations ?? {})
        .some(value => Number(value) !== 0)

    const leafVisible = (leafId: string) => {
        if (!options.income() || showEmpty.value) return true
        return options.amountOf(leafId) !== 0 || focusedLeafId.value === leafId
    }

    const categoryVisible = (category: BudgetCategory) => {
        if (!options.income() || showEmpty.value) return true
        if (category.children.length) return category.children.some(child => leafVisible(child.id))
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

    onMounted(() => {
        if (!options.income()) return
        try {
            const stored = localStorage.getItem(storageKey.value)
            showEmpty.value = stored === null ? !hasAllocations() : stored === '1'
        } catch {
            showEmpty.value = !hasAllocations()
        }
    })

    watch(showEmpty, value => {
        if (!storageKey.value) return
        try { localStorage.setItem(storageKey.value, value ? '1' : '0') } catch { /* приватный режим */ }
    })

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
