<template>
    <div class="date-panel" role="dialog" :aria-label="label">
        <div class="date-fields">
            <q-input v-for="(_, index) in fields" :key="index" v-model="fields[index]" dense outlined
                mask="##.##.####" placeholder="ДД.ММ.ГГГГ" hide-bottom-space
                :aria-label="range ? (index ? 'По' : 'С') : label" :autofocus="index === 0"
                @focus="selectText" @keydown.enter.prevent="confirm" @keydown.tab="tab">
                <template #prepend><span>{{ range ? (index ? 'По' : 'С') : label }}</span></template>
            </q-input>
            <q-btn flat round dense icon="sym_o_check" aria-label="Подтвердить дату" color="primary"
                :disable="!valid" @click="confirm" />
        </div>
        <div v-if="error" class="date-error" role="alert">{{ error }}</div>
        <q-date flat minimal mask="YYYY-MM-DD" :range="range" :no-unset="range"
            :options="minDate || maxDate ? allowedDay : undefined"
            :navigation-min-year-month="month(minDate)" :navigation-max-year-month="month(maxDate)"
            :model-value="calendar" :first-day-of-week="1" @range-start="beginRange"
            @update:model-value="pick" />
        <div class="date-footer">
            <q-btn v-if="range" flat dense no-caps label="Весь период" @click="emit('select', '', '')" />
            <q-btn v-else-if="resetDate && inBounds(resetDate)" flat dense no-caps icon="sym_o_undo"
                :label="'В день операции · ' + displayDate(resetDate).slice(0, 5)" @click="emit('select', resetDate)" />
            <q-space />
            <q-btn flat dense no-caps color="primary" label="Сегодня" :disable="!inBounds(todayIso())" @click="pick(todayIso())" />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { todayIso } from 'src/domain/budget/periods'
import { displayDate, parseDate } from './date'

const props = defineProps<{ value: string; end?: string; label: string; resetDate?: string; minDate?: string; maxDate?: string }>()
const emit = defineEmits<{ select: [date: string, end?: string]; advance: [event: KeyboardEvent] }>()
const range = props.end !== undefined
const fields = ref([displayDate(props.value), ...(range ? [displayDate(props.end!)] : [])])
const calendar = range && props.value && props.end && props.value !== props.end
    ? { from: props.value, to: props.end } : props.value || props.end || null
const dates = computed(() => fields.value.map(value => parseDate(value || '')))
const attempted = ref(false)
const month = (iso?: string) => iso?.slice(0, 7).replace('-', '/')
const inBounds = (iso: string) => (!props.minDate || iso >= props.minDate) && (!props.maxDate || iso <= props.maxDate)
const allowedDay = (day: string) => inBounds(day.replaceAll('/', '-'))
const error = computed(() => {
    const [from, to] = dates.value
    if (fields.value.some((text,i) => !dates.value[i] && (text || !range) && (attempted.value || text?.length === 10)))
        return 'Проверьте дату'
    if (dates.value.some(iso => iso && !inBounds(iso))) {
        const min = props.minDate && displayDate(props.minDate)
        const max = props.maxDate && displayDate(props.maxDate)
        return min && max ? (min === max ? 'Допустима только дата ' + min : 'Выберите дату с ' + min + ' по ' + max)
            : min ? 'Выберите дату не раньше ' + min : 'Выберите дату не позже ' + max
    }
    if (from && to && from > to) return 'Начало периода позже окончания'
    return ''
})
const valid = computed(() => !error.value && fields.value.every((text,i) => dates.value[i] || (range && !text)))
const selectText = (event: Event) => (event.target as HTMLInputElement).select()
const beginRange = (day: { year: number; month: number; day: number }) => {
    fields.value = [[day.day, day.month, day.year].map(n => String(n).padStart(2, '0')).join('.'), '']
    attempted.value = false
}
const pick = (value: string | { from: string; to: string } | null) => {
    if (!value) {
        if (!range) emit('select', props.value)
        return
    }
    if (typeof value === 'string' ? !inBounds(value) : !inBounds(value.from) || !inBounds(value.to)) return
    if (typeof value !== 'string') emit('select', value.from, value.to)
    else if (range) emit('select', value, value)
    else emit('select', value)
}
const confirm = () => {
    attempted.value = true
    if (valid.value) emit('select', dates.value[0]!, dates.value[1])
}
const tab = (event: KeyboardEvent) => {
    if (range || !valid.value) return
    confirm()
    emit('advance', event)
}
</script>

<style scoped>
.date-panel { width: 292px; background: white; color: #23423c; font-variant-numeric: tabular-nums; }
.date-fields { display: flex; gap: 7px; align-items: center; padding: 12px 12px 10px; border-bottom: 1px solid #e3ece8; }
.date-fields :deep(.q-field) { min-width: 0; flex: 1; font-size: 13px; }
.date-fields :deep(.q-field__native) { font-size: 12px; font-variant-numeric: tabular-nums; padding: 0; }
.date-fields :deep(input::selection) { color: #114036; background: #cde8de; }
.date-fields :deep(.q-field__control) { padding: 0 7px; height: 33px; }
.date-fields :deep(.q-field__prepend) { font-size: 11px; padding-right: 6px; color: #60776f; height: 33px; }
.date-panel :deep(.q-date__range button) { color: #174c3c !important; }
.date-panel :deep(.q-date__range::before), .date-panel :deep(.q-date__range-from::before),
.date-panel :deep(.q-date__range-to::before) { opacity: .13; }
.date-fields .q-btn { font-size: 12px; background: #eaf4ef; }
.date-error { padding: 7px 12px 0; color: #ad401c; font-size: 12px; }
.date-panel :deep(.q-date__view) { padding: 6px 12px 10px; min-height: 266px; }
.date-panel :deep(.q-date__calendar-weekdays > div) { opacity: 1; color: #71837f; font-size: 11px; }
.date-panel :deep(.q-date__navigation .q-btn) { font-weight: 500; color: #24463f; }
.date-footer { display: flex; align-items: center; border-top: 1px solid #e3ece8; padding: 6px 10px; }
.date-footer .q-btn { font-size: 12px; padding: 4px 6px; }
.date-footer :deep(.q-icon) { font-size: 16px; }
</style>
