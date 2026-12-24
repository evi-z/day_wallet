<template>
    <q-card flat bordered class="period-card"
        :class="{ 'period-card--current': isCurrent, 'period-card--default': isDefaultExpanded }">
        <div v-if="!ready" class="period-skeleton">
            <q-skeleton type="text" width="180px" />
        </div>

        <template v-else>
            <BudgetPeriodDialog v-model="editingDates" :periods="periods" :cycle="cycle"
                :suggested-date="period.date" :suggested-label="period.label" :editing="source"
                :submitting="savingDates" @create="saveDates" />
            <div class="period-head" @click="toggleCollapsed">
                <q-btn flat round dense size="sm" class="period-toggle"
                    :icon="collapsed ? 'sym_o_expand_more' : 'sym_o_expand_less'"
                    :aria-label="collapsed ? 'Развернуть период' : 'Свернуть период'"
                    @click.stop="toggleCollapsed" />

                <span class="period-title">
                    {{ period.label || 'Период' }}
                    <q-badge v-if="isCurrent" align="top" outline dense color="primary" label="сейчас"></q-badge>
                </span>

                <div v-if="!collapsed && pulseRows.length" class="pulse-links">
                    <div v-for="row in pulseRows" :key="row.doc._id" class="pulse-link" @click.stop>
                        <button type="button" class="pulse-target" @click="openPulse(row.doc._id)">
                            <q-icon name="sym_o_monitor_heart" size="16px" />
                            <span class="ellipsis">{{ row.doc.accountName }} · {{ row.doc.name }}</span>
                            <q-tooltip>Открыть Пульс · {{ row.doc.accountName }} · {{ row.doc.name }}</q-tooltip>
                        </button>
                        <span v-if="row.error" class="text-negative">{{ row.error }}</span>
                        <button v-else-if="row.isBudget" type="button" class="pulse-amount"
                            aria-label="Состав бюджета Пульса" aria-haspopup="dialog"
                            :aria-expanded="openBreakdown === row.doc._id">
                            <strong class="money-blur">{{ formatMoney(row.amount ?? 0) }}</strong>
                            <q-icon name="sym_o_expand_more" size="15px" />
                            <q-tooltip v-if="openBreakdown !== row.doc._id">Состав бюджета Пульса</q-tooltip>
                            <q-menu anchor="bottom left" self="top left" :offset="[0, 4]" max-width="calc(100vw - 24px)"
                                @before-show="openBreakdown = row.doc._id" @before-hide="openBreakdown = undefined">
                                <div class="pulse-breakdown">
                                    <div class="contribution">
                                        <strong>Бюджет Пульса</strong>
                                        <strong class="money-blur">{{ formatMoney(row.amount ?? 0) }}</strong>
                                    </div>
                                    <div v-for="part in row.contributions" :key="part.incomeId + ':' + part.id" class="contribution">
                                        <span><span class="text-grey-7">{{ part.income }} · </span>{{ part.label }}</span>
                                        <strong class="money-blur">{{ formatMoney(part.amount) }}</strong>
                                    </div>
                                </div>
                            </q-menu>
                        </button>
                        <span v-if="!row.error && (!row.isBudget || row.doc.datesId !== docId)" class="pulse-scope">
                            {{ row.isBudget ? 'Только бюджет' : 'Только даты' }}
                        </span>
                    </div>
                </div>

                <q-btn flat dense no-caps size="sm" class="period-date" @click.stop="editingDates = true">
                    <q-icon name="sym_o_calendar_today" size="14px" class="q-mr-xs" />
                    {{ formatPeriodDate(period.date) }} — {{ formatPeriodDate(endDate) }}
                </q-btn>
                <div class="period-chips">
                    <span v-for="chip in headerChips" :key="chip.key" class="chip"
                        :style="chipStyle(chip.color)" :title="chip.title">
                        {{ chip.label }} <span class="money-blur">{{ chip.value }}</span>
                    </span>
                </div>

                <q-btn flat round dense icon="sym_o_more_horiz" class="period-menu" @click.stop>
                    <q-menu>
                        <q-list dense style="min-width: 220px">
                            <q-item clickable v-close-popup @click="renamePeriod">
                                <q-item-section avatar><q-icon name="sym_o_edit" size="18px" /></q-item-section>
                                <q-item-section>Переименовать период</q-item-section>
                            </q-item>
                            <q-item clickable v-close-popup @click="saveAllToCatalog">
                                <q-item-section avatar><q-icon name="sym_o_bookmark_added" size="18px" /></q-item-section>
                                <q-item-section>Сохранить статьи в каталог</q-item-section>
                            </q-item>
                            <q-separator />
                            <q-item clickable v-close-popup @click="confirmDelete">
                                <q-item-section avatar><q-icon name="sym_o_delete" size="18px" color="negative" /></q-item-section>
                                <q-item-section class="text-negative">Удалить период</q-item-section>
                            </q-item>
                        </q-list>
                    </q-menu>
                </q-btn>
            </div>

            <div v-show="!collapsed">
                <div v-if="focused && focusPulse && !pulseLinks.some(p => p._id === focusPulse)" class="text-negative q-pa-sm">
                    Пульс больше не связан с этим периодом.
                </div>
                <q-separator />

                <div class="period-body">
                    <q-resize-observer @resize="size => bodyWidth = size.width" />
                    <q-splitter class="period-split" :class="{ stacked: !wide }" reverse unit="px"
                        :disable="!wide" :limits="[280, maxPanel]" :model-value="Math.min(width, maxPanel)"
                        @update:model-value="value => width = value">
                        <template #before>
                            <div class="section-head">
                                <div class="section-label">Приходы</div>
                                <div class="section-actions">
                                    <q-btn v-if="period.incomes.length > 1 || period.categories.length > 1"
                                        flat dense no-caps size="sm"
                                        :icon="reorderMode ? 'sym_o_check' : 'sym_o_swap_vert'"
                                        :label="reorderMode ? 'Готово' : 'Порядок'"
                                        @click="reorderMode = !reorderMode">
                                        <q-tooltip :delay="400">Порядок приходов и статей</q-tooltip>
                                    </q-btn>
                                    <q-btn flat round dense size="sm" icon="sym_o_add" class="section-add"
                                        aria-label="Добавить приход" @click="addIncome">
                                        <q-tooltip :delay="400">Добавить приход</q-tooltip>
                                    </q-btn>
                                </div>
                            </div>
                            <div class="income-list">
                                <BudgetIncomeBlock v-for="(income, index) in period.incomes" :key="income.id" :income="income"
                                    :period="period" :accounts="accounts" :ensure-account="ensureAccount"
                                    :catalog="catalog" :save-to-catalog="saveCategory"
                                    :show-category-percents="showCategoryPercents"
                                    :show-subcategory-percents="showSubcategoryPercents"
                                    :can-remove="period.incomes.length > 1"
                                    :reorder-mode="reorderMode"
                                    :can-move-up="index > 0" :can-move-down="index < period.incomes.length - 1"
                                    @move="delta => moveIncome(income, delta)"
                                    @remove="removeIncome" />
                            </div>
                            <template v-if="accounts.length">
                                <div class="section-head section-head--savings">
                                    <div class="section-label">Сбережения</div>
                                    <q-btn v-if="inactiveSavingsCount > 0 || showAllSavings" flat round dense size="sm"
                                        class="savings-visibility"
                                        :icon="showAllSavings ? 'sym_o_visibility_off' : 'sym_o_visibility'"
                                        :aria-label="showAllSavings ? 'Скрыть неиспользуемые счета' : 'Показать все счета'"
                                        @click="toggleShowAllSavings">
                                        <q-tooltip :delay="400">
                                            {{ showAllSavings
                                                ? 'Скрыть неиспользуемые счета'
                                                : `Показать все счета (${inactiveSavingsCount})` }}
                                        </q-tooltip>
                                    </q-btn>
                                </div>
                                <template v-if="visibleAccounts.length">
                                    <div class="savings-line savings-line--head">
                                        <span>Счёт</span>
                                        <span class="savings-head__metric">из приходов</span>
                                        <span class="savings-head__metric">корректировка</span>
                                        <span class="savings-head__metric">остаток</span>
                                        <span />
                                    </div>
                                    <div v-for="account in visibleAccounts" :key="account.id" class="savings-line">
                                        <div class="savings-line__name">
                                            <q-icon name="sym_o_savings" size="15px" class="savings-line__icon" />
                                            <span>{{ account.name }}</span>
                                            <span class="savings-line__leader" />
                                        </div>
                                        <div class="savings-line__metric">
                                            <span class="savings-line__label">из приходов</span>
                                            <span class="savings-line__value money-blur">{{ formatMoney(savings[account.id]?.allocated ?? 0) }}</span>
                                        </div>
                                        <div class="savings-line__metric">
                                            <span class="savings-line__label">корректировка</span>
                                            <MoneyInput :model-value="deltaOf(account.id)" dense outlined
                                                class="savings-line__input budget-field" aria-label="Корректировка"
                                                title="Плюс для пополнения, минус для снятия"
                                                @update:model-value="value => setDelta(account.id, value)"
                                                @focus="focusedSavingsId = account.id"
                                                @blur="focusedSavingsId = undefined" />
                                        </div>
                                        <div class="savings-line__metric savings-line__metric--balance">
                                            <span class="savings-line__label">остаток</span>
                                            <span class="savings-line__value money-blur">{{ formatMoney(savings[account.id]?.balance ?? 0) }}</span>
                                        </div>
                                    </div>
                                </template>
                                <div v-else class="savings-empty">
                                    Нет движения по счетам в этом периоде.
                                </div>
                            </template>

                        </template>
                        <template #separator><q-icon name="sym_o_drag_indicator" color="blue-grey-5" /></template>
                        <template #after>
                            <aside class="period-tools">
                                <div v-if="wide" class="period-balance">
                                    <span>{{ totals.freeTotal < 0 ? 'Перерасход' : 'Свободно' }}</span>
                                    <strong :class="totals.freeTotal < 0 ? 'text-negative' : 'text-primary'">
                                        <span class="money-blur">{{ formatMoney(Math.abs(totals.freeTotal)) }}</span>
                                    </strong>
                                </div>
                                <q-tabs v-if="wide" v-model="tool" dense no-caps align="left" active-color="primary">
                                    <q-tab name="notes" label="Заметки" />
                                    <q-tab name="actions" label="Управление" />
                                </q-tabs>
                                <q-input v-show="!wide || tool === 'notes'" v-model="period.notes" type="textarea"
                                    :key="wide ? 'notes-wide' : 'notes-narrow'" :autogrow="!wide" :rows="7" outlined dense label="Заметки периода" class="period-notes" />
                                <div v-if="wide && tool === 'actions'" class="period-actions">
                                    <span>Распределено <span class="money-blur">{{ formatMoney(totals.allocatedTotal) }}</span></span>
                                    <q-btn flat no-caps align="left" icon="sym_o_add" label="Добавить приход" @click="addIncome" />
                                    <q-btn flat no-caps align="left" icon="sym_o_swap_vert"
                                        :label="reorderMode ? 'Завершить перестановку' : 'Изменить порядок'"
                                        @click="reorderMode = !reorderMode" />
                                    <q-btn v-if="inactiveSavingsCount || showAllSavings" flat no-caps align="left"
                                        icon="sym_o_savings" :label="showAllSavings ? 'Скрыть пустые счета' : 'Все счета'"
                                        @click="toggleShowAllSavings" />
                                </div>
                            </aside>
                        </template>
                    </q-splitter>
                </div>
            </div>
        </template>
    </q-card>
</template>

<script setup lang="ts">
import { resolvePulse } from 'src/domain/pulseFacts'
import { useRoute, useRouter } from 'vue-router'
import { PAGES } from 'src/router/models'
import type { PeriodDocumentDBData } from 'src/models/database'
import { confirmPulseImpact } from 'src/services/pulseImpact'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import { usePeriodLayout } from './periodLayout'
import BudgetIncomeBlock from './BudgetIncomeBlock.vue';
import { useBudgetPeriodRef } from 'src/services/database/wrappers/budget';
import {
    INCOME_CHIP_TOKEN,
    UNALLOCATED_CHIP_TOKEN,
    normalizePeriodChipOrder,
    resolvePeriodChips,
} from 'src/domain/budget/chips';
import { chipStyle } from './chipColors';
import {
    calcPeriodTotals,
    calcSavingsAllocatedInPeriod,
    calcSavingsBalanceUpTo,
    calcSavingsDeltaInPeriod,
    listActiveSavingsAccountIds,
} from 'src/domain/budget/calc';
import { formatMoney } from 'src/domain/budget/format';
import BudgetPeriodDialog from './BudgetPeriodDialog.vue'
import { formatPeriodDate, periodBounds } from 'src/domain/budget/periods';
import { moveById } from 'src/domain/budget/order';
import { createIncome } from 'src/domain/budget/defaults';
import {
    budgetStateKey,
    legacyPeriodCollapsedKey,
    usePersistentBoolean,
} from './useBudgetPageState';
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetChipColor,
    BudgetIncome,
    BudgetPeriodChip,
    BudgetPeriodChipColors,
    BudgetSavingsAccount,
    BudgetSubcategory,
} from 'src/domain/budget/types';
import type { BudgetPeriodDBData } from 'src/models/database';

const props = defineProps<{
    docId: string,
    cycle: number,
    periods: BudgetPeriodDBData[],
    focused: boolean,
    focusPulse: string,
    pulseLinks: (PeriodDocumentDBData & { accountName: string })[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    catalog: BudgetCategoryDefinition[],
    saveToCatalog?: (
        node: BudgetCategory | BudgetSubcategory,
        parent?: BudgetCategory,
        savePeriod?: () => Promise<void>,
    ) => void | Promise<void>,
    saveAllToCatalog?: (categories: BudgetCategory[], savePeriod?: () => Promise<void>) => void | Promise<void>,
    showCategoryPercents?: boolean,
    showSubcategoryPercents?: boolean,
    isCurrent?: boolean,
    /** Период, который нужно раскрыть при входе, если пользователь ещё не выбирал */
    isDefaultExpanded?: boolean,
    /** Настраиваемые чипы шапки периода */
    periodChips?: BudgetPeriodChip[],
    /** Единый порядок служебных и пользовательских чипов */
    chipOrder?: string[],
    /** Цвета служебных чипов шапки периода */
    chipColors?: BudgetPeriodChipColors,
}>()

const emit = defineEmits<{
    delete: [docId: string],
    changed: [],
    datesSaved: [dates: { date: string, plannedEndDate: string, label: string }],
}>()

const $q = useQuasar()
const router = useRouter()
const route = useRoute()
const periodRef = useBudgetPeriodRef(props.docId)
const ready = ref(false)
const reorderMode = ref(false)
const { width } = usePeriodLayout()
const bodyWidth = ref(0)
const wide = computed(() => bodyWidth.value >= 1020)
const maxPanel = computed(() => Math.max(280, Math.min(520, bodyWidth.value - 730)))
const tool = ref('notes')

const { state: storedCollapsed, resetIfUnset: resetCollapsedIfUnset } = usePersistentBoolean({
    key: () => budgetStateKey('period', props.docId, 'collapsed'),
    fallbackKey: () => legacyPeriodCollapsedKey(props.docId),
    defaultValue: () => !props.isDefaultExpanded,
})

const forcedOpen = ref(props.focused)
const collapsed = computed(() => !forcedOpen.value && storedCollapsed.value)
const period = computed(() => periodRef.value)
const openBreakdown = ref<string>()
const pulseRows = computed(() => props.pulseLinks.map(p => ({
    doc: p, isBudget: p.allocation?.periodId === props.docId,
    ...resolvePulse(p, props.periods.map(b => b._id === props.docId ? { ...period.value, _id: b._id } : b)),
})))
const openPulse = async (id: string) => {
    try {
        await periodRef.flush()
        const origin = route.query.origin === 'accounts' || route.query.via === 'accounts' ? 'accounts' : 'plan'
        await router.push({ name: PAGES.Pulse, query: {
            pulse: id, origin, asOf: route.query.asOf, period: props.docId,
        } })
    } catch { $q.notify({ type: 'negative', message: 'Не удалось сохранить Распределения' }) }
}
const totals = computed(() => calcPeriodTotals(period.value))
const customChips = computed(() => resolvePeriodChips(
    period.value,
    props.periodChips ?? [],
    props.accounts,
    props.catalog ?? [],
))
const incomeColor = computed(() => props.chipColors?.income ?? 'gray')
const unallocatedColor = computed(() => props.chipColors?.unallocated ?? 'gray')

type HeaderChip = {
    key: string
    label: string
    value: string
    color: BudgetChipColor
    title: string
}

const headerChips = computed<HeaderChip[]>(() => {
    const custom = customChips.value
    const customById = new Map(custom.map(chip => [chip.id, chip]))
    const result: HeaderChip[] = []

    for (const token of normalizePeriodChipOrder(props.chipOrder, props.periodChips ?? [])) {
        if (token === INCOME_CHIP_TOKEN) {
            result.push({
                key: token,
                label: 'Доход',
                value: formatMoney(totals.value.incomeTotal),
                color: incomeColor.value,
                title: 'Сумма всех приходов периода',
            })
            continue
        }
        if (token === UNALLOCATED_CHIP_TOKEN) {
            if (totals.value.freeTotal > 0.004) {
                result.push({
                    key: token,
                    label: 'Не распределено',
                    value: formatMoney(totals.value.freeTotal),
                    color: unallocatedColor.value,
                    title: 'Нераспределённый доход периода',
                })
            } else if (totals.value.freeTotal < -0.004) {
                result.push({
                    key: token,
                    label: 'Перерасход',
                    value: formatMoney(Math.abs(totals.value.freeTotal)),
                    color: 'rose',
                    title: 'Распределено больше, чем доход периода',
                })
            }
            continue
        }

        const chip = customById.get(token)
        if (!chip) continue
        result.push({
            key: token,
            label: chip.label,
            value: formatMoney(chip.value),
            color: chip.color,
            title: chip.savings ? 'Изменение счёта за период' : 'Распределено за период',
        })
    }

    return result
})

const { state: showAllSavings } = usePersistentBoolean({
    key: () => budgetStateKey('period', props.docId, 'show-all-savings'),
    defaultValue: () => false,
})
const focusedSavingsId = ref<string>()
const activeSavingsIds = computed(() => listActiveSavingsAccountIds(period.value))
const visibleAccounts = computed(() => props.accounts.filter(account =>
    showAllSavings.value
    || activeSavingsIds.value.has(account.id)
    || focusedSavingsId.value === account.id,
))
const inactiveSavingsCount = computed(() => props.accounts
    .filter(account => !activeSavingsIds.value.has(account.id)).length)
const toggleShowAllSavings = () => {
    showAllSavings.value = !showAllSavings.value
}

const savings = computed(() => {
    const own = { ...period.value, _id: props.docId }
    const all = [...props.periods.filter(item => item._id !== props.docId), own]
    const result: Record<string, { allocated: number, balance: number }> = {}
    for (const account of props.accounts) {
        result[account.id] = {
            allocated: calcSavingsAllocatedInPeriod(period.value, account.id),
            balance: calcSavingsBalanceUpTo(all, account, props.docId),
        }
    }
    return result
})

const deltaOf = (accountId: string) => calcSavingsDeltaInPeriod(period.value, accountId)

const editingDates = ref(false)
const savingDates = ref(false)
const source = computed(() => props.periods.find(p => p._id === props.docId))
const endDate = computed(() => periodBounds(period.value, props.periods.filter(p => p._id !== props.docId)).endDate)
const saveDates = async ({ date, plannedEndDate, label }: { date: string, plannedEndDate: string, label: string }) => {
    savingDates.value = true
    try {
        if (!await confirmPulseImpact({ ...period.value, _id: props.docId, date, plannedEndDate, label }, props.docId)) return
        Object.assign(period.value, { date, plannedEndDate, label })
        await nextTick()
        await periodRef.flush()
        emit('datesSaved', { date, plannedEndDate, label })
        editingDates.value = false
    } catch {
        $q.notify({ type: 'negative', message: 'Даты не сохранены. Обновите страницу и повторите.' })
    } finally {
        savingDates.value = false
    }
}

const setDelta = (accountId: string, value: number) => {
    if (!period.value.savingsDeltas) period.value.savingsDeltas = {}
    if (value) period.value.savingsDeltas[accountId] = value
    else delete period.value.savingsDeltas[accountId]
}

const notifyChanged = async () => { emit('changed') }

const flushPeriod = () => {
    void periodRef.flush().catch(() => { /* ошибка уже залогирована в слое БД */ })
}

const saveCategory = (
    node: BudgetCategory | BudgetSubcategory,
    parent?: BudgetCategory,
) => props.saveToCatalog?.(node, parent, () => periodRef.flush())

const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushPeriod()
}

onMounted(async () => {
    try {
        await periodRef.initFromDB()
        ready.value = true
        periodRef.bindValuesWatcher(notifyChanged)
        window.addEventListener('pagehide', flushPeriod)
        document.addEventListener('visibilitychange', handleVisibilityChange)
    } catch (error) {
        console.error('Не удалось открыть период бюджета:', error)
        $q.notify({ type: 'negative', message: 'Не удалось открыть период бюджета' })
    }
})

onBeforeUnmount(() => {
    flushPeriod()
    window.removeEventListener('pagehide', flushPeriod)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    periodRef.unbindValuesWatcher(notifyChanged)
})

watch(() => props.isDefaultExpanded, () => resetCollapsedIfUnset())

const toggleCollapsed = () => {
    storedCollapsed.value = !collapsed.value
    forcedOpen.value = false
}

const addIncome = () => {
    period.value.incomes.push(createIncome('Приход', 0))
}

const removeIncome = (income: BudgetIncome) => {
    if (period.value.incomes.length <= 1) return
    const index = period.value.incomes.findIndex(item => item.id === income.id)
    if (index !== -1) period.value.incomes.splice(index, 1)
}

const moveIncome = (income: BudgetIncome, delta: number) => {
    moveById(period.value.incomes, income.id, delta)
}

const renamePeriod = () => {
    $q.dialog({
        title: 'Название периода',
        prompt: {
            model: period.value.label,
            type: 'text',
            isValid: value => !!String(value).trim(),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Сохранить', color: 'primary', flat: true },
        persistent: true,
    }).onOk((label: string) => {
        period.value.label = String(label).trim()
    })
}

const saveAllToCatalog = () => {
    $q.dialog({
        title: 'Сохранить статьи в каталог?',
        message: 'Локальные статьи и подстатьи периода будут добавлены в каталог. Названия существующих определений не изменятся; новые подстатьи могут добавиться к уже связанным статьям.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Сохранить', color: 'primary', flat: true },
    }).onOk(() => props.saveAllToCatalog?.(period.value.categories, () => periodRef.flush()))
}

const confirmDelete = () => {
    const remaining = props.periods.filter(p => p._id !== props.docId)
    const previous = remaining.filter(p => p.date < period.value.date).at(-1)
    let message = `«${period.value.label || 'Период'}» со всеми приходами и распределениями будет удалён.`
    if (previous) {
        const end = periodBounds(previous, remaining).endDate
        if (end !== periodBounds(previous, props.periods).endDate)
            message += ` Период «${previous.label}» закончится ${formatPeriodDate(end)}.`
    }
    $q.dialog({
        title: 'Удалить период?',
        message,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => emit('delete', props.docId))
}
</script>

<style lang="scss" scoped>
.pulse-links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: flex-end;
    margin-left: auto;
    min-width: 0;
    max-width: 100%;
}
.pulse-links + .period-date { margin-left: 0; }
.pulse-link {
    display: inline-flex;
    align-items: stretch;
    max-width: 100%;
    overflow: hidden;
    border: 1px solid #94a7e4;
    border-radius: 7px;
    background: #edf1ff;
    color: #364b93;
    font-size: 12px;
    cursor: default;

    button {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 2px 6px;
        min-height: 24px;
        border: 0;
        background: transparent;
        color: inherit;
        cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease;

        &:first-child { border-radius: 6px 0 0 6px; }
        &:last-child { border-radius: 0 6px 6px 0; }
        &:hover, &:focus-visible { background: #dce5ff; color: #233b83; }
        &:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
        &:active, &[aria-expanded="true"] { background: #cedbff; color: #1d357b; }
    }

    .pulse-target { min-width: 0; }
    .pulse-amount {
        flex: none;
        white-space: nowrap;
        border-left: 1px solid #b7c6f1;

        .q-icon { transition: transform 150ms ease; }
        &[aria-expanded="true"] .q-icon { transform: rotate(180deg); }
    }
    > span { align-self: center; padding: 2px 7px; }
    .pulse-scope { color: #47566c; white-space: nowrap; }
}
.pulse-breakdown { padding: 4px 12px; font-size: 12px; }
.contribution {
    display: flex;
    justify-content: space-between;
    gap: 18px;
    padding: 6px 0;
    overflow-wrap: anywhere;
    + .contribution { border-top: 1px solid #dce9e4; }
    .money-blur { white-space: nowrap; }
}
.period-card {
    container: period / inline-size;
    overflow: visible;
    border-radius: 10px;
}

.period-card--current {
    background: #fbfefc;
    box-shadow: inset 3px 0 0 #059669;
}

.period-skeleton {
    padding: 14px 16px;
}

.period-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding: 6px 10px 6px 8px;
    cursor: pointer;
}

.period-toggle {
    color: #6b7280;
}

.period-title {
    flex: 0 1 auto;
    min-width: 140px;
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    color: #1f2937;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.period-current {
    flex: 0 0 auto;
    padding: 0 6px;
    border-radius: 999px;
    background: #ecfdf5;
    color: #047857;
    font-size: 10px;
    font-weight: 600;
    line-height: 16px;
    text-transform: lowercase;
}

.period-date {
    flex: 0 0 auto;
    margin-left: auto;
    color: #6b7280;
    font-size: 11px;
}

.period-chips {
    display: flex;
    flex: 0 1 auto;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin-left: 0;
    overflow: hidden;
}

/* На широком экране чипы остаются справа и переносятся, а не исчезают. */
@media (min-width: 768px) {
    .period-chips {
        flex-wrap: wrap;
        justify-content: flex-end;
        overflow: visible;
    }
}

.chip {
    flex: 0 0 auto;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    line-height: 18px;
    white-space: nowrap;
}

.period-menu {
    flex: 0 0 auto;
    color: #6b7280;
}

.period-body {
    position: relative;
    max-width: 1580px;
    margin-inline: auto;
    padding: 8px 14px 12px;
}

.section-label {
    margin-bottom: 4px;
    color: #6b7280;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.income-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 4px;
}

.section-head .section-label {
    margin-bottom: 0;
}

.section-add {
    color: #4b5563;
}

.section-actions {
    display: flex;
    align-items: center;
    gap: 2px;
}

.section-head--savings {
    margin-top: 12px;
}

.savings-visibility {
    color: #6b7280;
}

.savings-empty {
    padding: 4px 6px;
    border-bottom: 1px solid #f5f7f9;
    color: #6b7280;
    font-size: 12px;
}

.savings-line {
    display: grid;
    width: 100%;
    grid-template-columns: minmax(180px, 1fr) 110px 160px 120px 28px;
    gap: 12px;
    align-items: center;
    padding: 4px 6px;
    border-radius: 4px;
    border-bottom: 1px solid #f5f7f9;
}

.savings-line--head {
    min-height: 22px;
    padding-top: 0;
    padding-bottom: 0;
    border-bottom: none;
    color: #9ca3af;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.savings-head__metric {
    text-align: right;
}

.savings-line__name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: #1f2937;
    font-size: 13px;
}

.savings-line__name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.savings-line__leader {
    flex: 1 1 auto;
    align-self: center;
    margin-left: 8px;
    border-bottom: 1px dotted #d5dbe3;
}

.savings-line__icon {
    color: #0f766e;
}

.savings-line__metric {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1px;
    text-align: right;
}

.savings-line__label {
    display: none;
    color: #9ca3af;
    font-size: 10px;
}

.savings-line__value {
    color: #111827;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.savings-line__metric--balance .savings-line__value {
    font-weight: 600;
}

.savings-line__input {
    width: 100%;
}

.savings-line__input :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.savings-line__input :deep(.q-field__marginal) {
    height: 30px;
}

.period-split {
    overflow: visible;
    align-items: stretch;
    :deep(.q-splitter__panel) { height: auto; overflow: visible; min-width: 0; }
    :deep(.q-splitter__before) { padding-right: 16px; }
    :deep(.q-splitter__after) { padding-left: 16px; }
    &.stacked {
        display: block;
        :deep(.q-splitter__separator) { display: none; }
        :deep(.q-splitter__panel) { width: 100% !important; padding: 0; }
    }
}

.period-tools { position: sticky; top: 12px; }
.period-balance { display: flex; justify-content: space-between; padding: 8px; background: #eef7f5; border-radius: 6px; }
.period-actions { display: grid; gap: 6px; padding-top: 10px; }
.period-split:not(.stacked) .period-notes :deep(textarea) { resize: vertical; min-height: 125px; max-height: 58vh; }
.savings-line:focus-within, .savings-line:hover { background: #e1efec; }

.period-notes {
    margin-top: 10px;
}

@media (max-width: 767px) {
    .period-body {
        padding: 6px 10px 10px;
    }

    .period-title {
        flex: 1 1 150px;
    }

    .period-chips {
        order: 5;
        width: 100%;
        margin-left: 0;
    }

    .period-chips .chip:first-child {
        margin-left: auto;
    }

    .period-date {
        margin-left: 0;
    }

    .savings-line {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        row-gap: 4px;
    }

    .savings-line--head {
        display: none;
    }

    .savings-line__label {
        display: block;
    }

    .savings-line__leader {
        display: none;
    }

    .savings-line__name {
        grid-column: 1 / -1;
    }
}

@container period (max-width: 1020px) {
    .period-head:has(.pulse-links) {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto auto auto;
        .period-title { min-width: 0; }
        .period-date { grid-column: 4; }
        .period-menu { grid-column: 5; grid-row: 1; }
        .pulse-links { grid-column: 1 / 3; grid-row: 2; }
        .period-chips { grid-column: 3 / -1; grid-row: 2; width: auto; }
    }
}

@container period (max-width: 479px) {
    .period-head:has(.pulse-links) {
        grid-template-columns: auto minmax(0, 1fr) auto;
        .period-menu { grid-column: 3; }
        .period-date { grid-column: 1 / -1; grid-row: 2; justify-self: end; }
        .pulse-links { grid-column: 1 / -1; grid-row: 3; }
        .period-chips { grid-column: 1 / -1; grid-row: 4; justify-self: end; }
    }
}
</style>
