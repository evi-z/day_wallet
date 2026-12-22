<template>
    <div class="page-container">
        <!-- Сегодня -->
        <section class="grid-item-today">
            <q-card flat bordered class="today-card">
                <q-card-section class="today-main">
                    <div class="today-head">
                        <div>
                            <div class="today-title">{{ cockpit.title }}</div>
                            <div class="today-date">{{ cockpit.subtitle }}</div>
                        </div>
                        <span class="today-status" :class="{ 'today-status--negative': cockpit.statusNegative }">
                            {{ cockpit.statusLabel }}
                        </span>
                    </div>

                    <div class="today-stats">
                        <div v-for="stat in cockpit.stats" :key="stat.label" class="today-stat">
                            <span class="today-stat__label">{{ stat.label }}</span>
                            <span class="today-stat__value"
                                :class="{ 'text-negative': stat.negative, 'money-blur': stat.money }">
                                {{ stat.value }}
                            </span>
                        </div>
                    </div>

                    <q-linear-progress :value="cockpit.progress" size="5px" rounded
                        :color="cockpit.progressNegative ? 'negative' : 'primary'" track-color="grey-3" />
                    <div class="today-progress-caption">
                        <span>{{ cockpit.progressCaption }}</span>
                        <span>{{ cockpit.progressRight }}</span>
                    </div>
                </q-card-section>

            </q-card>
        </section>

        <!-- Итоги периода -->
        <section class="grid-item-totals">
            <InfoCard v-model="totalsOpen" title="Итоги периода">
                <template #summary>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">потрачено</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(totals.spent) }}</span>
                    </q-chip>
                    <q-chip dense class="summary-chip"
                        :class="totals.remaining < 0 ? 'summary-chip--negative' : 'summary-chip--positive'">
                        <span class="summary-chip__label">осталось</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(totals.remaining) }}</span>
                    </q-chip>
                </template>
                <div class="stat-grid">
                    <div class="stat-tile"><span>Потрачено</span>
                        <strong v-if="manual" class="money-blur">{{ formatMoney(totals.spent) }}</strong>
                        <router-link v-else class="source-link money-blur" :to="spendingLink()" aria-label="Состав расходов периода">
                            {{ formatMoney(totals.spent) }} ↗
                        </router-link>
                    </div>
                    <div class="stat-tile"><span>Осталось</span><strong class="money-blur">{{ formatMoney(totals.remaining) }}</strong></div>
                    <div class="stat-tile"><span>Дней</span><strong>{{ totals.days }}</strong></div>
                    <div class="stat-tile"><span>Выходных / будних</span><strong>{{ totals.weekends }} / {{ totals.weekdays }}</strong></div>
                    <div class="stat-tile"><span>Потрачено выходные</span><strong class="money-blur">{{ formatMoney(totals.spentWeekends) }}</strong></div>
                    <div class="stat-tile"><span>Потрачено будни</span><strong class="money-blur">{{ formatMoney(totals.spentWeekdays) }}</strong></div>
                </div>
            </InfoCard>
        </section>

        <!-- Календарь -->
        <section class="grid-item-result">
            <q-card class="full-height">
                <q-card-section class="card-title-section">
                    <div class="text-subtitle1 card-title-text">
                        <span>Календарь</span>
                        <router-link v-if="document.datesId" class="calendar-dates source-link" :to="budgetLink(document.datesId)"
                            title="Открыть период Распределений">{{ document.from_date }} – {{ document.to_date }} ↗</router-link>
                        <span v-else class="calendar-dates">{{ document.from_date }} – {{ document.to_date }}</span>
                        <q-space />
                        <q-btn v-if="manual" flat dense no-caps size="sm" label="Сверить с Тратами" @click="compare" />
                        <q-btn icon="calendar_month" flat round dense size="sm" aria-label="Изменить период" @click="emit('edit')" />
                    </div>
                </q-card-section>
                <q-card-section class="no-padding card-table-section">
                    <q-table square flat class="full-height page-table" :columns="PeriodDocCalendarDataColumns"
                        :row-key="rowKey" :rows="calendarRows" dense :rows-per-page="[0]"
                        v-model:pagination="initCurrentPagination" hide-bottom separator="none">
                        <template #body="props">
                            <q-tr :props="props" :class="{
                                'is-weekend': props.row.date.isWeekend(),
                                'is-today': props.row.date.iso === currentDate.iso,
                            }">
                                <q-td :key="PeriodDocCalendarColumn.date_friendly" :props="props">
                                    {{ props.row.date.friendly }}
                                </q-td>
                                <q-td :key="PeriodDocCalendarColumn.day_of_week" :props="props">
                                    {{ props.row.date.dayOfWeekString }}
                                </q-td>
                                <TableCell :td-key="PeriodDocCalendarColumn.plan" :td-props="props" cell-type="text"
                                    cell-format="currency" align-content="right" :model-value="props.row.plan" />

                                <q-td :key="PeriodDocCalendarColumn.fact" :props="props" class="text-right">
                                    <ManualFactInput v-if="manual" :date="props.row.date.iso"
                                        :day="days[props.row.date.iso]" @save="changeDay" />
                                    <div v-else class="daily-readout">
                                        <q-btn v-if="days[props.row.date.iso]?.pending" flat dense round size="sm"
                                            color="orange-9" icon="sym_o_pending_actions" aria-label="К разбору"
                                            :to="reviewLink(props.row.date.iso)">
                                            <q-tooltip>За этот день есть неразобранные операции. Учитываются только разобранные части счёта.</q-tooltip>
                                        </q-btn>
                                        <button class="daily-amount money-blur" @click="detailDate = props.row.date.iso">
                                            {{ formatMoney(days[props.row.date.iso]?.spending ?? 0) }}
                                        </button>
                                    </div>
                                </q-td>
                            </q-tr>
                        </template>
                    </q-table>
                </q-card-section>
            </q-card>
        </section>

        <!-- Параметры периода -->
        <section class="grid-item-params">
            <InfoCard v-model="paramsOpen" title="Параметры периода">
                <template #summary>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">бюджет</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(params.budget) }}</span>
                    </q-chip>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">выходные</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(params.weekend) }}</span>
                    </q-chip>
                </template>
                <div class="params-form">
                    <q-btn v-if="linkedBudget !== undefined && document.allocation" flat no-caps color="primary"
                        :to="budgetLink(document.allocation.periodId)" icon-right="sym_o_arrow_outward">
                        Из Распределений · <span class="money-blur">{{ formatMoney(linkedBudget) }}</span>
                    </q-btn>
                    <MoneyInput v-else v-model="periodBudget" label="Бюджет периода" />
                    <MoneyInput v-model="weekendPlan" label="План на выходные" />
                    <div class="params-summary">
                        <div>Будни: <span class="money-blur">{{ formatMoney(params.initialPlan) }}</span> / день</div>
                        <div>Выходные: <span class="money-blur">{{ formatMoney(params.weekend) }}</span> / день</div>
                        <div class="text-caption text-grey-7">
                            {{ params.totalDays }} {{ plural(params.totalDays, 'день', 'дня', 'дней') }} ·
                            {{ params.weekendDays }} {{ plural(params.weekendDays, 'выходной', 'выходных', 'выходных') }} ·
                            {{ params.weekdayDays }} {{ plural(params.weekdayDays, 'будний', 'будних', 'будних') }}
                        </div>
                    </div>
                </div>
            </InfoCard>
        </section>
        <q-dialog :model-value="!!detailDate" @hide="detailDate = ''">
            <q-card class="q-pa-md" style="width: 430px">
                <div class="row items-center">
                    <strong>Из Трат · {{ displayDate(detailDate) }}</strong>
                    <q-space /><q-btn flat dense round icon="sym_o_close" v-close-popup />
                </div>
                <q-list separator>
                    <q-item v-for="(item,i) in days[detailDate]?.parts" :key="i" clickable
                        :to="spendingLink(item.id, detailDate)">
                        <q-item-section>{{ item.title }}
                            <q-item-label caption>По банку {{ displayDate(item.bankDate) }}</q-item-label>
                        </q-item-section>
                        <q-item-section side class="money-blur">{{ formatMoney(item.amount) }}</q-item-section>
                    </q-item>
                </q-list>
                <p v-if="!days[detailDate]?.parts.length" class="text-grey-7 q-mt-sm">Нет зачтённых частей по этому счёту.</p>
                <q-btn v-if="days[detailDate]?.pending" flat no-caps color="orange-9" label="К разбору за день"
                    :to="reviewLink(detailDate)" />
            </q-card>
        </q-dialog>
        <q-dialog v-model="comparing" :persistent="copying">
            <q-card style="width: 490px">
                <q-card-section>
                    <div class="text-h6">Сверка с Тратами</div>
                    <div class="text-caption">Выбранные суммы заменят ручные записи. Источник периода останется ручным.</div>
                </q-card-section>
                <q-card-section class="q-pt-none" style="max-height: 52vh; overflow: auto">
                    <table class="comparison">
                        <thead><tr><th>Дата</th><th>Вручную</th><th>Из Трат</th></tr></thead>
                        <tbody><tr v-for="row in comparison" :key="row.date">
                            <td><q-checkbox dense v-model="checked" :val="row.date" :label="displayDate(row.date)"
                                :disable="copying || row.manual === row.spending" /></td>
                            <td class="money-blur">{{ row.manual === undefined ? '—' : formatMoney(row.manual) }}</td>
                            <td class="money-blur">{{ formatMoney(row.spending) }}
                                <q-icon v-if="row.pending" color="orange-9" name="sym_o_pending_actions">
                                    <q-tooltip>День разобран не полностью</q-tooltip>
                                </q-icon>
                            </td>
                        </tr></tbody>
                    </table>
                </q-card-section>
                <q-card-actions align="right">
                    <q-btn no-caps flat label="Отмена" :disable="copying" v-close-popup />
                    <q-btn no-caps color="primary" :label="'Скопировать · ' + checked.length" :loading="copying"
                        :disable="!checked.length" @click="copyDays" />
                </q-card-actions>
            </q-card>
        </q-dialog>
    </div>
</template>

<script setup lang="ts">
import {
    PeriodDocCalendarDataColumns,
    PeriodDocCalendarColumn,
    PeriodDocInitCalcRowValues,
    PeriodDocCurrentRowValues,
    PeriodDocCalendarRow,
} from './models';
import { onBeforeUnmount, onMounted, ref, shallowRef, computed, triggerRef, watch } from 'vue';
import { PeriodDocumentDBData } from 'src/models/database';
import { AppDate } from 'src/utils/date';
import { getPeriodDocumentCalendarDataRows } from './funs';
import TableCell from 'src/components/TableCell/index.vue';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import InfoCard from 'src/components/InfoCard/index.vue';
import { useDocumentMainValuesRef } from 'src/services/database/wrappers/period_docs';
import { calculatePeriod } from 'src/domain/period_calc';
import ManualFactInput from './ManualFactInput.vue'
import { pulseValue, type PulseDays } from 'src/domain/pulseFacts'
import { displayDate } from 'src/components/DateInput/date'
import { useRoute } from 'vue-router'
import { isIsoDate } from 'src/domain/budget/periods'
import { PAGES } from 'src/router/models'
import { useQuasar } from 'quasar';
import app from 'src/services/app';

const initCurrentPagination = ref({ rowsPerPage: 0 })

interface Props {
    document: PeriodDocumentDBData
    days: PulseDays
    linkedBudget: number | undefined
}

const { document, days, linkedBudget } = defineProps<Props>()

const emit = defineEmits<{ edit: [], refresh: [] }>()
const $q = useQuasar()
const totalsOpen = ref($q.screen.gt.sm)
const paramsOpen = ref($q.screen.gt.sm)

const manual = computed(() => document.source === 'manual')
const rowKey = (row: PeriodDocCalendarRow) => row.date.iso
const detailDate = ref('')
const route = useRoute()
const asOf = typeof route.query.asOf === 'string' && isIsoDate(route.query.asOf) ? route.query.asOf : ''
const context = { pulse: document._id, asOf: asOf || undefined, via: route.query.origin, returnPeriod: route.query.period }
const budgetLink = (period: string) => ({ name: PAGES.Plan, query: { period, ...context } })
const spendingLink = (transaction?: string, accrual?: string) => ({
    name: PAGES.Expenses, query: { ...context, transaction, accrual },
})
const reviewLink = (day: string) => ({ name: PAGES.Expenses, query: { day, review: '1', ...context } })
const db = app.userDb!
const changeDay = async (date: string, value: number | null, rev?: string) => {
    try {
        await db.savePulseFact(document, date, value, rev)
    } catch {
        $q.notify({ type: 'negative', message: 'Сумма не сохранена. Проверьте актуальные данные дня.' })
    } finally { emit('refresh') }
}

const comparing = ref(false)
const checked = ref<string[]>([])
const copying = ref(false)
const comparison = computed(() => calendarRows.value.map(({ date: { iso } }) => ({
    date: iso, manual: days[iso]?.manual, spending: days[iso]?.spending ?? 0, pending: days[iso]?.pending,
})))
const compare = () => { checked.value = []; comparing.value = true }
// Не копировать изменившиеся после выбора суммы без повторного просмотра.
watch(() => days, (next, previous) => {
    if (!comparing.value || copying.value) return
    const valid = checked.value.filter(date =>
        next[date]?.rev === previous[date]?.rev && next[date]?.spending === previous[date]?.spending)
    if (valid.length !== checked.value.length) {
        checked.value = valid
        $q.notify({ type: 'warning', message: 'Суммы изменились. Проверьте снятые отметки.' })
    }
})
const copyDays = async () => {
    copying.value = true
    const snapshot = days
    let saved = 0
    try {
        for (const date of checked.value) {
            await db.savePulseFact(document, date, snapshot[date]?.spending ?? 0, snapshot[date]?.rev)
            saved++
        }
        comparing.value = false
    } catch {
        checked.value = []
        $q.notify({ type: 'negative', message: `Сохранено дней: ${saved}. Проверьте оставшиеся даты.` })
    } finally { copying.value = false; emit('refresh') }
}

const calendarRows = shallowRef<PeriodDocCalendarRow[]>([])  // Строки календаря
const currentDate = ref<AppDate>(asOf ? AppDate.fromFriendlyFormat(displayDate(asOf)) : AppDate.today())  // Текущая дата

const documentMainDBValues = useDocumentMainValuesRef(document)  // Основные значения документа
/** Редактируемые значения периода для формы параметров */
const periodBudget = computed({
    get: () => linkedBudget ?? (Number(documentMainDBValues.value.total_budget) || 0),
    set: (value: number) => { documentMainDBValues.value.total_budget = value },
})

const weekendPlan = computed({
    get: () => Number(documentMainDBValues.value.weekend_plan) || 0,
    set: (value: number) => { documentMainDBValues.value.weekend_plan = value },
})

const initDataCalcValues = ref<PeriodDocInitCalcRowValues>({} as PeriodDocInitCalcRowValues)  // Калькулируемые исходные данные
const currentDataCalcValues = ref<PeriodDocCurrentRowValues>({} as PeriodDocCurrentRowValues)  // Текущие данные

/** Слежение за основными значениями документа */
documentMainDBValues.bindValuesWatcher(async () => {
    recalcDocumentCalcValues()
})

watch(() => days, () => recalcDocumentCalcValues())

let dateCheckTimer: number | undefined

let disposed = false
onMounted(async () => {
    try {
        await initDocument()
    } catch {
        $q.notify({ type: 'negative', message: 'Не удалось загрузить параметры Пульса' })
        return
    }
    if (disposed) return

    // Дата и расчёт обновляются при возврате во вкладку и при наступлении нового дня
    dateCheckTimer = window.setInterval(refreshDateIfNeeded, 60_000)
    window.document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
    disposed = true
    if (dateCheckTimer) window.clearInterval(dateCheckTimer)
    window.document.removeEventListener('visibilitychange', handleVisibilityChange)
})

/** Инициализация данных документа */
const initDocument = async () => {
    await documentMainDBValues.initFromDB()

    initCalendarRows()  // Инициализация строк календаря
    recalcDocumentCalcValues()
}

/** Строки календаря из дат документа */
const initCalendarRows = () => {
    calendarRows.value = getPeriodDocumentCalendarDataRows(document)
}

/** Пересчёт исходных данных, планов календаря и текущих данных */
const recalcDocumentCalcValues = () => {
    const facts: Record<string, number | undefined> = {}
    calendarRows.value.forEach(row => {
        facts[row.date.friendly] = pulseValue(days[row.date.iso], document.source)
    })

    const result = calculatePeriod({
        days: calendarRows.value.map(row => ({
            iso: row.date.iso,
            friendly: row.date.friendly,
            isWeekend: row.date.isWeekend(),
        })),
        budget: periodBudget.value,
        weekendPlan: documentMainDBValues.value.weekend_plan,
        facts,
        todayIso: currentDate.value.iso,
    })

    result.plans.forEach((plan, index) => {
        const row = calendarRows.value[index]
        if (row) row.plan = plan
    })
    triggerRef(calendarRows)

    const summary = result.summary

    initDataCalcValues.value = {
        total_days: summary.totalDays,
        weekend_days: summary.weekendDays,
        weekday_days: summary.weekdayDays,
        total_weekends_budget: summary.totalWeekendsBudget,
        total_weekdays_budget: summary.totalWeekdaysBudget,
        initial_plan: summary.initialPlan,
    }

    currentDataCalcValues.value = {
        current_date: currentDate.value.friendly,
        days_remaining: summary.daysRemaining,
        weekends_remaining: summary.weekendsRemaining,
        weekdays_remaining: summary.weekdaysRemaining,
        total_spent_actual: summary.spentTotal,
        spent_on_weekends: summary.spentOnWeekends,
        spent_on_weekdays: summary.spentOnWeekdays,
        total_remaining: summary.totalRemaining,
        remaining_for_weekends: summary.remainingForWeekends,
        remaining_for_weekdays: summary.remainingForWeekdays,
        plan_for_today: summary.planForToday,
        spent_today: summary.spentToday,
        remaining_today: summary.remainingToday,
    }
}

/** Пересчитывает период, если наступил новый день */
const refreshDateIfNeeded = () => {
    if (asOf) return
    const today = AppDate.today()
    if (today.iso === currentDate.value.iso) return

    currentDate.value = today
    recalcDocumentCalcValues()
}

const handleVisibilityChange = () => {
    if (!window.document.hidden) refreshDateIfNeeded()
}


const formatMoney = (value: number) => {
    return Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: 'RUB',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    }).format(value)
}

const plural = (n: number, one: string, few: string, many: string) => {
    const mod10 = n % 10
    const mod100 = n % 100
    if (mod10 === 1 && mod100 !== 11) return one
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
    return many
}

const todayStats = computed(() => ({
    plan: Number(currentDataCalcValues.value.plan_for_today) || 0,
    spent: Number(currentDataCalcValues.value.spent_today) || 0,
    remaining: Number(currentDataCalcValues.value.remaining_today) || 0,
}))

const totals = computed(() => ({
    spent: Number(currentDataCalcValues.value.total_spent_actual) || 0,
    remaining: Number(currentDataCalcValues.value.total_remaining) || 0,
    days: Number(currentDataCalcValues.value.days_remaining) || 0,
    weekends: Number(currentDataCalcValues.value.weekends_remaining) || 0,
    weekdays: Number(currentDataCalcValues.value.weekdays_remaining) || 0,
    spentWeekends: Number(currentDataCalcValues.value.spent_on_weekends) || 0,
    spentWeekdays: Number(currentDataCalcValues.value.spent_on_weekdays) || 0,
}))

const params = computed(() => ({
    budget: periodBudget.value,
    weekend: weekendPlan.value,
    initialPlan: Number(initDataCalcValues.value.initial_plan) || 0,
    totalDays: Number(initDataCalcValues.value.total_days) || 0,
    weekendDays: Number(initDataCalcValues.value.weekend_days) || 0,
    weekdayDays: Number(initDataCalcValues.value.weekday_days) || 0,
}))

const progressRaw = computed(() => {
    if (params.value.budget <= 0) return 0
    return (totals.value.spent / params.value.budget) * 100
})

const periodStatus = computed<'before' | 'current' | 'after'>(() => {
    const today = currentDate.value.iso
    const from = AppDate.fromFriendlyFormat(document.from_date).iso
    const to = AppDate.fromFriendlyFormat(document.to_date).iso
    if (today < from) return 'before'
    if (today > to) return 'after'
    return 'current'
})

const cockpit = computed(() => {
    const progress = Math.min(100, Math.max(0, progressRaw.value)) / 100
    const progressNegative = progressRaw.value > 100

    if (periodStatus.value === 'current') {
        return {
            title: asOf ? 'На выбранную дату' : 'Сегодня',
            subtitle: currentDate.value.friendly,
            statusLabel: todayStats.value.remaining < 0 ? 'перерасход' : 'в рамках плана',
            statusNegative: todayStats.value.remaining < 0,
            stats: [
                { label: 'План', value: formatMoney(todayStats.value.plan), negative: false, money: true },
                { label: 'Потрачено', value: formatMoney(todayStats.value.spent), negative: false, money: true },
                {
                    label: 'Осталось',
                    value: formatMoney(todayStats.value.remaining),
                    negative: todayStats.value.remaining < 0,
                    money: true,
                },
            ],
            progress,
            progressNegative,
            progressCaption: `Потрачено ${Math.round(progressRaw.value)}% бюджета`,
            progressRight: `Осталось ${totals.value.days} дн.`,
        }
    }

    if (periodStatus.value === 'after') {
        return {
            title: 'Период завершён',
            subtitle: `${document.from_date} – ${document.to_date}`,
            statusLabel: totals.value.remaining < 0 ? 'перерасход' : 'в бюджете',
            statusNegative: totals.value.remaining < 0,
            stats: [
                { label: 'Потрачено', value: formatMoney(totals.value.spent), negative: false, money: true },
                {
                    label: 'Осталось',
                    value: formatMoney(totals.value.remaining),
                    negative: totals.value.remaining < 0,
                    money: true,
                },
                { label: 'Бюджет', value: formatMoney(params.value.budget), negative: false, money: true },
            ],
            progress,
            progressNegative,
            progressCaption: `Потрачено ${Math.round(progressRaw.value)}% бюджета`,
            progressRight: 'Период закрыт',
        }
    }

    return {
        title: 'Период ещё не начался',
        subtitle: `${document.from_date} – ${document.to_date}`,
        statusLabel: 'запланирован',
        statusNegative: false,
        stats: [
            { label: 'Бюджет', value: formatMoney(params.value.budget), negative: false, money: true },
            {
                label: 'Дней',
                value: `${params.value.totalDays} ${plural(params.value.totalDays, 'день', 'дня', 'дней')}`,
                negative: false,
                money: false,
            },
            {
                label: 'План будней',
                value: `${formatMoney(params.value.initialPlan)} / день`,
                negative: false,
                money: true,
            },
        ],
        progress: 0,
        progressNegative: false,
        progressCaption: 'Период ещё не начался',
        progressRight: 'До начала',
    }
})

</script>

<style lang="scss" scoped>
.source-link { color: $primary; text-decoration: none; font-weight: 600; }
.source-link:hover { text-decoration: underline; }
.daily-amount {
    border: 0; border-radius: 4px; font: inherit; text-align: right; color: #184b40;
    padding: 3px 6px; font-variant-numeric: tabular-nums;
}
.daily-readout { display: flex; align-items: center; justify-content: end; }
.daily-amount { background: transparent; cursor: pointer; }
.daily-amount:hover { text-decoration: underline; }
.comparison { width: 100%; text-align: right; font-size: 13px; }
.comparison td, .comparison th { padding: 5px; }
.comparison :first-child:is(td, th) { text-align: left; }

.page-container {
    display: grid;
    gap: 8px;
    height: 100%;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr) 340px;
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-areas:
        "result today"
        "result totals"
        "result params";
}

@media (min-width: 1440px) {
    .page-container {
        grid-template-columns: minmax(0, 1fr) 360px;
    }
}

@media (max-width: 1023px) {
    .page-container {
        height: auto;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto auto auto auto;
        grid-template-areas:
            "today"
            "totals"
            "params"
            "result";
    }

    .grid-item-result {
        height: 56vh;
        min-height: 340px;
    }
}

.grid-item-result {
    grid-area: result;
    min-width: 0;
    min-height: 0;
}

.grid-item-today {
    grid-area: today;
    min-width: 0;
}

.grid-item-totals {
    grid-area: totals;
    min-width: 0;
}

.grid-item-params {
    grid-area: params;
    align-self: start;
    min-width: 0;
}

.card-title-section {
    height: 34px;
    padding: 0;
}

.card-title-text {
    display: flex;
    align-items: center;
    height: 100%;
    min-width: 0;
    padding-left: 12px;
    font-size: 13px;
}

.calendar-dates {
    margin-left: 8px;
    font-size: 11px;
    font-weight: 400;
    color: #6b7280;
    white-space: nowrap;
}

.card-table-section {
    height: calc(100% - 34px);
    min-height: 0;
    overflow: hidden;
}

.page-table {
    border-top: 1px solid #eef2f0;

    :deep(thead tr) {
        height: 28px;
    }

    :deep(thead th) {
        background: transparent;
        border-bottom: 1px solid #eef2f0;
        color: #6b7280;
        font-size: 10px;
        font-weight: 500;
        letter-spacing: 0.03em;
        text-transform: uppercase;
    }

    :deep(tbody td) {
        padding: 4px 8px;
        border-right: none;
        border-left: none;
        border-bottom: 1px solid #eef2f0;
    }

    :deep(tbody tr:last-child td) {
        border-bottom: none;
    }

    :deep(tbody tr.is-weekend) {
        background: rgba(185, 28, 28, 0.035);
    }

    :deep(tbody tr.is-today) {
        background: rgba(6, 95, 70, 0.07);
        box-shadow: inset 3px 0 0 #065f46;
    }

    :deep(tbody tr:hover) {
        background: rgba(6, 95, 70, 0.05);
    }

    :deep(td.cell-input .q-field__control) {
        background: transparent;
    }

    :deep(td.cell-input .q-field__control:hover) {
        background: rgba(6, 95, 70, 0.05);
    }
}

.today-card {
    border-radius: 10px;
}

.today-main {
    padding: 12px;
}

.today-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
}

.today-title {
    font-size: 14px;
    font-weight: 600;
    color: #111827;
}

.today-date {
    font-size: 11px;
    color: #6b7280;
}

.today-status {
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(6, 95, 70, 0.09);
    color: #065f46;
    font-size: 10px;
    white-space: nowrap;
}

.today-status--negative {
    background: rgba(185, 28, 28, 0.08);
    color: #b91c1c;
}

.today-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin: 10px 0 8px;
}

.today-stat__label {
    display: block;
    margin-bottom: 2px;
    font-size: 10px;
    color: #6b7280;
}

.today-stat__value {
    display: block;
    font-size: 14px;
    font-weight: 600;
    color: #111827;
    white-space: nowrap;
}

.today-progress-caption {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    font-size: 10px;
    color: #6b7280;
}

.summary-chip {
    height: 24px;
    margin: 0;
    padding: 0 8px;
    border-radius: 7px;
    background: #f3f6f4;
    color: #374151;
    font-size: 10px;
}

.summary-chip :deep(.q-chip__content) {
    display: flex;
    align-items: center;
    gap: 4px;
}

.summary-chip__label {
    color: #6b7280;
    font-size: 10px;
}

.summary-chip__value {
    color: #111827;
    font-size: 11px;
    font-weight: 600;
}

.summary-chip--positive {
    background: #e9f4ef;
}

.summary-chip--positive .summary-chip__value {
    color: #065f46;
}

.summary-chip--negative {
    background: #fdecec;
}

.summary-chip--negative .summary-chip__value {
    color: #b91c1c;
}

.stat-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    padding: 10px 12px 12px;
}

.stat-tile {
    min-width: 0;
    padding: 6px 8px;
    background: #f8faf9;
    border: 1px solid #eef2f0;
    border-radius: 8px;
}

.stat-tile span {
    display: block;
    font-size: 9px;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: #6b7280;
}

.stat-tile strong {
    display: block;
    margin-top: 2px;
    overflow: hidden;
    color: #111827;
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.params-form {
    display: grid;
    gap: 8px;
    padding: 12px;
}

.params-summary {
    display: grid;
    gap: 2px;
    font-size: 12px;
    color: #374151;
}
</style>
