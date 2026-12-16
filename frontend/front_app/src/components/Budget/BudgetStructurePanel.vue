<template>
    <div class="structure-layout">
        <q-list class="structure-nav">
            <q-item clickable :active="tab === 'general'" active-class="structure-nav__item--active"
                @click="emit('update:tab', 'general')">
                <q-item-section avatar>
                    <q-icon name="sym_o_tune" size="18px" />
                </q-item-section>
                <q-item-section>Общие</q-item-section>
            </q-item>
            <q-item clickable :active="tab === 'allocations'" active-class="structure-nav__item--active"
                @click="emit('update:tab', 'allocations')">
                <q-item-section avatar>
                    <q-icon name="sym_o_receipt_long" size="18px" />
                </q-item-section>
                <q-item-section>Распределения</q-item-section>
            </q-item>
            <q-item clickable :active="tab === 'summary'" active-class="structure-nav__item--active"
                @click="emit('update:tab', 'summary')">
                <q-item-section avatar>
                    <q-icon name="sym_o_view_column" size="18px" />
                </q-item-section>
                <q-item-section>Сводка</q-item-section>
            </q-item>
        </q-list>

        <div class="structure-panel">
            <template v-if="tab === 'general'">
                <q-card flat bordered class="structure-card">
                    <q-card-section class="structure-card__title">Чипы периода</q-card-section>
                    <q-separator />
                    <q-card-section>
                        <BudgetPeriodChipsSettings :chips="periodChips" :order="periodChipOrder" :colors="chipColors"
                            :accounts="accounts" :catalog="catalog"
                            @update:chips="value => emit('update:periodChips', value)"
                            @update:order="value => emit('update:periodChipOrder', value)"
                            @update:colors="value => emit('update:chipColors', value)" />
                    </q-card-section>
                </q-card>

                <q-card flat bordered class="structure-card">
                    <q-card-section class="structure-card__title structure-title-row">
                        <span class="col">Сберегательные счета</span>
                        <q-btn v-if="accounts.length > 1" flat dense no-caps size="sm"
                            :icon="savingsReorderMode ? 'sym_o_check' : 'sym_o_swap_vert'"
                            :label="savingsReorderMode ? 'Готово' : 'Порядок'"
                            @click="savingsReorderMode = !savingsReorderMode" />
                        <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Счёт"
                            @click="addAccount" />
                    </q-card-section>
                    <q-separator />
                    <q-card-section class="accounts-section">
                        <div v-if="!accounts.length" class="structure-hint">
                            Счетов пока нет. Создайте счёт и привяжите к статье через меню статьи
                        </div>

                        <template v-if="accounts.length">
                            <div class="account-row account-row--head">
                                <span>Счёт</span>
                                <span>Начальный остаток</span>
                                <span class="account-head-with-help">
                                    Сейчас
                                    <q-icon name="sym_o_help" size="13px" class="account-help">
                                        <q-tooltip>{{ currentBalanceHint }}</q-tooltip>
                                    </q-icon>
                                </span>
                                <span />
                            </div>

                            <div v-for="(account, index) in accounts" :key="account.id" class="account-row">
                                <div class="account-name-wrap">
                                    <q-input v-model="account.name" dense borderless class="account-name"
                                        placeholder="Название счёта" />
                                    <span class="account-leader" />
                                </div>
                                <div class="account-field">
                                    <span class="account-label">начальный остаток</span>
                                    <MoneyInput v-model="account.initialBalance" dense outlined
                                        class="account-money budget-field" />
                                </div>
                                <div class="account-field account-field--balance">
                                    <span class="account-label">сейчас</span>
                                    <span class="account-balance money-blur" :title="currentBalanceHint">
                                        {{ formatMoney(balanceOf(account.id)) }}
                                    </span>
                                </div>
                                <ReorderControls v-if="savingsReorderMode" :can-up="index > 0"
                                    :can-down="index < accounts.length - 1" @up="moveAccount(account, -1)"
                                    @down="moveAccount(account, 1)" />
                                <q-btn v-else flat round dense size="sm" icon="sym_o_delete" class="account-delete"
                                    @click="removeAccount(account)">
                                    <q-tooltip>Удалить счёт</q-tooltip>
                                </q-btn>
                            </div>
                        </template>
                    </q-card-section>
                </q-card>
            </template>

            <template v-else-if="tab === 'allocations'">
                <q-card flat bordered class="structure-card">
                    <q-card-section class="structure-card__title structure-title-row">
                        <span class="col">Постоянные статьи</span>
                        <q-btn v-if="archivedCount > 0 || showArchived" flat round dense size="sm"
                            class="archive-visibility"
                            :icon="showArchived ? 'sym_o_visibility_off' : 'sym_o_visibility'"
                            :aria-label="showArchived ? 'Скрыть архивные статьи' : 'Показать архивные статьи'"
                            @click="showArchived = !showArchived">
                            <q-tooltip>
                                {{ showArchived ? 'Скрыть архивные' : `Показать архивные (${archivedCount})` }}
                            </q-tooltip>
                        </q-btn>
                        <q-btn v-if="catalog.length > 1" flat dense no-caps size="sm"
                            :icon="catalogReorderMode ? 'sym_o_check' : 'sym_o_swap_vert'"
                            :label="catalogReorderMode ? 'Готово' : 'Порядок'"
                            @click="catalogReorderMode = !catalogReorderMode" />
                        <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Статья"
                            @click="addCatalogCategory" />
                    </q-card-section>
                    <q-separator />
                    <q-card-section>
                        <div class="structure-hint">
                            Новые периоды начинаются с отмеченных статей. Правки здесь не меняют уже созданные
                            периоды: их статьи редактируются прямо в приходе
                        </div>
                        <BudgetCatalogRows v-if="catalogReady" :categories="catalog" :accounts="accounts"
                            :ensure-account="ensureAccount" :usage-of="usageOf" :show-archived="showArchived"
                            :reorder-mode="catalogReorderMode" />
                    </q-card-section>
                </q-card>

                <q-card flat bordered class="structure-card">
                    <q-card-section class="structure-card__title">Отображение</q-card-section>
                    <q-separator />
                    <q-card-section class="display-settings">
                        <q-toggle dense :model-value="showCategoryPercents" label="Проценты у статей"
                            @update:model-value="value => emit('update:showCategoryPercents', value)" />
                        <q-toggle dense :model-value="showSubcategoryPercents" label="Проценты у подстатей"
                            @update:model-value="value => emit('update:showSubcategoryPercents', value)" />
                    </q-card-section>
                </q-card>

                <q-card id="row-labels-settings" flat bordered class="structure-card">
                    <q-card-section class="structure-card__title">Метки статей</q-card-section>
                    <q-separator />
                    <q-card-section>
                        <BudgetRowLabelsSettings :labels="rowLabels"
                            @update:labels="value => emit('update:rowLabels', value)" />
                    </q-card-section>
                </q-card>

                <q-card v-if="migrationCandidates.length" flat bordered class="structure-card">
                    <q-card-section class="structure-card__title">Ручные пополнения без статьи</q-card-section>
                    <q-separator />
                    <q-card-section class="q-gutter-y-sm">
                        <div class="structure-hint">
                            У этих счетов взносы записаны как ручная дельта: свободный остаток периода
                            не виден в распределениях. Можно превратить счёт в верхнеуровневую статью —
                            свободный остаток переедет в распределение, а баланс счёта не изменится.
                        </div>
                        <div v-for="account in migrationCandidates" :key="account.id" class="migration-row">
                            <div class="migration-row__name">
                                <q-icon name="sym_o_savings" size="15px" />
                                <span>{{ account.name }}</span>
                            </div>
                            <span class="migration-row__sum">
                                дельта <span class="money-blur">{{ formatMoney(unrepresentedDelta(account.id)) }}</span>
                            </span>
                            <q-btn outline dense no-caps color="primary" label="Превратить в статью"
                                @click="emit('migrate-account', account)" />
                        </div>
                    </q-card-section>
                </q-card>
            </template>

            <template v-else>
                <q-card flat bordered class="structure-card">
                    <q-card-section>
                        <SummaryViewSettings :columns="summaryColumns" :accounts="accounts"
                            :catalog="catalog" :views="summaryViews" :overrides="summaryViewOverrides"
                            :selected-view-id="selectedViewId"
                            @update:columns="value => emit('update:summaryColumns', value)"
                            @update:views="value => emit('update:summaryViews', value)"
                            @update:overrides="value => emit('update:summaryViewOverrides', value)"
                            @update:selected-view-id="value => emit('update:selectedViewId', value)" />
                    </q-card-section>
                </q-card>
            </template>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQuasar } from 'quasar';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import BudgetCatalogRows from './BudgetCatalogRows.vue';
import BudgetPeriodChipsSettings from './BudgetPeriodChipsSettings.vue';
import BudgetRowLabelsSettings from './BudgetRowLabelsSettings.vue';
import SummaryViewSettings from './SummaryViewSettings.vue';
import ReorderControls from './ReorderControls.vue';
import { calcSavingsBalanceNow, isSavingsAccountUsed, listLeaves } from 'src/domain/budget/calc';
import { countPeriodsUsingDefinition } from 'src/domain/budget/catalog';
import { findCurrentPeriodId } from 'src/domain/budget/periods';
import {
    listSavingsArticleMigrationCandidates,
    sumUnrepresentedSavingsDelta,
} from 'src/domain/budget/savingsMigration';
import { createBudgetId } from 'src/domain/budget/defaults';
import { formatMoney } from 'src/domain/budget/format';
import { moveById } from 'src/domain/budget/order';
import { budgetStateKey, usePersistentBoolean } from './useBudgetPageState';
import type {
    BudgetCategoryDefinition,
    BudgetPeriodChip,
    BudgetPeriodChipColors,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
    RowLabel,
} from 'src/domain/budget/types';
import type { BudgetPeriodDBData } from 'src/models/database';

const props = defineProps<{
    periods: BudgetPeriodDBData[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    removeAccount: (accountId: string) => void,
    catalog: BudgetCategoryDefinition[],
    catalogReady: boolean,
    showCategoryPercents: boolean,
    showSubcategoryPercents: boolean,
    periodChips: BudgetPeriodChip[],
    periodChipOrder: string[],
    chipColors: BudgetPeriodChipColors,
    rowLabels: RowLabel[],
    currentDate: string,
    tab: 'general' | 'allocations' | 'summary',
    summaryColumns: BudgetSummaryColumn[],
    summaryViews: BudgetSummaryView[],
    summaryViewOverrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
    selectedViewId: string,
}>()

const emit = defineEmits<{
    'update:showCategoryPercents': [value: boolean],
    'update:showSubcategoryPercents': [value: boolean],
    'migrate-account': [account: BudgetSavingsAccount],
    'update:periodChips': [value: BudgetPeriodChip[]],
    'update:periodChipOrder': [value: string[]],
    'update:chipColors': [value: BudgetPeriodChipColors],
    'update:rowLabels': [value: RowLabel[]],
    'update:tab': [value: 'general' | 'allocations' | 'summary'],
    'update:summaryColumns': [value: BudgetSummaryColumn[]],
    'update:summaryViews': [value: BudgetSummaryView[]],
    'update:summaryViewOverrides': [value: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>],
    'update:selectedViewId': [value: string],
}>()

const $q = useQuasar()
const { state: showArchived } = usePersistentBoolean({
    key: () => budgetStateKey('structure', 'show-archived'),
    defaultValue: () => false,
})
const catalogReorderMode = ref(false)
const savingsReorderMode = ref(false)
const balances = computed(() => {
    const result: Record<string, number> = {}
    for (const account of props.accounts) {
        result[account.id] = calcSavingsBalanceNow(props.periods, account, props.currentDate)
    }
    return result
})
const balanceOf = (accountId: string) => balances.value[accountId] ?? 0

const currentPeriod = computed(() => {
    const id = findCurrentPeriodId(props.periods, props.currentDate)
    return props.periods.find(period => period._id === id)
})
const currentBalanceHint = computed(() => currentPeriod.value
    ? `Начальный остаток + распределения и доп. пополнения по текущий период включительно (${currentPeriod.value.label})`
    : 'Периоды ещё не начались — показан начальный остаток')

const migrationCandidates = computed(() =>
    listSavingsArticleMigrationCandidates(props.periods, props.accounts))
const unrepresentedDelta = (accountId: string) =>
    sumUnrepresentedSavingsDelta(props.periods, accountId)

const usageOf = (definitionId: string) =>
    countPeriodsUsingDefinition(props.periods, definitionId, props.catalog)

const archivedCount = computed(() => props.catalog.reduce((total, definition) =>
    total
    + (definition.archived === true ? 1 : 0)
    + definition.children.filter(child => child.archived === true).length, 0))

const addCatalogCategory = () => {
    props.catalog.push({ id: createBudgetId(), name: '', inDefault: true, children: [] })
}

const moveAccount = (account: BudgetSavingsAccount, delta: number) => {
    moveById(props.accounts, account.id, delta)
}

const addAccount = () => {
    $q.dialog({
        title: 'Новый сберегательный счёт',
        prompt: {
            model: '',
            type: 'text',
            isValid: value => !!String(value).trim(),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Создать', color: 'primary', flat: true },
        persistent: true,
    }).onOk((name: string) => { props.ensureAccount(String(name).trim()) })
}

const removeAccount = (account: BudgetSavingsAccount) => {
    if (isSavingsAccountUsed(props.periods, account.id) || isAccountLinked(account.id)) {
        $q.notify({
            type: 'warning',
            message: 'Счёт используется в периодах или каталоге. Сначала отвяжите его от статей.',
        })
        return
    }

    $q.dialog({
        title: 'Удалить сберегательный счёт?',
        message: `«${account.name}» будет удалён.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => props.removeAccount(account.id))
}

const isAccountLinked = (accountId: string): boolean => {
    const inPeriods = props.periods.some(period => listLeaves(period.categories)
        .some(leaf => leaf.savingsAccountId === accountId))
    if (inPeriods) return true
    return listLeaves(props.catalog)
        .some(leaf => leaf.savingsAccountId === accountId)
}
</script>

<style lang="scss" scoped>
.structure-layout {
    display: flex;
    width: 100%;
    align-items: flex-start;
    gap: 16px;
}

.structure-nav {
    box-sizing: border-box;
    flex: 0 0 190px;
    width: 190px;
    min-width: 190px;
    max-width: 190px;
    padding: 4px 0;
    overflow: hidden;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
}

.structure-nav :deep(.q-item) {
    padding: 8px 14px;
}

.structure-nav__item--active {
    background: #ecfdf5;
    color: #047857;
}

.structure-panel {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: column;
    gap: 12px;
    width: 100%;
}

.structure-card {
    width: 100%;
    border-radius: 10px;
}

.structure-card__title {
    padding: 10px 14px;
    color: #374151;
    font-size: 13px;
    font-weight: 600;
}

.structure-title-row {
    display: flex;
    align-items: center;
    gap: 4px;
}

.archive-visibility {
    color: #6b7280;
}

.structure-hint {
    margin-bottom: 8px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.migration-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 6px 0;
    border-bottom: 1px solid #f1f5f9;
}

.migration-row:last-child {
    border-bottom: none;
}

.migration-row__name {
    display: flex;
    flex: 1 1 160px;
    align-items: center;
    gap: 6px;
    color: #1f2937;
    font-size: 13px;
}

.migration-row__name .q-icon {
    color: #0f766e;
}

.migration-row__sum {
    color: #4b5563;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
}

.display-settings {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 4px;
    padding-bottom: 4px;
}

.accounts-section {
    padding-top: 6px;
}

.account-row {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) 128px 120px 32px;
    gap: 12px;
    align-items: center;
    justify-content: stretch;
    padding: 5px 0;
    border-bottom: 1px solid #f1f5f9;
}

.account-row--head {
    min-height: 24px;
    padding-bottom: 2px;
    color: #9ca3af;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.account-row--head span:nth-child(2),
.account-row--head span:nth-child(3) {
    text-align: right;
}

.account-head-with-help {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    width: 100%;
}

.account-help {
    color: #9ca3af;
    cursor: help;
}

.account-name-wrap {
    display: flex;
    align-items: center;
    min-width: 0;
}

.account-name {
    flex: 0 0 auto;
    width: min(240px, 100%);
    font-size: 13px;
}

.account-leader {
    flex: 1 1 auto;
    min-width: 16px;
    margin-left: 8px;
    border-bottom: 1px dotted #d5dbe3;
}

.account-balance {
    color: #111827;
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.account-money {
    width: 100%;
    max-width: 128px;
}

.account-money :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.account-money :deep(.q-field__marginal) {
    height: 30px;
}

.account-money :deep(input) {
    font-size: 12.5px;
}

.account-field {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
}

.account-label {
    display: none;
    color: #9ca3af;
    font-size: 10px;
}

.account-delete {
    color: #b91c1c;
}

@media (max-width: 767px) {
    .structure-layout {
        flex-direction: column;
    }

    .structure-nav {
        display: flex;
        flex: none;
        width: 100%;
        min-width: 0;
        max-width: none;
        overflow-x: auto;
    }

    .structure-nav :deep(.q-item) {
        flex: 0 0 auto;
        padding: 6px 10px;
    }

    .structure-nav :deep(.q-item__section--avatar) {
        display: none;
    }

    .account-row {
        grid-template-columns: minmax(0, 1fr) 28px;
        justify-content: stretch;
        row-gap: 4px;
    }

    .account-row--head {
        display: none;
    }

    .account-name-wrap {
        grid-column: 1 / 2;
        grid-row: 1;
    }

    .account-name {
        width: 100%;
        max-width: none;
    }

    .account-leader {
        display: none;
    }

    .account-field {
        grid-column: 1 / 3;
    }

    .account-label {
        display: block;
    }

    .account-balance {
        text-align: left;
    }

    .account-delete {
        grid-column: 2 / 3;
        grid-row: 1;
    }
}
</style>
