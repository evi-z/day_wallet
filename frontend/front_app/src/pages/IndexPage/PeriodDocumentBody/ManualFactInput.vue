<template>
    <input class="daily-input money-blur" inputmode="decimal" placeholder="—"
        :aria-label="(trial ? 'Пробный расход ' : 'Факт ') + displayDate(date)" :value="draft ?? formatted"
        @focus="begin" @input="updateDraft"
        @blur="finish" @keydown.enter.prevent="advance"
        @keydown.esc="cancel" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { displayDate } from 'src/components/DateInput/date'
import { formatMoney } from 'src/domain/budget/format'
import { parseSpendingAmount } from 'src/domain/spending/calc'
import type { PulseDay } from 'src/domain/pulseFacts'

const props = defineProps<{ date: string, day?: PulseDay, trial?: boolean }>()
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
const parse = (raw: string) => !raw ? null : /^[+-]?0+(?:[.,]0{1,2})?$/.test(raw) ? 0 : parseSpendingAmount(raw)
const updateDraft = (event: Event) => {
    draft.value = (event.target as HTMLInputElement).value
    if (!props.trial) return
    const value = parse(draft.value.trim())
    if (value !== undefined) emit('save', props.date, value)
}
const cancel = (event: KeyboardEvent) => {
    if (props.trial) emit('save', props.date, original?.manual ?? null)
    draft.value = undefined
    ;(event.target as HTMLInputElement).blur()
}
const advance = (event: KeyboardEvent) => {
    const input = event.target as HTMLInputElement
    const row = input.closest('tr')
    const sibling = event.shiftKey ? row?.previousElementSibling : row?.nextElementSibling
    const next = sibling?.querySelector<HTMLInputElement>('.daily-input')
    if (next) next.focus()
    else input.blur()
}
const finish = () => {
    const raw = draft.value?.trim()
    draft.value = undefined
    if (raw === undefined) return
    const value = parse(raw)
    if (value === undefined) {
        if (props.trial) emit('save', props.date, original?.manual ?? null)
        $q.notify({ type: 'warning', message: 'Введите сумму с точностью до копеек' })
        return
    }
    if ((original?.manual ?? null) !== value) emit('save', props.date, value, original?.rev)
}
</script>

<style scoped>
.daily-input {
    border: 0; border-radius: 4px; font: inherit; text-align: right; color: #101e37;
    padding: 3px 8px; font-variant-numeric: tabular-nums; width: 100%; background: #f6f7f9;
    font-weight: 500; scroll-margin-top: 40px;
}
.daily-input::placeholder { color: #64748b; }
.daily-input:hover { box-shadow: inset 0 0 0 1px #93a8c6;
}
.daily-input.modified { background: #ccece3; font-weight: 600; }
.daily-input:focus { outline: 2px solid #2461a9; background: white; }
</style>
