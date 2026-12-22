<template>
    <q-page class="spending-page" :style-fn="pageStyle">
        <InnerLoading :showing="loading" />
        <div class="spending-inner">
            <div class="spending-toolbar" @click="retained = ''">
                <div class="toolbar-row">
                    <div class="date-range">
                        <q-input :model-value="fromDate" type="date" dense outlined label="С" class="date-input"
                            hide-bottom-space @update:model-value="setFromDate" />
                        <span class="range-dash">—</span>
                        <q-input :model-value="toDate" type="date" dense outlined label="По" class="date-input"
                            hide-bottom-space @update:model-value="setToDate" />
                    </div>

                    <div class="pocket-filter" role="group" aria-label="Карманы">
                        <button v-for="pocket in pockets" :key="pocket.id" type="button" class="pocket-chip"
                            :class="{ 'pocket-chip--active': selectedPocketIds.includes(pocket.id), 'pocket-chip--archived': pocket.archived }"
                            :aria-pressed="selectedPocketIds.includes(pocket.id)"
                            :title="pocket.archived ? 'Архивный карман — история сохранена' : `Показать карман «${pocket.name}» в сводке`"
                            @click="togglePocket(pocket.id)">
                            {{ pocket.name }}
                            <q-icon v-if="pocket.archived" name="sym_o_archive" size="12px" />
                        </button>
                        <q-btn flat round dense size="sm" icon="sym_o_tune" aria-label="Управление карманами"
                            class="pockets-settings" @click="pocketsOpen = true">
                            <q-tooltip>Карманы</q-tooltip>
                        </q-btn>
                    </div>

                    <q-btn flat dense no-caps icon="sym_o_label" size="sm" label="Статьи" color="primary"
                        @click="articlesOpen = true" />
                    <div class="toolbar-stats">
                        <span class="stat-line" title="Итог по выбранным карманам и без счёта за период">
                            Итого <strong class="money-blur">{{ formatMoney(summary.totals.net) }}</strong>
                        </span>
                        <span class="stat-line" :class="{ 'stat-line--warning': summary.unreviewedCount > 0 }"
                            title="Число операций, которые ждут решения или имеют неразобранный остаток">
                            К разбору <strong>{{ summary.unreviewedCount }}</strong>
                        </span>
                    </div>
                </div>

                <div class="toolbar-row toolbar-row--controls">
                    <div v-if="viewMode !== 'daily'" class="filters">
                        <button type="button" class="filter-chip" :class="{ 'filter-chip--active': statusFilter === 'all' }"
                            :aria-pressed="statusFilter === 'all'" @click="statusFilter = 'all'">Все</button>
                        <button type="button" class="filter-chip" :class="{ 'filter-chip--active': statusFilter === 'review' }"
                            :aria-pressed="statusFilter === 'review'" @click="statusFilter = 'review'">К разбору</button>
                        <q-toggle v-model="hideTechnical" dense label="Скрыть технические" class="tech-toggle">
                            <q-tooltip max-width="240px">
                                Автопополнения, проценты и операции до 15 ₽ включительно
                            </q-tooltip>
                        </q-toggle>
                        <label class="default-pocket">По умолчанию
                            <select :value="primaryPocketId ?? ''" @change="setDefault">
                                <option value="">Без счёта</option>
                                <option v-for="p in activePockets" :key="p.id" :value="p.id">{{ p.name }}</option>
                            </select>
                        </label>
                    </div>
                    <q-space />
                    <div class="view-actions">
                        <div class="view-switch" role="tablist" aria-label="Режим просмотра">
                            <button type="button" role="tab" class="view-tab"
                                :class="{ 'view-tab--active': viewMode === 'table' }"
                                :aria-selected="viewMode === 'table'" @click="setViewMode('table')">Таблица</button>
                            <button type="button" role="tab" class="view-tab"
                                :class="{ 'view-tab--active': viewMode === 'journal' }"
                                :aria-selected="viewMode === 'journal'" @click="setViewMode('journal')">Список</button>
                            <button type="button" role="tab" class="view-tab"
                                :class="{ 'view-tab--active': viewMode === 'daily' }"
                                :aria-selected="viewMode === 'daily'" @click="setViewMode('daily')">Сводка</button>
                        </div>
                        <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Операция"
                            class="add-btn" @click="manualOpen = true" />
                    </div>
                </div>
            </div>

            <template v-if="!loading">
                <SpendingTable v-if="viewMode === 'table'" :rows="journalTransactions" :summary="summary"
                    :articles="articles" :create-article="createArticle" :pockets="pockets" :primary="primaryPocketId" :ensure-pocket="ensurePocket"
                    :empty-text="journalEmptyText" :filtered="statusFilter === 'review' || hideTechnical"
                    :undoable="!!lastEdit" @undo="undo" @focus="retained = $event" @edit="openEditor" @save="persistDecision" />
                <div v-else class="other-view">
                    <SpendingJournal v-if="viewMode === 'journal'" :transactions="journalTransactions"
                        :pockets="pockets" :primary-pocket-id="primaryPocketId" :empty-text="journalEmptyText"
                        @quick="handleQuick" @state="handleState" @edit="openEditor" />
                    <SpendingSummary v-else :articles="articles" :summary="summary" @edit-transaction="openTransactionById" />
                </div>
            </template>
        </div>

        <SpendingDirectoryDialog v-model="pocketsOpen" :entries="pockets"
            @add="handleAddPocket" @rename="handleRenamePocket" @archive="handleArchivePocket" />

        <SpendingDirectoryDialog v-model="articlesOpen" articles :entries="articles" @add="addArticle"
            @rename="(id,name) => updateArticle(id, { name })"
            @archive="(article,archived) => updateArticle(article.id, { archived })" />
        <SpendingManualEntryDialog v-model="manualOpen" :saving="creatingManual" :default-date="manualDefaultDate"
            @create="handleCreateManual" />

        <SpendingTransactionEditor v-model="editorOpen" :transaction="editingTransaction"
            :articles="articles" :create-article="createArticle"
            :pockets="pockets" :default-pocket-id="primaryPocketId" :initial-action="editorAction"
            :ensure-pocket="ensurePocket" @save="handleSaveDecision" @delete="handleDeleteTransaction" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import InnerLoading from 'src/components/InnerLoading/index.vue'
import SpendingTable from 'src/components/Spending/SpendingTable.vue'
import SpendingJournal from 'src/components/Spending/SpendingJournal.vue'
import SpendingSummary from 'src/components/Spending/SpendingSummary.vue'
import SpendingDirectoryDialog from 'src/components/Spending/SpendingDirectoryDialog.vue'
import SpendingManualEntryDialog from 'src/components/Spending/SpendingManualEntryDialog.vue'
import SpendingTransactionEditor from 'src/components/Spending/SpendingTransactionEditor.vue'
import { mergeInlineDecision } from 'src/domain/spending/table'
import { formatMoney } from 'src/domain/budget/format'
import { todayIso } from 'src/domain/budget/periods'
import {
    calcSpendingSummary,
    isSpendingIsoDate,
    listSpendingJournal,
    isUnreviewedTransaction,
    suggestSpendingAction,
    transactionMagnitude,
} from 'src/domain/spending/calc'
import { createSpendingId } from 'src/domain/spending/defaults'
import type {
    SpendingArticle,
    SpendingDecision,
    SpendingPart,
    SpendingPartAction,
    SpendingPocket,
    SpendingTransactionData,
    SpendingViewMode,
} from 'src/domain/spending/types'
import app from 'src/services/app'
import { useSpendingSettingsRef } from 'src/services/database/wrappers/spending'
import type { SpendingTransactionDBData } from 'src/models/database'

const $q = useQuasar()
const loading = ref(true)
const settingsRef = useSpendingSettingsRef()
const transactions = ref<SpendingTransactionDBData[]>([])

const today = todayIso()
const shiftDays = (base: string, days: number): string => {
    const [year, month, day] = base.split('-').map(Number)
    const date = new Date(year!, month! - 1, day! + days)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const fromDate = ref(shiftDays(today, -30))
const toDate = ref(today)
const rangeTouched = ref(false)
const statusFilter = ref<'all' | 'review'>('all')
const hideTechnical = ref(false)

const pocketsOpen = ref(false)
const manualOpen = ref(false)
const creatingManual = ref(false)
const editorOpen = ref(false)
const editingTransaction = ref<SpendingTransactionData | null>(null)
const editorAction = ref<SpendingPartAction | 'split' | null>(null)

const pockets = computed<SpendingPocket[]>(() => settingsRef.value.pockets ?? [])
const selectedPocketIds = computed<string[]>(() => settingsRef.value.selectedPocketIds ?? [])
const pageStyle = (offset: number) => ({ height: 'calc(100dvh - ' + offset + 'px)', minHeight: '0' })
const prefsKey = 'dw-spending-' + (app.user?.db_name ?? 'local')
const viewKey = () => prefsKey + ($q.screen.lt.md ? '-small' : '-large')
const initialView = () => {
    const saved = localStorage.getItem(viewKey())
    if (saved === 'table' || saved === 'journal' || saved === 'daily') return saved
    return $q.screen.lt.md ? 'journal' : 'table'
}
const viewMode = ref<SpendingViewMode | 'table'>(initialView())
watch(() => $q.screen.lt.md, () => { viewMode.value = initialView() })
const defaultPocket = ref(localStorage.getItem(prefsKey + '-pocket'))
const activePockets = computed(() => pockets.value.filter(p => !p.archived))
const primaryPocketId = computed(() => {
    if (defaultPocket.value === '') return undefined
    return (activePockets.value.find(p => p.id === defaultPocket.value) ?? activePockets.value[0])?.id
})
const setDefault = (e: Event) => {
    defaultPocket.value = (e.target as HTMLSelectElement).value
    localStorage.setItem(prefsKey + '-pocket', defaultPocket.value)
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
watch([fromDate, toDate, statusFilter, hideTechnical, viewMode], () => { retained.value = '' })

const summary = computed(() => calcSpendingSummary(transactions.value, pockets.value, {
    from: fromDate.value || undefined,
    to: toDate.value || undefined,
    pocketIds: selectedPocketIds.value,
}))

const journalTransactions = computed(() => listSpendingJournal(transactions.value, {
    from: fromDate.value || undefined,
    to: toDate.value || undefined,
    hideTechnical: hideTechnical.value,
}).filter(tx => statusFilter.value !== 'review' || isUnreviewedTransaction(tx) ||
    (viewMode.value === 'table' && tx.id === retained.value)))

const journalEmptyText = computed(() => {
    if (statusFilter.value === 'review') {
        return hideTechnical.value
            ? 'Среди видимых операций нет неразобранных'
            : 'За выбранный период нет операций к разбору'
    }
    if (hideTechnical.value && transactions.value.some(tx =>
        isSpendingIsoDate(tx.date)
        && (!fromDate.value || tx.date >= fromDate.value)
        && (!toDate.value || tx.date <= toDate.value))) {
        return 'Все операции за период скрыты как технические'
    }
    return 'За выбранный период операций нет'
})

const manualDefaultDate = computed(() => isSpendingIsoDate(toDate.value) ? toDate.value : todayIso())

const setFromDate = (value: string | number | null) => {
    rangeTouched.value = true
    fromDate.value = String(value ?? '')
}

const setToDate = (value: string | number | null) => {
    rangeTouched.value = true
    toDate.value = String(value ?? '')
}

const setViewMode = (mode: SpendingViewMode | 'table') => {
    viewMode.value = mode
    localStorage.setItem(viewKey(), mode)
}

const togglePocket = (id: string) => {
    const current = [...selectedPocketIds.value]
    const index = current.indexOf(id)
    if (index >= 0) current.splice(index, 1)
    else current.push(id)
    settingsRef.value.selectedPocketIds = current
}

const ensurePocket = (name: string): string => {
    const trimmed = name.trim()
    const existing = pockets.value.find(pocket =>
        pocket.name.trim().toLowerCase() === trimmed.toLowerCase())
    if (existing) return existing.id
    const pocket: SpendingPocket = {
        id: createSpendingId('pocket'),
        name: trimmed,
        createdAt: new Date().toISOString(),
    }
    settingsRef.value.pockets = [...pockets.value, pocket]
    settingsRef.value.selectedPocketIds = [...selectedPocketIds.value, pocket.id]
    return pocket.id
}

const handleAddPocket = (name: string) => {
    ensurePocket(name)
}

const handleRenamePocket = (id: string, name: string) => {
    settingsRef.value.pockets = pockets.value.map(pocket =>
        pocket.id === id ? { ...pocket, name } : pocket)
}

const handleArchivePocket = (pocket: { id: string }, archived: boolean) => {
    settingsRef.value.pockets = pockets.value.map(item => {
        if (item.id !== pocket.id) return item
        const copy = { ...item }
        if (archived) copy.archived = true
        else delete copy.archived
        return copy
    })
    if (archived) {
        settingsRef.value.selectedPocketIds = selectedPocketIds.value.filter(id => id !== pocket.id)
    }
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
        fromDate.value = dates.length && dates[0]! < baseFrom ? dates[0]! : baseFrom
        toDate.value = dates.length && dates[dates.length - 1]! > baseTo ? dates[dates.length - 1]! : baseTo
    }
}

const lastEdit = ref<SpendingTransactionDBData>()
// Соседние ячейки могут измениться до ответа PouchDB. Всегда пишем с последней ревизией.
let pending = Promise.resolve()
const persistDecision = (transaction: SpendingTransactionData, decision: SpendingDecision,
    comment = transaction.comment, remember = true) => {
    const db = app.userDb!
    const save = pending.then(async () => {
        const doc = transactions.value.find(item => item.id === transaction.id)
        if (!doc) return false
        const updated = { ...doc, decision, updated_at: new Date().toISOString() }
        if (remember && transaction !== doc) {
            updated.decision = mergeInlineDecision(transaction.decision, decision, doc.decision)
        }
        if (!remember || comment !== transaction.comment) {
            if (comment !== undefined) updated.comment = comment
            else delete updated.comment
        }
        try {
            const result = await db.saveSpendingTransaction(updated)
            const index = transactions.value.findIndex(item => item.id === transaction.id)
            if (index < 0) return false
            transactions.value[index] = { ...updated, _rev: result.rev }
            lastEdit.value = remember ? doc : undefined
            return true
        } catch (error) {
            console.error('Не удалось сохранить решение по операции:', error)
            $q.notify({ type: 'negative', message: 'Не удалось сохранить решение' })
            return false
        }
    })
    pending = save.then(() => undefined)
    return save
}
const undo = async () => {
    await pending
    const previous = lastEdit.value
    if (previous) await persistDecision(previous, previous.decision, previous.comment, false)
}

const handleQuick = async (transaction: SpendingTransactionData) => {
    const action = suggestSpendingAction(transaction.amount)
    const pocketId = primaryPocketId.value
    const part: SpendingPart = {
        id: createSpendingId('part'),
        action,
        amount: transactionMagnitude(transaction),
        accrualDate: transaction.date,
        ...(pocketId ? { pocketId } : {}),
    }
    await persistDecision(transaction, { state: 'resolved', parts: [part] })
}

const handleState = async (
    transaction: SpendingTransactionData,
    state: 'review' | 'transfer' | 'ignore',
) => {
    await persistDecision(transaction, { state })
}

const openEditor = async (transaction: SpendingTransactionData, action?: SpendingPartAction | 'split') => {
    await pending
    editingTransaction.value = transactions.value.find(tx => tx.id === transaction.id) ?? transaction
    editorAction.value = action ?? null
    editorOpen.value = true
}

const openTransactionById = (transactionId: string) => {
    const transaction = transactions.value.find(item => item.id === transactionId)
    if (transaction) openEditor(transaction)
}

const handleSaveDecision = async (decision: SpendingDecision, comment: string) => {
    if (!editingTransaction.value) return
    const transaction = editingTransaction.value
    const saved = await persistDecision(transaction, decision, comment)
    if (saved && editingTransaction.value === transaction) editorOpen.value = false
}

const handleDeleteTransaction = async (transactionId: string) => {
    const index = transactions.value.findIndex(item => item.id === transactionId)
    if (index < 0) return
    const doc = transactions.value[index]!
    try {
        await app.userDb!.removeSpendingTransaction(doc._id)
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

const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushSettings()
}

onMounted(async () => {
    window.addEventListener('pagehide', flushSettings)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    try {
        await settingsRef.initFromDB()
    } catch (error) {
        console.error('Не удалось загрузить настройки «Трат»:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить настройки «Трат»' })
    }
    try {
        await loadTransactions()
    } catch (error) {
        console.error('Не удалось загрузить операции:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить операции' })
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
    gap: 8px;
    width: 100%;
    height: 100%;
    min-height: 0;
}
.other-view { overflow: auto; min-height: 0; }
.default-pocket {
    display: flex; align-items: center; gap: 6px; font-size: 12px; color: #687b77;
    select { border: 1px solid #dce5e2; border-radius: 6px; background: white; color: #28544b;
        font: inherit; height: 26px; padding: 0 4px; max-width: 135px; }

}

.spending-toolbar {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px 10px;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
}

.toolbar-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
}

.toolbar-row--controls {
    min-height: 32px;
}

.date-range {
    display: flex;
    align-items: center;
    gap: 4px;
}

.date-input {
    width: 132px;
}

.date-input :deep(.q-field__control) {
    height: 32px;
    min-height: 32px;
}

.date-input :deep(.q-field__marginal) {
    height: 32px;
    min-height: 32px;
}

.date-input :deep(input) {
    font-size: 12px;
    padding: 0 4px;
}

.range-dash {
    color: #94a3b8;
    font-size: 12px;
}

.pocket-filter {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
}

.pocket-chip,
.filter-chip,
.view-tab {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-height: 26px;
    padding: 2px 9px;
    border: 1px solid #dbe4e6;
    border-radius: 999px;
    background: #fff;
    color: #4b5563;
    font: inherit;
    font-size: 12px;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
}

.pocket-chip:hover,
.filter-chip:hover,
.view-tab:hover {
    border-color: #b7d2ca;
    color: #065f46;
}

.pocket-chip--active {
    border-color: #9cc7bb;
    background: #e9f5f1;
    color: #065f46;
    font-weight: 500;
}

.pocket-chip--archived {
    border-style: dashed;
    color: #94a3b8;
}

.pocket-chip--archived.pocket-chip--active {
    color: #64748b;
    background: #f1f5f9;
    border-color: #cbd5e1;
}

.pockets-settings {
    color: #64748b;
}

.toolbar-stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin-left: auto;
    color: #64748b;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
}

.stat-line strong {
    color: #111827;
    font-weight: 600;
}

.stat-line--warning strong {
    color: #b45309;
}

.filters {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
}

.filter-chip--active {
    border-color: #065f46;
    background: #065f46;
    color: #fff;
}

.filter-chip--active:hover {
    color: #fff;
}

.tech-toggle {
    font-size: 12px;
    color: #4b5563;
}

.view-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
}

.view-switch {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: #f1f5f5;
}

.view-tab {
    border: 0;
    border-radius: 6px;
    background: transparent;
    min-height: 26px;
    padding: 2px 10px;
}

.view-tab--active {
    background: #fff;
    color: #065f46;
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.add-btn {
    min-height: 30px;
    font-size: 12px;
}

@media (max-width: 599px) {
    .spending-page {
        padding: 4px 8px 14px;
    }

    .default-pocket { display: none; }
    .spending-toolbar {
        padding: 6px 8px;
    }

    .toolbar-row {
        align-items: flex-start;
    }

    .date-input {
        width: 124px;
    }

    .toolbar-stats {
        width: 100%;
        justify-content: space-between;
        margin-left: 0;
        order: 5;
    }

    .pocket-filter {
        width: 100%;
        flex-wrap: nowrap;
        overflow-x: auto;
        padding-bottom: 1px;
    }

    .view-actions {
        width: 100%;
        justify-content: space-between;
    }

    .add-btn {
        min-height: 32px;
    }
}
</style>
