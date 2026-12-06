<template>
    <q-dialog v-model="open" persistent>
        <q-card class="summary-view-editor">
            <q-bar class="summary-view-editor__bar">
                <q-icon name="sym_o_bookmark" size="18px" />
                <span class="q-ml-xs">{{ isNew ? 'Новый вид' : 'Изменить вид' }}</span>
                <q-space />
                <q-btn dense flat icon="close" aria-label="Закрыть" @click="open = false" />
            </q-bar>

            <q-card-section class="summary-view-editor__name-section">
                <q-input v-model="name" dense outlined label="Название вида" maxlength="60"
                    :error="!!nameError" :error-message="nameError" autofocus />
            </q-card-section>
            <q-separator />

            <div class="summary-view-editor__body">
                <SummaryColumnsEditor :columns="columns" :accounts="accounts" :catalog="catalog"
                    @update:columns="columns = $event" />
            </div>

            <q-separator />
            <q-card-actions class="summary-view-editor__footer">
                <q-btn v-if="!isNew" flat no-caps color="negative" label="Удалить"
                    @click="emit('delete', view!)" />
                <q-space />
                <q-btn flat no-caps label="Отмена" @click="open = false" />
                <q-btn unelevated no-caps color="primary" label="Сохранить"
                    :disable="!canSave" @click="save" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
    isSummaryViewNameTaken,
    type BudgetSummaryRule,
} from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryView,
} from 'src/domain/budget/types'
import SummaryColumnsEditor from './SummaryColumnsEditor.vue'

const props = defineProps<{
    modelValue: boolean,
    view: BudgetSummaryView | null,
    views: BudgetSummaryView[],
    rules: BudgetSummaryRule[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    save: [view: BudgetSummaryView],
    delete: [view: BudgetSummaryView],
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const name = ref('')
const columns = ref<BudgetSummaryColumn[]>([])

const isNew = computed(() => !!props.view
    && !props.views.some(view => view.id === props.view!.id))

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen || !props.view) return
    name.value = props.view.name
    columns.value = props.view.columns.map(column => ({ ...column }))
})

const nameError = computed(() => {
    if (!name.value.trim()) return 'Введите название'
    if (isSummaryViewNameTaken(
        name.value,
        props.views,
        props.rules,
        isNew.value ? undefined : props.view?.id,
    )) return 'Такое название уже есть'
    return ''
})

const canSave = computed(() =>
    !!props.view && !nameError.value && columns.value.length > 0)

const save = () => {
    if (!props.view || !canSave.value) return
    emit('save', {
        id: props.view.id,
        name: name.value.trim(),
        columns: columns.value.map(column => ({ ...column })),
        createdAt: props.view.createdAt,
        updatedAt: new Date().toISOString(),
    })
    open.value = false
}
</script>

<style lang="scss" scoped>
.summary-view-editor {
    display: flex;
    width: 860px;
    max-width: 96vw;
    height: min(680px, 84vh);
    flex-direction: column;
    overflow: hidden;
}

.summary-view-editor__bar {
    flex: 0 0 auto;
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.summary-view-editor__name-section {
    flex: 0 0 auto;
    padding: 10px 14px;
}

.summary-view-editor__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 14px 12px;
}

.summary-view-editor__footer {
    flex: 0 0 auto;
    padding: 6px 10px;
}
</style>
