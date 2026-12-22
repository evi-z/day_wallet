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
                    <q-card-section class="row items-center no-wrap q-gutter-x-md">
                        <div class="col">
                            <div class="text-subtitle2">Финансовый месяц</div>
                            <div class="text-caption text-grey-7">В коротком месяце берём последний день.
                                Настройка влияет только на подсказки для новых периодов.</div>
                        </div>
                        <q-select dense outlined style="width: 150px" label="Начало месяца"
                            :model-value="cycle" :options="Array.from({ length: 31 }, (_,i) => i+1)"
                            suffix="числа" @update:model-value="emit('update:cycle', $event)" />
                    </q-card-section>
                </q-card>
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
import BudgetCatalogRows from './BudgetCatalogRows.vue';
import BudgetPeriodChipsSettings from './BudgetPeriodChipsSettings.vue';
import BudgetRowLabelsSettings from './BudgetRowLabelsSettings.vue';
import SummaryViewSettings from './SummaryViewSettings.vue';
import { countPeriodsUsingDefinition } from 'src/domain/budget/catalog';
import {
    listSavingsArticleMigrationCandidates,
    sumUnrepresentedSavingsDelta,
} from 'src/domain/budget/savingsMigration';
import { createBudgetId } from 'src/domain/budget/defaults';
import { formatMoney } from 'src/domain/budget/format';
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
    cycle: number,
    periods: BudgetPeriodDBData[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    catalog: BudgetCategoryDefinition[],
    catalogReady: boolean,
    showCategoryPercents: boolean,
    showSubcategoryPercents: boolean,
    periodChips: BudgetPeriodChip[],
    periodChipOrder: string[],
    chipColors: BudgetPeriodChipColors,
    rowLabels: RowLabel[],
    tab: 'general' | 'allocations' | 'summary',
    summaryColumns: BudgetSummaryColumn[],
    summaryViews: BudgetSummaryView[],
    summaryViewOverrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
    selectedViewId: string,
}>()

const emit = defineEmits<{
    'update:cycle': [value: number],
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

const { state: showArchived } = usePersistentBoolean({
    key: () => budgetStateKey('structure', 'show-archived'),
    defaultValue: () => false,
})
const catalogReorderMode = ref(false)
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
}
</style>
