<template>
    <div class="chips-settings">
        <div class="chips-settings__hint">
            До трёх чипов в шапке периода. Если они не помещаются, лишние скрываются;
            «Не распределено» появляется только при остатке.
        </div>

        <div class="chips-settings__group">
            <div class="chips-settings__label">Служебные</div>
            <div class="chips-settings__row">
                <ChipColorPicker :model-value="colors.income ?? 'gray'"
                    @update:model-value="value => setColor('income', value)" />
                <span class="chips-settings__name">Доход</span>
            </div>
            <div class="chips-settings__row">
                <ChipColorPicker :model-value="colors.unallocated ?? 'gray'"
                    @update:model-value="value => setColor('unallocated', value)" />
                <span class="chips-settings__name">Не распределено</span>
            </div>
        </div>

        <q-separator class="q-my-sm" />

        <div class="chips-settings__group">
            <div class="chips-settings__label">
                Свои чипы
                <span class="chips-settings__count">{{ chips.length }}/{{ BUDGET_PERIOD_CHIP_LIMIT }}</span>
            </div>

            <div v-for="(chip, index) in chips" :key="chip.id" class="chips-settings__row">
                <ChipColorPicker :model-value="chip.color"
                    @update:model-value="value => updateChip(chip.id, { color: value })" />
                <span class="chips-settings__name" :class="{ 'chips-settings__name--missing': isMissing(chip) }">
                    {{ chipLabel(chip) }}
                </span>
                <q-space />
                <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up"
                    :disable="index === 0" aria-label="Выше" @click="moveChip(chip, -1)" />
                <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                    :disable="index === chips.length - 1" aria-label="Ниже" @click="moveChip(chip, 1)" />
                <q-btn flat round dense size="sm" icon="sym_o_delete" color="negative"
                    aria-label="Удалить чип" @click="removeChip(chip)" />
            </div>

            <div v-if="!chips.length" class="chips-settings__empty">
                Пока нет своих чипов. Добавьте счёт или статью, чтобы видеть их в шапке периода.
            </div>

            <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить чип"
                :disable="!canAdd" @click="dialogOpen = true">
                <q-tooltip v-if="!canAdd && chips.length < BUDGET_PERIOD_CHIP_LIMIT">
                    Нет доступных счетов или статей
                </q-tooltip>
                <q-tooltip v-else-if="!canAdd">
                    Достигнут лимит {{ BUDGET_PERIOD_CHIP_LIMIT }} чипа
                </q-tooltip>
            </q-btn>
        </div>

        <BudgetPeriodChipDialog v-model="dialogOpen" :accounts="accounts" :catalog="catalog"
            :exclude="chips" @add="addChip" />
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import ChipColorPicker from './ChipColorPicker.vue'
import BudgetPeriodChipDialog from './BudgetPeriodChipDialog.vue'
import { BUDGET_PERIOD_CHIP_LIMIT } from 'src/domain/budget/chips'
import { moveById } from 'src/domain/budget/order'
import type {
    BudgetCategoryDefinition,
    BudgetChipColor,
    BudgetPeriodChip,
    BudgetPeriodChipColors,
    BudgetSavingsAccount,
} from 'src/domain/budget/types'

const props = defineProps<{
    chips: BudgetPeriodChip[]
    colors: BudgetPeriodChipColors
    accounts: BudgetSavingsAccount[]
    catalog: BudgetCategoryDefinition[]
}>()

const emit = defineEmits<{
    'update:chips': [value: BudgetPeriodChip[]]
    'update:colors': [value: BudgetPeriodChipColors]
}>()

const dialogOpen = ref(false)

const usedSavingsIds = computed(() => new Set(props.chips
    .filter(chip => chip.kind === 'savingsAccount')
    .map(chip => chip.targetId)))
const usedCategoryIds = computed(() => new Set(props.chips
    .filter(chip => chip.kind === 'category')
    .map(chip => chip.targetId)))

const hasAvailableCategory = computed(() => props.catalog.some(definition => {
    if (definition.archived === true) return false
    if (!definition.savingsAccountId && !usedCategoryIds.value.has(definition.id)) return true
    return definition.children.some(child =>
        child.archived !== true
        && !child.savingsAccountId
        && !usedCategoryIds.value.has(child.id))
}))

const canAdd = computed(() =>
    props.chips.length < BUDGET_PERIOD_CHIP_LIMIT
    && (props.accounts.some(account => !usedSavingsIds.value.has(account.id))
        || hasAvailableCategory.value))

const chipLabel = (chip: BudgetPeriodChip) => {
    if (chip.kind === 'savingsAccount') {
        return props.accounts.find(account => account.id === chip.targetId)?.name ?? 'Счёт удалён'
    }
    for (const definition of props.catalog) {
        if (definition.id === chip.targetId) return definition.name
        const child = definition.children.find(item => item.id === chip.targetId)
        if (child) return child.name
    }
    return 'Статья удалена'
}

const isMissing = (chip: BudgetPeriodChip) =>
    chipLabel(chip) === 'Счёт удалён' || chipLabel(chip) === 'Статья удалена'

const setColor = (key: 'income' | 'unallocated', value: BudgetChipColor) => {
    emit('update:colors', { ...props.colors, [key]: value })
}

const updateChip = (id: string, patch: Partial<BudgetPeriodChip>) => {
    emit('update:chips', props.chips.map(chip => chip.id === id ? { ...chip, ...patch } : chip))
}

const removeChip = (chip: BudgetPeriodChip) => {
    emit('update:chips', props.chips.filter(item => item.id !== chip.id))
}

const moveChip = (chip: BudgetPeriodChip, delta: number) => {
    const next = [...props.chips]
    if (moveById(next, chip.id, delta)) emit('update:chips', next)
}

const addChip = (chip: BudgetPeriodChip) => {
    if (props.chips.length >= BUDGET_PERIOD_CHIP_LIMIT) return
    emit('update:chips', [...props.chips, chip])
}
</script>

<style lang="scss" scoped>
.chips-settings {
    display: flex;
    flex-direction: column;
}

.chips-settings__hint {
    margin-bottom: 10px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.chips-settings__group {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.chips-settings__label {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 2px;
    color: #9ca3af;
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.chips-settings__count {
    color: #6b7280;
    font-weight: 400;
}

.chips-settings__row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
}

.chips-settings__name {
    min-width: 0;
    overflow: hidden;
    color: #1f2937;
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chips-settings__name--missing {
    color: #b45309;
}

.chips-settings__empty {
    padding: 4px 0;
    color: #6b7280;
    font-size: 12px;
}
</style>
