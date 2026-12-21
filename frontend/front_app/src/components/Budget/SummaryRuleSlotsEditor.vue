<template>
    <div class="summary-rule-slots">
        <div class="summary-rule-slots__hint">
            Это готовый вид-правило: состав колонок берётся из текущих счетов и статей.
            Меняйте порядок, видимость и вывод процентов. Новые счета и статьи добавляются в конец.
            Для свободной правки скопируйте вид.
        </div>

        <SummaryColumnsPreview :columns="previewColumns" :accounts="accounts" :catalog="catalog" />

        <div class="summary-rule-slots__list">
            <div v-for="(key, index) in order" :key="key" class="rule-slot">
                <div class="rule-slot__order">
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                        :disable="index === 0" aria-label="Выше" @click="move(index, -1)" />
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                        :disable="index === order.length - 1" aria-label="Ниже"
                        @click="move(index, 1)" />
                </div>

                <SummaryVisibilityButton :hidden="hidden.includes(key)" :label="labelOf(key)"
                    @click="toggleHidden(key)" />
                <div class="rule-slot__info" :class="{ 'is-column-hidden': hidden.includes(key) }">
                    <div class="rule-slot__name">
                        <q-icon :name="iconOf(key)" size="16px" class="rule-slot__icon" />
                        <span>{{ labelOf(key) }}</span>
                    </div>
                    <div class="rule-slot__hint">{{ shortHintOf(key) }}</div>
                </div>

                <q-btn-toggle v-if="supportsPercent(key)" :model-value="displayOf(key)"
                    dense unelevated no-caps toggle-color="primary"
                    class="rule-slot__display" :options="displayOptions"
                    @update:model-value="value => setDisplay(key, value)" />
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
    resolveSummaryRuleSlots,
    resolveSummaryColumnLabel,
    summaryColumnSupportsPercent,
    type BudgetSummaryRule,
    type BudgetSummaryRuleSlot,
} from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumnDisplay,
    BudgetSummaryRuleOverride,
} from 'src/domain/budget/types'
import SummaryVisibilityButton from './SummaryVisibilityButton.vue'
import SummaryColumnsPreview from './SummaryColumnsPreview.vue'

const props = defineProps<{
    rule: BudgetSummaryRule,
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    override?: BudgetSummaryRuleOverride,
}>()

const emit = defineEmits<{
    'update:override': [override: BudgetSummaryRuleOverride | undefined],
}>()

const slots = ref<BudgetSummaryRuleSlot[]>([])
const order = ref<string[]>([])
const hidden = ref<string[]>([])
const display = ref<Record<string, BudgetSummaryColumnDisplay>>({})

const displayOptions = [
    { label: 'Сумма', value: 'amount' },
    { label: '%', value: 'percent' },
    { label: 'Оба', value: 'both' },
]

const normalizeOrder = (source: BudgetSummaryRuleSlot[], preferred?: string[]): string[] => {
    const known = new Set(source.map(slot => slot.key))
    const result = (preferred ?? []).filter(key => known.has(key))
    const seen = new Set(result)
    for (const slot of source) {
        if (seen.has(slot.key)) continue
        result.push(slot.key)
        seen.add(slot.key)
    }
    return result
}

const init = () => {
    slots.value = resolveSummaryRuleSlots(props.rule.id, props.accounts, props.catalog)
    order.value = normalizeOrder(slots.value, props.override?.order)
    hidden.value = [...(props.override?.hidden ?? [])]
    display.value = { ...(props.override?.display ?? {}) }
}

watch(
    [() => props.rule.id, () => props.override, () => props.accounts, () => props.catalog],
    init,
    { deep: true, immediate: true },
)

const slotByKey = computed(() => new Map(slots.value.map(slot => [slot.key, slot])))

const columnOf = (key: string) => slotByKey.value.get(key)?.column

const supportsPercent = (key: string) => {
    const column = columnOf(key)
    return !!column && summaryColumnSupportsPercent(column.kind)
}

const defaultDisplayOf = (key: string): BudgetSummaryColumnDisplay => {
    const column = columnOf(key)
    if (!column) return 'amount'
    return column.display === 'percent' || column.display === 'both'
        ? column.display
        : 'amount'
}

const displayOf = (key: string): BudgetSummaryColumnDisplay => {
    if (!supportsPercent(key)) return 'amount'
    return display.value[key] ?? defaultDisplayOf(key)
}

const previewColumns = computed(() => order.value
    .filter(key => !hidden.value.includes(key))
    .map((key) => {
        const column = columnOf(key)
        if (!column) return undefined
        return { ...column, display: displayOf(key) }
    })
    .filter((column): column is NonNullable<typeof column> => column !== undefined))

const labelOf = (key: string) => {
    const column = columnOf(key)
    if (!column) return key
    return resolveSummaryColumnLabel({ ...column, label: undefined }, props.catalog, props.accounts).label
}

const shortHintOf = (key: string): string => {
    const column = columnOf(key)
    if (!column) return ''
    if (column.kind === 'category') return 'Статья'
    if (column.kind === 'savingsFlow') return 'Счёт · изменение'
    if (column.kind === 'savingsBalance') return 'Счёт · остаток'
    if (column.kind === 'savingsAllocated') return 'Счёт · взнос'
    if (column.kind === 'savingsDelta') return 'Счёт · Δ'
    return 'Показатель'
}

const iconOf = (key: string): string => {
    const column = columnOf(key)
    if (!column) return 'sym_o_view_column'
    if (column.kind === 'category') return 'sym_o_label'
    if (column.kind.startsWith('savings')) return 'sym_o_savings'
    if (column.kind === 'income') return 'sym_o_trending_up'
    if (column.kind === 'allocated') return 'sym_o_receipt_long'
    return 'sym_o_account_balance_wallet'
}

const buildOverride = (): BudgetSummaryRuleOverride | undefined => {
    const defaultSlots = resolveSummaryRuleSlots(props.rule.id, props.accounts, props.catalog)
    const defaultOrder = defaultSlots.map(slot => slot.key)
    const orderChanged = order.value.join('|') !== defaultOrder.join('|')
    const displayChanges: Record<string, BudgetSummaryColumnDisplay> = {}
    for (const key of order.value) {
        const column = columnOf(key)
        if (!column || !summaryColumnSupportsPercent(column.kind)) continue
        const defaultDisplay = defaultDisplayOf(key)
        const currentDisplay = displayOf(key)
        if (currentDisplay !== defaultDisplay) displayChanges[key] = currentDisplay
    }
    const override: BudgetSummaryRuleOverride = {
        ...(hidden.value.length ? { hidden: [...hidden.value] } : {}),
        ...(orderChanged ? { order: [...order.value] } : {}),
        ...(Object.keys(displayChanges).length ? { display: displayChanges } : {}),
    }
    return Object.keys(override).length ? override : undefined
}

const emitOverride = () => {
    emit('update:override', buildOverride())
}

const toggleHidden = (key: string) => {
    hidden.value = hidden.value.includes(key) ? hidden.value.filter(k => k !== key) : [...hidden.value, key]
    emitOverride()
}

const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= order.value.length) return
    const [item] = order.value.splice(index, 1)
    if (item) order.value.splice(target, 0, item)
    emitOverride()
}

const setDisplay = (key: string, value: string | number | null) => {
    display.value = { ...display.value, [key]: String(value) as BudgetSummaryColumnDisplay }
    emitOverride()
}
</script>

<style lang="scss" scoped>
.summary-rule-slots {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.summary-rule-slots__hint {
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.summary-rule-slots__list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.rule-slot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fbfcfd;
}

.rule-slot__order {
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
}

.rule-slot__info {
    flex: 1 1 auto;
    min-width: 0;
}

.rule-slot__info.is-column-hidden { opacity: 0.55; }

.rule-slot__name {
    display: flex;
    align-items: center;
    gap: 5px;
    color: #1f2937;
    font-size: 12.5px;
}

.rule-slot__icon {
    flex: 0 0 auto;
    color: #0f766e;
}

.rule-slot__hint {
    margin-top: 1px;
    color: #6b7280;
    font-size: 10.5px;
    line-height: 1.3;
}

.rule-slot__display :deep(.q-btn) {
    min-width: 46px;
    font-size: 10.5px;
}

@media (max-width: 700px) {
    .rule-slot {
        flex-wrap: wrap;
    }

    .rule-slot__info {
        flex-basis: calc(100% - 82px);
    }

    .rule-slot__display {
        margin-left: 40px;
    }
}
</style>
