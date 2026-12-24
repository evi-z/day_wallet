<template>
    <button type="button" class="wallet-date" :class="{ compact }" aria-haspopup="dialog" @click="open = true"
        :aria-expanded="open" :aria-label="label + ' ' + caption">
        <q-icon name="sym_o_event" size="17px" />
        <span class="date-content">
            <span v-if="!compact" class="date-label">{{ label }}</span>
            <span>{{ caption }}</span>
        </span>
        <q-icon v-if="compact" name="sym_o_expand_more" size="16px" />
        <q-menu v-model="open" no-parent-event :offset="[0, 6]" anchor="bottom left" self="top left">
            <DatePanel :value="modelValue" :end="end" :label="label" :reset-date="resetDate"
                :min-date="minDate" :max-date="maxDate"
                @select="select" />
        </q-menu>
    </button>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import DatePanel from './DatePanel.vue'
import { displayDate } from './date'

const props = defineProps<{
    modelValue: string
    end?: string
    label: string
    compact?: boolean
    minDate?: string
    maxDate?: string
    resetDate?: string
}>()
const emit = defineEmits<{
    'update:modelValue': [date: string]
    range: [from: string, to: string]
}>()
const open = ref(false)
const caption = computed(() => {
    const from = displayDate(props.modelValue)
    if (props.end === undefined) return from || 'Выбрать дату'
    const to = displayDate(props.end)
    if (!from && !to) return 'Весь период'
    if (!from) return 'По ' + to
    if (!to) return 'С ' + from
    return from === to ? from : from + ' — ' + to
})
const select = (date: string, end?: string) => {
    if (end === undefined) emit('update:modelValue', date)
    else emit('range', date, end)
    open.value = false
}
</script>

<style scoped>
.wallet-date {
    display: inline-flex; align-items: center; gap: 8px; padding: 0 10px; min-width: 0; height: 40px;
    border: 1px solid #c5cecb; border-radius: 5px; background: white; cursor: pointer;
    color: #203630; font: inherit; font-size: 13px; text-align: left; white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
.wallet-date:hover { border-color: #689387; }
.wallet-date:focus-visible, .wallet-date[aria-expanded=true] {
    outline: none; border-color: #0e745b; box-shadow: inset 0 0 0 1px #0e745b;
}
.wallet-date .q-icon { color: #477267; }
.date-content { display: grid; line-height: 16px; }
.date-label { font-size: 11px; color: #667873; line-height: 13px; }
.compact { height: 32px; min-width: 228px; justify-content: space-between; flex: none; font-size: 12px; border-color: #cfd9d6; }
</style>
