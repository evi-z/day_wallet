<template>
    <input class="daily-input money-blur" inputmode="decimal" placeholder="—"
        :aria-label="'Факт ' + displayDate(date)" :value="draft ?? formatted"
        @focus="begin" @input="draft = ($event.target as HTMLInputElement).value"
        @blur="finish" @keydown.enter="($event.target as HTMLInputElement).blur()"
        @keydown.esc="draft = undefined; ($event.target as HTMLInputElement).blur()" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { displayDate } from 'src/components/DateInput/date'
import { formatMoney } from 'src/domain/budget/format'
import { parseSpendingAmount } from 'src/domain/spending/calc'
import type { PulseDay } from 'src/domain/pulseFacts'

const props = defineProps<{ date: string, day?: PulseDay }>()
const emit = defineEmits<{ save: [date: string, amount: number | null, rev?: string] }>()
const $q = useQuasar()
const draft = ref<string>()
const formatted = computed(() => props.day?.manual == null ? '' : formatMoney(props.day.manual))
let original: PulseDay | undefined
const begin = (event: FocusEvent) => {
    original = props.day
    const input = event.target as HTMLInputElement
    input.value = draft.value = String(original?.manual ?? '').replace('.', ',')
    input.select()
}
const finish = () => {
    const raw = draft.value?.trim()
    draft.value = undefined
    if (raw === undefined) return
    const value = !raw ? null : /^[+-]?0+(?:[.,]0{1,2})?$/.test(raw) ? 0 : parseSpendingAmount(raw)
    if (value === undefined) {
        $q.notify({ type: 'warning', message: 'Введите сумму с точностью до копеек' })
        return
    }
    if ((original?.manual ?? null) !== value) emit('save', props.date, value, original?.rev)
}
</script>

<style scoped>
.daily-input {
    border: 0; border-radius: 4px; font: inherit; text-align: right; color: #184b40;
    padding: 3px 6px; font-variant-numeric: tabular-nums; width: 100%; background: #607d7610;
}
.daily-input:focus { outline: 1px solid #0c8061; }
</style>
