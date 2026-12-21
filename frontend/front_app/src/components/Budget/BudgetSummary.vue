<template>
    <div class="summary">
        <div class="summary-toolbar">
            <span class="summary-caption">Динамика по периодам</span>
            <q-btn v-if="columns.length" flat dense round color="primary" icon="sym_o_visibility"
                aria-label="Видимость колонок">
                <q-tooltip>Видимость колонок</q-tooltip>
                <q-menu anchor="bottom right" self="top right">
                    <q-list dense class="q-py-xs" style="min-width: 210px; max-width: 90vw">
                        <q-item v-for="column in columns" :key="column.id" clickable
                            role="menuitemcheckbox" :aria-checked="!column.hidden"
                            @click="emit('toggleColumn', column.id)">
                            <q-item-section avatar>
                                <q-icon :name="column.hidden ? 'sym_o_visibility_off' : 'sym_o_visibility'"
                                    :color="column.hidden ? 'grey' : 'primary'" size="18px" />
                            </q-item-section>
                            <q-item-section>{{ resolveSummaryColumnLabel(column, catalog, accounts).label }}</q-item-section>
                        </q-item>
                    </q-list>
                </q-menu>
            </q-btn>
            <q-btn flat dense no-caps color="primary" icon="sym_o_view_column" label="Колонки"
                @click="emit('configure')">
                <q-tooltip>Колонки настраиваются в «Параметрах»</q-tooltip>
            </q-btn>
        </div>

        <div v-if="!periods.length" class="summary-empty">
            Сводка появится, когда будет хотя бы один период.
        </div>

        <div v-else-if="!hasColumns" class="summary-empty">
            <div class="summary-empty__title">{{ columns.length ? 'Все колонки скрыты' : 'Колонки сводки не настроены' }}</div>
            <div class="summary-empty__text">
                <template v-if="columns.length">Нажмите на глазок над таблицей и выберите колонки.</template>
                <template v-else>Добавьте доход, постоянные статьи или сберегательные счета, чтобы видеть динамику.</template>
            </div>
            <q-btn unelevated no-caps color="primary" icon="sym_o_view_column" label="Настроить колонки"
                @click="emit('configure')" />
        </div>

        <template v-else>
            <div class="summary-scroll">
                <table class="summary-table">
                    <thead>
                        <tr>
                            <th class="period-col">Период</th>
                            <th v-for="column in report.columns" :key="column.id"
                                :colspan="headerSpan(column)"
                                :class="headerClass(column)">
                                <span class="summary-th">
                                    <q-icon v-if="column.savings" name="sym_o_savings" size="13px"
                                        class="summary-th__icon" />
                                    <span class="summary-th__label">{{ column.label }}</span>
                                    <q-tooltip>{{ column.hint }}</q-tooltip>
                                </span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in report.rows" :key="row.periodId"
                            :class="{ 'is-current': row.isCurrent }">
                            <td class="period-col">
                                <span class="period-label">{{ row.label }}</span>
                                <span v-if="row.isCurrent" class="period-current">сейчас</span>
                            </td>
                            <template v-for="column in report.columns" :key="column.id">
                                <td v-for="part in columnParts(column)" :key="`${column.id}-${part}`"
                                    :class="cellClass(row, column, part)"
                                    :title="cellHint(row, column, part)">
                                    <span :class="{ 'money-blur': part === 'amount' && !column.missing }">
                                        {{ cell(row, column, part) }}
                                    </span>
                                </td>
                            </template>
                        </tr>
                    </tbody>
                    <tfoot>
                        <tr>
                            <td class="period-col summary-total-label">Итого</td>
                            <template v-for="column in report.columns" :key="column.id">
                                <td v-for="part in columnParts(column)" :key="`${column.id}-${part}`"
                                    :class="totalClass(column, part)" :title="totalHint(column)">
                                    <span :class="{ 'money-blur': part === 'amount' && !column.missing }">
                                        {{ total(column, part) }}
                                    </span>
                                </td>
                            </template>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </template>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { formatMoney, formatPercent } from 'src/domain/budget/format';
import {
    calcBudgetSummaryTable,
    resolveSummaryColumnLabel,
    type BudgetSummaryColumnView,
    type BudgetSummaryRow,
} from 'src/domain/budget/summary';
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
} from 'src/domain/budget/types';
import type { BudgetPeriodDBData } from 'src/models/database';

const props = defineProps<{
    periods: BudgetPeriodDBData[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    columns: BudgetSummaryColumn[],
    currentPeriodId?: string,
}>()

const emit = defineEmits<{
    configure: []
    toggleColumn: [id: string]
}>()

const report = computed(() => calcBudgetSummaryTable(
    props.periods,
    props.accounts,
    props.catalog,
    props.columns,
    props.currentPeriodId,
))

const hasColumns = computed(() => report.value.columns.length > 0)

type SummaryCellPart = 'amount' | 'percent'

const columnParts = (column: BudgetSummaryColumnView): SummaryCellPart[] => {
    if (column.display === 'percent') return ['percent']
    if (column.display === 'both') return ['amount', 'percent']
    return ['amount']
}

const headerSpan = (column: BudgetSummaryColumnView): number =>
    column.display === 'both' ? 2 : 1

const cell = (row: BudgetSummaryRow, column: BudgetSummaryColumnView, part: SummaryCellPart): string => {
    if (column.missing) return '—'
    const value = row.values[column.id] ?? 0
    if (part === 'percent') {
        return value && row.income ? formatPercent(value / row.income * 100) : '—'
    }
    if (column.kind === 'savingsBalance') return formatMoney(value)
    return value ? formatMoney(value) : '—'
}

const cellHint = (
    row: BudgetSummaryRow,
    column: BudgetSummaryColumnView,
    part: SummaryCellPart,
): string | undefined => {
    if (part !== 'percent' || column.missing) return undefined
    return formatMoney(row.values[column.id] ?? 0)
}

const cellClass = (
    row: BudgetSummaryRow,
    column: BudgetSummaryColumnView,
    part: SummaryCellPart,
) => {
    const value = row.values[column.id] ?? 0
    return {
        'is-empty': part === 'amount' && !column.missing && !value && column.kind !== 'savingsBalance',
        'is-amount-part': part === 'amount' && column.display === 'both',
        'is-percent-part': part === 'percent',
        'is-balance': part === 'amount' && column.kind === 'savingsBalance',
        'is-missing': column.missing,
        negative: value < 0,
    }
}

const total = (column: BudgetSummaryColumnView, part: SummaryCellPart): string => {
    if (column.missing) return '—'
    if (part === 'percent') {
        return column.total && report.value.totalIncome
            ? formatPercent(column.total / report.value.totalIncome * 100)
            : '—'
    }
    if (column.kind === 'savingsBalance') return formatMoney(column.total)
    return column.total ? formatMoney(column.total) : '—'
}

const totalClass = (column: BudgetSummaryColumnView, part: SummaryCellPart) => ({
    'is-empty': part === 'amount' && !column.missing && !column.total && column.kind !== 'savingsBalance',
    'is-amount-part': part === 'amount' && column.display === 'both',
    'is-percent-part': part === 'percent',
    'is-balance': part === 'amount' && column.kind === 'savingsBalance',
    'is-missing': column.missing,
    negative: column.total < 0,
})

const totalHint = (column: BudgetSummaryColumnView): string | undefined => {
    if (column.kind !== 'savingsBalance') return undefined
    return 'Остаток на конец последнего периода'
}

const headerClass = (column: BudgetSummaryColumnView) => ({
    'is-savings': column.savings,
    'is-pair': column.display === 'both',
    'is-percent': column.display === 'percent',
    'is-missing': column.missing,
})
</script>

<style lang="scss" scoped>
.summary {
    width: 100%;
}

.summary-toolbar {
    display: flex;
    min-height: 30px;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
}

.summary-caption {
    margin-right: auto;
    color: #6b7280;
    font-size: 12px;
}

.summary-empty {
    padding: 28px 16px;
    border: 1px dashed #d1d5db;
    border-radius: 12px;
    color: #6b7280;
    text-align: center;
}

.summary-empty__title {
    margin-bottom: 4px;
    color: #374151;
    font-size: 14px;
    font-weight: 600;
}

.summary-empty__text {
    margin-bottom: 12px;
    font-size: 12px;
}

.summary-scroll {
    overflow-x: auto;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
    -webkit-overflow-scrolling: touch;
}

.summary-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
}

.summary-table th,
.summary-table td {
    padding: 7px 9px;
    border-bottom: 1px solid #f1f5f9;
    text-align: right;
    white-space: nowrap;
}

.summary-table th {
    color: #6b7280;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    background: #fafafa;
}

.summary-table th.is-savings {
    color: #0f766e;
}

.summary-table th.is-missing {
    color: #b45309;
}

.summary-table th.is-pair {
    text-align: center;
}

.summary-table th.is-pair .summary-th {
    justify-content: center;
}

.summary-table td.is-amount-part {
    border-right: 1px solid #f1f5f9;
}

.summary-table td.is-percent-part {
    background: #fcfcfd;
    color: #6b7280;
}

.summary-th {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 180px;
}

.summary-th__icon {
    flex: 0 0 auto;
    vertical-align: -2px;
}

.summary-th__label {
    overflow: hidden;
    text-overflow: ellipsis;
}

.summary-table .period-col {
    position: sticky;
    left: 0;
    z-index: 1;
    min-width: 160px;
    text-align: left;
    background: #fff;
}

.summary-table th.period-col {
    background: #fafafa;
    color: #6b7280;
}

.summary-table td.period-col {
    color: #1f2937;
    font-weight: 500;
}

.period-label {
    display: inline-block;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: middle;
}

.period-current {
    display: inline-block;
    margin-left: 6px;
    padding: 0 5px;
    border-radius: 999px;
    background: #ecfdf5;
    color: #047857;
    font-size: 9px;
    font-weight: 600;
    line-height: 15px;
    text-transform: lowercase;
    vertical-align: 1px;
}

.summary-table tbody tr.is-current td {
    background: #f6fdf9;
}

.summary-table tbody tr.is-current td.period-col {
    background: #f6fdf9;
    box-shadow: inset 3px 0 0 #059669;
}

.summary-table tbody tr.is-current .period-label {
    color: #065f46;
    font-weight: 600;
}

.summary-table .is-empty {
    color: #c0c6cf;
}

.summary-table .is-balance {
    color: #1f2937;
    font-weight: 500;
}

.summary-table .is-percent {
    color: #4b5563;
}

.summary-table .is-missing {
    color: #b45309;
}

.summary-table .negative {
    color: #b91c1c;
}

.summary-table tfoot td {
    border-top: 1px solid #e5e7eb;
    border-bottom: none;
    background: #fafafa;
    font-weight: 600;
}

.summary-table tfoot td.period-col {
    background: #fafafa;
}

.summary-total-label {
    color: #374151;
    font-size: 10.5px;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

@media (max-width: 599px) {
    .summary-caption {
        display: none;
    }

    .summary-table th,
    .summary-table td {
        padding: 6px 8px;
    }

    .summary-table .period-col {
        min-width: 130px;
    }

    .summary-th {
        max-width: 120px;
    }
}
</style>
