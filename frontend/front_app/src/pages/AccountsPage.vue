<template>
    <q-page class="accounts-page">
        <section>
            <header>
                <h2>Расходные счета</h2>
                <q-btn flat dense no-caps color="primary" label="Траты" icon-right="sym_o_arrow_forward"
                    :to="{ name: PAGES.Expenses }" />
                <q-space />
                <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Добавить счёт"
                    :disable="!ready || busy" @click="dialog?.open()" />
            </header>
            <div v-if="failed" class="hint text-negative">Не удалось загрузить расходные счета. Обновите страницу.</div>
            <div v-else-if="!ready" class="hint">Загрузка…</div>
            <template v-else>
                <div v-if="!active.length" class="hint">
                    Добавьте счёт для группировки расходов, например «Операционка». Траты можно вести и без счёта.
                </div>
                <div v-for="(account, i) in active" :key="account.id" class="line">
                    <i :style="{ background: account.color }" />
                    <button class="name" @click="dialog?.open(account)">{{ account.name }}</button>
                    <q-space />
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
                <span class="caption">На {{ today.split('-').reverse().join('.') }}</span>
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
                        <td class="money-blur">{{ formatMoney(row.balance) }}</td>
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
import { moveExpenseAccount, type ExpenseAccount } from 'src/domain/accounts'
import { calcSavingsOverview, roundMoney } from 'src/domain/budget/calc'
import { formatMoney } from 'src/domain/budget/format'
import { todayIso } from 'src/domain/budget/periods'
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
const rows = ref<ReturnType<typeof calcSavingsOverview>>()
const savingsError = ref(false)
const total = computed(() => roundMoney(rows.value?.reduce((sum, row) => sum + row.balance, 0) ?? 0))

onMounted(async () => {
    void directory.init().then(() => { ready.value = true }).catch(() => { failed.value = true })
    try {
        const db = app.userDb!
        const [settings, periods] = await Promise.all([db.fetchBudgetSettings(), db.fetchBudgetPeriods()])
        rows.value = calcSavingsOverview(periods, settings?.savingsAccounts ?? [], [], today)
    } catch {
        savingsError.value = true
    }
})
</script>

<style scoped>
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
