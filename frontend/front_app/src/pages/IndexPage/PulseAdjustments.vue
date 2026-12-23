<template>
    <section class="adjustments">
        <div class="amounts">
            <div><span>{{ document.allocation ? 'Из Распределений' : 'Начальный бюджет' }}</span><b class="money-blur">{{ formatMoney(funds.base) }}</b></div>
            <div v-for="item in adjustments" :key="item._id">
                <span>{{ adjustmentLabel(item) }}</span>
                <b class="money-blur">{{ item.amount > 0 ? '+' : '' }}{{ formatMoney(item.amount) }}</b>
                <q-btn flat round dense icon="sym_o_close" aria-label="Убрать изменение" :disable="busy" @click="removeAdjustment(item)" />
            </div>
            <div v-if="adjustments.length"><span>Бюджет после изменений</span><b class="money-blur">{{ formatMoney(funds.available) }}</b></div>
        </div>
        <p>Изменения действуют только в Пульсе. Доходы, сбережения и Траты останутся прежними.</p>
        <p v-if="funds.limitMode !== 'available'">Сценарий задаёт отдельный бюджет <b class="money-blur">{{ formatMoney(funds.limit) }}</b>. Он останется прежним.</p>
        <details v-if="previousPeriod && previousSuggestion && !carryAlready && (previousSuggestion.remaining > 0 || previousSuggestion.withReserve > 0)">
            <summary>Перенести остаток прошлого периода</summary>
            <p>Из «{{ previousPeriod.name }}» можно перенести всю сумму или её часть.</p>
            <q-checkbox v-if="previousSuggestion.hasReserve" v-model="carryIncludeReserve" dense label="Добавить деньги вне бюджета сценария" @update:model-value="toggleCarryReserveFromBody" />
            <MoneyInput v-model="carryAmount" label="Сколько перенести" />
            <q-btn unelevated color="primary" no-caps label="Перенести" :disable="busy || carryAmount <= 0" @click="addCarryover" />
        </details>
        <details>
            <summary>Добавить или отложить деньги</summary>
            <p>Например, если вернули долг или вы решили отложить часть бюджета.</p>
            <q-btn-toggle v-model="direction" spread unelevated no-caps color="grey-2" text-color="grey-9" toggle-color="primary"
                :options="[{label:'Добавить',value:1},{label:'Отложить',value:-1}]" />
            <MoneyInput v-model="manualAdjustmentAmount" label="Сумма" />
            <q-input v-model="manualAdjustmentNote" outlined dense label="Причина (необязательно)" />
            <p v-if="manualAdjustmentAmount > 0" class="money-blur">Бюджет станет {{ formatMoney(funds.available + direction * manualAdjustmentAmount) }}</p>
            <q-btn unelevated color="primary" no-caps :label="direction === 1 ? 'Добавить к бюджету' : 'Уменьшить бюджет'" :disable="busy || manualAdjustmentAmount <= 0" @click="addManualAdjustment" />
        </details>
        <details>
            <summary>Сверить остаток со счётом</summary>
            <p>По записям Пульса осталось <b class="money-blur">{{ formatMoney(funds.availableRemaining) }}</b>, включая деньги вне сценария. Если на счёте другая сумма, можно изменить бюджет на разницу.</p>
            <q-input v-model.number="reconcileKnown" type="number" dense outlined label="Сколько сейчас на счёте" />
            <template v-if="typeof reconcileKnown === 'number' && Number.isFinite(reconcileKnown)">
                <p v-if="reconcileResult.matches">Остатки совпадают</p>
                <q-btn v-else unelevated color="primary" no-caps :disable="busy"
                    :label="(reconcileResult.adjustment > 0 ? 'Увеличить бюджет на ' : 'Уменьшить бюджет на ') + formatMoney(Math.abs(reconcileResult.adjustment))"
                    @click="addReconcileAdjustment" />
            </template>
        </details>
    </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import type { PeriodDocumentDBData, PeriodDocumentMainValuesDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, SpendingTransactionDBData } from 'src/models/database'
import { priorPeriod, pulseIso, type PulsePeriod, type PulseFact, type AllocationPeriod } from 'src/domain/pulseFacts'
import { previousPulseBalance } from 'src/domain/pulseView'
import { validateCarryover } from 'src/domain/pulseScenarios'
import { reconcilePulseBalance, type PeriodCalcSummary } from 'src/domain/period_calc'
import { formatMoney } from 'src/domain/budget/format'
import MoneyInput from 'src/components/MoneyInput/index.vue'
import app from 'src/services/app'
const { document, funds, periods, budgets, mains, allAdjustments, allScenarios, states, periodFacts, transactions } = defineProps<{
    document: PeriodDocumentDBData
    funds: PeriodCalcSummary['funds']
    periods: PeriodDocumentDBData[]
    budgets: AllocationPeriod[]
    mains: Map<string, PeriodDocumentMainValuesDBData>
    allAdjustments: PulseAdjustmentDBData[]
    allScenarios: PulseScenarioDBData[]
    states: PulseScenarioStateDBData[]
    periodFacts: PulseFact[]
    transactions: SpendingTransactionDBData[]
}>()
const emit = defineEmits<{ refresh: [] }>()
const db = app.userDb!
const $q = useQuasar()
const direction = ref(1)
const busy = ref(false)
const adjustments = computed(() => allAdjustments.filter(item => item.periodId === document._id))
const manualAdjustmentAmount = ref(0)
const manualAdjustmentNote = ref('')
const reconcileKnown = ref<number | null>(null)
const carryAmount = ref(0)
const carryIncludeReserve = ref(false)
const previousPeriod = computed(() => priorPeriod(periods, document.accountId, pulseIso(document.from_date)))
const previousSuggestion = computed(() => previousPulseBalance(previousPeriod.value, {
    budgets, mains, adjustments: allAdjustments, scenarios: allScenarios, states, facts: periodFacts, transactions,
}))
watch(() => [previousPeriod.value?._id, previousSuggestion.value?.remaining, previousSuggestion.value?.reserve] as const,
    ([id, amount, reserve], old) => {
        if (old && id === old[0] && amount === old[1] && reserve === old[2]) return
        carryIncludeReserve.value = false
        carryAmount.value = amount ?? 0
    }, { immediate: true })
const carryAlready = computed(() => !!previousPeriod.value?._id && adjustments.value.some(item =>
    item.kind === 'carryover' && item.sourcePeriodId === previousPeriod.value?._id))
const toggleCarryReserveFromBody = (value: boolean | null) => {
    if (!previousSuggestion.value) return
    carryAmount.value = value ? previousSuggestion.value.withReserve : previousSuggestion.value.remaining
}
const adjustmentLabel = (item: PulseAdjustmentDBData) => {
    if (item.kind === 'carryover') {
        const source = periods.find(period => period._id === item.sourcePeriodId)
        return source ? `Перенос из «${source.name}»` : 'Перенос остатка'
    }
    return item.kind === 'reconcile' ? 'Сверка остатка' : item.note || (item.amount > 0 ? 'Добавлено' : 'Отложено')
}
const reconcileResult = computed(() => {
    const known = Number(reconcileKnown.value)
    if (reconcileKnown.value === null || !Number.isFinite(known)) {
        return { calculatedRemaining: funds.availableRemaining, knownRemaining: 0, adjustment: 0, matches: true }
    }
    return reconcilePulseBalance({ calculatedRemaining: funds.availableRemaining, knownRemaining: known })
})

const addAdjustment = async (data: { amount: number, kind: 'manual' | 'carryover' | 'reconcile', sourcePeriodId?: string | null, note?: string }) => {
    if (busy.value) return false
    busy.value = true
    try {
        await db.savePulseAdjustment({ periodId: document._id, ...data })
        emit('refresh')
        return true
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось сохранить поправку' })
    } finally { busy.value = false }
}
const addCarryover = async () => {
    if (!previousPeriod.value?._id) return
    try {
        validateCarryover({ target: document as PulsePeriod, source: previousPeriod.value, amount: carryAmount.value })
    } catch (error) {
        $q.notify({ type: 'warning', message: error instanceof Error ? error.message : 'Проверьте сумму переноса' })
        return
    }
    await addAdjustment({
        amount: carryAmount.value, kind: 'carryover', sourcePeriodId: previousPeriod.value._id,
        note: `Остаток «${previousPeriod.value.name}»`,
    })
}
const addManualAdjustment = async () => {
    const amount = Number(manualAdjustmentAmount.value)
    if (!manualAdjustmentAmount.value || !Number.isFinite(amount) || amount <= 0) {
        $q.notify({ type: 'warning', message: 'Укажите сумму поправки' })
        return
    }
    if (!await addAdjustment({ amount: direction.value * amount, kind: 'manual', note: manualAdjustmentNote.value })) return
    manualAdjustmentAmount.value = 0
    manualAdjustmentNote.value = ''
}
const removeAdjustment = (item: PulseAdjustmentDBData) => {
    $q.dialog({
        title: 'Отменить изменение бюджета?',
        message: 'Сумма перестанет влиять на доступные средства этого Пульса.',
        cancel: 'Отмена', ok: 'Удалить',
    }).onOk(async () => {
        busy.value = true
        try {
            await db.removePulseAdjustment(item)
            emit('refresh')
        } catch (error) {
            $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось удалить поправку' })
        } finally { busy.value = false }
    })
}
const addReconcileAdjustment = async () => {
    if (reconcileKnown.value === null || reconcileResult.value.matches) return
    if (!await addAdjustment({
        amount: reconcileResult.value.adjustment, kind: 'reconcile',
        note: `Сверка остатка: ${formatMoney(reconcileResult.value.calculatedRemaining)} → ${formatMoney(reconcileResult.value.knownRemaining)}`,
    })) return
    reconcileKnown.value = null
}


</script>
<style scoped>
.amounts > div { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.amounts span { flex: 1; overflow-wrap: anywhere; }
p { margin: 10px 0; color: #526760; font-size: 13px; }
details { border-top: 1px solid #e2ebe7; padding: 13px 0; }
summary::after { content: "＋"; float: right; }
details[open] summary::after { content: "−"; }
summary { font-weight: 500; color: #076452; cursor: pointer; }
details > :not(summary) { margin-top: 12px; }
</style>
