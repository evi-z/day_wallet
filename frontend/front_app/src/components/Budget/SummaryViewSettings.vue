<template>
    <section class="summary-view-settings">
        <div class="summary-view-settings__head">
            <div class="summary-view-settings__title">Вид сводки</div>
            <div class="summary-view-settings__hint">
                Готовые виды — правила: состав берётся из текущих счетов и статей, меняются порядок
                и вывод. Мои виды — снимки колонок, их можно менять целиком. Изменения сразу видны
                в Сводке.
            </div>
        </div>

        <div class="summary-view-settings__toolbar">
            <q-select class="summary-view-settings__select" :model-value="selectedViewId"
                :options="viewOptions" emit-value map-options dense outlined options-dense
                @update:model-value="value => emit('update:selectedViewId', value)">
                <template #option="scope">
                    <q-item v-bind="scope.itemProps">
                        <q-item-section v-if="scope.opt.header">
                            <q-item-label caption>{{ scope.opt.label }}</q-item-label>
                        </q-item-section>
                        <template v-else>
                            <q-item-section avatar>
                                <q-icon :name="scope.opt.icon" size="18px" />
                            </q-item-section>
                            <q-item-section>
                                <q-item-label>{{ scope.opt.label }}</q-item-label>
                            </q-item-section>
                        </template>
                    </q-item>
                </template>
            </q-select>

            <div class="summary-view-settings__actions">
                <q-btn flat dense no-caps icon="sym_o_add" label="Новый" @click="newView" />
                <q-btn flat dense no-caps
                    :icon="isWorking ? 'sym_o_bookmark_add' : 'sym_o_content_copy'"
                    :label="isWorking ? 'Сохранить как вид' : 'Копировать'"
                    @click="copySelected" />
                <q-btn v-if="manualView" flat dense no-caps icon="sym_o_delete"
                    color="negative" label="Удалить">
                    <q-menu>
                        <q-list style="min-width: 220px">
                            <q-item>
                                <q-item-section>Удалить вид «{{ manualView.name }}»?</q-item-section>
                            </q-item>
                            <q-item clickable @click="removeSelected">
                                <q-item-section class="text-negative">Удалить</q-item-section>
                            </q-item>
                        </q-list>
                    </q-menu>
                </q-btn>
                <q-btn v-if="rule" flat dense no-caps icon="sym_o_restart_alt" label="Сбросить"
                    :disable="!hasRuleOverride" @click="resetRule" />
            </div>
        </div>

        <q-input v-if="manualView" v-model="nameDraft" dense outlined maxlength="60"
            label="Название вида" class="summary-view-settings__name"
            :error="!!nameError" :error-message="nameError"
            @blur="commitName" @keyup.enter="commitName" />

        <SummaryRuleSlotsEditor v-if="rule" :rule="rule" :accounts="accounts" :catalog="catalog"
            :override="ruleOverride" @update:override="setRuleOverride" />

        <SummaryColumnsEditor v-else :columns="editorColumns" :accounts="accounts"
            :catalog="catalog" @update:columns="setEditorColumns" />
    </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { createBudgetId } from 'src/domain/budget/defaults'
import {
    BUDGET_SUMMARY_RULES,
    SUMMARY_VIEW_WORKING,
    createSummaryRuleColumns,
    createSummaryView,
    isSummaryViewNameTaken,
    parseSummaryViewSelection,
    summaryManualViewId,
    summaryRuleViewId,
    uniqueSummaryViewName,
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
import SummaryColumnsEditor from './SummaryColumnsEditor.vue'
import SummaryRuleSlotsEditor from './SummaryRuleSlotsEditor.vue'

type ViewOption = {
    label: string
    value: string
    icon?: string
    header?: boolean
    disable?: boolean
}

const props = defineProps<{
    columns: BudgetSummaryColumn[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
    views: BudgetSummaryView[],
    overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
    selectedViewId: string,
}>()

const emit = defineEmits<{
    'update:columns': [columns: BudgetSummaryColumn[]],
    'update:views': [views: BudgetSummaryView[]],
    'update:overrides': [overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>],
    'update:selectedViewId': [value: string],
}>()

const rules = BUDGET_SUMMARY_RULES
const selection = computed(() => parseSummaryViewSelection(props.selectedViewId))
const rule = computed(() => {
    const current = selection.value
    if (current.kind !== 'rule') return undefined
    return rules.find(item => item.id === current.ruleId)
})
const manualView = computed(() => {
    const current = selection.value
    if (current.kind !== 'view') return undefined
    return props.views.find(item => item.id === current.viewId)
})
const isWorking = computed(() => selection.value.kind === 'working')
const ruleOverride = computed(() => rule.value ? props.overrides[rule.value.id] : undefined)
const hasRuleOverride = computed(() => {
    const override = ruleOverride.value
    return !!override && (
        (override.order?.length ?? 0) > 0
        || Object.keys(override.display ?? {}).length > 0
    )
})

const editorColumns = computed(() => manualView.value?.columns ?? props.columns)

const ruleIcon = (ruleId: BudgetSummaryRuleId): string => {
    if (ruleId === 'savings') return 'sym_o_savings'
    if (ruleId === 'articles') return 'sym_o_label'
    return 'sym_o_view_column'
}

const viewOptions = computed<ViewOption[]>(() => {
    const options: ViewOption[] = [
        { label: 'Текущий вид', value: SUMMARY_VIEW_WORKING, icon: 'sym_o_tune' },
        { label: 'Готовые виды', value: '__rules', header: true, disable: true },
        ...rules.map(item => ({
            label: item.name,
            value: summaryRuleViewId(item.id),
            icon: ruleIcon(item.id),
        })),
        { label: 'Мои виды', value: '__views', header: true, disable: true },
    ]
    if (!props.views.length) {
        options.push({
            label: 'Пока нет своих видов',
            value: '__empty',
            header: true,
            disable: true,
        })
    } else {
        options.push(...props.views.map(view => ({
            label: view.name,
            value: summaryManualViewId(view.id),
            icon: 'sym_o_bookmark',
        })))
    }
    return options
})

const nameDraft = ref('')

watch(() => manualView.value?.id, () => {
    nameDraft.value = manualView.value?.name ?? ''
}, { immediate: true })

const nameError = computed(() => {
    if (!manualView.value) return ''
    if (!nameDraft.value.trim()) return 'Введите название'
    if (isSummaryViewNameTaken(
        nameDraft.value,
        props.views,
        rules,
        manualView.value.id,
    )) return 'Такое название уже есть'
    return ''
})

const commitName = () => {
    const view = manualView.value
    if (!view || nameError.value) return
    const name = nameDraft.value.trim()
    if (name === view.name) return
    emit('update:views', props.views.map(item => item.id === view.id
        ? { ...item, name, updatedAt: new Date().toISOString() }
        : item))
}

const newView = () => {
    const view = createSummaryView({
        id: createBudgetId(),
        name: uniqueSummaryViewName('Мой вид', props.views, rules),
        columns: [],
    })
    emit('update:views', [...props.views, view])
    emit('update:selectedViewId', summaryManualViewId(view.id))
}

const copySelected = () => {
    let columns: BudgetSummaryColumn[]
    let base: string
    if (rule.value) {
        columns = createSummaryRuleColumns(
            rule.value.id,
            props.accounts,
            props.catalog,
            props.overrides[rule.value.id],
        )
        base = `Копия «${rule.value.name}»`
    } else if (manualView.value) {
        columns = manualView.value.columns.map(column => ({ ...column }))
        base = `Копия «${manualView.value.name}»`
    } else {
        columns = props.columns.map(column => ({ ...column }))
        base = 'Мой вид'
    }
    const view = createSummaryView({
        id: createBudgetId(),
        name: uniqueSummaryViewName(base, props.views, rules),
        columns,
    })
    emit('update:views', [...props.views, view])
    emit('update:selectedViewId', summaryManualViewId(view.id))
}

const removeSelected = () => {
    const view = manualView.value
    if (!view) return
    emit('update:views', props.views.filter(item => item.id !== view.id))
    emit('update:selectedViewId', SUMMARY_VIEW_WORKING)
}

const setEditorColumns = (columns: BudgetSummaryColumn[]) => {
    const view = manualView.value
    if (!view) {
        emit('update:columns', columns)
        return
    }
    emit('update:views', props.views.map(item => item.id === view.id
        ? { ...item, columns: columns.map(column => ({ ...column })), updatedAt: new Date().toISOString() }
        : item))
}

const setRuleOverride = (override: BudgetSummaryRuleOverride | undefined) => {
    const currentRule = rule.value
    if (!currentRule) return
    const next = { ...props.overrides }
    if (override) next[currentRule.id] = override
    else delete next[currentRule.id]
    emit('update:overrides', next)
}

const resetRule = () => {
    setRuleOverride(undefined)
}
</script>

<style lang="scss" scoped>
.summary-view-settings {
    display: flex;
    width: 100%;
    flex-direction: column;
    gap: 10px;
}

.summary-view-settings__head {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.summary-view-settings__title {
    color: #374151;
    font-size: 13px;
    font-weight: 600;
}

.summary-view-settings__hint {
    max-width: 760px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.summary-view-settings__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}

.summary-view-settings__select {
    flex: 0 1 280px;
    min-width: 220px;
}

.summary-view-settings__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
}

.summary-view-settings__actions :deep(.q-btn) {
    min-height: 30px;
    font-size: 11.5px;
}

.summary-view-settings__name {
    width: 320px;
    max-width: 100%;
}

@media (max-width: 767px) {
    .summary-view-settings__toolbar {
        align-items: stretch;
        flex-direction: column;
    }

    .summary-view-settings__select {
        flex-basis: auto;
        width: 100%;
        min-width: 0;
    }

    .summary-view-settings__actions {
        justify-content: flex-start;
    }
}
</style>
