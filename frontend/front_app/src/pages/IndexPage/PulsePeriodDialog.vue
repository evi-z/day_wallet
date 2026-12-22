<template>
    <q-dialog v-model="open" :persistent="saving">
        <q-card class="q-pa-lg" style="width: 500px; max-height: 90vh; overflow: auto">
            <div class="text-h6">{{ original ? 'Изменить период' : 'Новый период' }}</div>
            <div class="text-caption text-grey-7 q-mb-md">{{ account.name }}</div>
            <q-input v-model="name" dense outlined label="Название периода" maxlength="40" autofocus />
            <q-select v-model="datesId" dense outlined class="q-mt-md" emit-value map-options
                label="Даты" :options="choices" />
            <div v-if="datesId" class="text-caption q-mt-xs">
                {{ draft.from_date }} — {{ draft.to_date }} · следуют за Распределениями
            </div>
            <div v-else class="row q-gutter-sm q-mt-xs">
                <DateInput v-model="start" label="Начало" />
                <DateInput v-model="end" label="Окончание" />
            </div>
            <q-toggle v-if="datesId" v-model="autoNext" dense class="q-mt-sm" label="Создавать следующий Пульс автоматически" />
            <div v-if="datesId && autoNext" class="text-caption text-grey-8">
                При создании следующего периода Распределений перенесём источник расходов и выбор статей по каталогу.
                Ручной бюджет и план выходных начнутся с нуля.
            </div>
            <q-select :model-value="budgetId" dense outlined class="q-mt-md" emit-value map-options
                label="Бюджет" :options="choices" @update:model-value="budgetId = $event; ids = []" />
            <template v-if="budgetId">
                <q-select v-model="ids" dense outlined multiple use-chips emit-value map-options
                    class="q-mt-sm" label="Статьи и подстатьи" :options="nodes" option-value="id" />
                <div v-if="resolved.amount !== undefined" class="text-caption q-mt-xs">
                    По всем приходам · <strong class="money-blur">{{ formatMoney(resolved.amount) }}</strong>.
                    Каждая подстатья учитывается один раз.
                </div>
            </template>
            <div v-else-if="original?.allocation" class="text-caption">Вернётся прежний ручной бюджет.</div>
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
        </q-card>
    </q-dialog>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import type { ExpenseAccount } from 'src/domain/accounts'
import type { PeriodDocumentDBData } from 'src/models/database'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { displayDate } from 'src/components/DateInput/date'
import { formatMoney } from 'src/domain/budget/format'
import { suggestPeriodLabel, todayIso } from 'src/domain/budget/periods'
import { allocationNodes, resolvePulse, type AllocationPeriod, overlappingPeriod, priorPeriod, pulseIso, pulseTotal, pulseValue, type PulsePeriod, type PulseDays, type PulseSource } from 'src/domain/pulseFacts'
import app from 'src/services/app'

const props = defineProps<{ account: ExpenseAccount, budgets: AllocationPeriod[], periods: PeriodDocumentDBData[], days: PulseDays }>()
const emit = defineEmits<{ saved: [id: string] }>()
const $q = useQuasar()
const open = ref(false)
const saving = ref(false)
const original = ref<PeriodDocumentDBData>()
const start = ref('')
const end = ref('')
const name = ref('')
const datesId = ref<string | null>(null)
const budgetId = ref<string | null>(null)
const autoNext = ref(false)
const ids = ref<string[]>([])
const choices = computed(() => [{ label: 'Вручную', value: null }, ...props.budgets.map(b => ({
    label: b.label + ' · ' + displayDate(b.date), value: b._id,
})).reverse()])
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
    from_date: displayDate(start.value), to_date: displayDate(end.value),
}, props.budgets))
const draft = computed(() => resolved.value.period)
watch([datesId, () => props.budgets], () => {
    if (!datesId.value) return
    start.value = pulseIso(draft.value.from_date)
    end.value = pulseIso(draft.value.to_date)
}, { flush: 'sync' })
const error = computed(() => {
    if (resolved.value.error) return resolved.value.error
    if (!start.value || !end.value || start.value > end.value) return 'Проверьте даты периода'
    const conflict = overlappingPeriod(props.periods, { ...draft.value, ...(original.value ? { _id: original.value._id } : {}) })
    return conflict ? `Пересечение с «${conflict.name}» (${conflict.from_date} — ${conflict.to_date})` : ''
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
const show = (period?: PeriodDocumentDBData) => {
    original.value = period
    datesId.value = period?.datesId ?? null
    autoNext.value = !!period?.autoNext
    budgetId.value = period?.allocation?.periodId ?? null
    ids.value = [...(period?.allocation?.ids ?? [])]
    override.value = period?.source
    const last = props.periods.at(-1)
    const next = last ? new Date(pulseIso(last.to_date) + 'T12:00:00') : new Date()
    if (last) next.setDate(next.getDate() + 1)
    start.value = period ? pulseIso(period.from_date) : todayIso(next)
    end.value = period ? pulseIso(period.to_date) : todayIso(new Date(next.getFullYear(), next.getMonth()+1, 0))
    name.value = period?.name ?? suggestPeriodLabel(start.value)
    open.value = true
}
const save = async () => {
    if (error.value || !name.value.trim()) return
    saving.value = true
    try {
        const result = await app.userDb!.savePulsePeriod(draft.value, original.value)
        open.value = false
        emit('saved', result.id)
    } catch {
        $q.notify({ type: 'negative', message: 'Не удалось сохранить период. Проверьте даты и обновите страницу.' })
    } finally { saving.value = false }
}
defineExpose({ show })
</script>
<style scoped>
summary { cursor: pointer; color: #076452; }
.changes { max-height: 145px; overflow: auto; padding-right: 8px; }
.preview { border-radius: 6px; background: #eff6f4; padding: 8px 12px; }
</style>
