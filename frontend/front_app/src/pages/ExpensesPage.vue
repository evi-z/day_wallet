<template>
    <q-page class="spending-page" :style-fn="pageStyle">
        <InnerLoading :showing="loading" />
        <div class="spending-inner">
            <div v-if="context" class="spending-toolbar">
                <q-btn flat dense no-caps icon="sym_o_arrow_back" color="primary" :label="backLabel" :to="back" />
                <template v-if="route.query.review === '1'">
                    <span>К разбору · все счета по банковской дате</span>
                    <q-btn flat dense no-caps color="primary" label="К составу суммы"
                        :to="{ name: PAGES.Expenses, query: { ...route.query, review: undefined, day: undefined } }" />
                </template>
                <q-space />
                <q-btn flat dense no-caps label="Все Траты" :to="{ name: PAGES.Expenses }" />
            </div>
            <div v-if="!loading && contextError" class="text-negative q-pa-md">{{ contextError }}</div>
            <div v-else-if="breakdown && focus && pulseConflict(focus, conflicts)" class="text-negative q-pa-md">
                Конфликт синхронизации. Проверьте версии в верхней панели.
            </div>
            <AccountBreakdown v-else-if="!loading && breakdown && focus" :period="focus" :transactions="transactions"
                :name="focusName" :today="cutoff" :day="accrual" @edit="openTransactionById" />
            <template v-if="!breakdown && !contextError">
            <div class="spending-toolbar" @click="retained = ''">
                <div class="segmented" role="group" aria-label="Режим просмотра">
                    <button :aria-pressed="viewMode === 'table'" @click="setViewMode('table')">Таблица</button>
                    <button :aria-pressed="viewMode === 'daily'" @click="setViewMode('daily')">Сводка</button>
                </div>
                <SpendingPeriodPicker :periods="periods" :selected-id="selectedPeriodId" :from="fromDate" :to="toDate"
                    @select="selectPeriod" @range="setPeriod" />
                <q-btn v-if="selectedPeriodId" dense flat round color="primary" icon="sym_o_open_in_new"
                    aria-label="Открыть период Распределений"
                    :to="{ name: PAGES.Plan, query: { period: selectedPeriodId, origin: 'expenses' } }">
                    <q-tooltip>Открыть период Распределений</q-tooltip>
                </q-btn>
                <button class="account-picker" aria-haspopup="true" :title="'Счета в итогах · ' + accountCaption">
                    <q-icon name="sym_o_account_balance_wallet" size="16px" />
                    <span class="ellipsis">{{ accountCaption }}</span>
                    <q-icon name="sym_o_expand_more" size="16px" />
                    <q-menu :offset="[0,6]" @hide="accountQuery = ''">
                        <div class="account-menu">
                            <div class="menu-heading">Счета в итогах</div>
                            <q-input v-if="accounts.length > 6" v-model="accountQuery" dense outlined clearable
                                placeholder="Найти счёт" class="q-mb-sm" />
                            <div class="row justify-between">
                                <q-btn flat dense no-caps color="primary" label="Все активные"
                                    @click="setAccountSelection(true)" />
                                <q-btn flat dense no-caps label="Снять выбор" @click="setAccountSelection(false)" />
                            </div>
                            <div class="account-list">
                                <q-checkbox v-for="account in matchingAccounts" :key="account.id" dense
                                    :model-value="selectedAccountIds.includes(account.id)" @update:model-value="toggleAccount(account.id)"
                                    :label="account.name + (account.archived ? ' · архив' : '')" />
                                <div v-if="!matchingAccounts.length" class="hint">Нет счетов</div>
                            </div>
                            <div class="hint">Суммы без счёта входят в итог всегда. Выбор не скрывает строки таблицы.</div>
                        </div>
                    </q-menu>
                </button>
                <span class="total">Итого <strong class="money-blur">{{ formatMoney(summary.totals.net) }}</strong></span>
                <q-btn unelevated no-caps color="primary" icon="sym_o_add" :label="$q.screen.width > 1150 ? 'Операция' : undefined"
                    class="add-btn" title="Добавить операцию" aria-label="Добавить операцию" @click="manualOpen = true" />
                <q-btn flat round dense icon="sym_o_settings" class="spending-settings" aria-label="Настройки трат" title="Настройки трат"
                    :disable="loading" @click="settingsOpen = true" />
            </div>

            <template v-if="!loading">
                <SpendingTable v-if="viewMode === 'table'" :rows="journalTransactions" :prefs="journalView" :summary="summary"
                    :articles="articles" :create-article="createArticle" :accounts="accounts" :primary="primaryAccountId" :create-account="createAccount"
                    :rules="rules"
                    :empty-text="journalEmptyText" :filtered="statusFilter === 'review' || (hiddenCount > 0 && !reveal)"
                    :undoable="!!lastEdit" @undo="undo" @focus="retained = $event" @edit="openEditor" @save="handleInlineSave">
                    <div class="segmented status" role="group" aria-label="Статус разбора">
                        <button :aria-pressed="statusFilter === 'all'" @click="statusFilter = 'all'">Все</button>
                        <button :aria-pressed="statusFilter === 'review'" @click="statusFilter = 'review'">
                            К разбору <span class="badge">{{ summary.unreviewedCount }}</span>
                        </button>
                    </div>
                    <button v-if="statusFilter === 'all' && hiddenCount" class="hidden-count"
                        :aria-pressed="reveal" @click="reveal = !reveal"
                        :title="reveal ? 'Снова применить фильтры' : 'Временно показать все операции'">
                        <q-icon :name="reveal ? 'sym_o_visibility' : 'sym_o_visibility_off'" size="15px" />
                        {{ reveal ? 'Скрыть снова' : 'Скрыто' }} {{ hiddenCount }}
                    </button>
                </SpendingTable>
                <div v-else class="other-view">
                    <SpendingSummary :articles="articles" :summary="summary" @edit-transaction="openTransactionById" />
                </div>
            </template>
            </template>
        </div>

        <SpendingSettingsDialog v-if="settingsOpen" :view="journalView" :filter="journalFilter" :saving="savingSettings"
            :primary="primaryAccountId" :accounts="activeAccounts" :rows="periodRows" :rules="rules" :labels="availableLabels"
            :financial-accounts="financialAccounts"
            @close="settingsOpen = false" @apply="applySettings" @articles="articlesOpen = true"
            :accounts-url="$router.resolve({ name: PAGES.Accounts }).href" />
        <ExpenseAccountDialog ref="dialog" :directory="directory" />
        <SpendingDirectoryDialog v-model="articlesOpen" :entries="articles" @add="addArticle"
            @rename="(id,name) => updateArticle(id, { name })"
            @archive="(article,archived) => updateArticle(article.id, { archived })" />
        <SpendingManualEntryDialog v-model="manualOpen" :saving="creatingManual" :default-date="manualDefaultDate"
            :financial-accounts="financialAccounts" @create="handleCreateManual" />

        <SpendingTransactionEditor v-model="editorOpen" :transaction="editingTransaction"
            :articles="articles" :create-article="createArticle"
            :accounts="accounts" :default-account-id="primaryAccountId" :initial-action="editorAction"
            :financial-accounts="financialAccounts" :rules="rules"
            :create-account="createAccount" @save="handleSaveTransaction" @delete="handleDeleteTransaction" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import AccountBreakdown from 'src/components/Spending/AccountBreakdown.vue'
import { useLedgerChanges } from 'src/services/database/live'
import { conflicts } from 'src/services/database/conflicts'
import { pulseConflict, pulseDays, pulseIso, resolvePulse, overlappingPeriod, monthToDate, type PulsePeriod } from 'src/domain/pulseFacts'
import { useRoute } from 'vue-router'
import { selectedExpenseAccountIds } from 'src/domain/accounts'
import { useExpenseAccounts } from 'src/services/database/wrappers/accounts'
import ExpenseAccountDialog from 'src/components/ExpenseAccountDialog.vue'
import { PAGES } from 'src/router/models'
import SpendingPeriodPicker from 'src/components/Spending/SpendingPeriodPicker.vue'
import InnerLoading from 'src/components/InnerLoading/index.vue'
import SpendingSettingsDialog from 'src/components/Spending/SpendingSettingsDialog.vue'
import { readView, viewKey as journalViewKey, type JournalSettings } from 'src/domain/spending/view'
import SpendingTable from 'src/components/Spending/SpendingTable.vue'
import SpendingSummary from 'src/components/Spending/SpendingSummary.vue'
import SpendingDirectoryDialog from 'src/components/Spending/SpendingDirectoryDialog.vue'
import SpendingManualEntryDialog from 'src/components/Spending/SpendingManualEntryDialog.vue'
import SpendingTransactionEditor from 'src/components/Spending/SpendingTransactionEditor.vue'
import { mergeInlineTransaction } from 'src/domain/spending/table'
import { formatMoney } from 'src/domain/budget/format'
import { findCurrentPeriodId, periodBounds, todayIso } from 'src/domain/budget/periods'
import {
    calcSpendingSummary,
    isSpendingIsoDate,
    listSpendingJournal,
    hiddenInJournal,
    isUnreviewedTransaction,
} from 'src/domain/spending/calc'
import { createSpendingId } from 'src/domain/spending/defaults'
import {
    normalizeSpendingTransaction,
    resolveSpendingLabels,
    spendingV2PersistedFields,
} from 'src/domain/spending/normalize'
import type {
    SpendingArticle,
    SpendingBudgetEffect,
    SpendingTransactionData,
    SpendingViewMode,
} from 'src/domain/spending/types'
import app from 'src/services/app'
import { useSpendingSettingsRef } from 'src/services/database/wrappers/spending'
import type { BudgetPeriodDBData, SpendingTransactionDBData } from 'src/models/database'

const $q = useQuasar()
const route = useRoute()
const loading = ref(true)
const settingsRef = useSpendingSettingsRef()
const transactions = ref<SpendingTransactionDBData[]>([])

const today = todayIso()
const query = route.query
const context = !!(query.pulse || query.account)
const breakdown = context && query.review !== '1'
const contextError = ref('')
const focus = ref<PulsePeriod>()
const focusName = computed(() => accounts.value.find(a => a.id === focus.value?.accountId)?.name ?? '')
const fromAccounts = query.origin === 'accounts'
const cutoff = typeof query.asOf === 'string' && isSpendingIsoDate(query.asOf) ? query.asOf : today
const accrual = typeof query.accrual === 'string' && isSpendingIsoDate(query.accrual) ? query.accrual : ''
const backLabel = fromAccounts ? 'Счета' : 'Вернуться в Пульс'
const back = fromAccounts ? { name: PAGES.Accounts, query: { asOf: cutoff } }
    : { name: PAGES.Pulse, query: { pulse: query.pulse, origin: query.via, asOf: query.asOf, period: query.returnPeriod } }
const shiftDays = (base: string, days: number): string => {
    const [year, month, day] = base.split('-').map(Number)
    const date = new Date(year!, month! - 1, day! + days)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const budgetPeriods = ref<BudgetPeriodDBData[]>([])
const periods = computed(() => budgetPeriods.value.map(p => ({
    _id: p._id, label: p.label, ...periodBounds(p, budgetPeriods.value),
})))
const selectedPeriodId = ref('')
const selectedPeriod = computed(() => periods.value.find(p => p._id === selectedPeriodId.value))
const manualFrom = ref(shiftDays(today, -30))
const manualTo = ref(today)
const fromDate = computed(() => selectedPeriod.value?.date ?? manualFrom.value)
const toDate = computed(() => selectedPeriod.value?.endDate ?? manualTo.value)
const rangeTouched = ref(false)
const statusFilter = ref<'all' | 'review'>('all')
const settingsOpen = ref(false)
const reveal = ref(false)
const journalView = ref(readView())
const journalFilter = computed(() => settingsRef.value.journalFilter)
const rules = computed(() => settingsRef.value.rules ?? [])
const financialAccounts = computed(() => settingsRef.value.financialAccounts ?? [])
const availableLabels = computed(() => {
    const names = new Set<string>()
    for (const tx of transactions.value) {
        for (const label of resolveSpendingLabels(tx, rules.value)) names.add(label.name)
    }
    for (const label of settingsRef.value.journalFilter?.labels ?? []) names.add(label)
    return [...names].sort((a, b) => a.localeCompare(b, 'ru'))
})

const directory = useExpenseAccounts()
const dialog = ref<InstanceType<typeof ExpenseAccountDialog>>()
const manualOpen = ref(false)
const creatingManual = ref(false)
const editorOpen = ref(false)
const editingTransaction = ref<SpendingTransactionData | null>(null)
const editorAction = ref<SpendingBudgetEffect | 'split' | null>(null)

const accounts = directory.accounts
const selectedAccountIds = computed(() =>
    selectedExpenseAccountIds(accounts.value, settingsRef.value.selectedAccountIds))
const pageStyle = (offset: number) => ({ height: 'calc(100dvh - ' + offset + 'px)', minHeight: '0' })
const prefsKey = 'dw-spending-' + (app.user?.db_name ?? 'local')
const viewKey = prefsKey + '-view'
const viewMode = ref<SpendingViewMode>(localStorage.getItem(viewKey) === 'daily' ? 'daily' : 'table')
const accountQuery = ref('')
const matchingAccounts = computed(() => {
    const query = accountQuery.value?.trim().toLowerCase() ?? ''
    return accounts.value.filter(p => p.name.toLowerCase().includes(query))
})
const accountCaption = computed(() => {
    const ids = selectedAccountIds.value
    if (!ids.length) return 'Только без счёта'
    if (ids.length === 1) return accounts.value.find(p => p.id === ids[0])?.name ?? 'Один счёт'
    return ids.length === accounts.value.length ? 'Все счета' : 'Счета · ' + ids.length
})
const defaultAccount = ref(localStorage.getItem(prefsKey + '-account') ?? localStorage.getItem(prefsKey + '-pocket'))
const activeAccounts = computed(() => accounts.value.filter(p => !p.archived))
const primaryAccountId = computed(() => {
    return activeAccounts.value.find(p => p.id === defaultAccount.value)?.id
})
const savingSettings = ref(false)
const applySettings = async ({ view, filter, primary, rules: nextRules }: JournalSettings) => {
    if (savingSettings.value) return
    const previousFilter = journalFilter.value
    const previousRules = rules.value
    if (filter || nextRules) {
        savingSettings.value = true
        try {
            if (filter) settingsRef.value.journalFilter = filter
            if (nextRules) settingsRef.value.rules = nextRules
            await nextTick()
            await settingsRef.flush()
        } catch {
            settingsRef.ignoreValuesUpdates(() => {
                settingsRef.value.journalFilter = previousFilter
                settingsRef.value.rules = previousRules
            })
            $q.notify({ type: 'negative', message: 'Не удалось сохранить настройки. Обновите страницу и повторите попытку.' })
            return
        } finally {
            savingSettings.value = false
        }
    }
    journalView.value = view
    localStorage.setItem(journalViewKey, JSON.stringify(view))
    defaultAccount.value = primary
    localStorage.setItem(prefsKey + '-account', primary)
    settingsOpen.value = false
    reveal.value = false
}
const articlesOpen = ref(false)
const articles = computed(() => [...(settingsRef.value.articles ?? [])].sort((a,b) => a.name.localeCompare(b.name, 'ru')))
const addArticle = (name: string) => {
    const article = { id: createSpendingId('article'), name: name.trim() }
    settingsRef.value.articles = [...articles.value, article]
    return article.id
}
const updateArticle = (id: string, patch: Partial<Pick<SpendingArticle, 'name' | 'archived'>>) => {
    settingsRef.value.articles = articles.value.map(a => a.id === id ? { ...a, ...patch } : a)
}
const createArticle = (select: (id: string) => void) => {
    $q.dialog({
        title: 'Новая статья',
        prompt: { model: '', label: 'Название', isValid: (name: string) => !!name.trim() &&
            !articles.value.some(a => a.name.toLowerCase() === name.trim().toLowerCase()) },
        cancel: 'Отмена', ok: 'Создать',
    }).onOk((name: string) => select(addArticle(name)))
}
const retained = ref('')
watch([fromDate, toDate, statusFilter, reveal, viewMode], () => { retained.value = '' })

const summary = computed(() => calcSpendingSummary(transactions.value, accounts.value, {
    from: fromDate.value || undefined,
    to: toDate.value || undefined,
    accountIds: selectedAccountIds.value,
}))

const periodRows = computed(() => listSpendingJournal(transactions.value, {
    from: fromDate.value || undefined, to: toDate.value || undefined,
}))
const visibleRows = computed(() => periodRows.value.filter(tx => !hiddenInJournal(tx, journalFilter.value, rules.value)))
const hiddenCount = computed(() => periodRows.value.length - visibleRows.value.length)
watch([fromDate, toDate, statusFilter, viewMode, journalFilter], () => { reveal.value = false })
const journalTransactions = computed(() => {
    if (statusFilter.value === 'review') return periodRows.value.filter(tx =>
        isUnreviewedTransaction(tx) || (viewMode.value === 'table' && tx.id === retained.value))
    return reveal.value ? periodRows.value : visibleRows.value
})
const journalEmptyText = computed(() => {
    if (statusFilter.value === 'review') return 'За выбранный период нет операций к разбору'
    return hiddenCount.value ? 'Все операции скрыты. Нажмите «Скрыто», чтобы показать их.'
        : 'За выбранный период операций нет'
})

const manualDefaultDate = computed(() => {
    const now = todayIso()
    if (fromDate.value <= now && (!toDate.value || now <= toDate.value)) return now
    return isSpendingIsoDate(toDate.value) ? toDate.value : now
})

const selectPeriod = (id: string) => {
    selectedPeriodId.value = id
    sessionStorage.setItem(prefsKey + '-period', id)
}

const setPeriod = (from: string, to: string) => {
    sessionStorage.removeItem(prefsKey + '-period')
    selectedPeriodId.value = ''
    rangeTouched.value = true
    manualFrom.value = from
    manualTo.value = to
}

const setViewMode = (mode: SpendingViewMode) => {
    viewMode.value = mode
    localStorage.setItem(viewKey, mode)
}

const setAccountSelection = (all: boolean) => {
    settingsRef.value.selectedAccountIds = all ? undefined : []
}

const toggleAccount = (id: string) => {
    const current = [...selectedAccountIds.value]
    const index = current.indexOf(id)
    if (index >= 0) current.splice(index, 1)
    else current.push(id)
    settingsRef.value.selectedAccountIds = current
}

const createAccount = (select: (id: string) => void) => {
    dialog.value?.open(undefined, id => {
        select(id)
        if (!selectedAccountIds.value.includes(id)) {
            $q.notify({ message: 'Новый счёт не входит в выбранные итоги', actions: [
                { label: 'Включить', color: 'white', handler: () => {
                    if (!selectedAccountIds.value.includes(id)) toggleAccount(id)
                } },
            ] })
        }
    })
}

const loadTransactions = async () => {
    const docs = await app.userDb!.fetchSpendingTransactions()
    transactions.value = docs
    if (!rangeTouched.value) {
        const dates = docs
            .map(doc => doc.date)
            .filter(isSpendingIsoDate)
            .sort()
        const baseFrom = shiftDays(todayIso(), -30)
        const baseTo = todayIso()
        manualFrom.value = dates.length && dates[0]! < baseFrom ? dates[0]! : baseFrom
        manualTo.value = dates.length && dates[dates.length - 1]! > baseTo ? dates[dates.length - 1]! : baseTo
    }
}

const lastEdit = ref<SpendingTransactionDBData>()
useLedgerChanges(id => id.startsWith('spending_tx:'), async () => {
    await pending
    const snapshot = transactions.value
    const docs = await app.userDb!.fetchSpendingTransactions()
    if (snapshot !== transactions.value) return
    const revisions = new Map(docs.map(d => [d._id, d._rev]))
    if (docs.length === snapshot.length && snapshot.every(d => revisions.get(d._id) === d._rev)) return
    lastEdit.value = undefined
    transactions.value = docs
    if (editingTransaction.value && editorOpen.value) {
        const previous = snapshot.find(d => d.id === editingTransaction.value?.id)
        if (previous && revisions.get(previous._id) !== previous._rev) {
            $q.notify({ type: 'warning', message: 'Операция изменилась на другом устройстве. Откройте её заново.' })
        }
    }
}, () => $q.notify({ type: 'negative', message: 'Не удалось обновить операции. Перезагрузите страницу.' }))
// Соседние ячейки могут измениться до ответа PouchDB. Всегда пишем с последней ревизией.
let pending = Promise.resolve()
const buildPersistedDoc = (doc: SpendingTransactionDBData, updated: SpendingTransactionData): SpendingTransactionDBData => {
    const base: Record<string, unknown> = { ...doc }
    if (!base.legacy && (base.kind !== undefined || base.decision !== undefined || base.route !== undefined
        || base.bankId !== undefined || base.bankName !== undefined)) {
        const legacy: Record<string, unknown> = {}
        if (base.kind !== undefined) legacy.kind = base.kind
        if (base.route !== undefined) legacy.route = base.route
        if (base.bankId !== undefined) legacy.bankId = base.bankId
        if (base.bankName !== undefined) legacy.bankName = base.bankName
        if (base.decision !== undefined) legacy.decision = JSON.parse(JSON.stringify(base.decision))
        base.legacy = legacy
    }
    delete base.kind
    delete base.route
    delete base.bankId
    delete base.bankName
    delete base.decision
    const persisted = spendingV2PersistedFields(updated)
    const next = { ...base, ...persisted, updated_at: new Date().toISOString() } as SpendingTransactionDBData
    if (!('effect' in persisted)) delete (next as unknown as Record<string, unknown>).effect
    if (updated.comment === undefined) delete (next as unknown as Record<string, unknown>).comment
    else next.comment = updated.comment
    return next
}
const persistUpdated = (baseTx: SpendingTransactionData, updated: SpendingTransactionData,
    remember = true): Promise<boolean> => {
    const db = app.userDb!
    const save = pending.then(async () => {
        const doc = transactions.value.find(item => item.id === updated.id)
        if (!doc) return false
        const nextTx = remember && baseTx !== doc
            ? mergeInlineTransaction(baseTx, updated, doc)
            : updated
        const nextDoc = buildPersistedDoc(doc, nextTx)
        try {
            const result = await db.saveSpendingTransaction(nextDoc)
            const index = transactions.value.findIndex(item => item.id === updated.id)
            if (index < 0) return false
            transactions.value[index] = { ...nextDoc, _rev: result.rev }
            lastEdit.value = remember ? doc : undefined
            return true
        } catch (error) {
            console.error('Не удалось сохранить операцию:', error)
            $q.notify({ type: 'negative', message: 'Не удалось сохранить операцию' })
            return false
        }
    })
    pending = save.then(() => undefined)
    return save
}
const handleInlineSave = (baseTx: SpendingTransactionData, updated: SpendingTransactionData) =>
    persistUpdated(baseTx, updated, true)
const undo = async () => {
    await pending
    const previous = lastEdit.value
    if (!previous) return
    const current = transactions.value.find(item => item.id === previous.id)
    if (!current) return
    await persistUpdated(current, normalizeSpendingTransaction(previous), false)
}

const openEditor = async (transaction: SpendingTransactionData, action?: SpendingBudgetEffect | 'split') => {
    await pending
    editingTransaction.value = transactions.value.find(tx => tx.id === transaction.id) ?? transaction
    editorAction.value = action ?? null
    editorOpen.value = true
}

const openTransactionById = (transactionId: string) => {
    const transaction = transactions.value.find(item => item.id === transactionId)
    if (transaction) void openEditor(transaction)
}

const handleSaveTransaction = async (updated: SpendingTransactionData) => {
    if (!editingTransaction.value) return
    const transaction = editingTransaction.value
    const latest = transactions.value.find(t => t.id === transaction.id)
    if (!latest || latest._rev !== (transaction as SpendingTransactionDBData)._rev) {
        $q.notify({ type: 'warning', message: 'Операция изменилась. Откройте её заново.' })
        return
    }
    const saved = await persistUpdated(transaction, updated, true)
    if (saved && editingTransaction.value === transaction) editorOpen.value = false
}

const handleDeleteTransaction = async (transactionId: string) => {
    const index = transactions.value.findIndex(item => item.id === transactionId)
    if (index < 0) return
    const doc = transactions.value[index]!
    try {
        if (doc._rev !== (editingTransaction.value as SpendingTransactionDBData | null)?._rev) throw new Error('Операция изменилась')
        await app.userDb!.removeSpendingTransaction(doc)
        transactions.value.splice(index, 1)
        if (lastEdit.value?.id === transactionId) lastEdit.value = undefined
        editorOpen.value = false
    } catch (error) {
        console.error('Не удалось удалить операцию:', error)
        $q.notify({ type: 'negative', message: 'Не удалось удалить операцию' })
    }
}

const handleCreateManual = async (data: Omit<SpendingTransactionData, 'id'>) => {
    if (creatingManual.value) return
    creatingManual.value = true
    try {
        await app.userDb!.createSpendingTransaction({ id: createSpendingId('tx'), ...data })
        manualOpen.value = false
    } catch (error) {
        console.error('Не удалось добавить операцию:', error)
        $q.notify({ type: 'negative', message: 'Не удалось добавить операцию' })
        return
    } finally {
        creatingManual.value = false
    }
    try {
        await loadTransactions()
    } catch (error) {
        console.error('Не удалось обновить журнал:', error)
        $q.notify({ type: 'warning', message: 'Операция сохранена. Обновите страницу, чтобы увидеть её в журнале.' })
    }
}

const flushSettings = () => {
    void settingsRef.flush().catch(() => { /* ошибка уже залогирована в слое БД */ })
}

const refreshPeriods = async (initial = false) => {
    try {
        const docs = await app.userDb!.fetchBudgetPeriods()
        const previous = selectedPeriod.value
        budgetPeriods.value = docs
        if (initial && !rangeTouched.value) {
            const saved = sessionStorage.getItem(prefsKey + '-period')
            selectedPeriodId.value = saved ?? findCurrentPeriodId(periods.value) ?? ''
        }
        if (selectedPeriodId.value && !selectedPeriod.value) {
            setPeriod(previous?.date ?? manualFrom.value, previous?.endDate ?? manualTo.value)
            $q.notify({ type: 'warning', message: 'Выбранный период недоступен. Проверьте даты.' })
        }
    } catch {
        $q.notify({ type: 'warning', message: 'Не удалось обновить периоды Бюджета. Проверьте даты.' })
    }
}

const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushSettings()
    else if (!loading.value) void refreshPeriods()
}

onMounted(async () => {
    window.addEventListener('pagehide', flushSettings)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    try {
        await directory.init()
        await settingsRef.initFromDB()
    } catch (error) {
        console.error('Не удалось загрузить настройки «Трат»:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить настройки «Трат»' })
    }
    try {
        await loadTransactions()
    } catch (error) {
        if (context) contextError.value = 'Не удалось загрузить операции'
        console.error('Не удалось загрузить операции:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить операции' })
    }
    if (context) rangeTouched.value = true
    await refreshPeriods(true)
    if (context) {
        try {
            if (query.pulse) {
                const periods = (await app.userDb!.fetchPeriodDocuments()).map(d => resolvePulse(d, budgetPeriods.value))
                const row = periods.find(r => r.period._id === query.pulse)
                if (!row || row.error || overlappingPeriod(periods.map(r => r.period), row.period) ||
                    row.period.source !== 'spending') throw new Error()
                focus.value = row.period
            } else if (fromAccounts && typeof query.account === 'string') {
                focus.value = monthToDate(query.account, cutoff)
            }
            if (!focus.value || !focusName.value || (accrual &&
                (accrual < pulseIso(focus.value.from_date) || accrual > pulseIso(focus.value.to_date)))) throw new Error()
            if (breakdown && typeof query.transaction === 'string') {
                const day = pulseDays(focus.value.accountId, [], transactions.value)[accrual]
                if (day?.parts.some(part => part.id === query.transaction)) void openTransactionById(query.transaction)
                else $q.notify({ type: 'warning', message: 'Операция больше не входит в сумму дня' })
            }
        } catch {
            contextError.value = 'Не удалось открыть состав суммы. Проверьте счёт, границы и источник периода.'
        }
    }
    const { day, transaction, review } = route.query
    if (typeof day === 'string' && isSpendingIsoDate(day)) {
        selectedPeriodId.value = ''
        rangeTouched.value = true
        manualFrom.value = manualTo.value = day
        viewMode.value = 'table'
        if (review === '1') statusFilter.value = 'review'
        if (!context && typeof transaction === 'string') openTransactionById(transaction)
    }
    loading.value = false
})

onBeforeUnmount(() => {
    flushSettings()
    window.removeEventListener('pagehide', flushSettings)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<style lang="scss" scoped>
.spending-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: 6px 12px 10px;
}

.spending-inner {
    display: flex;
    flex-direction: column;
    gap: 5px;
    width: 100%;
    height: 100%;
    min-height: 0;
}
.other-view { overflow: auto; min-height: 0; }
.spending-toolbar {
    display: flex; align-items: center; gap: 12px; padding: 7px 10px;
    background: white; border: 1px solid #dce5e2; border-radius: 10px; font-size: 12px;
}
.segmented {
    display: inline-flex; align-items: stretch; flex-shrink: 0; padding: 2px;
    border-radius: 7px; background: #eff3f2; color: #4b635e;
    button {
        display: inline-flex; align-items: center; gap: 6px; height: 27px; padding: 0 11px;
        background: transparent; border: none; border-radius: 5px; font: inherit;
        cursor: pointer; color: inherit; white-space: nowrap;
        &:hover { color: #065f46; background: #e3ece9; }
        &[aria-pressed="true"] { color: #065f46; background: white; box-shadow: 0 1px 3px #143b3026; font-weight: 500; }
    }
}
.status { font-size: 12px; }
.status button { height: 24px; }
.badge { padding: 1px 6px; background: #fbe9c9; color: #874409; border-radius: 12px; font-size: 11px; }
.hidden-count {
    display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; cursor: pointer;
    border: 1px solid #d7e3df; border-radius: 6px; background: #f5f8f7; color: #45605a; font-size: 12px;
    &:hover, &[aria-pressed=true] { background: #e2f2ee; color: #05644e; border-color: #9bcabf; }
}
.account-picker {
    display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 210px; padding: 0 8px;
    background: #fff; border: 1px solid #cfd9d6; border-radius: 5px; height: 32px;
    cursor: pointer; font: inherit; color: #34564e;
    &:hover { border-color: #649488; }
}
.total {
    display: flex; align-items: baseline; gap: 8px; white-space: nowrap; margin-left: auto; color: #667873;
    strong { font-size: 15px; font-weight: 600; color: #173832; font-variant-numeric: tabular-nums; }
}
.add-btn { min-height: 32px; font-size: 12px; padding: 0 12px; flex-shrink: 0; }
.spending-settings { color: #536d67; font-size: 12px; }
.account-menu { width: 290px; padding: 12px; font-size: 13px; color: #29463f; }
.menu-heading { display: block; font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.account-list { display: flex; flex-direction: column; max-height: 35vh; overflow: auto; margin: 6px 0; }
.account-list .q-checkbox { padding: 7px 2px; overflow-wrap: anywhere; flex: none; }
.account-list .q-checkbox:hover { background: #f0f5f3; }
.account-menu :deep(.q-btn) { font-size: 12px; }
.hint { color: #60736e; font-size: 12px; line-height: 1.5; }
@media (max-width: 1280px) {
    .spending-toolbar { gap: 7px; padding-inline: 7px; }
    .segmented button { padding-inline: 8px; }
}
@media (max-width: 1150px) {
    .add-btn { width: 32px; height: 32px; padding: 0; }
    .add-btn :deep(.q-icon) { margin: 0; }
    .total { font-size: 0; gap: 0; }
    .total strong { font-size: 13px; }
    .account-picker { padding-inline: 5px; gap: 3px; }
}
</style>
