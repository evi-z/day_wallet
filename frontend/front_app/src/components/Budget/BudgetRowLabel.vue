<template>
    <q-btn flat round dense size="sm" class="label-trigger" :class="{ marked: current }"
        :style="{ color: current?.color }" :aria-label="current?.name || 'Добавить метку'"
        :icon="current ? 'sym_o_label' : 'sym_o_label_outline'" @click.stop>
        <q-tooltip :delay="400">{{ current?.name || 'Добавить метку' }}</q-tooltip>
        <q-menu v-model="open" @hide="name = ''">
            <div class="q-pa-sm" style="width: 230px">
                <q-list dense>
                    <q-item v-for="label in layout.labels" :key="label.id" clickable
                        :active="current?.id === label.id" @click="choose(label.id)">
                        <q-item-section side><i :style="{ background: label.color }" /></q-item-section>
                        <q-item-section style="overflow-wrap:anywhere">{{ label.name }}</q-item-section>
                    </q-item>
                    <q-item v-if="current" clickable @click="choose()">Снять метку</q-item>
                </q-list>
                <form class="q-gutter-y-sm q-pa-xs" @submit.prevent="create">
                    <q-input v-model="name" dense maxlength="40" label="Новая метка" />
                    <div class="row justify-between">
                        <button v-for="c in colors" :key="c" type="button" :style="{ background: c }"
                            :aria-label="c" :aria-pressed="color === c" @click="color = c" />
                    </div>
                    <q-btn-toggle v-model="style" no-caps dense spread flat :options="styles" />
                    <q-btn type="submit" flat dense no-caps color="primary" :disable="!name.trim()" label="Создать и применить" />
                </form>
            </div>
        </q-menu>
    </q-btn>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { createBudgetId } from 'src/domain/budget/defaults'
import type { BudgetIncome, RowLabel } from 'src/domain/budget/types'
import { usePeriodLayout } from './periodLayout'

const props = defineProps<{ income: BudgetIncome, rowId: string }>()
const layout = usePeriodLayout()
const current = computed(() => layout.labels.find(l => l.id === props.income.labelIds?.[props.rowId]))
const open = ref(false)
const name = ref('')
const colors = ['#15803d', '#0f766e', '#2563eb', '#7c3aed', '#c02680', '#c2410c', '#ca8a04', '#475569']
const color = ref('#15803d')
const style = ref<RowLabel['style']>('amount')
const styles = [{ label: 'Сумма', value: 'amount' }, { label: 'Значок', value: 'dot' }, { label: 'Строка', value: 'row' }]
function choose(id?: string) {
    if (id) (props.income.labelIds ??= {})[props.rowId] = id
    else if (props.income.labelIds) delete props.income.labelIds[props.rowId]
    open.value = false
}
function create() {
    if (!name.value.trim()) return
    const id = createBudgetId()
    layout.add({ id, name: name.value.trim(), color: color.value, style: style.value })
    choose(id)
}
</script>

<style scoped>
i, button[type=button]:not(.q-btn) { display: block; border: none; border-radius: 50%; width: 18px; height: 18px; cursor: pointer; }
button[aria-pressed=true] { outline: 2px solid #334155; outline-offset: 2px; }
</style>
