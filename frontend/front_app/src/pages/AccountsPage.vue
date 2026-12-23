<template>
    <q-page class="accounts-page">
        <section>
            <header>
                <h2>Расходные счета</h2>
                <q-btn flat dense no-caps color="primary" label="Траты" icon-right="sym_o_arrow_forward"
                    :to="{ name: PAGES.Expenses }" />
                <q-space />
                <DateInput v-model="asOf" label="На дату" :reset-date="today" />
                <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Добавить счёт"
                    :disable="!ready || busy" @click="dialog?.open()" />
            </header>
            <div v-if="failed" class="hint text-negative">Не удалось загрузить расходные счета. Обновите страницу.</div>
            <div v-else-if="!ready" class="hint">Загрузка…</div>
            <template v-else>
                <div v-if="overviewFailed" class="hint text-negative">Не удалось загрузить показатели счетов.</div>
                <div v-if="!active.length" class="hint">
                    Добавьте счёт для группировки расходов, например «Операционка». Траты можно вести и без счёта.
                </div>
                <div v-for="(account, i) in active" :key="account.id" class="line">
                    <i :style="{ background: account.color }" />
                    <button class="name" @click="dialog?.open(account)">{{ account.name }}</button>
                    <q-space />
                    <template v-if="overview[account.id]">
                        <span v-if="overview[account.id]!.error" class="text-negative text-caption">Проверьте версии и периоды</span>
                        <template v-else>
                            <span class="caption">{{ overview[account.id]!.caption }}</span>
                            <router-link v-for="link in overview[account.id]!.links" :key="link.label"
                                class="metric" :to="link.to">
                                <small>{{ link.label }} ↗</small><strong class="money-blur">{{ formatMoney(link.amount) }}</strong>
                            </router-link>
                        </template>
                    </template>
                    <q-btn v-for="step in steps" :key="step" flat dense round size="sm"
                        :icon="step < 0 ? 'sym_o_arrow_upward' : 'sym_o_arrow_downward'"
                        :aria-label="(step < 0 ? 'Выше · ' : 'Ниже · ') + account.name"
                        :disable="busy || !active[i+step]" @click="save(moveExpenseAccount(accounts, account.id, step))" />
                    <q-btn flat dense round icon="sym_o_edit" :aria-label="'Изменить · ' + account.name"
                        :disable="busy" @click="dialog?.open(account)" />
                    <q-btn flat dense round icon="sym_o_archive" :aria-label="'В архив · ' + account.name"
                        :disable="busy" @click="archive(account)">
                        <q-tooltip>В архив. Операции сохранятся</q-tooltip>
                    </q-btn>
                </div>
                <details v-if="archived.length">
                    <summary>Архив · {{ archived.length }}</summary>
                    <div v-for="account in archived" :key="account.id" class="line">
                        <i :style="{ background: account.color }" />
                        <span class="name">{{ account.name }}</span>
                        <q-space />
                        <q-btn flat dense no-caps color="primary" label="Восстановить" :disable="busy"
                            @click="archive(account)" />
                        <q-btn v-if="removable.has(account.id)" flat dense round icon="sym_o_delete" class="remove-account"
                            :aria-label="'Удалить навсегда · ' + account.name" :disable="busy" @click="directory.remove(account)">
                            <q-tooltip>Удалить навсегда</q-tooltip>
                        </q-btn>
                    </div>
                </details>
            </template>
        </section>

        <section>
            <header>
                <h2>Сберегательные счета</h2>
                <q-btn flat dense no-caps color="primary" label="Сбережения" icon-right="sym_o_arrow_forward"
                    :to="{ name: PAGES.Plan, query: { tab: 'savings' } }" />
                <q-space />
                <span class="caption">На {{ asOf.split('-').reverse().join('.') }}</span>
            </header>
            <div v-if="savingsError" class="hint text-negative">Не удалось загрузить сбережения. Обновите страницу.</div>
            <div v-else-if="!rows" class="hint">Загрузка…</div>
            <div v-else-if="!rows.length" class="hint">Сберегательные счета можно добавить на вкладке «Сбережения».</div>
            <table v-else aria-label="Сберегательные счета">
                <thead><tr>
                    <th>Счёт</th><th>Начальный остаток</th><th>Из приходов</th>
                    <th>Корректировки</th><th>Расчётный остаток</th>
                </tr></thead>
                <tbody>
                    <tr v-for="row in rows" :key="row.account.id">
                        <td>{{ row.account.name }}</td>
                        <td class="money-blur">{{ formatMoney(row.account.initialBalance) }}</td>
                        <td class="money-blur">{{ formatMoney(row.allocated) }}</td>
                        <td class="money-blur">{{ formatMoney(row.delta) }}</td>
                        <td><router-link class="metric money-blur" :to="{ name: PAGES.Plan, query: { saving: row.account.id, origin: 'accounts', asOf } }">{{ formatMoney(row.balance) }} ↗</router-link></td>
                    </tr>
                </tbody>
                <tfoot><tr><td colspan="4">Итого</td><td class="money-blur">{{ formatMoney(total) }}</td></tr></tfoot>
            </table>
        </section>
        <ExpenseAccountDialog ref="dialog" :directory="directory" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ExpenseAccountDialog from 'src/components/ExpenseAccountDialog.vue'
import { expenseAccountInUse, moveExpenseAccount, type ExpenseAccount } from 'src/domain/accounts'
import { calcSavingsOverview, roundMoney } from 'src/domain/budget/calc'
import { formatMoney } from 'src/domain/budget/format'
import { useRoute, useRouter } from 'vue-router'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { buildPulseView } from 'src/domain/pulseView'
import { useLedgerChanges } from 'src/services/database/live'
import { conflicts } from 'src/services/database/conflicts'
import { pulseConflict, overlappingPeriod, pulseDays, pulseIso, resolvePulse, spendingBreakdown, monthToDate } from 'src/domain/pulseFacts'
import { resolveActiveScenario } from 'src/domain/pulseScenarios'
import { todayIso, isIsoDate } from 'src/domain/budget/periods'
import { PAGES } from 'src/router/models'
import app from 'src/services/app'
import { useExpenseAccounts } from 'src/services/database/wrappers/accounts'

const directory = useExpenseAccounts()
const { accounts, busy, save } = directory
const active = computed(() => accounts.value.filter(a => !a.archived))
const archived = computed(() => accounts.value.filter(a => a.archived))
const steps = [-1, 1] as const
const archive = (account: ExpenseAccount) => save(accounts.value.map(a =>
    a.id === account.id ? { ...a, archived: !a.archived } : a))
const dialog = ref<InstanceType<typeof ExpenseAccountDialog>>()
const ready = ref(false)
const failed = ref(false)
const today = todayIso()
const route = useRoute()
const router = useRouter()
const asOf = computed({
    get: () => typeof route.query.asOf === 'string' && isIsoDate(route.query.asOf) ? route.query.asOf : today,
    set: (date: string) => { void router.replace({ name: PAGES.Accounts, query: { asOf: date } }) },
})
const db = app.userDb!
const loadPlans = () => Promise.all([db.fetchBudgetSettings(), db.fetchBudgetPeriods()])
const plans = ref<Awaited<ReturnType<typeof loadPlans>>>()
const rows = computed(() => plans.value && calcSavingsOverview(plans.value[1], plans.value[0]?.savingsAccounts ?? [], [], asOf.value))
const overviewFailed = ref(false)
const loadData = async () => {
    const [docs, facts, transactions, mains, adjustments, scenarios, states] = await Promise.all([
        db.fetchPeriodDocuments(), db.fetchPulseFacts(), db.fetchSpendingTransactions(), db.fetchPulseParameters(),
        db.fetchPulseAdjustments(), db.fetchPulseScenarios(), db.fetchPulseScenarioStates(),
    ])
    const periods = docs.filter(p => p.accountId && ['manual', 'spending'].includes(p.source))
    return { docs, periods, facts, transactions, mains, adjustments, scenarios, states }
}
const data = ref<Awaited<ReturnType<typeof loadData>>>()
const removable = computed(() => {
    const ids = new Set<string>()
    if (!archived.value.length || !data.value || overviewFailed.value ||
        conflicts.value.some(v => v._id === 'expense_accounts')) return ids
    const { docs, facts, transactions } = data.value
    const references = [...docs, ...facts.map(f => ({ type: 'pulse_fact', accountId: f.accountId })),
        ...transactions, ...conflicts.value]
    for (const account of archived.value) {
        if (!expenseAccountInUse(account.id, references)) ids.add(account.id)
    }
    return ids
})
type Metric = { label: string, amount: number, to: { name: string, query: Record<string, string> } }
const overview = computed(() => {
    const result: Record<string, { links: Metric[], caption: string, error: boolean }> = {}
    if (!plans.value || !data.value) return result
    const { periods, facts, transactions, mains, adjustments, scenarios, states } = data.value
    const resolved = periods.map(p => ({ ...resolvePulse(p, plans.value![1]), main: mains.get(p._id) }))
    for (const account of active.value) {
        const matches = resolved.filter(({ period: p }) => p.accountId === account.id &&
            pulseIso(p.from_date) <= asOf.value && asOf.value <= pulseIso(p.to_date))
        const row = matches[0]
        const p = row?.period
        const links: Metric[] = []
        const origin = { origin: 'accounts', asOf: asOf.value }
        const caption = p ? p.from_date + ' — ' + p.to_date : 'С начала месяца'
        const error = pulseConflict(p ?? monthToDate(account.id, asOf.value), conflicts.value) || !!row?.error || !!(p && overlappingPeriod(resolved.map(r => r.period), p))
        result[account.id] = { links, caption, error }
        if (error) continue
        if (row && p) {
            const query = { ...origin, pulse: p._id }
            const pulse = { name: PAGES.Pulse, query }
            const periodAdjustments = adjustments.filter(a => a.periodId === p._id).map(a => a.amount)
            const state = states.find(item => item.periodId === p._id)
            const activeScenario = resolveActiveScenario(p, scenarios, state?.activeId ?? null)
            const view = buildPulseView({ document: p, facts, transactions, todayIso: asOf.value,
                mainValues: { total_budget: row.amount ?? row.main?.total_budget ?? 0, weekend_plan: row.main?.weekend_plan ?? 0 },
                adjustments: periodAdjustments, activeScenario: activeScenario ?? undefined })
            links.push({ label: 'Бюджет', amount: view.budget, to: p.allocation
                ? { name: PAGES.Plan, query: { ...query, period: p.allocation.periodId } } : pulse })
            links.push({ label: p.source === 'manual' ? 'Вручную' : 'Из Трат', amount: view.summary.spentTotal,
                to: p.source === 'manual' ? pulse : { name: PAGES.Expenses, query } })
            links.push({ label: 'Остаток Пульса', amount: view.summary.totalRemaining, to: pulse })
            if (view.current) links.push({ label: 'План на день', amount: view.current.plan, to: pulse })
        } else {
            const days = pulseDays(account.id, [], transactions)
            const detail = spendingBreakdown(days, monthToDate(account.id, asOf.value), asOf.value)
            links.push({ label: 'Из Трат', amount: detail.total, to: { name: PAGES.Expenses, query: { ...origin, account: account.id } } })
        }
    }
    return result
})
const savingsError = ref(false)
const total = computed(() => roundMoney(rows.value?.reduce((sum, row) => sum + row.balance, 0) ?? 0))

let generation = 0
async function refreshOverview() {
    const request = ++generation
    const [budget, ledger] = await Promise.allSettled([loadPlans(), loadData()])
    if (request !== generation) return
    plans.value = budget.status === 'fulfilled' ? budget.value : undefined
    data.value = ledger.status === 'fulfilled' ? ledger.value : undefined
    savingsError.value = !plans.value
    overviewFailed.value = !data.value || !plans.value
}
useLedgerChanges(id => !id.startsWith('_'), refreshOverview, () => { overviewFailed.value = savingsError.value = true })
onMounted(() => {
    void directory.init().then(() => { ready.value = true }).catch(() => { failed.value = true })
    void refreshOverview()
})
</script>

<style scoped>
.remove-account:hover { color: var(--q-negative); }
.metric { display: inline-grid; text-align: right; color: #076452; min-width: 94px; text-decoration: none; font-size: 13px; font-variant-numeric: tabular-nums; }
.metric:hover { text-decoration: underline; }
.metric small { color: #627871; font-size: 11px; }
.line .caption { margin-right: 8px; white-space: nowrap; }
.accounts-page { padding: 14px 18px; max-width: 1100px; color: #233f39; }
section { background: white; border: 1px solid #dce6e3; border-radius: 12px; margin-bottom: 18px; overflow: auto; }
header, .line { display: flex; align-items: center; gap: 10px; padding: 6px 18px; }
header { gap: 18px; padding-block: 12px; }
h2 { font-size: 17px; font-weight: 600; line-height: 24px; margin: 0; }
.line, details, .hint, th, td { border-top: 1px solid #e8eeec; }
.line { color: #627871; min-height: 47px; }
.line:hover, tbody tr:hover { background: #f7faf9; }
i { width: 11px; height: 11px; border-radius: 50%; flex-shrink: 0; }
.name { padding: 0; color: #223d37; font-weight: 500; overflow-wrap: anywhere; text-align: left; background: none; border: none; }
button.name, summary { cursor: pointer; }
button.name:hover { text-decoration: underline; }
.hint, summary { padding: 14px 18px; color: #657871; font-size: 13px; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 11px 18px; white-space: nowrap; }
th, .caption { font-size: 12px; font-weight: 500; color: #627871; }
th, tfoot { background: #f4f8f7; }
th:first-child, td:first-child { text-align: left; white-space: normal; overflow-wrap: anywhere; min-width: 130px; }
td:last-child, tfoot { font-weight: 600; }
</style>
