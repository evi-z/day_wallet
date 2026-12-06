<template>
    <div v-if="columns.length" class="summary-preview">
        <div class="summary-preview__caption">Предпросмотр шапки</div>
        <div class="summary-preview__strip" role="img"
            aria-label="Порядок и названия колонок сводки">
            <span class="summary-preview__period">Период</span>
            <span v-for="column in columns" :key="column.id" class="summary-preview__cell"
                :class="{ 'is-missing': meta(column).missing }" :title="meta(column).hint">
                <q-icon :name="icon(column)" size="14px" class="summary-preview__icon" />
                <span class="summary-preview__label">{{ meta(column).label }}</span>
                <span v-if="column.display === 'percent'" class="summary-preview__mode">%</span>
                <span v-else-if="column.display === 'both'" class="summary-preview__mode">∑ + %</span>
            </span>
        </div>
    </div>
</template>

<script setup lang="ts">
import { resolveSummaryColumnLabel } from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
} from 'src/domain/budget/types'

const props = defineProps<{
    columns: BudgetSummaryColumn[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
}>()

const meta = (column: BudgetSummaryColumn) =>
    resolveSummaryColumnLabel({ ...column, display: 'amount' }, props.catalog, props.accounts)

const icon = (column: BudgetSummaryColumn): string => {
    if (column.kind === 'category') return 'sym_o_label'
    if (column.kind.startsWith('savings')) return 'sym_o_savings'
    if (column.kind === 'income') return 'sym_o_trending_up'
    if (column.kind === 'allocated') return 'sym_o_receipt_long'
    return 'sym_o_account_balance_wallet'
}
</script>

<style lang="scss" scoped>
.summary-preview {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.summary-preview__caption {
    color: #9ca3af;
    font-size: 10px;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.summary-preview__strip {
    display: flex;
    overflow-x: auto;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fafafa;
}

.summary-preview__period {
    position: sticky;
    left: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    padding: 7px 12px;
    border-right: 1px solid #e5e7eb;
    background: #f3f4f6;
    color: #6b7280;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
}

.summary-preview__cell {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 7px 10px;
    border-right: 1px solid #f1f5f9;
    color: #374151;
    font-size: 11.5px;
    white-space: nowrap;
}

.summary-preview__cell:last-child {
    border-right: none;
}

.summary-preview__cell.is-missing,
.summary-preview__cell.is-missing .summary-preview__icon {
    color: #b45309;
}

.summary-preview__icon {
    flex: 0 0 auto;
    color: #0f766e;
}

.summary-preview__label {
    overflow: hidden;
    max-width: 160px;
    text-overflow: ellipsis;
}

.summary-preview__mode {
    padding: 0 4px;
    border-radius: 4px;
    background: #ecfdf5;
    color: #047857;
    font-size: 9.5px;
    font-weight: 600;
}
</style>
