<template>
    <q-page class="spending-page" :style-fn="pageStyle">
        <InnerLoading :showing="loading" />
        <div class="spending-inner">
            <div class="spending-toolbar" @click="retained = ''">
                <div class="segmented" role="group" aria-label="Режим просмотра">
                    <button :aria-pressed="viewMode === 'table'" @click="setViewMode('table')">Таблица</button>
                    <button :aria-pressed="viewMode === 'daily'" @click="setViewMode('daily')">Сводка</button>
                </div>
                <div class="date-range">
                    <q-input :model-value="fromDate" type="date" dense outlined label="С" class="date-input"
                        hide-bottom-space @update:model-value="setFromDate" />
                    <span class="range-dash">—</span>
                    <q-input :model-value="toDate" type="date" dense outlined label="По" class="date-input"
                        hide-bottom-space @update:model-value="setToDate" />
                </div>

                <button class="pocket-picker" aria-haspopup="true" :title="'Карманы в итогах · ' + pocketCaption">
                    <q-icon name="sym_o_account_balance_wallet" size="16px" />
                    <span class="ellipsis">{{ pocketCaption }}</span>
                    <q-icon name="sym_o_expand_more" size="16px" />
                    <q-menu :offset="[0,6]" @hide="pocketQuery = ''">
                        <div class="pocket-menu">
                            <div class="menu-heading">Карманы в итогах</div>
                            <q-input v-if="pockets.length > 6" v-model="pocketQuery" dense outlined clearable
                                placeholder="Найти карман" class="q-mb-sm" />
                            <div class="row justify-between">
                                <q-btn flat dense no-caps color="primary" label="Все активные"
                                    @click="setPocketSelection(true)" />
                                <q-btn flat dense no-caps label="Снять выбор" @click="setPocketSelection(false)" />
                            </div>
                            <div class="pocket-list">
                                <q-checkbox v-for="pocket in matchingPockets" :key="pocket.id" dense
                                    :model-value="selectedPocketIds.includes(pocket.id)" @update:model-value="togglePocket(pocket.id)"
                                    :label="pocket.name + (pocket.archived ? ' · архив' : '')" />
                                <div v-if="!matchingPockets.length" class="hint">Нет карманов</div>
                            </div>
                            <div class="hint">Суммы без счёта входят в итог всегда. Выбор не скрывает строки таблицы.</div>
                        </div>
                    </q-menu>
                </button>
                <span class="total">Итого <strong class="money-blur">{{ formatMoney(summary.totals.net) }}</strong></span>
                <q-btn unelevated no-caps color="primary" icon="sym_o_add" :label="$q.screen.width > 1150 ? 'Операция' : undefined"
                    class="add-btn" title="Добавить операцию" aria-label="Добавить операцию" @click="manualOpen = true" />
                <q-btn flat round dense icon="sym_o_settings" class="spending-settings" aria-label="Настройки трат" title="Настройки трат">
                    <q-menu anchor="bottom right" self="top right" :offset="[0,6]">
                        <div class="settings-menu">
                            <div class="menu-heading">Справочники</div>
                            <button v-close-popup @click="pocketsOpen = true"><q-icon name="sym_o_account_balance_wallet" /><span>Карманы</span></button>
                            <button v-close-popup @click="articlesOpen = true"><q-icon name="sym_o_label" /><span>Статьи расходов</span></button>
                            <q-separator class="q-my-sm" />
                            <label class="menu-heading">Карман для новых расходов
                                <select :value="primaryPocketId ?? ''" @change="setDefault">
                                    <option value="">Без счёта</option>
                                    <option v-for="p in activePockets" :key="p.id" :value="p.id">{{ p.name }}</option>
                                </select>
                            </label>
                            <div class="hint">Подставляется при выборе «Расход» или «Компенсация». В строке можно выбрать другой.</div>
                        </div>
                    </q-menu>
                </q-btn>
            </div>

            <template v-if="!loading">
                <SpendingTable v-if="viewMode === 'table'" :rows="journalTransactions" :summary="summary"
                    :articles="articles" :create-article="createArticle" :pockets="pockets" :primary="primaryPocketId" :ensure-pocket="ensurePocket"
                    :empty-text="journalEmptyText" :filtered="statusFilter === 'review' || hideTechnical"
                    :undoable="!!lastEdit" @undo="undo" @focus="retained = $event" @edit="openEditor" @save="persistDecision">
                    <div class="segmented status" role="group" aria-label="Статус разбора">
                        <button :aria-pressed="statusFilter === 'all'" @click="statusFilter = 'all'">Все</button>
                        <button :aria-pressed="statusFilter === 'review'" @click="statusFilter = 'review'">
                            К разбору <span class="badge">{{ summary.unreviewedCount }}</span>
                        </button>
                    </div>
                    <q-checkbox v-model="hideTechnical" dense size="xs" label="Скрыть шум" class="noise">
                        <q-tooltip>Автопополнения, проценты и операции до 15 ₽ включительно. Итоги не меняются.</q-tooltip>
                    </q-checkbox>
                </SpendingTable>
                <div v-else class="other-view">
                    <SpendingSummary :articles="articles" :summary="summary" @edit-transaction="openTransactionById" />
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
} from 'src/domain/spending/calc'
import { createSpendingId } from 'src/domain/spending/defaults'
import type {
    SpendingArticle,
    SpendingDecision,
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
const viewKey = prefsKey + '-view'
const viewMode = ref<SpendingViewMode>(localStorage.getItem(viewKey) === 'daily' ? 'daily' : 'table')
const pocketQuery = ref('')
const matchingPockets = computed(() => {
    const query = pocketQuery.value?.trim().toLowerCase() ?? ''
    return pockets.value.filter(p => p.name.toLowerCase().includes(query))
})
const pocketCaption = computed(() => {
    const ids = selectedPocketIds.value
    if (!ids.length) return 'Только без счёта'
    if (ids.length === 1) return pockets.value.find(p => p.id === ids[0])?.name ?? 'Один карман'
    return ids.length === pockets.value.length ? 'Все карманы' : 'Карманы · ' + ids.length
})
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
        return 'Все операции за период скрыты фильтром «Скрыть шум»'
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

const setViewMode = (mode: SpendingViewMode) => {
    viewMode.value = mode
    localStorage.setItem(viewKey, mode)
}

const setPocketSelection = (all: boolean) => {
    settingsRef.value.selectedPocketIds = all ? activePockets.value.map(p => p.id) : []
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
.noise { font-size: 12px; margin: 0 4px; white-space: nowrap; }
.date-range { display: flex; align-items: center; gap: 5px; color: #91a09d; }
.date-input { width: 132px; }
.date-input :deep(.q-field__control), .date-input :deep(.q-field__marginal) { height: 32px; min-height: 32px; }
.date-input :deep(input) { font-size: 12px; padding: 0 4px; }
.pocket-picker {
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
.settings-menu, .pocket-menu { width: 290px; padding: 12px; font-size: 13px; color: #29463f; }
.menu-heading { display: block; font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.settings-menu button {
    display: flex; align-items: center; gap: 9px; padding: 8px; background: transparent; border: 0;
    border-radius: 5px; color: inherit; font: inherit; width: 100%; cursor: pointer;
    &:hover { background: #f0f5f3; }
    .q-icon { font-size: 17px; }
}
.settings-menu select { display: block; width: 100%; background: white; padding: 7px; color: inherit; border: 1px solid #cfd9d6; border-radius: 5px; margin-top: 6px; font-weight: 400; }
.pocket-list { display: flex; flex-direction: column; max-height: 35vh; overflow: auto; margin: 6px 0; }
.pocket-list .q-checkbox { padding: 7px 2px; overflow-wrap: anywhere; flex: none; }
.pocket-list .q-checkbox:hover { background: #f0f5f3; }
.pocket-menu :deep(.q-btn) { font-size: 12px; }
.hint { color: #60736e; font-size: 12px; line-height: 1.5; }
@media (max-width: 1280px) {
    .spending-toolbar { gap: 7px; padding-inline: 7px; }
    .date-input { width: 130px; }
    .segmented button { padding-inline: 8px; }
}
@media (max-width: 1150px) {
    .add-btn { width: 32px; height: 32px; padding: 0; }
    .add-btn :deep(.q-icon) { margin: 0; }
    .total { font-size: 0; gap: 0; }
    .total strong { font-size: 13px; }
    .pocket-picker { padding-inline: 5px; gap: 3px; }
}
</style>
