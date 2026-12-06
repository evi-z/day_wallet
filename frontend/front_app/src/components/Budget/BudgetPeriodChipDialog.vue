<template>
    <q-dialog v-model="open" persistent>
        <q-card class="chip-dialog">
            <q-bar class="chip-dialog__bar">
                <q-icon name="sym_o_bookmark_add" size="18px" />
                <span class="q-ml-xs">Новый чип периода</span>
                <q-space />
                <q-btn dense flat icon="close" @click="open = false" />
            </q-bar>

            <q-card-section class="q-gutter-y-md">
                <q-btn-toggle v-model="kind" no-caps unelevated toggle-color="primary"
                    :options="kindOptions" />

                <q-select v-model="targetId" :options="options" outlined dense emit-value map-options
                    label="Что показывать" />

                <div class="chip-dialog__row">
                    <span class="chip-dialog__label">Цвет</span>
                    <ChipColorPicker v-model="color" />
                </div>

                <div class="chip-dialog__preview">
                    <span class="chip-dialog__preview-label">Предпросмотр</span>
                    <span class="chip-dialog__chip" :style="previewStyle">
                        {{ selectedLabel || 'Чип' }}
                    </span>
                </div>

                <div v-if="!options.length" class="chip-dialog__empty">
                    Все доступные счета и статьи уже добавлены.
                </div>
            </q-card-section>

            <q-separator />
            <q-card-actions align="right" class="q-pa-sm">
                <q-btn flat no-caps label="Отмена" @click="open = false" />
                <q-btn unelevated no-caps color="primary" label="Добавить" :disable="!canAdd"
                    @click="add" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChipColorPicker from './ChipColorPicker.vue'
import { chipStyle } from './chipColors'
import { createBudgetId } from 'src/domain/budget/defaults'
import type {
    BudgetCategoryDefinition,
    BudgetChipColor,
    BudgetPeriodChip,
    BudgetPeriodChipKind,
    BudgetSavingsAccount,
} from 'src/domain/budget/types'

const props = defineProps<{
    modelValue: boolean
    accounts: BudgetSavingsAccount[]
    catalog: BudgetCategoryDefinition[]
    exclude: BudgetPeriodChip[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    add: [chip: BudgetPeriodChip]
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const kind = ref<BudgetPeriodChipKind>('savingsAccount')
const targetId = ref('')
const color = ref<BudgetChipColor>('gray')

const usedSavingsIds = computed(() => new Set(props.exclude
    .filter(chip => chip.kind === 'savingsAccount')
    .map(chip => chip.targetId)))
const usedCategoryIds = computed(() => new Set(props.exclude
    .filter(chip => chip.kind === 'category')
    .map(chip => chip.targetId)))

const savingsOptions = computed(() => props.accounts
    .filter(account => !usedSavingsIds.value.has(account.id))
    .map(account => ({ label: account.name, value: account.id })))
const categoryOptions = computed(() => {
    const options: Array<{ label: string, value: string }> = []
    for (const definition of props.catalog) {
        if (definition.archived === true) continue
        if (!definition.savingsAccountId && !usedCategoryIds.value.has(definition.id)) {
            options.push({ label: definition.name, value: definition.id })
        }
        for (const child of definition.children) {
            if (child.archived === true || child.savingsAccountId) continue
            if (usedCategoryIds.value.has(child.id)) continue
            options.push({ label: `${definition.name} · ${child.name}`, value: child.id })
        }
    }
    return options
})

const options = computed(() =>
    kind.value === 'savingsAccount' ? savingsOptions.value : categoryOptions.value)

const kindOptions = computed(() => [
    { label: 'Сберегательный счёт', value: 'savingsAccount', disable: !savingsOptions.value.length },
    { label: 'Статья', value: 'category', disable: !categoryOptions.value.length },
])

const selectedLabel = computed(() =>
    options.value.find(option => option.value === targetId.value)?.label ?? '')

const canAdd = computed(() =>
    !!targetId.value && options.value.some(option => option.value === targetId.value))

const previewStyle = computed(() => chipStyle(color.value))

const firstTarget = (value: BudgetPeriodChipKind) =>
    (value === 'savingsAccount' ? savingsOptions.value : categoryOptions.value)[0]?.value ?? ''

watch(() => props.modelValue, isOpen => {
    if (!isOpen) return
    kind.value = savingsOptions.value.length ? 'savingsAccount' : 'category'
    targetId.value = firstTarget(kind.value)
    color.value = 'gray'
})

watch(kind, value => {
    targetId.value = firstTarget(value)
})

watch(options, items => {
    if (!items.some(option => option.value === targetId.value)) {
        targetId.value = items[0]?.value ?? ''
    }
})

const add = () => {
    if (!canAdd.value) return
    emit('add', {
        id: createBudgetId(),
        kind: kind.value,
        targetId: targetId.value,
        color: color.value,
    })
    open.value = false
}
</script>

<style lang="scss" scoped>
.chip-dialog {
    width: 460px;
    max-width: 96vw;
}

.chip-dialog__bar {
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.chip-dialog__row {
    display: flex;
    align-items: center;
    gap: 10px;
}

.chip-dialog__label {
    color: #4b5563;
    font-size: 12px;
}

.chip-dialog__preview {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border: 1px dashed #d1d5db;
    border-radius: 8px;
}

.chip-dialog__preview-label {
    color: #9ca3af;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.chip-dialog__chip {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    line-height: 18px;
    white-space: nowrap;
}

.chip-dialog__empty {
    color: #b45309;
    font-size: 12px;
}
</style>
