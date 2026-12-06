<template>
    <div class="summary-views-manager">
        <q-btn flat dense no-caps icon="sym_o_view_column" label="Виды" @click="viewsOpen = true">
            <q-tooltip>Готовые и свои виды сводки</q-tooltip>
        </q-btn>

        <SummaryViewsDialog v-model="viewsOpen" :rules="rules" :views="views"
            :overrides="overrides" :columns-count="columns.length"
            @apply-rule="applyRule" @configure-rule="configureRule" @copy-rule="copyRule"
            @apply-view="applyView" @edit-view="editView" @copy-view="copyView"
            @delete-view="confirmDelete" @save-current="saveCurrent" />

        <SummaryRuleViewEditor v-model="ruleEditorOpen" :rule="editingRule"
            :accounts="accounts" :catalog="catalog"
            :override="editingRule ? overrides[editingRule.id] : undefined"
            @save="saveRuleOverride" />

        <SummaryViewEditor v-model="viewEditorOpen" :view="editingView" :views="views"
            :rules="rules" :accounts="accounts" :catalog="catalog"
            @save="saveView" @delete="confirmDelete" />
    </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useQuasar } from 'quasar'
import { createBudgetId } from 'src/domain/budget/defaults'
import {
    BUDGET_SUMMARY_RULES,
    cloneSummaryView,
    createSummaryRuleColumns,
    createSummaryView,
    type BudgetSummaryRule,
} from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumn,
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
} from 'src/domain/budget/types'
import SummaryRuleViewEditor from './SummaryRuleViewEditor.vue'
import SummaryViewEditor from './SummaryViewEditor.vue'
import SummaryViewsDialog from './SummaryViewsDialog.vue'

const props = defineProps<{
    views: BudgetSummaryView[],
    overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
    columns: BudgetSummaryColumn[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
}>()

const emit = defineEmits<{
    'update:views': [views: BudgetSummaryView[]],
    'update:overrides': [overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>],
    apply: [columns: BudgetSummaryColumn[], name: string],
}>()

const $q = useQuasar()
const rules = BUDGET_SUMMARY_RULES

const viewsOpen = ref(false)
const ruleEditorOpen = ref(false)
const editingRule = ref<BudgetSummaryRule | null>(null)
const viewEditorOpen = ref(false)
const editingView = ref<BudgetSummaryView | null>(null)

const applyRule = (rule: BudgetSummaryRule) => {
    emit(
        'apply',
        createSummaryRuleColumns(rule.id, props.accounts, props.catalog, props.overrides[rule.id]),
        rule.name,
    )
    viewsOpen.value = false
}

const applyView = (view: BudgetSummaryView) => {
    emit('apply', view.columns.map(column => ({ ...column })), view.name)
    viewsOpen.value = false
}

const configureRule = (rule: BudgetSummaryRule) => {
    editingRule.value = rule
    ruleEditorOpen.value = true
    viewsOpen.value = false
}

const copyRule = (rule: BudgetSummaryRule) => {
    editingView.value = createSummaryView({
        id: createBudgetId(),
        name: `Копия «${rule.name}»`,
        columns: createSummaryRuleColumns(
            rule.id,
            props.accounts,
            props.catalog,
            props.overrides[rule.id],
        ),
    })
    viewEditorOpen.value = true
    viewsOpen.value = false
}

const editView = (view: BudgetSummaryView) => {
    editingView.value = view
    viewEditorOpen.value = true
    viewsOpen.value = false
}

const copyView = (view: BudgetSummaryView) => {
    editingView.value = cloneSummaryView(view, {
        id: createBudgetId(),
        name: `Копия «${view.name}»`,
    })
    viewEditorOpen.value = true
    viewsOpen.value = false
}

const saveCurrent = () => {
    editingView.value = createSummaryView({
        id: createBudgetId(),
        name: 'Мой вид',
        columns: props.columns,
    })
    viewEditorOpen.value = true
    viewsOpen.value = false
}

const saveRuleOverride = (
    ruleId: BudgetSummaryRuleId,
    override: BudgetSummaryRuleOverride | undefined,
) => {
    const next = { ...props.overrides }
    if (override) next[ruleId] = override
    else delete next[ruleId]
    emit('update:overrides', next)
    viewsOpen.value = true
}

const saveView = (view: BudgetSummaryView) => {
    const exists = props.views.some(item => item.id === view.id)
    emit('update:views', exists
        ? props.views.map(item => item.id === view.id ? view : item)
        : [...props.views, view])
    editingView.value = null
    viewsOpen.value = true
}

const confirmDelete = (view: BudgetSummaryView) => {
    $q.dialog({
        title: 'Удалить вид?',
        message: `«${view.name}» будет удалён. Колонки сводки не изменятся.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => {
        emit('update:views', props.views.filter(item => item.id !== view.id))
        if (editingView.value?.id === view.id) {
            editingView.value = null
            viewEditorOpen.value = false
        }
        viewsOpen.value = true
    })
}
</script>

<style lang="scss" scoped>
.summary-views-manager {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
}
</style>
