<template>
    <section class="summary-columns-settings">
        <div class="summary-columns-settings__head">
            <div>
                <div class="summary-columns-settings__title">Колонки сводки</div>
                <div class="summary-columns-settings__hint">
                    Колонка — это показатель, постоянная статья каталога или сберегательный счёт.
                    Название можно переопределить, а порядок строк задаёт порядок колонок в сводке.
                </div>
            </div>
            <SummaryViewsManager :views="views" :overrides="overrides" :columns="columns"
                :accounts="accounts" :catalog="catalog"
                @update:views="emit('update:views', $event)"
                @update:overrides="emit('update:overrides', $event)"
                @apply="applyViewColumns" />
        </div>

        <SummaryColumnsEditor :columns="columns" :accounts="accounts" :catalog="catalog"
            @update:columns="emit('update:columns', $event)" />
    </section>
</template>

<script setup lang="ts">
import { useQuasar } from 'quasar'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
} from 'src/domain/budget/types'
import SummaryColumnsEditor from './SummaryColumnsEditor.vue'
import SummaryViewsManager from './SummaryViewsManager.vue'

const props = defineProps<{
    columns: BudgetSummaryColumn[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    views: BudgetSummaryView[],
    overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
}>()

const emit = defineEmits<{
    'update:columns': [columns: BudgetSummaryColumn[]],
    'update:views': [views: BudgetSummaryView[]],
    'update:overrides': [overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>],
}>()

const $q = useQuasar()

const applyViewColumns = (columns: BudgetSummaryColumn[], name: string) => {
    if (JSON.stringify(columns) === JSON.stringify(props.columns)) return
    const previous = props.columns.map(column => ({ ...column }))
    emit('update:columns', columns)
    $q.notify({
        message: `Вид «${name}» применён`,
        timeout: 6000,
        actions: [{
            label: 'Отменить',
            color: 'white',
            handler: () => emit('update:columns', previous),
        }],
    })
}
</script>

<style lang="scss" scoped>
.summary-columns-settings {
    display: flex;
    width: 100%;
    flex-direction: column;
    gap: 10px;
}

.summary-columns-settings__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
}

.summary-columns-settings__title {
    color: #374151;
    font-size: 13px;
    font-weight: 600;
}

.summary-columns-settings__hint {
    max-width: 720px;
    margin-top: 2px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}
</style>
