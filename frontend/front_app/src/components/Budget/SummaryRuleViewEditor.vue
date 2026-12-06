<template>
    <q-dialog v-model="open" persistent>
        <q-card class="summary-rule-editor">
            <q-bar class="summary-rule-editor__bar">
                <q-icon name="sym_o_tune" size="18px" />
                <span class="q-ml-xs">Вид «{{ rule?.name ?? '' }}»</span>
                <q-space />
                <q-btn dense flat icon="close" aria-label="Закрыть" @click="open = false" />
            </q-bar>

            <q-card-section class="summary-rule-editor__hint">
                Это готовый вид-правило: состав колонок берётся из текущих счетов и статей.
                Здесь можно менять порядок и вывод процентов; для свободной правки скопируйте вид.
                Новые счета и статьи добавляются в конец — поправьте порядок при необходимости.
            </q-card-section>
            <q-separator />

            <div class="summary-rule-editor__body">
                <SummaryColumnsPreview :columns="previewColumns" :accounts="accounts"
                    :catalog="catalog" />

                <div class="summary-rule-editor__list">
                    <div v-for="(key, index) in order" :key="key" class="rule-slot">
                        <div class="rule-slot__order">
                            <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                                :disable="index === 0" aria-label="Выше" @click="move(index, -1)" />
                            <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                                :disable="index === order.length - 1" aria-label="Ниже"
                                @click="move(index, 1)" />
                        </div>

                        <div class="rule-slot__info">
                            <div class="rule-slot__name">
                                <q-icon :name="iconOf(key)" size="16px" class="rule-slot__icon" />
                                <span>{{ labelOf(key) }}</span>
                            </div>
                            <div class="rule-slot__hint">{{ hintOf(key) }}</div>
                        </div>

                        <q-btn-toggle v-if="supportsPercent(key)" :model-value="displayOf(key)"
                            dense unelevated no-caps toggle-color="primary"
                            class="rule-slot__display" :options="displayOptions"
                            @update:model-value="value => setDisplay(key, value)" />
                    </div>
                </div>
            </div>

            <q-separator />
            <q-card-actions class="summary-rule-editor__footer">
                <q-btn flat no-caps label="Сбросить" @click="reset" />
                <q-space />
                <q-btn flat no-caps label="Отмена" @click="open = false" />
                <q-btn unelevated no-caps color="primary" label="Сохранить" @click="save" />
            </q-card-actions>
        </q-card>
    </q-dialog>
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
import SummaryColumnsPreview from './SummaryColumnsPreview.vue'

const props = defineProps<{
    modelValue: boolean,
    rule: BudgetSummaryRule | null,
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    override?: BudgetSummaryRuleOverride,
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    save: [ruleId: BudgetSummaryRule['id'], override: BudgetSummaryRuleOverride | undefined],
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const slots = ref<BudgetSummaryRuleSlot[]>([])
const order = ref<string[]>([])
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

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen || !props.rule) return
    slots.value = resolveSummaryRuleSlots(props.rule.id, props.accounts, props.catalog)
    order.value = normalizeOrder(slots.value, props.override?.order)
    display.value = { ...(props.override?.display ?? {}) }
})

const slotByKey = computed(() => new Map(slots.value.map(slot => [slot.key, slot])))

const columnOf = (key: string) => slotByKey.value.get(key)?.column

const previewColumns = computed(() => order.value
    .map((key) => {
        const column = columnOf(key)
        if (!column) return undefined
        return { ...column, display: displayOf(key) }
    })
    .filter((column): column is NonNullable<typeof column> => column !== undefined))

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

const labelOf = (key: string) => {
    const column = columnOf(key)
    if (!column) return key
    return resolveSummaryColumnLabel({ ...column, label: undefined }, props.catalog, props.accounts).label
}

const hintOf = (key: string) => {
    const column = columnOf(key)
    if (!column) return ''
    return resolveSummaryColumnLabel({ ...column, label: undefined }, props.catalog, props.accounts).hint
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

const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= order.value.length) return
    const [item] = order.value.splice(index, 1)
    if (item) order.value.splice(target, 0, item)
}

const setDisplay = (key: string, value: string | number | null) => {
    display.value = { ...display.value, [key]: String(value) as BudgetSummaryColumnDisplay }
}

const reset = () => {
    order.value = normalizeOrder(slots.value)
    display.value = {}
}

const save = () => {
    if (!props.rule) return
    const defaultSlots = resolveSummaryRuleSlots(props.rule.id, props.accounts, props.catalog)
    const defaultOrder = defaultSlots.map(slot => slot.key)
    const orderChanged = order.value.join('|') !== defaultOrder.join('|')
    const displayChanges: Record<string, BudgetSummaryColumnDisplay> = {}
    for (const key of order.value) {
        const column = columnOf(key)
        if (!column || !summaryColumnSupportsPercent(column.kind)) continue
        const defaultDisplay = column.display === 'percent' || column.display === 'both'
            ? column.display
            : 'amount'
        const currentDisplay = displayOf(key)
        if (currentDisplay !== defaultDisplay) displayChanges[key] = currentDisplay
    }
    const override: BudgetSummaryRuleOverride = {
        ...(orderChanged ? { order: [...order.value] } : {}),
        ...(Object.keys(displayChanges).length ? { display: displayChanges } : {}),
    }
    emit('save', props.rule.id, Object.keys(override).length ? override : undefined)
    open.value = false
}
</script>

<style lang="scss" scoped>
.summary-rule-editor {
    display: flex;
    width: 720px;
    max-width: 96vw;
    height: min(600px, 82vh);
    flex-direction: column;
    overflow: hidden;
}

.summary-rule-editor__bar {
    flex: 0 0 auto;
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.summary-rule-editor__hint {
    flex: 0 0 auto;
    padding: 10px 14px;
    color: #4b5563;
    font-size: 12px;
    line-height: 1.45;
}

.summary-rule-editor__body {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    padding: 10px 14px 12px;
}

.summary-rule-editor__list {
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

.summary-rule-editor__footer {
    flex: 0 0 auto;
    padding: 6px 10px;
}

@media (max-width: 700px) {
    .rule-slot {
        flex-wrap: wrap;
    }

    .rule-slot__info {
        flex-basis: calc(100% - 40px);
    }

    .rule-slot__display {
        margin-left: 40px;
    }
}
</style>
