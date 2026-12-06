<template>
    <div class="chips-settings">
        <div class="chips-settings__head">
            <span class="chips-settings__count">
                Свои чипы: {{ chips.length }}/{{ BUDGET_PERIOD_CHIP_LIMIT }}
            </span>
            <q-icon name="sym_o_help" size="15px" class="chips-settings__help">
                <q-tooltip>
                    До трёх своих чипов. Если они не помещаются в шапке периода,
                    лишние скрываются
                </q-tooltip>
            </q-icon>
            <q-space />
            <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить чип" :disable="!canAdd"
                @click="dialogOpen = true">
                <q-tooltip v-if="!canAdd && chips.length < BUDGET_PERIOD_CHIP_LIMIT">
                    Нет доступных счетов или статей
                </q-tooltip>
                <q-tooltip v-else-if="!canAdd">
                    Достигнут лимит {{ BUDGET_PERIOD_CHIP_LIMIT }} чипа
                </q-tooltip>
            </q-btn>
        </div>

        <div class="chips-settings__list">
            <div v-for="(item, index) in orderedItems" :key="item.key" class="chips-settings__row">
                <ChipColorPicker :model-value="item.color" @update:model-value="value => setItemColor(item, value)" />
                <span class="chips-settings__name" :class="{ 'chips-settings__name--missing': item.missing }">
                    {{ item.label }}
                </span>
                <template v-if="item.type !== 'custom'">
                    <q-icon name="sym_o_help" size="15px" class="chips-settings__help">
                        <q-tooltip>{{ item.help }}</q-tooltip>
                    </q-icon>
                    <span class="chips-settings__badge">служебный</span>
                </template>
                <div class="chips-settings__actions">
                    <span class="chips-settings__delete-slot">
                        <q-btn v-if="item.type === 'custom'" flat round dense size="sm" icon="sym_o_delete"
                            color="negative" aria-label="Удалить чип" @click="removeItem(item)" />
                    </span>
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up" :disable="index === 0"
                        aria-label="Выше" @click="moveItem(item.key, -1)" />
                    <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down"
                        :disable="index === orderedItems.length - 1" aria-label="Ниже"
                        @click="moveItem(item.key, 1)" />
                </div>
            </div>
        </div>

        <div v-if="!chips.length" class="chips-settings__empty">
            Пока нет своих чипов. Добавьте счёт или статью, чтобы видеть их в шапке периода.
        </div>

        <BudgetPeriodChipDialog v-model="dialogOpen" :accounts="accounts" :catalog="catalog" :exclude="chips"
            @add="addChip" />
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import ChipColorPicker from './ChipColorPicker.vue'
import BudgetPeriodChipDialog from './BudgetPeriodChipDialog.vue'
import {
    BUDGET_PERIOD_CHIP_LIMIT,
    INCOME_CHIP_TOKEN,
    UNALLOCATED_CHIP_TOKEN,
    normalizePeriodChipOrder,
} from 'src/domain/budget/chips'
import type {
    BudgetCategoryDefinition,
    BudgetChipColor,
    BudgetPeriodChip,
    BudgetPeriodChipColors,
    BudgetSavingsAccount,
} from 'src/domain/budget/types'

type ChipSettingsItem = {
    type: 'income' | 'unallocated' | 'custom'
    key: string
    label: string
    color: BudgetChipColor
    help?: string
    chip?: BudgetPeriodChip
    missing?: boolean
}

const props = defineProps<{
    chips: BudgetPeriodChip[]
    order: string[]
    colors: BudgetPeriodChipColors
    accounts: BudgetSavingsAccount[]
    catalog: BudgetCategoryDefinition[]
}>()

const emit = defineEmits<{
    'update:chips': [value: BudgetPeriodChip[]]
    'update:order': [value: string[]]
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

const isMissing = (chip: BudgetPeriodChip) => {
    if (chip.kind === 'savingsAccount') {
        return !props.accounts.some(account => account.id === chip.targetId)
    }
    return !props.catalog.some(definition =>
        definition.id === chip.targetId
        || definition.children.some(child => child.id === chip.targetId))
}

const orderedItems = computed<ChipSettingsItem[]>(() => {
    const items: ChipSettingsItem[] = []
    for (const token of normalizePeriodChipOrder(props.order, props.chips)) {
        if (token === INCOME_CHIP_TOKEN) {
            items.push({
                type: 'income',
                key: token,
                label: 'Доход',
                color: props.colors.income ?? 'gray',
                help: 'Сумма всех приходов периода',
            })
            continue
        }
        if (token === UNALLOCATED_CHIP_TOKEN) {
            items.push({
                type: 'unallocated',
                key: token,
                label: 'Не распределено',
                color: props.colors.unallocated ?? 'gray',
                help: 'Нераспределённый доход периода. Показывается только если остаток ненулевой',
            })
            continue
        }

        const chip = props.chips.find(item => item.id === token)
        if (!chip) continue
        items.push({
            type: 'custom',
            key: token,
            chip,
            label: chipLabel(chip),
            color: chip.color,
            missing: isMissing(chip),
        })
    }
    return items
})

const setItemColor = (item: ChipSettingsItem, color: BudgetChipColor) => {
    if (item.type === 'income') {
        emit('update:colors', { ...props.colors, income: color })
        return
    }
    if (item.type === 'unallocated') {
        emit('update:colors', { ...props.colors, unallocated: color })
        return
    }
    if (item.chip) {
        emit('update:chips', props.chips.map(chip =>
            chip.id === item.chip!.id ? { ...chip, color } : chip))
    }
}

const moveItem = (key: string, delta: number) => {
    const tokens = normalizePeriodChipOrder(props.order, props.chips)
    const index = tokens.indexOf(key)
    const target = index + delta
    if (index < 0 || target < 0 || target >= tokens.length) return
    const next = [...tokens]
    const [token] = next.splice(index, 1)
    next.splice(target, 0, token!)
    emit('update:order', next)
}

const removeItem = (item: ChipSettingsItem) => {
    if (item.type !== 'custom' || !item.chip) return
    const nextChips = props.chips.filter(chip => chip.id !== item.chip!.id)
    emit('update:chips', nextChips)
    emit('update:order', normalizePeriodChipOrder(props.order, nextChips))
}

const addChip = (chip: BudgetPeriodChip) => {
    if (props.chips.length >= BUDGET_PERIOD_CHIP_LIMIT) return
    const nextChips = [...props.chips, chip]
    emit('update:chips', nextChips)
    emit('update:order', normalizePeriodChipOrder([...props.order, chip.id], nextChips))
}
</script>

<style lang="scss" scoped>
.chips-settings {
    display: flex;
    flex-direction: column;
}

.chips-settings__head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
}

.chips-settings__count {
    color: #6b7280;
    font-size: 12px;
}

.chips-settings__help {
    color: #9ca3af;
    cursor: help;
}

.chips-settings__list {
    display: flex;
    flex-direction: column;
}

.chips-settings__row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    border-bottom: 1px solid #f1f5f9;
}

.chips-settings__row:last-child {
    border-bottom: none;
}

.chips-settings__name {
    flex: 1 1 auto;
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

.chips-settings__badge {
    flex: 0 0 auto;
    padding: 0 5px;
    border-radius: 3px;
    background: #f3f4f6;
    color: #6b7280;
    font-size: 10px;
    line-height: 16px;
}

.chips-settings__actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 2px;
}

.chips-settings__delete-slot {
    display: flex;
    flex: 0 0 28px;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
}

.chips-settings__empty {
    padding: 4px 0;
    color: #6b7280;
    font-size: 12px;
}
</style>
