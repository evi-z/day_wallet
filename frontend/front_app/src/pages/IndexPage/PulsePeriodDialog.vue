<template>
    <q-dialog v-model="open" :persistent="saving">
        <q-card class="q-pa-lg" :class="{ editing: original }" style="width: 560px; max-height: 90vh; overflow: auto">
            <div class="text-h6">{{ original ? 'Настройки периода' : 'Новый период' }}</div>
            <div class="text-caption text-grey-7 q-mb-md">{{ account.name }}{{ original ? ' · ' + original.name : '' }}</div>
            <q-tabs v-if="original && $slots.adjustments" v-model="tab" dense no-caps active-color="primary" align="left" class="q-mb-md">
                <q-tab name="general" label="Период и бюджет" />
                <q-tab name="balance" label="Остаток и перенос" />
            </q-tabs>
            <template v-if="tab === 'balance'">
                <template v-if="pendingSettings">
                    <p>Сначала сохраните изменения периода, чтобы сверить остаток по новым параметрам.</p>
                    <q-btn flat no-caps color="primary" label="К параметрам периода" @click="tab = 'general'" />
                </template>
                <slot v-else name="adjustments" />
                <div v-if="!pendingSettings" class="row justify-end"><q-btn flat no-caps label="Закрыть" v-close-popup /></div>
            </template>
            <template v-else>
            <q-input v-model="name" dense outlined label="Название периода" maxlength="40" autofocus />
            <q-select v-model="datesId" dense outlined class="q-mt-md" emit-value map-options
                label="Даты" :options="choices" />
            <div v-if="datesId" class="text-caption q-mt-xs">
                {{ draft.from_date }} — {{ draft.to_date }} · следуют за Распределениями
            </div>
            <div v-else class="row q-gutter-sm q-mt-xs">
                <DateInput v-model="manualStart" label="Начало" />
                <DateInput v-model="manualEnd" label="Окончание" />
            </div>
            <q-toggle v-if="datesId" v-model="autoNext" dense class="q-mt-sm" label="Создавать следующий Пульс автоматически" />
            <div v-if="datesId && autoNext" class="text-caption text-grey-8">
                При создании следующего периода Распределений перенесём источник расходов и выбор статей по каталогу.
                Ручной бюджет и план выходных начнутся с нуля.
            </div>
            <q-select :model-value="budgetChoice" dense outlined class="q-mt-md" emit-value map-options
                stack-label :display-value="budgetLabel" label="Бюджет" :options="choices"
                @update:model-value="selectBudget" />
            <div v-if="budgetChoice === undefined && datesId" class="text-caption text-grey-8 q-mt-xs">
                Подставлен период из дат. Выберите статьи или смените источник бюджета.
            </div>
            <template v-if="budgetId">
                <q-select :model-value="ids" @update:model-value="selectArticles" dense outlined multiple use-chips emit-value map-options
                    class="q-mt-sm" label="Статьи и подстатьи" :options="nodes" option-value="id" />
                <div v-if="resolved.amount !== undefined" class="text-caption q-mt-xs">
                    По всем приходам · <strong class="money-blur">{{ formatMoney(resolved.amount) }}</strong>.
                    Каждая подстатья учитывается один раз.
                </div>
            </template>
            <MoneyInput v-else v-model="budget" class="q-mt-sm" label="Сумма на период" />
            <MoneyInput v-model="weekend" class="q-mt-sm" label="На каждый выходной · пятница и суббота" />
            <template v-if="!original && previousPeriod && carrySuggestion && (carrySuggestion.remaining > 0 || carrySuggestion.reserve > 0)">
                <q-separator class="q-my-md" />
                <q-toggle v-model="carryEnabled" dense label="Перенести остаток предыдущего Пульса" />
                <template v-if="carryEnabled">
                    <div class="text-caption text-grey-8 q-mt-xs">
                        Из «{{ previousPeriod.name }}» · {{ previousPeriod.from_date }} — {{ previousPeriod.to_date }}.
                        Остаток лимита: {{ formatMoney(carrySuggestion.remaining) }}<template v-if="carrySuggestion.hasReserve">, запас вне лимита: {{ formatMoney(carrySuggestion.reserve) }}</template>.
                    </div>
                    <MoneyInput v-model="carryAmount" class="q-mt-sm" label="Сумма переноса" />
                    <q-checkbox v-if="carrySuggestion.hasReserve" v-model="carryIncludeReserve" dense
                        label="Включить запас" @update:model-value="toggleCarryReserve" />
                    <div class="text-caption text-grey-8">
                        Перенос создаст поправку нового периода и не изменит доходы и сбережения. Сумма зафиксируется.
                    </div>
                </template>
            </template>
            <div v-if="error" class="text-negative text-caption q-mt-sm">{{ error }}</div>
            <div class="text-subtitle2 q-mt-md q-mb-xs">Дневные расходы</div>
            <q-btn-toggle v-model="source" no-caps unelevated spread color="grey-2" text-color="grey-9"
                toggle-color="primary" :options="[{label:'Вручную',value:'manual'}, {label:'Из Трат',value:'spending'}]" />
            <div class="text-caption text-grey-8 q-my-sm">
                {{ source === 'manual' ? 'Суммы вводятся в календаре.' : 'Расходы минус компенсации по дате зачёта. Для исправления откройте операцию в Тратах.' }}
            </div>
            <div v-if="!error && changed" class="preview text-caption">
                За все дни периода
                <strong class="money-blur">{{ formatMoney(before) }} → {{ formatMoney(after) }}</strong>
                <div>Ручные записи и операции сохранятся.</div>
                <details v-if="changes.length" class="q-mt-xs">
                    <summary>Изменения по дням · {{ changes.length }}</summary>
                    <div class="changes">
                        <div v-for="item in changes" :key="item.date" class="row justify-between">
                            <span>{{ displayDate(item.date) }}</span>
                            <span class="money-blur">{{ amount(item.before) }} → {{ amount(item.after) }}</span>
                        </div>
                    </div>
                </details>
            </div>
            <div class="row justify-end q-gutter-sm q-mt-md">
                <q-btn flat no-caps label="Отмена" v-close-popup :disable="saving" />
                <q-btn unelevated no-caps color="primary" :label="original ? 'Сохранить' : 'Создать'"
                    :disable="!!error || !name.trim()" :loading="saving" @click="save" />
            </div>
            </template>
        </q-card>
    </q-dialog>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import type { ExpenseAccount } from 'src/domain/accounts'
import type { PeriodDocumentDBData, PeriodDocumentMainValuesDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, SpendingTransactionDBData } from 'src/models/database'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { displayDate } from 'src/components/DateInput/date'
import { formatMoney } from 'src/domain/budget/format'
import { suggestPeriodLabel, todayIso } from 'src/domain/budget/periods'
import { allocationNodes, resolvePulse, type AllocationPeriod, overlappingPeriod, priorPeriod, pulseIso, pulseTotal, pulseValue, type PulseFact, type PulsePeriod, type PulseDays, type PulseSource } from 'src/domain/pulseFacts'
import { validateCarryover } from 'src/domain/pulseScenarios'
import { previousPulseBalance } from 'src/domain/pulseView'
import MoneyInput from 'src/components/MoneyInput/index.vue'
import app from 'src/services/app'

const props = defineProps<{
    account: ExpenseAccount, budgets: AllocationPeriod[], periods: PeriodDocumentDBData[], days: PulseDays,
    mains: Map<string, PeriodDocumentMainValuesDBData>,
    facts: PulseFact[], transactions: SpendingTransactionDBData[],
    adjustments: PulseAdjustmentDBData[], scenarios: PulseScenarioDBData[], states: PulseScenarioStateDBData[],
}>()
const emit = defineEmits<{ saved: [id: string] }>()
const $q = useQuasar()
const open = ref(false)
const tab = ref('general')
const budget = ref(0)
const weekend = ref(0)
const initialMain = ref<PeriodDocumentMainValuesDBData>()
const saving = ref(false)
const original = ref<PeriodDocumentDBData>()
const manualStart = ref('')
const manualEnd = ref('')
const name = ref('')
const datesId = ref<string | null>(null)
const start = computed(() => props.budgets.find(b => b._id === datesId.value)?.date ?? manualStart.value)
// undefined — следовать за датами, null — пользователь выбрал «Вручную».
const budgetChoice = ref<string | null>()
const budgetId = computed(() => budgetChoice.value === undefined ? datesId.value : budgetChoice.value)
const autoNext = ref(false)
const ids = ref<string[]>([])
const choices = computed(() => [{ label: 'Вручную', value: null }, ...props.budgets.map(b => ({
    label: b.label + ' · ' + displayDate(b.date), value: b._id,
})).reverse()])
const budgetLabel = computed(() => choices.value.find(c => c.value === budgetId.value)?.label ?? 'Период недоступен')
const selectBudget = (id: string | null) => {
    if (budgetId.value !== id) ids.value = []
    budgetChoice.value = id
}
const selectArticles = (selected: string[]) => {
    budgetChoice.value = budgetId.value
    ids.value = selected
}
const nodes = computed(() => {
    const b = props.budgets.find(b => b._id === budgetId.value)
    return b ? allocationNodes(b) : []
})
const override = ref<PulseSource>()
const source = computed({
    get: () => override.value ?? priorPeriod(props.periods, props.account.id, start.value)?.source ?? 'manual',
    set: (value: PulseSource) => { override.value = value },
})
const resolved = computed(() => resolvePulse({
    datesId: datesId.value, autoNext: !!datesId.value && autoNext.value,
    allocation: budgetId.value ? { periodId: budgetId.value, ids: ids.value } : null,
    accountId: props.account.id, name: name.value.trim(), source: source.value,
    from_date: displayDate(manualStart.value), to_date: displayDate(manualEnd.value),
}, props.budgets))
const draft = computed(() => resolved.value.period)
const carryEnabled = ref(false)
const carryAmount = ref(0)
const carryIncludeReserve = ref(false)
const previousPeriod = computed(() => !original.value
    ? priorPeriod(props.periods, props.account.id, start.value) : undefined)
const carrySuggestion = computed(() => previousPulseBalance(previousPeriod.value, props))
watch(() => [previousPeriod.value?._id, carrySuggestion.value?.remaining, carrySuggestion.value?.reserve] as const,
    ([id, amount, reserve], old) => {
        if (old && id === old[0] && amount === old[1] && reserve === old[2]) return
        carryIncludeReserve.value = false
        carryAmount.value = amount ?? 0
    }, { immediate: true })
const toggleCarryReserve = (value: boolean | null) => {
    if (!carrySuggestion.value) return
    carryAmount.value = value ? carrySuggestion.value.withReserve : carrySuggestion.value.remaining
}
const error = computed(() => {
    if (weekend.value < 0 || (!budgetId.value && budget.value < 0)) return 'Укажите неотрицательную сумму'
    if (resolved.value.error) return resolved.value.error
    if (!datesId.value && (!manualStart.value || !manualEnd.value || manualStart.value > manualEnd.value)) return 'Проверьте даты периода'
    const conflict = overlappingPeriod(props.periods, { ...draft.value, ...(original.value ? { _id: original.value._id } : {}) })
    if (conflict) return `Пересечение с «${conflict.name}» (${conflict.from_date} — ${conflict.to_date})`
    if (carryEnabled.value && previousPeriod.value) {
        try { validateCarryover({ target: draft.value, source: previousPeriod.value, amount: carryAmount.value }) }
        catch (cause) { return cause instanceof Error ? cause.message : 'Проверьте сумму переноса' }
    }
    return ''
})
const amount = (value?: number) => value === undefined ? '—' : formatMoney(value)
const valueOn = (date: string, period?: PulsePeriod) =>
    period && date >= pulseIso(period.from_date) && date <= pulseIso(period.to_date)
        ? pulseValue(props.days[date], period.source) : undefined
const changes = computed(() => Object.keys(props.days).sort().map(date => ({
    date, before: valueOn(date, original.value), after: valueOn(date, draft.value),
})).filter(item => item.before !== item.after && (item.before || item.after)))
const before = computed(() => original.value ? pulseTotal(props.days, original.value) : 0)
const after = computed(() => pulseTotal(props.days, draft.value))
const changed = computed(() => original.value ? original.value.source !== source.value ||
    original.value.from_date !== draft.value.from_date || original.value.to_date !== draft.value.to_date : changes.value.length > 0)
watch(start, (date, previous) => {
    if (name.value === suggestPeriodLabel(previous)) name.value = suggestPeriodLabel(date)
})
const settingsKey = computed(() => JSON.stringify([name.value, datesId.value, manualStart.value, manualEnd.value,
    autoNext.value, budgetId.value, ids.value, budget.value, weekend.value, source.value]))
const initialSettings = ref('')
const pendingSettings = computed(() => settingsKey.value !== initialSettings.value)
const show = (period?: PeriodDocumentDBData) => {
    tab.value = 'general'
    initialMain.value = period ? props.mains.get(period._id) : undefined
    budget.value = initialMain.value?.total_budget ?? 0
    weekend.value = initialMain.value?.weekend_plan ?? 0
    original.value = period
    datesId.value = period?.datesId ?? null
    autoNext.value = !!period?.autoNext
    budgetChoice.value = period ? period.allocation?.periodId ?? null : undefined
    ids.value = [...(period?.allocation?.ids ?? [])]
    override.value = period?.source
    const last = props.periods.at(-1)
    const next = last ? new Date(pulseIso(last.to_date) + 'T12:00:00') : new Date()
    if (last) next.setDate(next.getDate() + 1)
    manualStart.value = period ? pulseIso(period.from_date) : todayIso(next)
    manualEnd.value = period ? pulseIso(period.to_date) : todayIso(new Date(next.getFullYear(), next.getMonth()+1, 0))
    name.value = period?.name ?? suggestPeriodLabel(start.value)
    carryEnabled.value = false
    carryIncludeReserve.value = false
    carryAmount.value = carrySuggestion.value?.remaining ?? 0
    initialSettings.value = settingsKey.value
    open.value = true
}
const save = async () => {
    if (saving.value || error.value || !name.value.trim()) return
    saving.value = true
    try {
        const result = await app.userDb!.savePulsePeriod(draft.value, original.value)
        const initial = initialMain.value
        const total = budgetId.value ? initial?.total_budget ?? 0 : budget.value
        if (total !== (initial?.total_budget ?? 0) || weekend.value !== (initial?.weekend_plan ?? 0)) {
            try {
                const main = initial ?? await app.userDb!.initPulseParameters(result.id, { total_budget: 0, weekend_plan: 0 })
                if (!initial && (main.total_budget || main.weekend_plan)) throw new Error('Параметры изменились')
                await app.userDb!.db.put({ ...main, total_budget: total, weekend_plan: weekend.value })
            } catch {
                $q.notify({ type: 'warning', message: 'Период сохранён. Не удалось обновить суммы. Проверьте настройки периода.' })
            }
        }
        if (carryEnabled.value && previousPeriod.value && carryAmount.value > 0) {
            try {
                await app.userDb!.savePulseAdjustment({
                    periodId: result.id, amount: carryAmount.value, kind: 'carryover',
                    sourcePeriodId: previousPeriod.value._id ?? null,
                    note: `Остаток «${previousPeriod.value.name}»`,
                })
            } catch {
                $q.notify({ type: 'warning', message: 'Период создан, но перенос остатка не сохранён. Добавьте поправку в параметрах периода.' })
            }
        }
        open.value = false
        emit('saved', result.id)
    } catch {
        $q.notify({ type: 'negative', message: 'Не удалось сохранить период. Проверьте даты и обновите страницу.' })
    } finally { saving.value = false }
}
defineExpose({ show })
</script>
<style scoped>
.editing { height: min(720px, 90vh); }
.editing .q-tabs { position: sticky; top: -24px; z-index: 2; background: white; }
summary { cursor: pointer; color: #076452; }
.changes { max-height: 145px; overflow: auto; padding-right: 8px; }
.preview { border-radius: 6px; background: #eff6f4; padding: 8px 12px; }
</style>
