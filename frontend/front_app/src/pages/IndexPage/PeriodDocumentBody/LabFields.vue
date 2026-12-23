<template>
    <q-btn-toggle :model-value="mode" @update:model-value="emit('mode', $event)" no-caps unelevated
        color="white" text-color="grey-9" toggle-color="primary"
        :options="[{label:'Весь период', value:'limit'}, {label:'Потратить ещё', value:'spend'}, {label:'Оставить', value:'leave'}]" />
    <MoneyInput v-model="amount" @focus="emit('startAmount')" @blur="emit('endAmount')" :label="mode === 'limit' ? 'Бюджет периода' : mode === 'spend' ? 'Потратить ещё' : 'Оставить к концу'" />
    <MoneyInput :model-value="weekend ?? defaultWeekend" label="На выходной · пт, сб" @update:model-value="weekend = $event === defaultWeekend ? null : $event" />
    <q-btn v-if="weekend != null" flat round dense icon="sym_o_restart_alt" aria-label="Вернуть план выходных периода" @click="weekend = null" />
</template>

<script setup lang="ts">
import MoneyInput from 'src/components/MoneyInput/index.vue'
import type { PulseTargetMode } from 'src/domain/period_calc'

defineProps<{ mode: PulseTargetMode, defaultWeekend: number }>()
const emit = defineEmits<{ mode: [value: PulseTargetMode], startAmount: [], endAmount: [] }>()
const amount = defineModel<number>('amount', { required: true })
const weekend = defineModel<number | null>('weekend', { required: true })
</script>
