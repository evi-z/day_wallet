<template>
    <section class="summary-columns-settings">
        <div class="summary-columns-settings__head">
            <div>
                <div class="summary-columns-settings__title">Колонки сводки</div>
                <div class="summary-columns-settings__hint">
                    Колонка — это показатель, постоянная статья каталога или сберегательный счёт.
                    Название можно переопределить, а порядок строк задаёт порядок колонок в сводке.
                </div>
            </div>
            <q-btn flat dense no-caps icon="sym_o_restart_alt" label="По умолчанию"
                @click="resetToDefault">
                <q-tooltip>Вернуть компактный набор колонок</q-tooltip>
            </q-btn>
        </div>

        <div v-if="!draft.length" class="summary-columns-settings__empty">
            Колонок пока нет. Добавьте показатель, статью или счёт — сводка появится сразу.
        </div>

        <div v-else class="summary-columns-settings__list">
            <div v-for="(column, index) in draft" :key="column.id" class="summary-column-row">
                <div class="summary-column-row__order">
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                        :disable="index === 0" aria-label="Выше" @click="move(index, -1)" />
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                        :disable="index === draft.length - 1" aria-label="Ниже" @click="move(index, 1)" />
                </div>

                <q-btn flat no-caps align="left" class="summary-column-row__source"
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

                <q-btn flat round dense size="sm" icon="sym_o_delete" color="negative"
                    aria-label="Удалить колонку" @click="remove(index)" />
            </div>
        </div>

        <q-btn flat no-caps color="primary" icon="sym_o_add" label="Добавить колонку"
            class="summary-columns-settings__add" @click="openPicker(null)" />

        <BudgetSummaryColumnSourcePicker v-model="pickerOpen" :current-source="pickerSource"
            :used-sources="pickerUsed" :accounts="accounts" :catalog="catalog"
            @select="handleSelect" />
    </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { createBudgetId } from 'src/domain/budget/defaults'
import {
    createDefaultSummaryColumns,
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

const remove = (index: number) => {
    draft.value.splice(index, 1)
    emitUpdate()
}

const resetToDefault = () => {
    draft.value = createDefaultSummaryColumns(props.accounts)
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
.summary-columns-settings {
    display: flex;
    width: 100%;
    flex-direction: column;
    gap: 10px;
}

.summary-columns-settings__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
}

.summary-columns-settings__head > .q-btn {
    flex: 0 0 auto;
    white-space: nowrap;
}

.summary-columns-settings__title {
    color: #374151;
    font-size: 13px;
    font-weight: 600;
}

.summary-columns-settings__hint {
    max-width: 720px;
    margin-top: 2px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.summary-columns-settings__list {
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

.summary-columns-settings__empty {
    padding: 18px 12px;
    border: 1px dashed #d1d5db;
    border-radius: 9px;
    color: #6b7280;
    font-size: 12px;
    text-align: center;
}

.summary-columns-settings__add {
    align-self: flex-start;
}

@media (max-width: 900px) {
    .summary-column-row {
        display: grid;
        grid-template-columns: 1fr auto;
        grid-template-areas:
            "order delete"
            "source source"
            "label label"
            "display display";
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
