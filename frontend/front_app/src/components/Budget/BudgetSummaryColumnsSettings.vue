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
            <q-btn flat dense no-caps icon="sym_o_view_column" label="Пресеты">
                <q-menu>
                    <q-list style="min-width: 280px">
                        <q-item v-for="preset in presets" :key="preset.id" clickable
                            v-close-popup @click="applyPreset(preset.id)">
                            <q-item-section avatar>
                                <q-icon :name="presetIcons[preset.id]" />
                            </q-item-section>
                            <q-item-section>
                                <q-item-label>{{ preset.label }}</q-item-label>
                                <q-item-label caption>{{ preset.hint }}</q-item-label>
                            </q-item-section>
                        </q-item>
                    </q-list>
                </q-menu>
            </q-btn>
        </div>

        <div v-if="draft.length" class="summary-preview">
            <div class="summary-preview__caption">Предпросмотр шапки</div>
            <div class="summary-preview__strip" role="img"
                aria-label="Порядок и названия колонок сводки">
                <span class="summary-preview__period">Период</span>
                <span v-for="column in draft" :key="column.id" class="summary-preview__cell"
                    :class="{ 'is-missing': previewMeta(column).missing }"
                    :title="previewMeta(column).hint">
                    <q-icon :name="sourceIcon(column)" size="14px" class="summary-preview__icon" />
                    <span class="summary-preview__label">{{ previewMeta(column).label }}</span>
                    <span v-if="column.display === 'percent'" class="summary-preview__mode">%</span>
                    <span v-else-if="column.display === 'both'" class="summary-preview__mode">∑ + %</span>
                </span>
            </div>
        </div>

        <div class="summary-columns-settings__section-head">
            <span class="summary-columns-settings__section-title">Колонки</span>
            <span class="summary-columns-settings__section-count">{{ draft.length }}</span>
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
import { useQuasar } from 'quasar'
import { createBudgetId } from 'src/domain/budget/defaults'
import {
    BUDGET_SUMMARY_PRESETS,
    createSummaryPresetColumns,
    parseSummaryColumnSource,
    resolveSummaryColumnLabel,
    summaryColumnSource,
    summaryColumnSupportsPercent,
    type BudgetSummaryPresetId,
} from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryColumnDisplay,
} from 'src/domain/budget/types'
import BudgetSummaryColumnSourcePicker from './BudgetSummaryColumnSourcePicker.vue'

const $q = useQuasar()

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

const presets = BUDGET_SUMMARY_PRESETS

const presetIcons: Record<BudgetSummaryPresetId, string> = {
    compact: 'sym_o_view_column',
    savings: 'sym_o_savings',
    articles: 'sym_o_label',
}

const previewMeta = (column: BudgetSummaryColumn) =>
    resolveSummaryColumnLabel({ ...column, display: 'amount' }, props.catalog, props.accounts)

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

const applyPreset = (preset: BudgetSummaryPresetId) => {
    const next = createSummaryPresetColumns(preset, props.accounts, props.catalog)
    if (fingerprint(next) === fingerprint(draft.value)) return
    const previous = clone(draft.value)
    const meta = BUDGET_SUMMARY_PRESETS.find(item => item.id === preset)
    draft.value = next
    emitUpdate()
    $q.notify({
        message: `Пресет «${meta?.label ?? preset}» применён`,
        timeout: 4000,
        actions: [{
            label: 'Отменить',
            color: 'white',
            handler: () => {
                draft.value = previous
                emitUpdate()
            },
        }],
    })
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

.summary-preview {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.summary-preview__caption {
    color: #9ca3af;
    font-size: 10px;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.summary-preview__strip {
    display: flex;
    overflow-x: auto;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fafafa;
}

.summary-preview__period {
    position: sticky;
    left: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    padding: 7px 12px;
    border-right: 1px solid #e5e7eb;
    background: #f3f4f6;
    color: #6b7280;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
}

.summary-preview__cell {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 7px 10px;
    border-right: 1px solid #f1f5f9;
    color: #374151;
    font-size: 11.5px;
    white-space: nowrap;
}

.summary-preview__cell:last-child {
    border-right: none;
}

.summary-preview__cell.is-missing,
.summary-preview__cell.is-missing .summary-preview__icon {
    color: #b45309;
}

.summary-preview__icon {
    flex: 0 0 auto;
    color: #0f766e;
}

.summary-preview__label {
    overflow: hidden;
    max-width: 160px;
    text-overflow: ellipsis;
}

.summary-preview__mode {
    padding: 0 4px;
    border-radius: 4px;
    background: #ecfdf5;
    color: #047857;
    font-size: 9.5px;
    font-weight: 600;
}

.summary-columns-settings__section-head {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin-top: 2px;
    padding-top: 8px;
    border-top: 1px solid #eef1f5;
}

.summary-columns-settings__section-title {
    color: #6b7280;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.summary-columns-settings__section-count {
    color: #9ca3af;
    font-size: 10px;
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
