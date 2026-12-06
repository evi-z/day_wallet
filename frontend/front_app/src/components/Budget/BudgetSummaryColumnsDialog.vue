<template>
    <q-dialog v-model="open" persistent>
        <q-card class="summary-columns">
            <q-bar class="summary-columns__bar">
                <q-icon name="sym_o_view_column" size="18px" />
                <span class="q-ml-xs">Колонки сводки</span>
                <q-space />
                <q-btn dense flat icon="close" aria-label="Закрыть" @click="close" />
            </q-bar>

            <q-card-section class="summary-columns__hint">
                Периоды идут строками. Колонка может показывать показатель, постоянную
                статью, подстатью или сберегательный счёт. Процент считается от дохода периода.
            </q-card-section>
            <q-separator />

            <q-card-section class="summary-columns__list">
                <div v-for="(column, index) in draft" :key="column.id" class="summary-columns__row">
                    <div class="summary-columns__order">
                        <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                            :disable="index === 0" aria-label="Выше" @click="move(index, -1)" />
                        <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                            :disable="index === draft.length - 1" aria-label="Ниже" @click="move(index, 1)" />
                    </div>

                    <div class="summary-columns__fields">
                        <q-select v-model="column.source" :options="sourceOptions" outlined dense
                            emit-value map-options options-dense class="summary-columns__source"
                            @update:model-value="applySource(column)" />
                        <q-input v-model="column.label" outlined dense class="summary-columns__label"
                            :placeholder="defaultLabel(column)" maxlength="40">
                            <template #append>
                                <q-icon name="sym_o_edit" size="15px" class="summary-columns__muted" />
                            </template>
                        </q-input>
                    </div>

                    <q-btn-toggle v-if="summaryColumnSupportsPercent(column.kind)"
                        v-model="column.display" dense unelevated no-caps toggle-color="primary"
                        class="summary-columns__display"
                        title="Сумма, процент от дохода периода или оба значения"
                        :options="[
                            { label: 'Сумма', value: 'amount' },
                            { label: '%', value: 'percent' },
                            { label: 'Оба', value: 'both' },
                        ]" />

                    <q-btn flat round dense size="sm" icon="sym_o_delete" color="negative"
                        aria-label="Удалить колонку" :disable="draft.length === 1"
                        @click="remove(index)" />
                </div>

                <div v-if="!draft.length" class="summary-columns__empty">
                    Пока нет ни одной колонки. Добавьте показатель, статью или счёт.
                </div>

                <q-btn flat no-caps color="primary" icon="sym_o_add" label="Добавить колонку"
                    class="summary-columns__add" @click="addColumn" />
            </q-card-section>

            <q-separator />
            <q-card-actions class="summary-columns__actions">
                <q-btn flat no-caps label="По умолчанию" @click="resetToDefault" />
                <q-space />
                <q-btn flat no-caps label="Отмена" @click="close" />
                <q-btn unelevated no-caps color="primary" label="Сохранить"
                    :disable="!canSave" @click="save" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
} from 'src/domain/budget/types'

type DraftColumn = BudgetSummaryColumn & { source: string }

const props = defineProps<{
    modelValue: boolean
    columns: BudgetSummaryColumn[]
    accounts: BudgetSavingsAccount[]
    catalog: BudgetCategoryDefinition[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    save: [columns: BudgetSummaryColumn[]]
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const draft = ref<DraftColumn[]>([])

const toDraft = (column: BudgetSummaryColumn): DraftColumn => ({
    ...column,
    display: summaryColumnSupportsPercent(column.kind)
        ? (column.display ?? 'amount')
        : 'amount',
    source: summaryColumnSource(column),
})

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen) return
    draft.value = props.columns.map(toDraft)
})

const sourceOptions = computed<Array<{ label: string, value: string }>>(() => {
    const options: Array<{ label: string, value: string }> = [
        { label: 'Показатель · Доход', value: 'income' },
        { label: 'Показатель · Распределено', value: 'allocated' },
        { label: 'Показатель · Свободно', value: 'free' },
    ]

    for (const account of props.accounts) {
        options.push(
            { label: `Счёт · ${account.name} · всего пополнено`, value: `savingsFlow:${account.id}` },
            { label: `Счёт · ${account.name} · остаток`, value: `savingsBalance:${account.id}` },
            { label: `Счёт · ${account.name} · взнос из приходов`, value: `savingsAllocated:${account.id}` },
            { label: `Счёт · ${account.name} · ручное пополнение Δ`, value: `savingsDelta:${account.id}` },
        )
    }

    for (const definition of props.catalog) {
        if (definition.archived === true) continue
        options.push({
            label: `Статья · ${definition.name}`,
            value: `category:${definition.id}`,
        })
        for (const child of definition.children) {
            if (child.archived === true) continue
            options.push({
                label: `Подстатья · ${definition.name} · ${child.name}`,
                value: `category:${child.id}`,
            })
        }
    }

    for (const column of draft.value) {
        if (options.some(option => option.value === column.source)) continue
        options.push({ label: `Источник недоступен · ${column.source}`, value: column.source })
    }

    return options
})

const defaultLabel = (column: DraftColumn): string =>
    resolveSummaryColumnLabel(column, props.catalog, props.accounts).label

const applySource = (column: DraftColumn) => {
    const parsed = parseSummaryColumnSource(column.source)
    if (!parsed) return
    column.kind = parsed.kind
    column.targetId = parsed.targetId
    if (!summaryColumnSupportsPercent(parsed.kind)) column.display = 'amount'
}

const addColumn = () => {
    const used = new Set(draft.value.map(column => column.source))
    const next = sourceOptions.value.find(option => !used.has(option.value))
        ?? sourceOptions.value[0]
    if (!next) return
    const parsed = parseSummaryColumnSource(next.value)
    if (!parsed) return
    draft.value.push({
        id: createBudgetId(),
        source: next.value,
        kind: parsed.kind,
        targetId: parsed.targetId,
        display: 'amount',
    })
}

const remove = (index: number) => {
    if (draft.value.length === 1) return
    draft.value.splice(index, 1)
}

const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= draft.value.length) return
    const [item] = draft.value.splice(index, 1)
    if (item) draft.value.splice(target, 0, item)
}

const resetToDefault = () => {
    draft.value = createDefaultSummaryColumns(props.accounts).map(toDraft)
}

const canSave = computed(() =>
    draft.value.length > 0 && draft.value.every(column => !!column.source))

const close = () => {
    open.value = false
}

const save = () => {
    if (!canSave.value) return
    const columns = draft.value.map(({ source: _source, ...column }) => ({
        ...column,
        label: column.label?.trim() || undefined,
        targetId: column.targetId || undefined,
        display: column.display ?? 'amount',
    }))
    emit('save', columns)
    close()
}
</script>

<style lang="scss" scoped>
.summary-columns {
    width: 820px;
    max-width: 96vw;
}

.summary-columns__bar {
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.summary-columns__hint {
    padding: 10px 16px;
    color: #4b5563;
    font-size: 12px;
    line-height: 1.45;
}

.summary-columns__list {
    display: flex;
    max-height: 58vh;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    padding: 12px 14px;
}

.summary-columns__row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fbfcfd;
}

.summary-columns__order {
    display: flex;
    flex-direction: column;
}

.summary-columns__fields {
    display: flex;
    flex: 1 1 auto;
    gap: 6px;
    min-width: 0;
}

.summary-columns__source {
    flex: 1 1 56%;
    min-width: 220px;
}

.summary-columns__label {
    flex: 1 1 44%;
    min-width: 140px;
}

.summary-columns__display {
    flex: 0 0 auto;
}

.summary-columns__display :deep(.q-btn) {
    min-width: 52px;
    font-size: 11px;
}

.summary-columns__muted {
    color: #9ca3af;
}

.summary-columns__empty {
    padding: 18px 10px;
    border: 1px dashed #d1d5db;
    border-radius: 9px;
    color: #6b7280;
    font-size: 12px;
    text-align: center;
}

.summary-columns__add {
    align-self: flex-start;
    margin-top: 2px;
}

.summary-columns__actions {
    padding: 6px 10px;
}

@media (max-width: 700px) {
    .summary-columns__row {
        flex-wrap: wrap;
    }

    .summary-columns__fields {
        flex-basis: 100%;
        flex-wrap: wrap;
    }

    .summary-columns__source,
    .summary-columns__label {
        flex-basis: 100%;
        min-width: 0;
    }
}
</style>
