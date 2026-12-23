<template>
    <div v-if="rows.length" class="period-timeline">
        <div class="track" :class="{ dense: rows.length > 90 }" tabindex="0" role="slider" aria-label="Дни периода"
            :aria-valuemin="1" :aria-valuemax="rows.length" :aria-valuenow="index + 1"
            :aria-valuetext="dayLabel" :aria-describedby="open ? 'pulse-day-info' : undefined"
            @focus="select(index)" @blur="close" @keydown="move"
            @pointerdown="start" @pointermove="inspect" @pointerleave="leave">
            <div v-for="(row, i) in rows" :key="row.date.iso" class="day" :class="{
                past: row.date.iso < today, weekend: row.date.isWeekend(),
                current: row.date.iso === today, pointed: open && !sectionOnly && i === index,
                highlighted: open && sectionOnly && section && row.date.iso >= section.start && row.date.iso <= section.end,
                boundary: i > 0 && boundaries.has(row.date.iso),
            }"></div>
        </div>
        <div v-if="parts.length > 1" class="parts">
            <button v-for="item in parts" :key="item.id" :style="{ flexGrow: item.days }"
                :class="{ active: open && item.id === section?.id }"
                @pointerenter="showSection(item)" @pointerleave="leave" @focus="showSection(item)"
                @click="showSection(item)" @blur="close" @keydown.esc="close">{{ item.title }}</button>
        </div>
        <div v-else class="caption">
            <span>{{ rows[0]?.date.friendly.slice(0, 5) }}</span>
            <span class="legend">Выходные</span>
            <span>{{ rows.at(-1)?.date.friendly.slice(0, 5) }}</span>
        </div>
        <div v-if="open && row" id="pulse-day-info" class="day-info">
            <strong v-if="!sectionOnly">{{ dayLabel }}</strong>
            <div v-if="!sectionOnly" class="values">
                <span>План <b class="money-blur">{{ formatMoney(row.plan) }}</b></span>
                <span>{{ trialDays?.[row.date.iso] != null ? 'Пробный расход' : 'Факт' }}
                    <b class="money-blur">{{ amount == null ? '—' : formatMoney(amount) }}</b>
                </span>
            </div>
            <template v-if="!sectionOnly">
                <div v-for="reserve in reserves.get(row.date.iso)" :key="reserve.id" class="values">
                    <span style="overflow-wrap:anywhere">{{ reserve.title || 'Резерв' }}</span>
                    <b class="money-blur">{{ formatMoney(reserve.amount) }}</b>
                </div>
            </template>
            <template v-if="section">
                <div :class="{ 'part-title': !sectionOnly }">{{ section.title }} · {{ displayDate(section.start).slice(0, 5) }} – {{ displayDate(section.end).slice(0, 5) }}</div>
                <div class="values">
                    <span>Бюджет <b class="money-blur">{{ formatMoney(section.effectiveLimit) }}</b></span>
                    <span v-if="sectionOnly">Потрачено <b class="money-blur">{{ formatMoney(section.spent) }}</b></span>
                    <span>Осталось <b class="money-blur">{{ formatMoney(section.remaining) }}</b></span>
                </div>
            </template>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PeriodDocCalendarRow } from './models'
import type { PeriodCalcPartResult, PulseReserve } from 'src/domain/period_calc'
import { pulseValue, type PulseDays, type PulseSource } from 'src/domain/pulseFacts'
import { formatMoney } from 'src/domain/budget/format'
import { displayDate } from 'src/components/DateInput/date'

const props = defineProps<{
    rows: PeriodDocCalendarRow[]
    parts: PeriodCalcPartResult[]
    days: PulseDays
    source: PulseSource
    today: string
    asOf: boolean
    reserves: Map<string, PulseReserve[]>
    trialDays?: Record<string, number>
}>()
const open = ref(false)
const sectionOnly = ref(false)
function close() {
    open.value = false
    sectionOnly.value = false
}
function showSection(item: PeriodCalcPartResult) {
    select(props.rows.findIndex(itemRow => itemRow.date.iso === item.start))
    sectionOnly.value = true
}
const index = ref(0)
const boundaries = computed(() => new Set(props.parts.map(item => item.start)))
const row = computed(() => props.rows[index.value])
const section = computed(() => {
    const iso = row.value?.date.iso
    if (!iso) return
    return props.parts.find(item => item.start <= iso && iso <= item.end)
})
const dayLabel = computed(() => {
    const date = row.value?.date
    if (!date) return ''
    const marker = date.iso === props.today ? (props.asOf ? ' · На дату' : ' · Сегодня') : ''
    return date.dayOfWeekString + ', ' + date.friendly + (date.isWeekend() ? ' · Выходной' : '') + marker
})
const amount = computed(() => {
    const iso = row.value?.date.iso
    if (!iso) return
    if (props.trialDays && iso > props.today) return props.trialDays[iso]
    return props.trialDays?.[iso] ?? pulseValue(props.days[iso], props.source)
})
watch(() => [props.rows[0]?.date.iso, props.rows.length, props.today] as const, (range, prev) => {
    if (prev && range.every((value, i) => value === prev[i])) return
    close()
    const i = props.rows.findIndex(item => item.date.iso >= props.today)
    index.value = i < 0 ? Math.max(0, props.rows.length - 1) : i
}, { immediate: true })

function select(value: number) {
    sectionOnly.value = false
    index.value = Math.max(0, Math.min(props.rows.length - 1, value))
    open.value = true
}
function inspect(event: PointerEvent) {
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
    select(Math.floor((event.clientX - bounds.left) / bounds.width * props.rows.length))
}
function start(event: PointerEvent) {
    const track = event.currentTarget as HTMLElement
    track.focus({ preventScroll: true })
    inspect(event)
}
function leave(event: PointerEvent) {
    if (event.pointerType === 'mouse') close()
}
function move(event: KeyboardEvent) {
    switch (event.key) {
        case 'Home': select(0); break
        case 'End': select(props.rows.length - 1); break
        case 'ArrowLeft': case 'ArrowDown': select(index.value - 1); break
        case 'ArrowRight': case 'ArrowUp': select(index.value + 1); break
        case 'Escape': open.value = false; break
        default: return
    }
    event.preventDefault()
}
</script>

<style scoped>
.period-timeline { position: relative; }
.track {
    display: flex; align-items: center; height: 30px; touch-action: pan-y;
    cursor: crosshair; border-radius: 4px; outline-offset: 2px;
}
.track:focus-visible { outline: 2px solid #176653; }
.day {
    position: relative; flex: 1 1 0; height: 10px; background: #dce3e9;
    box-shadow: inset -0.7px 0 white; transition: height 120ms ease;
}
.dense .day { box-shadow: none; }
.day:first-child { border-radius: 4px 0 0 4px; }
.day:last-child { border-radius: 0 4px 4px 0; }
.day.weekend { background: #f3b29b; }
.day.past { background: #178269; }
.day.past.weekend { background: #c65b3b; }
.day.current { height: 16px; background: #0a5548; border-radius: 2px; }
.day.current::before {
    content: ''; position: absolute; left: 50%; bottom: calc(100% + 2px);
    transform: translateX(-50%); border: 4px solid transparent; border-top-color: #0a5548;
}
.day.current.weekend { background: #a94324; }
.day.boundary::after {
    content: ''; position: absolute; left: -1px; top: 50%; transform: translateY(-50%);
    width: 2px; height: 20px; background: #24354b; box-shadow: 0 0 0 2px white; border-radius: 1px;
}
.day.highlighted { height: 15px; }
.day.pointed { height: 20px; outline: 2px solid #1e334c; outline-offset: 1px; z-index: 1; }
.parts, .caption, .values { display: flex; justify-content: space-between; font-size: 12px; color: #47566c; }
.parts button {
    color: inherit; font: inherit; background: transparent; border: 0; text-align: left; cursor: pointer;
    flex-basis: 0; min-width: 0; padding: 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.parts .active { color: #075d4a; font-weight: 600; }
.legend::before { content: ''; display: inline-block; width: 10px; height: 8px; background: #f3b29b; border-radius: 2px; margin-right: 5px; }
.day-info {
    position: absolute; top: 100%; inset-inline: 0; z-index: 3; padding: 10px 12px;
    background: white; border: 1px solid #cbd5e1; border-radius: 8px;
    box-shadow: 0 5px 16px #14223924; pointer-events: none;
}
.values { gap: 8px; margin-top: 4px; flex-wrap: wrap; }
.values b { color: #142239; white-space: nowrap; }
.part-title { font-size: 12px; padding-top: 6px; margin-top: 6px; border-top: 1px solid #dce3ed; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .day { transition: none; } }
</style>
