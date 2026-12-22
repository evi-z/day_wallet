<template>
    <q-card flat bordered>
        <div class="heading">
            <h2>Динамика сбережений</h2>
            <q-btn-toggle v-model="mode" dense no-caps unelevated color="grey-2" text-color="grey-8"
                toggle-color="primary" :options="modes" />
        </div>
        <p v-if="!ordered.length">Создайте период в «Распределениях», чтобы увидеть динамику счетов.</p>
        <template v-else>
            <div class="readout">
                <div class="period">
                    <q-btn dense round flat icon="sym_o_chevron_left" aria-label="Предыдущий период"
                        :disable="index === 0" @click="select(index - 1)" />
                    <span>{{ active?.label }}<small>{{ formatPeriodDate(active?.date) }}{{ forecast ? ' · план' : '' }}</small></span>
                    <q-btn dense round flat icon="sym_o_chevron_right" aria-label="Следующий период"
                        :disable="index === ordered.length - 1" @click="select(index + 1)" />
                </div>
                <div class="legend">
                    <button v-for="line in series" :key="line.id" type="button"
                        :aria-pressed="!hidden.includes(line.id)" @click="toggle(line.id)"
                        :title="hidden.includes(line.id) ? 'Показать счёт' : 'Скрыть счёт'">
                        <i :style="{ background: line.color }"></i>
                        <span>{{ line.name }}</span>
                        <b class="money-blur">{{ formatMoney(line.values[index] ?? 0) }}</b>
                    </button>
                </div>
            </div>
            <div class="plot savings-plot" @pointermove="point" @pointerdown="point">
                <canvas ref="canvas" role="img" :aria-label="description"></canvas>
            </div>
            <p>{{ description }}<template v-if="hasFuture"> Пунктиром показан план.</template></p>
        </template>
    </q-card>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { Chart, LineController, CategoryScale, LinearScale, LineElement, PointElement } from 'chart.js'
import { calcSavingsDeltaInPeriod, savingsBalancesByPeriod } from 'src/domain/budget/calc'
import { formatMoney } from 'src/domain/budget/format'
import { lastStartedPeriodId, formatPeriodDate, sortBudgetPeriods } from 'src/domain/budget/periods'
import type { BudgetSavingsAccount } from 'src/domain/budget/types'
import type { BudgetPeriodDBData } from 'src/models/database'

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale)

const props = defineProps<{
    accounts: BudgetSavingsAccount[]
    periods: BudgetPeriodDBData[]
    currentDate: string
}>()
const modes = [
    { label: 'Остаток', value: 'balance' },
    { label: 'Корректировки', value: 'delta' },
]
const mode = ref<'balance' | 'delta'>('balance')
const description = computed(() => mode.value === 'balance'
    ? 'Расчётный остаток на конец периода с учётом распределений и корректировок.'
    : 'Ручные корректировки за период, без распределений.')
const ordered = computed(() => sortBudgetPeriods(props.periods))
const currentId = computed(() => lastStartedPeriodId(ordered.value, props.currentDate))
const selectedId = ref('')
const index = computed(() => {
    const selected = ordered.value.findIndex(p => p._id === selectedId.value)
    return selected >= 0 ? selected : Math.max(0, ordered.value.findIndex(p => p._id === currentId.value))
})
const active = computed(() => ordered.value[index.value])
const forecast = computed(() => !!active.value && active.value.date > props.currentDate)
const hasFuture = computed(() => ordered.value.some(period => period.date > props.currentDate))
const select = (position: number) => {
    const period = ordered.value[position]
    if (period) selectedId.value = period._id
}
const palette = ['#087968', '#4263c7', '#d27819', '#984ba5', '#c44769', '#267d9d', '#677f29']
const balances = computed(() => savingsBalancesByPeriod(ordered.value, props.accounts))
const series = computed(() => props.accounts.map((account, i) => ({
    id: account.id, name: account.name, color: palette[i] ?? `hsl(${i * 137.5 % 360} 60% 39%)`,
    values: ordered.value.map(period => mode.value === 'delta'
        ? calcSavingsDeltaInPeriod(period, account.id)
        : balances.value.get(account.id)?.get(period._id) ?? 0),
})))
const hidden = ref<string[]>([])
const toggle = (id: string) => {
    if (hidden.value.includes(id)) hidden.value = hidden.value.filter(item => item !== id)
    else if (series.value.some(s => s.id !== id && !hidden.value.includes(s.id))) hidden.value.push(id)
    else hidden.value = []
}
const canvas = ref<HTMLCanvasElement>()
let chart: Chart<'line', number[], string> | undefined
const point = (event: PointerEvent) => {
    const axis = chart?.scales.x
    if (!axis || !canvas.value) return
    const position = axis.getValueForPixel(event.clientX - canvas.value.getBoundingClientRect().left)
    if (position !== undefined) select(position)
}
const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 })
const data = computed(() => ({
    labels: ordered.value.map(p => formatPeriodDate(p.date)),
    datasets: series.value.map(line => ({
        label: line.name, data: [...line.values], hidden: hidden.value.includes(line.id),
        borderColor: line.color, backgroundColor: line.color, borderWidth: 2.5,
        pointBackgroundColor: '#fff', pointBorderWidth: 2,
        pointRadius: ordered.value.length > 28 ? 0 : 3,
        pointHoverRadius: 5, pointHoverBackgroundColor: line.color,
        segment: { borderDash: ({ p1DataIndex }: { p1DataIndex: number }) =>
            ordered.value[p1DataIndex]!.date > props.currentDate ? [5, 5] : [] },
    })),
}))
const highlight = () => {
    if (!chart) return
    chart.setActiveElements(chart.getSortedVisibleDatasetMetas().map(meta => ({
        datasetIndex: meta.index, index: index.value,
    })))
    chart.draw()
}
watch([canvas, data], ([element, values]) => {
    if (!element) {
        chart?.destroy()
        chart = undefined
        return
    }
    if (chart) {
        chart.setActiveElements([])
        chart.data = values
        chart.update()
    } else {
        chart = new Chart(element, {
            type: 'line', data: values,
            options: {
                animation: false, responsive: true, maintainAspectRatio: false, events: [],
                layout: { padding: { top: 6, right: 8 } },
                scales: {
                    x: { grid: { display: false }, border: { display: false },
                        ticks: { maxRotation: 0, autoSkipPadding: 24, color: '#64748b' } },
                    y: { beginAtZero: true, border: { display: false },
                        ticks: { maxTicksLimit: 6, color: '#64748b', callback: value => compact.format(Number(value)) + ' ₽' },
                        grid: { color: ctx => ctx.tick.value === 0 ? '#bac9cd' : '#e8edf0' } },
                },
            },
            plugins: [{
                id: 'selectedPeriod',
                beforeDatasetsDraw({ ctx, scales, chartArea }) {
                    const x = scales.x!.getPixelForValue(index.value)
                    ctx.save()
                    ctx.strokeStyle = '#9aafbc'
                    ctx.setLineDash([3, 4])
                    ctx.beginPath()
                    ctx.moveTo(x, chartArea.top)
                    ctx.lineTo(x, chartArea.bottom)
                    ctx.stroke()
                    ctx.restore()
                },
            }],
        })
    }
    highlight()
}, { flush: 'post' })
watch(index, highlight, { flush: 'post' })
onBeforeUnmount(() => chart?.destroy())
</script>

<style scoped lang="scss">
.heading, .readout, .legend, .period, button[aria-pressed] { display: flex; align-items: center; }
.heading, .readout, .legend { flex-wrap: wrap; gap: 8px 14px; }
.heading { padding: 10px 14px; border-bottom: 1px solid #e5e7eb; }
h2 { margin: 0 auto 0 0; font-size: 16px; line-height: 24px; font-weight: 600; letter-spacing: normal; }
.heading :deep(.q-btn) { padding: 4px 12px; font-size: 13px; }
.readout { padding: 10px 12px; gap: 10px 24px; }
.period { gap: 6px; max-width: 100%; text-align: center; font-size: 13px; font-weight: 600; }
.period span { min-width: 110px; overflow-wrap: anywhere; }
small { display: block; color: #64748b; font-size: 11px; font-weight: 400; }
button[aria-pressed] {
    background: transparent; border: none; padding: 5px 0; cursor: pointer; font: inherit;
    color: #475569; font-size: 13px; gap: 7px; text-align: left; overflow-wrap: anywhere;
}
button[aria-pressed=false] { opacity: 0.45; text-decoration: line-through; }
i { width: 10px; height: 10px; flex: none; border-radius: 50%; }
b { color: #172331; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.plot { position: relative; height: clamp(200px, 29dvh, 370px); margin: 0 14px; touch-action: pan-y; }
:global(html.dw-money-blur .savings-plot canvas) { filter: blur(8px); }
p { margin: 10px 14px; font-size: 12px; color: #64748b; }
@media (max-width: 599px) {
    .heading, .period, .legend { width: 100%; }
    .period { justify-content: space-between; }
    .legend { display: grid; gap: 0; }
    b { margin-left: auto; }
    .plot { margin: 0 6px; height: 220px; }
}
</style>
