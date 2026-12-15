<template>
    <q-btn flat round dense size="sm" class="label-trigger" :class="{ marked: current }"
        :style="{ color: current?.color }" :aria-label="current?.name || 'Добавить метку'"
        :icon="current ? 'sym_o_label' : 'sym_o_label_outline'" @click.stop>
        <q-tooltip :delay="400">{{ current?.name || 'Добавить метку' }}</q-tooltip>
        <q-menu v-model="open" no-refocus>
            <div class="label-menu">
                <q-list v-if="layout.labels.length" dense>
                    <q-item v-for="label in layout.labels" :key="label.id" clickable
                        :active="current?.id === label.id" @click="choose(label.id)">
                        <q-item-section side>
                            <span class="label-menu__dot" :style="{ backgroundColor: label.color }" />
                        </q-item-section>
                        <q-item-section class="label-menu__name">{{ label.name || 'Без названия' }}</q-item-section>
                    </q-item>
                    <q-item v-if="current" clickable @click="choose()">
                        <q-item-section class="label-menu__clear">Снять метку</q-item-section>
                    </q-item>
                </q-list>
                <div v-else class="label-menu__empty">Меток пока нет</div>
                <q-separator />
                <q-item dense clickable class="label-menu__settings" @click="openSettings">
                    <q-item-section avatar>
                        <q-icon name="sym_o_tune" size="16px" />
                    </q-item-section>
                    <q-item-section>Настроить метки</q-item-section>
                </q-item>
            </div>
        </q-menu>
    </q-btn>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BudgetIncome } from 'src/domain/budget/types'
import { usePeriodLayout } from './periodLayout'

const props = defineProps<{ income: BudgetIncome, rowId: string }>()
const layout = usePeriodLayout()
const current = computed(() => layout.labels.find(label => label.id === props.income.labelIds?.[props.rowId]))
const open = ref(false)

function choose(id?: string) {
    if (id) (props.income.labelIds ??= {})[props.rowId] = id
    else if (props.income.labelIds) delete props.income.labelIds[props.rowId]
    open.value = false
}

function openSettings() {
    open.value = false
    layout.openLabelSettings()
}
</script>

<style scoped>
.label-menu {
    width: 230px;
    padding: 4px 0;
}

.label-menu__dot {
    display: block;
    width: 14px;
    height: 14px;
    border-radius: 50%;
}

.label-menu__name {
    overflow-wrap: anywhere;
}

.label-menu__clear,
.label-menu__empty {
    color: #6b7280;
    font-size: 12.5px;
}

.label-menu__empty {
    padding: 8px 16px;
}

.label-menu__settings {
    min-height: 34px;
    color: #4b5563;
    font-size: 12px;
}

.label-menu__settings :deep(.q-item__section--avatar) {
    min-width: 30px;
    color: #6b7280;
}
</style>
