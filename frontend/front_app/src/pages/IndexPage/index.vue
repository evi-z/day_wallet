<template>
    <q-page class="pulse-page">
        <InnerLoading :showing="loading" />
        <div v-if="failed" class="q-pa-md text-negative">
            Не удалось загрузить данные Пульса. Расчёт недоступен.
            <q-btn flat no-caps label="Повторить" @click="start()" />
        </div>
        <template v-else-if="!loading">
            <div v-if="unassigned" class="text-caption text-orange-10 q-pa-xs">
                Периодов без счёта или источника — {{ unassigned }}. Они сохранены отдельно и не участвуют в расчёте.
            </div>
            <div class="pulse-toolbar" :inert="body?.estimateActive">
                <q-btn v-if="route.query.origin === 'accounts'" flat dense no-caps icon="sym_o_arrow_back" label="Счета"
                    :to="{ name: PAGES.Accounts, query: { asOf: route.query.asOf } }" />
                <q-btn v-if="route.query.origin === 'plan'" flat dense no-caps icon="sym_o_arrow_back" label="Распределения"
                    :to="{ name: PAGES.Plan, query: { period: route.query.period, pulse: target } }" />
                <q-btn-dropdown flat dense no-caps color="primary" icon="sym_o_account_balance_wallet"
                    :label="account?.name ?? 'Счёт'">
                    <q-list dense>
                        <q-item v-for="item in accounts" :key="item.id" clickable v-close-popup
                            :active="item.id === accountId" @click="choose(item.id)">
                            <q-item-section side><q-icon name="circle" size="11px" :style="{ color: item.color }" /></q-item-section>
                            <q-item-section>{{ item.name }}{{ item.archived ? ' · архив' : '' }}</q-item-section>
                        </q-item>
                        <q-separator />
                        <q-item clickable v-close-popup @click="addAccount"><q-item-section>+ Новый счёт</q-item-section></q-item>
                    </q-list>
                </q-btn-dropdown>
                <q-btn-dropdown v-if="$q.screen.lt.sm && current" flat dense no-caps color="primary"
                    class="period-picker" :label="current.name" aria-label="Выбрать период">
                    <q-list dense>
                        <q-item v-for="tab in displayedTabs" :key="tab._id" clickable v-close-popup
                            :active="tab._id === selected" @click="selected = tab._id">
                            <q-item-section>{{ tab.name }}</q-item-section>
                        </q-item>
                    </q-list>
                </q-btn-dropdown>
                <q-tabs v-else v-model="selected" dense no-caps align="left" class="pulse-tabs" active-color="primary">
                    <q-tab v-for="tab in displayedTabs" :key="tab._id" :name="tab._id" :label="tab.name"
                        :title="tab.from_date + ' — ' + tab.to_date" />
                </q-tabs>
                <q-btn v-if="current" flat dense no-caps icon="sym_o_settings" :label="$q.screen.gt.xs ? 'Настройки' : ''"
                    aria-label="Настройки периода" @click="editor?.show(current)" />
                <q-btn v-if="current" flat dense round icon="sym_o_more_vert" aria-label="Действия периода">
                    <q-menu><q-list dense>
                        <q-item clickable v-close-popup @click="visibility?.show()"><q-item-section>Видимость периодов</q-item-section></q-item>
                        <q-separator />
                        <q-item clickable v-close-popup @click="remove(current)"><q-item-section>Удалить период</q-item-section></q-item>
                    </q-list></q-menu>
                </q-btn>
                <q-btn v-if="account && !account.archived && current" flat dense round icon="sym_o_add"
                    aria-label="Добавить период" @click="editor?.show()" />
            </div>
            <div v-if="!current && tabs.length" class="column flex-center q-pa-xl q-gutter-sm">
                <div class="text-subtitle1">Все периоды скрыты</div>
                <q-btn flat no-caps color="primary" label="Видимость периодов" @click="visibility?.show()" />
                <q-btn v-if="!account?.archived" unelevated no-caps color="primary" label="Создать период" @click="editor?.show()" />
            </div>
            <div v-else-if="!current" class="column flex-center q-pa-xl q-gutter-sm">
                <div class="text-subtitle1">{{ account ? 'На этом счёте пока нет периодов' : 'Создайте первый расходный счёт' }}</div>
                <q-btn v-if="account && assigned.length" flat no-caps color="primary" label="Видимость периодов" @click="visibility?.show()" />
                <q-btn v-if="!account" unelevated no-caps color="primary" label="Создать счёт" @click="addAccount" />
                <q-btn v-else-if="!account.archived" unelevated no-caps color="primary" label="Создать период" @click="editor?.show()" />
                <q-btn v-else flat no-caps :to="{ name: PAGES.Accounts }" label="Открыть архив счетов" />
            </div>
            <div v-else-if="pulseConflict(current, conflicts)" class="text-negative q-pa-md" role="alert">
                Конфликт синхронизации. Расчёт приостановлен. Проверьте версии в верхней панели.
            </div>
            <div v-else-if="linked?.error" class="text-negative q-pa-md">
                {{ linked.error }} <q-btn flat no-caps label="Изменить связь" @click="editor?.show(current)" />
            </div>
            <div v-else-if="overlappingPeriod(tabs, current)" class="text-negative q-pa-md">
                Периоды счёта пересекаются. Измените границы перед расчётом.
            </div>
            <div v-else class="pulse-panels">
                <PeriodDocumentBody ref="body" :key="[current._id, current._rev, current.from_date, current.to_date, linked?.amount, mains.get(current._id)?._rev, fundingKey].join(':')" :linked-budget="linked?.amount" :document="current" :days="days"
                    :all-adjustments="adjustments" :all-scenarios="scenarios" :active-scenario-id="activeScenarioId" :scenario-state="activeState"
                    @refresh="reload()" />
            </div>
            <PulseVisibilityDialog v-if="account" :key="'visibility-' + account.id" ref="visibility"
                :account-id="account.id" :accounts="accounts" :periods="assigned" :hidden="hidden" :save="applyVisibility" />
            <PulsePeriodDialog v-if="account" :key="account.id" ref="editor" :account="account" :days="days"
                :periods="tabs" :budgets="budgets" :mains="mains" :facts="facts" :transactions="transactions"
                :adjustments="adjustments" :scenarios="scenarios" :states="scenarioStates" @saved="saved">
                <template v-if="body && current" #adjustments>
                    <PulseAdjustments v-if="body" :document="current" :funds="body.funds" :periods="tabs"
                        :budgets="budgets" :mains="mains" :period-facts="facts" :transactions="transactions"
                        :all-adjustments="adjustments" :all-scenarios="scenarios" :states="scenarioStates" @refresh="reload()" />
                </template>
            </PulsePeriodDialog>
        </template>
        <ExpenseAccountDialog ref="accountEditor" :directory="directory" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQuasar } from 'quasar'
import ExpenseAccountDialog from 'src/components/ExpenseAccountDialog.vue'
import InnerLoading from 'src/components/InnerLoading/index.vue'
import { conflicts } from 'src/services/database/conflicts'
import { pulseConflict, resolvePulse, overlappingPeriod, pulseDays, pulseIso, type PulseFact } from 'src/domain/pulseFacts'
import { todayIso } from 'src/domain/budget/periods'
import type { BudgetPeriodDBData, PeriodDocumentDBData, SpendingTransactionDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, PeriodDocumentMainValuesDBData } from 'src/models/database'
import { pulseScenarioDocId } from 'src/domain/pulseScenarios'
import { useExpenseAccounts } from 'src/services/database/wrappers/accounts'
import app from 'src/services/app'
import { PAGES } from 'src/router/models'
import PulseVisibilityDialog from './PulseVisibilityDialog.vue'
import { hiddenPeriods, migrateVisibility, saveVisibility } from 'src/services/database/pulseVisibility'
import PulseAdjustments from './PulseAdjustments.vue'
import PulsePeriodDialog from './PulsePeriodDialog.vue'
import PeriodDocumentBody from './PeriodDocumentBody/index.vue'

const $q = useQuasar()
const route = useRoute()
const target = typeof route.query.pulse === 'string' ? route.query.pulse : ''
let initial = true
const db = app.userDb!
const directory = useExpenseAccounts()
const { accounts } = directory
const body = ref<InstanceType<typeof PeriodDocumentBody>>()
const editor = ref<InstanceType<typeof PulsePeriodDialog>>()
const accountEditor = ref<InstanceType<typeof ExpenseAccountDialog>>()
const loading = ref(true)
const failed = ref(false)
const raw = shallowRef<PeriodDocumentDBData[]>([])
const budgets = shallowRef<BudgetPeriodDBData[]>([])
const mains = shallowRef(new Map<string, PeriodDocumentMainValuesDBData>())
const adjustments = shallowRef<PulseAdjustmentDBData[]>([])
const scenarios = shallowRef<PulseScenarioDBData[]>([])
const scenarioStates = shallowRef<PulseScenarioStateDBData[]>([])
const periods = computed(() => raw.value.map(p => resolvePulse(p, budgets.value).period))
const linked = computed(() => current.value && resolvePulse(current.value, budgets.value))
const facts = shallowRef<PulseFact[]>([])
const transactions = shallowRef<SpendingTransactionDBData[]>([])
const key = 'dw-pulse-' + (app.user?.db_name ?? 'local')
const visibility = ref<InstanceType<typeof PulseVisibilityDialog>>()
const hidden = shallowRef(new Set<string>())
const accountId = ref(localStorage.getItem(key) ?? '')
const account = computed(() => accounts.value.find(a => a.id === accountId.value))
const selected = ref('')
const assigned = computed(() => periods.value.filter(p => p.accountId && (p.source === 'manual' || p.source === 'spending'))
    .sort((a,b) => pulseIso(a.from_date).localeCompare(pulseIso(b.from_date))))
const unassigned = computed(() => periods.value.length - assigned.value.length)
const tabs = computed(() => assigned.value.filter(p => p.accountId === accountId.value))
const visibleTabs = computed(() => tabs.value.filter(p => !hidden.value.has(p._id)))
// Прямой переход из Счетов или Распределений временно открывает скрытый период.
const displayedTabs = computed(() => selected.value === target && hidden.value.has(target)
    ? tabs.value.filter(p => p._id === target || !hidden.value.has(p._id))
    : visibleTabs.value)
const current = computed(() => tabs.value.find(p => p._id === selected.value))
const days = computed(() => pulseDays(accountId.value, facts.value, transactions.value))
const periodAdjustments = computed(() => current.value ? adjustments.value.filter(a => a.periodId === current.value!._id) : [])
const periodScenarios = computed(() => current.value ? scenarios.value.filter(s => s.periodId === current.value!._id) : [])
const activeState = computed(() => current.value ? scenarioStates.value.find(s => s.periodId === current.value!._id) : undefined)
const activeScenarioId = computed(() => {
    const id = activeState.value?.activeId ?? null
    return id && periodScenarios.value.some(s => s._id === pulseScenarioDocId(current.value!._id, id)) ? id : null
})
const fundingKey = computed(() => [
    ...periodAdjustments.value.map(a => a._rev ?? ''), ...periodScenarios.value.map(s => s._rev ?? ''), activeState.value?._rev ?? '',
].join(','))
const choose = (id: string) => {
    accountId.value = id
    localStorage.setItem(key, id)
    const saved = localStorage.getItem(key + ':' + id)
    const today = todayIso()
    selected.value = (visibleTabs.value.find(p => p._id === saved) ??
        visibleTabs.value.find(p => pulseIso(p.from_date) <= today && pulseIso(p.to_date) >= today) ??
        visibleTabs.value.at(-1))?._id ?? ''
}
const applyVisibility = async (changes: Map<string, boolean>) => {
    await saveVisibility(db.db, changes)
    hidden.value = await hiddenPeriods(db.db)
    if (!selected.value || hidden.value.has(selected.value)) choose(accountId.value)
}
watch(selected, id => { if (id && id !== target) localStorage.setItem(key + ':' + accountId.value, id) })
const addAccount = () => accountEditor.value?.open(undefined, choose)
let generation = 0
const reload = async () => {
    const request = ++generation
    try {
        const [docs, manual, journal, plans, hiddenIds, mainValues, adjustmentDocs, scenarioDocs, stateDocs] = await Promise.all([
            db.fetchPeriodDocuments(), db.fetchPulseFacts(), db.fetchSpendingTransactions(), db.fetchBudgetPeriods(), hiddenPeriods(db.db),
            db.fetchPulseParameters(), db.fetchPulseAdjustments(), db.fetchPulseScenarios(), db.fetchPulseScenarioStates(),
        ])
        if (request !== generation) return
        hidden.value = hiddenIds
        raw.value = docs
        budgets.value = plans
        facts.value = manual
        transactions.value = journal
        mains.value = mainValues
        adjustments.value = adjustmentDocs
        scenarios.value = scenarioDocs
        scenarioStates.value = stateDocs
        if (initial && target) {
            const requested = periods.value.find(p => p._id === target && p.source && accounts.value.some(a => a.id === p.accountId))
            if (requested) {
                accountId.value = requested.accountId
                selected.value = requested._id
            } else $q.notify({ type: 'warning', message: 'Запрошенный Пульс недоступен. Показан сохранённый выбор.' })
        }
        initial = false
        if (!current.value || !account.value || (selected.value !== target && hiddenIds.has(selected.value)))
            choose(account.value?.id ?? accounts.value.find(a => !a.archived)?.id ?? accounts.value[0]?.id ?? '')
        failed.value = false
    } catch {
        if (request === generation) failed.value = true
    }
}
const saved = async (id: string) => {
    selected.value = id
    await reload()
}
const remove = (period: PeriodDocumentDBData) => {
    $q.dialog({
        title: 'Удалить период?',
        message: `«${period.name}» и его настройки будут удалены. Дневные суммы и операции сохранятся на счёте.`,
        cancel: 'Отмена', ok: 'Удалить',
    }).onOk(async () => {
        try {
            await db.removePeriodDocument(period)
            await reload()
        } catch { $q.notify({ type: 'negative', message: 'Не удалось удалить период' }) }
    })
}

let feed: { cancel(): void } | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const start = async () => {
    feed?.cancel()
    loading.value = true
    try {
        feed = db.db.changes<{ type?: string }>({ live: true, since: 'now', include_docs: true })
            .on('change', change => {
                if (!change.deleted && !['pulse_fact','spending_transaction','document','document_main_values','budget_period','pulse_visibility','pulse_adjustment','pulse_scenario','pulse_scenario_state'].includes(change.doc?.type ?? '')) return
                clearTimeout(timer)
                timer = setTimeout(reload, 60)
            }).on('error', () => { failed.value = true })
        try {
            await migrateVisibility(db.db, key + ':hidden-periods')
        } catch {
            $q.notify({ type: 'warning', message: 'Не удалось перенести видимость периодов. Повторим при следующем открытии Пульса.' })
        }
        await directory.init()
        await reload()
    } catch { failed.value = true }
    finally { loading.value = false }
}
onMounted(start)
onBeforeUnmount(() => {
    feed?.cancel()
    clearTimeout(timer)
    generation++
})
</script>
<style lang="scss" scoped>
.pulse-page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    padding: 6px 12px 10px;
    overflow: hidden;
}

.pulse-toolbar {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 2px;
    min-height: 34px;
}

.period-picker { flex: 1; min-width: 0; }
.pulse-toolbar :deep(.q-btn-dropdown .block) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pulse-toolbar :deep(.q-btn-dropdown__content), .pulse-toolbar :deep(.q-btn__content) { flex-wrap: nowrap; }
.pulse-toolbar > :first-child { max-width: 35%; }
.pulse-tabs {
    flex: 1 1 auto;
    min-height: 32px;
    min-width: 0;
}

.pulse-tabs :deep(.q-tab) {
    min-height: 32px;
    padding: 0 10px;
    color: #4b5563;
}

.pulse-tabs :deep(.q-tab--active) {
    color: $primary;
    font-weight: 500;
}

.pulse-tabs :deep(.q-tab__indicator) {
    height: 2px;
}

.pulse-panels {
    overflow-anchor: none;
    flex: 1 1 auto;
    min-height: 0;
    background: transparent;
    overflow: auto;
}

@media (max-width: 1023px) {
    .pulse-tabs :deep(.q-tabs__arrow) {
        display: none !important;
    }
}

@media (max-width: 599px) {
    .pulse-page {
        padding: 4px 8px 8px;
    }

    .pulse-tabs :deep(.q-tab) {
        padding: 0 8px;
        font-size: 13px;
    }
}
</style>
