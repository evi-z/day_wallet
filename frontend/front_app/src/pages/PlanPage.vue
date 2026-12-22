<template>
    <q-page class="budget-page">
        <InnerLoading :showing="loading" />

        <div v-if="focusedId || savingId" class="row items-center q-gutter-sm">
            <q-btn flat dense no-caps color="primary" icon="sym_o_arrow_back"
                :label="back.label" :to="back.to" />
            <strong>{{ savingId ? 'Сбережения' : 'Распределения' }}</strong>
            <span v-if="savingId" class="text-caption">Расчёт на {{ displayDate(balanceDate) }} · размещения на сегодня</span>
            <q-space />
            <q-btn flat dense no-caps label="Весь бюджет" :to="{ name: PAGES.Plan }" />
        </div>
        <q-tabs v-else v-model="tab" dense no-caps align="left" class="budget-tabs"
            active-color="primary" indicator-color="primary" :mobile-arrows="false">
            <q-tab name="allocations" label="Распределения" />
            <q-tab name="savings" label="Сбережения" />
            <q-tab name="summary" label="Сводка" />
            <q-tab name="structure" label="Параметры" />
        </q-tabs>

        <q-tab-panels :model-value="savingId ? 'savings' : focusedId ? 'allocations' : tab" class="budget-panels">
            <q-tab-panel name="allocations" class="budget-panel allocation-panel">
                <div v-if="focusedId && !loading && !shown.length" class="q-pa-md text-negative">Связанный период недоступен.</div>
                <div v-if="!focusedId" class="tab-toolbar">
                    <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Период"
                        :disable="!catalogReady" @click="createOpen = true" />
                </div>

                <div v-if="!focusedId && !loading && !periods.length" class="budget-empty">
                    <q-icon name="sym_o_trending_up" size="40px" />
                    <div class="budget-empty__title">Пока нет ни одного периода</div>
                    <div class="budget-empty__text">
                        Создайте период, укажите приход и распределите его по статьям.
                        Сберегательные счета настраиваются на вкладке «Сбережения».
                    </div>
                    <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Создать период"
                        :disable="!catalogReady" @click="createOpen = true" />
                </div>

                <div v-if="periods.length" ref="listRef" class="budget-list">
                    <BudgetPeriodCard v-for="doc in shown" :key="doc._id" :focused="!!focusedId"
                        :pulse-links="links.filter(p => p.datesId === doc._id || p.allocation?.periodId === doc._id)"
                        :focus-pulse="focusPulse" :doc-id="doc._id"
                        :periods="periods" :cycle="cycle" :accounts="accounts" :ensure-account="ensureAccount"
                        :catalog="catalog" :save-to-catalog="saveCategoryToCatalog"
                        :save-all-to-catalog="handleSaveToCatalog"
                        :show-category-percents="showCategoryPercents"
                        :show-subcategory-percents="showSubcategoryPercents"
                        :period-chips="periodChips" :chip-colors="chipColors"
                        :chip-order="periodChipOrder"
                        :is-current="doc._id === currentPeriodId"
                        :is-default-expanded="doc._id === defaultExpandedPeriodId"
                        @dates-saved="Object.assign(doc, $event)" @delete="handleDelete" @changed="scheduleReload" />
                </div>
            </q-tab-panel>

            <q-tab-panel name="savings" class="budget-panel">
                <div v-if="savingId && !loading && !accounts.some(a => a.id === savingId)" class="q-pa-md text-negative">Сберегательный счёт недоступен.</div>
                <BudgetSavings v-else-if="!loading" :initial-account="savingId" :accounts="accounts" :periods="periods"
                    :current-date="balanceDate" :ensure-account="ensureAccount"
                    @remove-account="removeAccount" v-model:show-initial="showInitial"
                    v-model:book="savingsBook" v-model:show-difference="showDifference" />
            </q-tab-panel>

            <q-tab-panel name="summary" class="budget-panel">
                <BudgetSummary :periods="periods" :accounts="accounts" :catalog="catalog"
                    :columns="summaryColumns" :current-period-id="currentPeriodId"
                    @configure="openSummarySettings" @toggle-column="toggleSummaryColumn" />
            </q-tab-panel>

            <q-tab-panel name="structure" class="budget-panel">
                <BudgetStructurePanel :cycle="cycle" @update:cycle="setCycle"
                    :periods="periods" :accounts="accounts"
                    :ensure-account="ensureAccount"
                    :catalog="catalog" :catalog-ready="catalogReady"
                    :show-category-percents="showCategoryPercents"
                    :show-subcategory-percents="showSubcategoryPercents"
                    :period-chips="periodChips" :chip-colors="chipColors"
                    :period-chip-order="periodChipOrder"
                    :row-labels="rowLabels"
                    :tab="structureTab" :summary-columns="summaryColumns"
                    :summary-views="summaryViews" :summary-view-overrides="summaryViewOverrides"
                    :selected-view-id="selectedViewId"
                    @update:tab="structureTab = $event"
                    @update:show-category-percents="setShowCategoryPercents"
                    @update:show-subcategory-percents="setShowSubcategoryPercents"
                    @update:period-chips="setPeriodChips"
                    @update:chip-colors="setChipColors"
                    @update:period-chip-order="setPeriodChipOrder"
                    @update:row-labels="setRowLabels"
                    @update:summary-columns="setSummaryColumns"
                    @update:summary-views="setSummaryViews"
                    @update:summary-view-overrides="setSummaryViewOverrides"
                    @update:selected-view-id="setSelectedViewId"
                    @migrate-account="handleMigrateAccount" />
            </q-tab-panel>
        </q-tab-panels>

        <BudgetPeriodDialog v-model="createOpen" :suggested-label="suggestedLabel"
            :periods="periods" :cycle="cycle" :suggested-date="suggestedDate" :default-count="defaultCategoryCount"
            :submitting="creating" @create="handleCreate" />
    </q-page>
</template>

<script setup lang="ts">
import { confirmPulseImpact } from 'src/services/pulseImpact'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import InnerLoading from 'src/components/InnerLoading/index.vue';
import { providePeriodLayout } from 'src/components/Budget/periodLayout'
import BudgetPeriodCard from 'src/components/Budget/BudgetPeriodCard.vue';
import BudgetPeriodDialog from 'src/components/Budget/BudgetPeriodDialog.vue';
import { isSavingsAccountUsed, listLeaves } from 'src/domain/budget/calc';
import { readSavingsBook } from 'src/domain/budget/placements';
import BudgetSavings from 'src/components/Budget/BudgetSavings.vue';
import BudgetSummary from 'src/components/Budget/BudgetSummary.vue';
import BudgetStructurePanel from 'src/components/Budget/BudgetStructurePanel.vue';
import { budgetStateKey, usePersistentString } from 'src/components/Budget/useBudgetPageState';
import app from 'src/services/app';
import { useBudgetSettingsRef, useBudgetTemplateRef } from 'src/services/database/wrappers/budget';
import { createBudgetId, createPeriodData } from 'src/domain/budget/defaults';
import { formatMoney } from 'src/domain/budget/format';
import { normalizePeriodChipOrder } from 'src/domain/budget/chips';
import {
    createDefaultSummaryColumns,
    createSummaryRuleColumns,
    parseSummaryViewSelection,
    SUMMARY_VIEW_WORKING,
    summaryManualViewId,
    summaryRuleViewId,
} from 'src/domain/budget/summary';
import {
    applySavingsArticleMigration,
    buildSavingsArticleMigration,
} from 'src/domain/budget/savingsMigration';
import {
    assignPeriodDates,
    cycleDay,
    findCurrentPeriodId,
    findDefaultExpandedPeriodId,
    hasPeriodDate,
    isIsoDate,
    sortBudgetPeriods,
    suggestNextPeriodDate,
    suggestPeriodLabel,
    todayIso,
} from 'src/domain/budget/periods';
import {
    findSameNameCategory,
    findSameNameChild,
    promotePeriodCategory,
    promotePeriodSubcategory,
    resolveCategoryDefinition,
    resolveSubcategoryDefinition,
} from 'src/domain/budget/catalog';
import type {
    BudgetCategory,
    BudgetPeriodChip,
    BudgetPeriodChipColors,
    BudgetSavingsAccount,
    BudgetSubcategory,
    BudgetSummaryColumn,
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
    RowLabel,
} from 'src/domain/budget/types';
import { PAGES } from 'src/router/models'
import type { ExpenseAccountsDBData, PeriodDocumentDBData, BudgetPeriodDBData } from 'src/models/database';

import { displayDate } from 'src/components/DateInput/date'
import { useRoute } from 'vue-router'
const route = useRoute()
const $q = useQuasar()

const loading = ref(true)
const periods = ref<BudgetPeriodDBData[]>([])
const focusedId = typeof route.query.period === 'string' ? route.query.period : ''
const savingId = typeof route.query.saving === 'string' ? route.query.saving : ''
const focusPulse = typeof route.query.pulse === 'string' ? route.query.pulse : ''
const back = route.query.origin === 'expenses'
    ? { label: 'Траты', to: { name: PAGES.Expenses } }
    : route.query.origin === 'accounts'
        ? { label: 'Счета', to: { name: PAGES.Accounts, query: { asOf: route.query.asOf } } }
        : { label: 'Вернуться в Пульс', to: { name: PAGES.Pulse, query: {
            pulse: route.query.pulse, origin: route.query.via, asOf: route.query.asOf, period: route.query.returnPeriod,
        } } }
const shown = computed(() => periods.value.filter(d => !focusedId || d._id === focusedId))
const links = ref<(PeriodDocumentDBData & { accountName: string })[]>([])
const listRef = ref<HTMLElement>()
const createOpen = ref(false)
const creating = ref(false)
const { state: tab } = usePersistentString<'allocations' | 'savings' | 'summary' | 'structure'>({
    key: () => budgetStateKey('tab'),
    defaultValue: () => 'allocations',
    values: ['allocations', 'savings', 'summary', 'structure'],
})
const { state: structureTab } = usePersistentString<'general' | 'allocations' | 'summary'>({
    key: () => budgetStateKey('structure', 'tab'),
    defaultValue: () => 'general',
    values: ['general', 'allocations', 'summary'],
})
const settingsRef = useBudgetSettingsRef()
const openLabelSettings = () => {
    tab.value = 'structure'
    structureTab.value = 'allocations'
    void nextTick(() => document.getElementById('row-labels-settings')?.scrollIntoView({ block: 'center' }))
}
providePeriodLayout(settingsRef, { openLabelSettings })
const templateRef = useBudgetTemplateRef()
const catalogReady = ref(false)
const currentDate = ref(todayIso())
const balanceDate = computed(() => savingId && typeof route.query.asOf === 'string' && isIsoDate(route.query.asOf)
    ? route.query.asOf : currentDate.value)

const savingsBook = computed({
    get: () => readSavingsBook(settingsRef.value),
    set: value => {
        settingsRef.value.savingsBook = value
        delete settingsRef.value.savingsPlacements
    },
})
const showInitial = computed({
    get: () => settingsRef.value.showSavingsInitialBalance !== false,
    set: value => { settingsRef.value.showSavingsInitialBalance = value },
})
const showDifference = computed({
    get: () => settingsRef.value.showSavingsDifference === true,
    set: value => { settingsRef.value.showSavingsDifference = value },
})
const accounts = computed(() => settingsRef.value.savingsAccounts ?? [])
const catalog = computed(() => templateRef.value.categories ?? [])
const showCategoryPercents = computed(() => settingsRef.value.showCategoryPercents !== false)
const showSubcategoryPercents = computed(() => settingsRef.value.showSubcategoryPercents === true)
const periodChips = computed(() => settingsRef.value.periodChips ?? [])
const chipColors = computed(() => settingsRef.value.periodChipColors ?? {})
const periodChipOrder = computed(() => normalizePeriodChipOrder(
    settingsRef.value.periodChipOrder,
    periodChips.value,
))
const rowLabels = computed(() => settingsRef.value.rowLabels ?? [])
const summaryViews = computed(() => settingsRef.value.summaryViews ?? [])
const summaryViewOverrides = computed(() => settingsRef.value.summaryViewOverrides ?? {})
const selectedViewId = computed(() => {
    const raw = settingsRef.value.summaryViewId ?? SUMMARY_VIEW_WORKING
    const parsed = parseSummaryViewSelection(raw)
    if (parsed.kind === 'rule') return summaryRuleViewId(parsed.ruleId)
    if (parsed.kind === 'view' && summaryViews.value.some(view => view.id === parsed.viewId)) {
        return summaryManualViewId(parsed.viewId)
    }
    return SUMMARY_VIEW_WORKING
})
const summaryColumns = computed(() => {
    const selection = parseSummaryViewSelection(selectedViewId.value)
    if (selection.kind === 'rule') {
        return createSummaryRuleColumns(
            selection.ruleId,
            accounts.value,
            catalog.value,
            summaryViewOverrides.value[selection.ruleId],
        )
    }
    if (selection.kind === 'view') {
        const view = summaryViews.value.find(item => item.id === selection.viewId)
        if (view) return view.columns
    }
    return settingsRef.value.summaryColumns ?? createDefaultSummaryColumns(accounts.value)
})

const setShowCategoryPercents = (value: boolean) => {
    settingsRef.value.showCategoryPercents = value
}

const setShowSubcategoryPercents = (value: boolean) => {
    settingsRef.value.showSubcategoryPercents = value
}

const setPeriodChips = (value: BudgetPeriodChip[]) => {
    settingsRef.value.periodChips = value
}

const setChipColors = (value: BudgetPeriodChipColors) => {
    settingsRef.value.periodChipColors = value
}

const setPeriodChipOrder = (value: string[]) => {
    settingsRef.value.periodChipOrder = value
}

const setRowLabels = (value: RowLabel[]) => {
    settingsRef.value.rowLabels = value
}
const setSummaryColumns = (value: BudgetSummaryColumn[]) => {
    settingsRef.value.summaryColumns = value
}

const setSelectedViewId = (value: string) => {
    settingsRef.value.summaryViewId = value
}

const setSummaryViews = (value: BudgetSummaryView[]) => {
    settingsRef.value.summaryViews = value
}

const setSummaryViewOverrides = (
    value: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
) => {
    settingsRef.value.summaryViewOverrides = value
}

const toggleSummaryColumn = (id: string) => {
    const selection = parseSummaryViewSelection(selectedViewId.value)
    if (selection.kind === 'rule') {
        const overrides = { ...summaryViewOverrides.value }
        const override = { ...overrides[selection.ruleId] }
        const hidden = new Set(override.hidden)
        if (!hidden.delete(id)) hidden.add(id)
        if (hidden.size) override.hidden = [...hidden]
        else delete override.hidden
        if (Object.keys(override).length) overrides[selection.ruleId] = override
        else delete overrides[selection.ruleId]
        setSummaryViewOverrides(overrides)
        return
    }
    const columns = summaryColumns.value.map(c => c.id === id ? { ...c, hidden: !c.hidden } : c)
    if (selection.kind === 'view') {
        setSummaryViews(summaryViews.value.map(view => view.id === selection.viewId
            ? { ...view, columns, updatedAt: new Date().toISOString() } : view))
    } else setSummaryColumns(columns)
}

const openSummarySettings = () => {
    tab.value = 'structure'
    structureTab.value = 'summary'
}
const defaultCategoryCount = computed(() => catalog.value
    .filter(definition => definition.archived !== true && definition.inDefault !== false).length)
const setCycle = (day: number) => { settingsRef.value.cycleStartDay = day }
const cycle = computed(() => cycleDay(settingsRef.value.cycleStartDay))
const suggestedDate = computed(() => suggestNextPeriodDate(periods.value, cycle.value, currentDate.value))
const suggestedLabel = computed(() => suggestPeriodLabel(suggestedDate.value))
const currentPeriodId = computed(() => findCurrentPeriodId(periods.value, currentDate.value))
const defaultExpandedPeriodId = computed(() => findDefaultExpandedPeriodId(periods.value, currentDate.value))

let reloadTimer: ReturnType<typeof setTimeout> | undefined
let dateTimer: ReturnType<typeof setInterval> | undefined

let periodsLoaded = false
const loadPeriods = async () => {
    const fetched = await app.userDb!.fetchBudgetPeriods()
    const { periods: normalized, changed } = assignPeriodDates(fetched)
    if (changed.length) {
        try {
            await Promise.all(changed.map(async doc => {
                const saved = await app.userDb!.saveBudgetPeriod(doc)
                doc._rev = saved.rev
            }))
        } catch (error) {
            console.error('Не удалось сохранить даты периодов:', error)
            periods.value = sortBudgetPeriods(await app.userDb!.fetchBudgetPeriods())
            periodsLoaded = true
            return
        }
    }
    periods.value = sortBudgetPeriods(normalized)
    periodsLoaded = true
}

let didAutoScroll = false
const scrollToDefaultPeriod = async () => {
    if (didAutoScroll || tab.value !== 'allocations') return
    didAutoScroll = true
    await nextTick()
    const card = listRef.value?.querySelector<HTMLElement>('.period-card--default')
    card?.scrollIntoView({ block: 'start' })
}

const scheduleReload = () => {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
        reloadTimer = undefined
        void loadPeriods()
    }, 600)
}

// При быстром переходе карточки периода могут закрыться до завершения автосохранения.
watch(tab, (_, previous) => {
    if (previous === 'allocations') scheduleReload()
})

const flushDrafts = () => {
    void templateRef.flush().catch(() => { /* ошибка уже залогирована в слое БД */ })
    void settingsRef.flush().catch(() => { /* ошибка уже залогирована в слое БД */ })
}

const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
        flushDrafts()
        return
    }
    currentDate.value = todayIso()
}

onMounted(async () => {
    if (route.query.tab === 'savings') tab.value = 'savings'
    window.addEventListener('pagehide', flushDrafts)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    dateTimer = setInterval(() => { currentDate.value = todayIso() }, 60_000)

    try {
        await settingsRef.initFromDB()
        if (!settingsRef.value.savingsAccounts) settingsRef.value.savingsAccounts = []
    } catch (error) {
        console.error('Не удалось загрузить настройки бюджетирования:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить настройки бюджета' })
    }

    try {
        await templateRef.initFromDB()
        if (!templateRef.value.categories) templateRef.value.categories = []
        catalogReady.value = true
    } catch (error) {
        console.error('Не удалось загрузить каталог статей:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить каталог статей' })
    }

    try {
        await loadPeriods()
    } catch (error) {
        console.error('Не удалось загрузить периоды бюджета:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить периоды бюджета' })
    }
    try {
        const [docs, directory] = await Promise.all([app.userDb!.fetchPeriodDocuments(), app.userDb!.getByIdOrNull<ExpenseAccountsDBData>('expense_accounts')])
        links.value = docs.filter(p => p.accountId && p.source && (p.datesId || p.allocation)).map(p => ({
            ...p, accountName: directory?.accounts.find(a => a.id === p.accountId)?.name ?? 'Счёт недоступен',
        }))
    } catch { $q.notify({ type: 'warning', message: 'Не удалось проверить связи с Пульсом' }) }
    loading.value = false
    await scrollToDefaultPeriod()
})

onBeforeUnmount(() => {
    flushDrafts()
    if (reloadTimer) clearTimeout(reloadTimer)
    if (dateTimer) clearInterval(dateTimer)
    window.removeEventListener('pagehide', flushDrafts)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
})

const ensureAccount = (name: string): string => {
    const accountsList = settingsRef.value.savingsAccounts || (settingsRef.value.savingsAccounts = [])
    const existing = accountsList.find(account => account.name.toLowerCase() === name.toLowerCase())
    if (existing) return existing.id

    const account = {
        id: createBudgetId(),
        name,
        initialBalance: 0,
        createdAt: new Date().toISOString(),
    }
    accountsList.push(account)
    return account.id
}

const accountRemovalWarning = (id: string) => {
    if (savingsBook.value.holdings.some(item => item.accountId === id)) {
        return 'Сначала удалите или перенесите размещения этого счёта.'
    }
    if (!catalogReady.value || !periodsLoaded) return 'Для удаления счёта нужно загрузить каталог статей и периоды.'
    if (isSavingsAccountUsed(periods.value, id)
        || periods.value.some(period => listLeaves(period.categories).some(leaf => leaf.savingsAccountId === id))
        || listLeaves(catalog.value).some(leaf => leaf.savingsAccountId === id)) {
        return 'Счёт используется в периодах или каталоге. Проверьте привязки статей и корректировки.'
    }
}

const removeAccount = (account: BudgetSavingsAccount) => {
    const blocked = () => {
        const message = accountRemovalWarning(account.id)
        if (message) $q.notify({ type: 'warning', message })
        return !!message
    }
    if (blocked()) return
    $q.dialog({
        title: 'Удалить сберегательный счёт?',
        message: `«${account.name}» будет удалён вместе с начальным остатком.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => {
        if (!blocked()) settingsRef.value.savingsAccounts = accounts.value.filter(item => item.id !== account.id)
    })
}

const handleCreate = async (payload: { label: string, date: string, plannedEndDate: string, incomeName: string, incomeAmount: number }) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    if (!isIsoDate(payload.date)) {
        $q.notify({ type: 'warning', message: 'Укажите корректную дату периода' })
        return
    }
    if (hasPeriodDate(periods.value, payload.date)) {
        $q.notify({ type: 'warning', message: 'Период с такой датой уже есть' })
        return
    }
    creating.value = true
    try {
        const data = createPeriodData({
            label: payload.label,
            date: payload.date,
            plannedEndDate: payload.plannedEndDate,
            categories: catalog.value,
            incomeName: payload.incomeName,
            incomeAmount: payload.incomeAmount,
        })
        const id = "budget_period:" + createBudgetId()
        if (!await confirmPulseImpact({ ...data, _id: id }, id)) return
        await app.userDb!.createBudgetPeriod(data, id)
        await loadPeriods()
        tab.value = 'allocations'
        createOpen.value = false
    } catch (error) {
        console.error('Не удалось создать период бюджета:', error)
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось создать период' })
    } finally {
        creating.value = false
    }
}

const handleDelete = async (docId: string) => {
    if (!await confirmPulseImpact(null, docId)) return
    try {
        await app.userDb!.removeBudgetPeriod(docId)
        await loadPeriods()
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось удалить период' })
    }
}

const askSameNameChoice = (names: string[]) => new Promise<'link' | 'create' | 'cancel'>(resolve => {
    $q.dialog({
        title: 'Такие статьи уже есть в каталоге',
        message: `Совпадение: ${names.join(', ')}. Связать статьи периода с существующими определениями или создать новые?`,
        options: {
            type: 'radio',
            model: 'link',
            items: [
                { label: 'Связать с существующими', value: 'link' },
                { label: 'Создать новые', value: 'create' },
            ],
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Продолжить', color: 'primary', flat: true },
        persistent: true,
    })
        .onOk((value: 'link' | 'create') => resolve(value))
        .onCancel(() => resolve('cancel'))
})

const flushCatalogAndPeriod = async (savePeriod?: () => Promise<void>) => {
    // Сначала фиксируем каталог, потом период: при сбое второй записи статья
    // периода не останется со ссылкой на несуществующее определение.
    await templateRef.flush()
    await savePeriod?.()
}

const handleMigrateAccount = async (account: BudgetSavingsAccount) => {
    const plan = buildSavingsArticleMigration(periods.value, catalog.value, account)
    if (!plan) {
        $q.notify({
            type: 'info',
            message: 'Нечего переносить: в периодах с ручной дельтой нет свободного остатка',
        })
        return
    }

    const count = plan.changes.length
    const messageParts = [
        plan.definitionIsNew
            ? `Будет создана статья «${plan.definition.name}», связанная со счётом «${account.name}».`
            : `Будет использована статья «${plan.definition.name}», связанная со счётом «${account.name}».`,
        `В ${count} ${count === 1 ? 'периоде' : 'периодах'} ${formatMoney(plan.convertedTotal)} перейдёт из ручного пополнения в распределение.`,
        plan.remainingDeltaTotal
            ? `Ещё ${formatMoney(plan.remainingDeltaTotal)} останется как фактическое пополнение.`
            : 'Ручных пополнений в этих периодах не останется.',
        'Баланс счёта не изменится.',
    ]

    const confirmed = await new Promise<boolean>(resolve => {
        $q.dialog({
            title: `Превратить «${account.name}» в статью?`,
            message: messageParts.join(' '),
            cancel: { label: 'Отмена', flat: true },
            ok: { label: 'Превратить', color: 'primary', flat: true },
            persistent: true,
        })
            .onOk(() => resolve(true))
            .onCancel(() => resolve(false))
    })
    if (!confirmed) return

    try {
        const changed = applySavingsArticleMigration(plan, periods.value, catalog.value)
        // Сначала каталог, затем периоды: статья периода не должна ссылаться
        // на ещё не сохранённое определение.
        await templateRef.flush()
        for (const doc of changed) await app.userDb!.saveBudgetPeriod(doc)
        $q.notify({
            type: 'positive',
            message: 'Счёт превращён в статью. Страница обновится.',
        })
        setTimeout(() => window.location.reload(), 700)
    } catch (error) {
        console.error('Не удалось превратить счёт в статью:', error)
        $q.notify({ type: 'negative', message: 'Не удалось превратить счёт в статью' })
    }
}

const handleSaveToCatalog = async (categories: BudgetCategory[], savePeriod?: () => Promise<void>) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    try {
        const conflicts = categories.flatMap(category => {
            if (!category.name.trim() || resolveCategoryDefinition(category, catalog.value)) return []
            const candidate = findSameNameCategory(category, catalog.value)
            return candidate ? [candidate] : []
        })
        let reuseSameName = false
        if (conflicts.length) {
            const choice = await askSameNameChoice([...new Set(conflicts.map(item => item.name))])
            if (choice === 'cancel') return
            reuseSameName = choice === 'link'
        }

        let changed = false
        for (const category of categories) {
            if (!category.name.trim()) continue
            const result = promotePeriodCategory(category, catalog.value, { reuseSameName })
            changed = changed || result.created
        }
        await flushCatalogAndPeriod(savePeriod)
        $q.notify({
            type: 'positive',
            message: changed
                ? 'Каталог обновлён. Включать статьи в новые периоды можно в «Структуре».'
                : 'Все статьи уже есть в каталоге',
        })
    } catch (error) {
        console.error('Не удалось сохранить статьи в каталог:', error)
        $q.notify({ type: 'negative', message: 'Не удалось сохранить статьи в каталог' })
    }
}

const saveCategoryToCatalog = async (
    node: BudgetCategory | BudgetSubcategory,
    parent?: BudgetCategory,
    savePeriod?: () => Promise<void>,
) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    if (!node.name.trim()) {
        $q.notify({ type: 'warning', message: 'Сначала назовите статью' })
        return
    }
    try {
        let reuseSameName = false
        let result: { created: boolean }

        if (!parent) {
            const category = node as BudgetCategory
            const existing = resolveCategoryDefinition(category, catalog.value)
            const candidate = existing ? undefined : findSameNameCategory(category, catalog.value)
            if (candidate) {
                const choice = await askSameNameChoice([candidate.name])
                if (choice === 'cancel') return
                reuseSameName = choice === 'link'
            }
            result = promotePeriodCategory(category, catalog.value, { reuseSameName })
        } else {
            const child = node as BudgetSubcategory
            const parentExisting = resolveCategoryDefinition(parent, catalog.value)
            if (!parentExisting) {
                const parentCandidate = findSameNameCategory(parent, catalog.value)
                if (parentCandidate) {
                    const choice = await askSameNameChoice([parentCandidate.name])
                    if (choice === 'cancel') return
                    reuseSameName = choice === 'link'
                }
                promotePeriodCategory(parent, catalog.value, { reuseSameName })
            }

            const parentDefinition = resolveCategoryDefinition(parent, catalog.value)
            if (!resolveSubcategoryDefinition(child, parent, catalog.value) && parentDefinition) {
                const childCandidate = findSameNameChild(child, parentDefinition)
                if (childCandidate) {
                    const choice = await askSameNameChoice([childCandidate.name])
                    if (choice === 'cancel') return
                    reuseSameName = choice === 'link'
                }
            }
            result = promotePeriodSubcategory(child, parent, catalog.value, { reuseSameName })
        }

        await flushCatalogAndPeriod(savePeriod)
        $q.notify({
            type: 'positive',
            message: result.created
                ? 'Добавлено в каталог. Включать статью в новые периоды можно в «Структуре».'
                : 'Уже есть в каталоге',
        })
    } catch (error) {
        console.error('Не удалось сохранить статью в каталог:', error)
        $q.notify({ type: 'negative', message: 'Не удалось сохранить статью в каталог' })
    }
}
</script>

<style lang="scss" scoped>
.budget-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-height: 100%;
    padding: 6px 20px 24px;
}

.budget-tabs {
    margin: 0 -4px 6px;
    border-bottom: 1px solid #e5e7eb;
}

.budget-tabs :deep(.q-tab) {
    min-height: 34px;
    padding: 0 12px;
    color: #4b5563;
}

.budget-tabs :deep(.q-tab--active) {
    color: $primary;
    font-weight: 500;
}

.budget-tabs :deep(.q-tab__indicator) {
    height: 2px;
}

.budget-panels:has(.allocation-panel),
.budget-panels :deep(.q-panel:has(> .allocation-panel)) {
    overflow: visible;
}

.budget-panels {
    flex: 1 1 auto;
    background: transparent;
}

.budget-panel {
    padding: 0;
}

.tab-toolbar {
    display: flex;
    justify-content: flex-end;
    margin: 4px 0 10px;
}

.budget-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.budget-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    margin-top: 12px;
    padding: 36px 20px;
    border: 1px dashed #d1d5db;
    border-radius: 12px;
    color: #64748b;
    text-align: center;
}

.budget-empty__title {
    color: #111827;
    font-size: 16px;
    font-weight: 600;
}

.budget-empty__text {
    max-width: 460px;
    font-size: 13px;
    line-height: 1.45;
}

@media (max-width: 599px) {
    .budget-tabs :deep(.q-tab) {
        min-width: 0;
        padding: 0 5px;
    }

    .budget-tabs :deep(.q-tab__label) {
        font-size: 12px;
    }

    .budget-page {
        padding: 4px 8px 16px;
    }
}
</style>
