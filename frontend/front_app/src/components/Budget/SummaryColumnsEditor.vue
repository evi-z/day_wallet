<template>
    <div class="summary-columns-editor">
        <SummaryColumnsPreview :columns="draft.filter(column => !column.hidden)" :accounts="accounts" :catalog="catalog" />

        <div class="summary-columns-editor__section-head">
            <span class="summary-columns-editor__section-title">Колонки</span>
            <span class="summary-columns-editor__section-count">{{ draft.length }}</span>
        </div>

        <div v-if="!draft.length" class="summary-columns-editor__empty">
            Колонок пока нет. Добавьте показатель, статью или счёт — сводка появится сразу.
        </div>

        <div v-else class="summary-columns-editor__list">
            <div v-for="(column, index) in draft" :key="column.id" class="summary-column-row">
                <div class="summary-column-row__order">
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                        :disable="index === 0" aria-label="Выше" @click="move(index, -1)" />
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                        :disable="index === draft.length - 1" aria-label="Ниже" @click="move(index, 1)" />
                </div>

                <q-btn flat no-caps align="left" class="summary-column-row__source" :class="{ 'is-column-hidden': column.hidden }"
                    @click="openPicker(index)">
                    <q-icon :name="sourceIcon(column)" size="16px" class="summary-column-row__icon" />
                    <span class="summary-column-row__source-text">{{ sourceLabel(column) }}</span>
                    <q-icon name="sym_o_expand_more" size="16px" class="summary-column-row__caret" />
                    <q-tooltip>{{ sourceHint(column) }}</q-tooltip>
                </q-btn>

                <q-input v-model="column.label" dense outlined maxlength="40"
                    class="summary-column-row__label" :placeholder="defaultLabel(column)"
                    @update:model-value="emitUpdate">
                    <template #append>
                        <q-icon name="sym_o_edit" size="14px" class="summary-column-row__muted" />
                    </template>
                    <q-tooltip>Своё название вместо «{{ defaultLabel(column) }}»</q-tooltip>
                </q-input>

                <q-btn-toggle v-if="supportsPercent(column)" :model-value="column.display ?? 'amount'"
                    dense unelevated no-caps toggle-color="primary" class="summary-column-row__display"
                    :options="displayOptions"
                    @update:model-value="value => setDisplay(column, value)" />
                <div v-else class="summary-column-row__display-spacer" />

                <SummaryVisibilityButton :hidden="!!column.hidden" :label="column.label || sourceLabel(column)"
                    class="visibility-toggle" @click="toggleHidden(column)" />
                <q-btn flat round dense size="sm" icon="sym_o_delete" color="negative"
                    aria-label="Удалить колонку" @click="remove(index)" />
            </div>
        </div>

        <q-btn flat no-caps color="primary" icon="sym_o_add" label="Добавить колонку"
            class="summary-columns-editor__add" @click="openPicker(null)" />

        <BudgetSummaryColumnSourcePicker v-model="pickerOpen" :current-source="pickerSource"
            :used-sources="pickerUsed" :accounts="accounts" :catalog="catalog"
            @select="handleSelect" />
    </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { createBudgetId } from 'src/domain/budget/defaults'
import {
    parseSummaryColumnSource,
    resolveSummaryColumnLabel,
    summaryColumnSource,
    summaryColumnSupportsPercent,
} from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryColumnDisplay,
} from 'src/domain/budget/types'
import BudgetSummaryColumnSourcePicker from './BudgetSummaryColumnSourcePicker.vue'
import SummaryVisibilityButton from './SummaryVisibilityButton.vue'
import SummaryColumnsPreview from './SummaryColumnsPreview.vue'

const props = defineProps<{
    columns: BudgetSummaryColumn[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
}>()

const emit = defineEmits<{
    'update:columns': [columns: BudgetSummaryColumn[]],
}>()

const clone = (columns: BudgetSummaryColumn[]): BudgetSummaryColumn[] =>
    columns.map(column => ({ ...column }))

const fingerprint = (columns: BudgetSummaryColumn[]) => JSON.stringify(columns.map(column => [
    column.id,
    column.kind,
    column.targetId ?? '',
    column.label ?? '',
    column.display ?? 'amount',
    !!column.hidden,
]))

const draft = ref<BudgetSummaryColumn[]>(clone(props.columns))

watch(() => props.columns, (value) => {
    if (fingerprint(value) === fingerprint(draft.value)) return
    draft.value = clone(value)
}, { deep: true })

const displayOptions = [
    { label: 'Сумма', value: 'amount' },
    { label: '%', value: 'percent' },
    { label: 'Оба', value: 'both' },
]

const supportsPercent = (column: BudgetSummaryColumn) =>
    summaryColumnSupportsPercent(column.kind)

const defaultLabel = (column: BudgetSummaryColumn) =>
    resolveSummaryColumnLabel({ ...column, label: undefined }, props.catalog, props.accounts).label

const sourceLabel = (column: BudgetSummaryColumn) => defaultLabel(column)

const sourceHint = (column: BudgetSummaryColumn) =>
    resolveSummaryColumnLabel({ ...column, label: undefined }, props.catalog, props.accounts).hint

const sourceIcon = (column: BudgetSummaryColumn): string => {
    if (column.kind === 'category') return 'sym_o_label'
    if (column.kind.startsWith('savings')) return 'sym_o_savings'
    if (column.kind === 'income') return 'sym_o_trending_up'
    if (column.kind === 'allocated') return 'sym_o_receipt_long'
    return 'sym_o_account_balance_wallet'
}

const emitUpdate = () => {
    emit('update:columns', draft.value.map(column => ({ ...column })))
}

const setDisplay = (column: BudgetSummaryColumn, value: string | number | null) => {
    column.display = String(value) as BudgetSummaryColumnDisplay
    emitUpdate()
}

const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= draft.value.length) return
    const [item] = draft.value.splice(index, 1)
    if (item) draft.value.splice(target, 0, item)
    emitUpdate()
}

const toggleHidden = (column: BudgetSummaryColumn) => {
    column.hidden = !column.hidden
    emitUpdate()
}

const remove = (index: number) => {
    draft.value.splice(index, 1)
    emitUpdate()
}

const pickerOpen = ref(false)
const pickerSource = ref<string>()
const pickerUsed = ref<string[]>([])
const pickerIndex = ref<number | null>(null)

const openPicker = (index: number | null) => {
    const column = index === null ? undefined : draft.value[index]
    pickerIndex.value = index
    pickerSource.value = column ? summaryColumnSource(column) : undefined
    pickerUsed.value = draft.value
        .filter((_, current) => current !== index)
        .map(summaryColumnSource)
    pickerOpen.value = true
}

const handleSelect = (source: string) => {
    const parsed = parseSummaryColumnSource(source)
    if (!parsed) return
    const index = pickerIndex.value
    if (index === null) {
        draft.value.push({
            id: createBudgetId(),
            kind: parsed.kind,
            targetId: parsed.targetId,
            display: 'amount',
        })
    } else {
        const column = draft.value[index]
        if (!column) return
        column.kind = parsed.kind
        column.targetId = parsed.targetId
        column.label = undefined
        if (!summaryColumnSupportsPercent(parsed.kind)) column.display = 'amount'
    }
    emitUpdate()
}
</script>

<style lang="scss" scoped>
.summary-columns-editor {
    display: flex;
    width: 100%;
    flex-direction: column;
    gap: 10px;
}

.summary-columns-editor__section-head {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin-top: 2px;
    padding-top: 8px;
    border-top: 1px solid #eef1f5;
}

.summary-columns-editor__section-title {
    color: #6b7280;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.summary-columns-editor__section-count {
    color: #9ca3af;
    font-size: 10px;
}

.summary-columns-editor__list {
    display: flex;
    flex-direction: column;
    gap: 7px;
}

.summary-column-row {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 8px;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fbfcfd;
}

.summary-column-row__order {
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
}

.summary-column-row__source {
    display: flex;
    flex: 1 1 34%;
    min-width: 210px;
    height: 34px;
    align-items: center;
    justify-content: flex-start;
    gap: 6px;
    padding: 0 9px;
    border: 1px solid #d7dde5;
    border-radius: 8px;
    background: #fff;
    color: #1f2937;
    font-size: 12.5px;
    text-transform: none;
}

.summary-column-row__source:hover {
    border-color: #9ca3af;
}

.summary-column-row__source :deep(.q-btn__content) {
    width: 100%;
    justify-content: flex-start;
}

.summary-column-row__icon {
    flex: 0 0 auto;
    color: #0f766e;
}

.summary-column-row__source-text {
    overflow: hidden;
    flex: 1 1 auto;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.summary-column-row__caret {
    flex: 0 0 auto;
    color: #9ca3af;
}

.summary-column-row__label {
    flex: 1 1 28%;
    min-width: 160px;
}

.summary-column-row__display {
    flex: 0 0 auto;
}

.summary-column-row__display :deep(.q-btn) {
    min-width: 48px;
    font-size: 11px;
}

.summary-column-row__display-spacer {
    flex: 0 0 auto;
    width: 1px;
}

.summary-column-row__muted {
    color: #9ca3af;
}

.summary-columns-editor__empty {
    padding: 18px 12px;
    border: 1px dashed #d1d5db;
    border-radius: 9px;
    color: #6b7280;
    font-size: 12px;
    text-align: center;
}

.summary-columns-editor__add {
    align-self: flex-start;
}

.summary-column-row__source.is-column-hidden { opacity: 0.55; }

@media (max-width: 900px) {
    .visibility-toggle { grid-area: visibility; }

    .summary-column-row {
        display: grid;
        grid-template-columns: 1fr auto auto;
        grid-template-areas:
            "order visibility delete"
            "source source source"
            "label label label"
            "display display display";
        row-gap: 7px;
        align-items: center;
    }

    .summary-column-row__order {
        grid-area: order;
        flex-direction: row;
    }

    .summary-column-row__source {
        grid-area: source;
        width: 100%;
        min-width: 0;
    }

    .summary-column-row__label {
        grid-area: label;
        width: 100%;
        min-width: 0;
    }

    .summary-column-row__display {
        grid-area: display;
    }

    .summary-column-row__display-spacer {
        display: none;
    }

    .summary-column-row > .q-btn:last-child {
        grid-area: delete;
        justify-self: end;
    }
}
</style>
