<template>
    <q-dialog v-model="open" persistent>
        <q-card class="source-picker">
            <q-bar class="source-picker__bar">
                <q-icon name="sym_o_view_column" size="18px" />
                <span class="q-ml-xs">Источник колонки</span>
                <q-space />
                <q-btn dense flat icon="close" aria-label="Закрыть" @click="close" />
            </q-bar>

            <q-tabs v-model="tab" dense no-caps align="left" active-color="primary"
                indicator-color="primary" class="source-picker__tabs">
                <q-tab name="metrics" label="Показатели" />
                <q-tab name="categories" label="Статьи" />
                <q-tab name="accounts" label="Счета" />
            </q-tabs>
            <q-separator />

            <q-tab-panels v-model="tab" class="source-picker__panels">
                <q-tab-panel name="metrics" class="source-picker__panel">
                    <div class="source-picker__scroll">
                        <q-list dense>
                            <q-item v-for="metric in metrics" :key="metric.source" clickable dense
                                :disable="isUsed(metric.source)" @click="choose(metric.source)">
                                <q-item-section avatar>
                                    <q-icon :name="metric.icon" size="18px" />
                                </q-item-section>
                                <q-item-section>
                                    <q-item-label>{{ metric.label }}</q-item-label>
                                    <q-item-label caption>{{ metric.hint }}</q-item-label>
                                </q-item-section>
                                <q-item-section v-if="isCurrent(metric.source)" side>
                                    <q-icon name="sym_o_check" color="primary" size="18px" />
                                </q-item-section>
                                <q-item-section v-else-if="isUsed(metric.source)" side>
                                    <span class="source-picker__used">уже в сводке</span>
                                </q-item-section>
                            </q-item>
                        </q-list>
                    </div>
                </q-tab-panel>

                <q-tab-panel name="categories" class="source-picker__panel">
                    <q-input v-model="search" dense outlined clearable placeholder="Найти статью"
                        class="source-picker__search">
                        <template #prepend>
                            <q-icon name="sym_o_search" size="18px" />
                        </template>
                    </q-input>

                    <div class="source-picker__scroll">
                        <div v-if="!filteredCatalog.length" class="source-picker__empty">
                            {{ catalog.length ? 'Ничего не найдено' : 'В каталоге пока нет статей' }}
                        </div>

                        <q-list v-else dense>
                            <template v-for="definition in filteredCatalog" :key="definition.id">
                                <q-item clickable dense :disable="isUsed(`category:${definition.id}`)"
                                    @click="choose(`category:${definition.id}`)">
                                    <q-item-section avatar>
                                        <q-icon name="sym_o_label" size="18px" />
                                    </q-item-section>
                                    <q-item-section>
                                        <q-item-label>{{ definition.name }}</q-item-label>
                                        <q-item-label caption>Статья</q-item-label>
                                    </q-item-section>
                                    <q-item-section v-if="isCurrent(`category:${definition.id}`)" side>
                                        <q-icon name="sym_o_check" color="primary" size="18px" />
                                    </q-item-section>
                                    <q-item-section v-else-if="isUsed(`category:${definition.id}`)" side>
                                        <span class="source-picker__used">уже в сводке</span>
                                    </q-item-section>
                                </q-item>

                                <q-item v-for="child in definition.children" :key="child.id" clickable dense
                                    class="source-picker__child"
                                    :disable="isUsed(`category:${child.id}`)"
                                    @click="choose(`category:${child.id}`)">
                                    <q-item-section avatar>
                                        <q-icon name="sym_o_subdirectory_arrow_right" size="18px" />
                                    </q-item-section>
                                    <q-item-section>
                                        <q-item-label>{{ child.name }}</q-item-label>
                                        <q-item-label caption>Подстатья · {{ definition.name }}</q-item-label>
                                    </q-item-section>
                                    <q-item-section v-if="isCurrent(`category:${child.id}`)" side>
                                        <q-icon name="sym_o_check" color="primary" size="18px" />
                                    </q-item-section>
                                    <q-item-section v-else-if="isUsed(`category:${child.id}`)" side>
                                        <span class="source-picker__used">уже в сводке</span>
                                    </q-item-section>
                                </q-item>
                            </template>
                        </q-list>
                    </div>
                </q-tab-panel>

                <q-tab-panel name="accounts" class="source-picker__panel">
                    <div class="source-picker__scroll">
                        <div v-if="!accounts.length" class="source-picker__empty">
                            Сберегательных счетов пока нет. Создайте их в «Параметрах → Общие».
                        </div>

                        <div v-for="account in accounts" :key="account.id" class="source-picker__account">
                            <div class="source-picker__account-head">
                                <q-icon name="sym_o_savings" size="18px" />
                                <span>{{ account.name }}</span>
                            </div>
                            <div class="source-picker__account-options">
                                <q-btn v-for="metric in accountMetrics" :key="metric.kind" dense no-caps
                                    :outline="!isCurrent(accountSource(metric.kind, account.id))"
                                    :unelevated="isCurrent(accountSource(metric.kind, account.id))"
                                    :color="isCurrent(accountSource(metric.kind, account.id)) ? 'primary' : undefined"
                                    :disable="isUsed(accountSource(metric.kind, account.id))"
                                    :label="metric.label"
                                    @click="choose(accountSource(metric.kind, account.id))">
                                    <q-tooltip>{{ metric.hint }}</q-tooltip>
                                </q-btn>
                            </div>
                        </div>
                    </div>
                </q-tab-panel>
            </q-tab-panels>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { parseSummaryColumnSource } from 'src/domain/budget/summary'
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSummaryColumnKind,
} from 'src/domain/budget/types'

type PickerTab = 'metrics' | 'categories' | 'accounts'

const props = defineProps<{
    modelValue: boolean,
    currentSource?: string,
    usedSources: string[],
    accounts: BudgetSavingsAccount[],
    catalog: BudgetCategoryDefinition[],
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    select: [source: string],
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const tab = ref<PickerTab>('metrics')
const search = ref('')

const metrics: Array<{ source: string, label: string, hint: string, icon: string }> = [
    { source: 'income', label: 'Доход', hint: 'Сумма приходов периода', icon: 'sym_o_trending_up' },
    { source: 'allocated', label: 'Распределено', hint: 'Сумма всех распределений периода', icon: 'sym_o_receipt_long' },
    { source: 'free', label: 'Свободно', hint: 'Доход минус распределения периода', icon: 'sym_o_account_balance_wallet' },
]

const accountMetrics: Array<{ kind: BudgetSummaryColumnKind, label: string, hint: string }> = [
    { kind: 'savingsFlow', label: 'Всего', hint: 'Всего пополнено за период' },
    { kind: 'savingsAllocated', label: 'Из приходов', hint: 'Распределено из приходов периода' },
    { kind: 'savingsDelta', label: 'Δ', hint: 'Ручное пополнение за период' },
    { kind: 'savingsBalance', label: 'Остаток', hint: 'Остаток на конец периода' },
]

const accountSource = (kind: BudgetSummaryColumnKind, accountId: string) => `${kind}:${accountId}`

const isCurrent = (source: string) => source === props.currentSource
const isUsed = (source: string) => !isCurrent(source) && props.usedSources.includes(source)

const close = () => {
    open.value = false
}

const choose = (source: string) => {
    if (isUsed(source)) return
    emit('select', source)
    close()
}

const filteredCatalog = computed<BudgetCategoryDefinition[]>(() => {
    const query = search.value.trim().toLowerCase()
    const result: BudgetCategoryDefinition[] = []
    for (const definition of props.catalog) {
        if (definition.archived === true) continue
        const parentMatches = definition.name.toLowerCase().includes(query)
        const children = definition.children.filter(child =>
            child.archived !== true
            && (!query || parentMatches || child.name.toLowerCase().includes(query)))
        if (!query || parentMatches || children.length) {
            result.push({ ...definition, children })
        }
    }
    return result
})

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen) return
    const parsed = props.currentSource ? parseSummaryColumnSource(props.currentSource) : undefined
    if (parsed?.kind === 'category') tab.value = 'categories'
    else if (parsed?.kind.startsWith('savings')) tab.value = 'accounts'
    else tab.value = 'metrics'
    search.value = ''
})
</script>

<style lang="scss" scoped>
.source-picker {
    display: flex;
    width: 620px;
    max-width: 96vw;
    height: min(480px, 76vh);
    flex-direction: column;
    overflow: hidden;
}

.source-picker__bar {
    flex: 0 0 auto;
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.source-picker__tabs {
    flex: 0 0 auto;
    padding: 0 8px;
}

.source-picker__panels {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
}

.source-picker__panels :deep(.q-panel) {
    height: 100%;
}

.source-picker__panel {
    display: flex;
    height: 100%;
    flex-direction: column;
    overflow: hidden;
    padding: 8px 10px 10px;
}

.source-picker__scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
}

.source-picker__panel :deep(.q-item) {
    min-height: 38px;
    padding: 4px 8px;
}

.source-picker__panel :deep(.q-item__label--caption) {
    font-size: 10.5px;
    line-height: 1.2;
}

.source-picker__search {
    margin-bottom: 6px;
}

.source-picker__empty {
    padding: 26px 12px;
    color: #6b7280;
    font-size: 12px;
    text-align: center;
}

.source-picker__panel :deep(.q-item.source-picker__child) {
    padding-left: 38px;
}

.source-picker__used {
    color: #9ca3af;
    font-size: 10.5px;
    white-space: nowrap;
}

.source-picker__account {
    padding: 7px 4px;
    border-bottom: 1px solid #f1f5f9;
}

.source-picker__account:last-child {
    border-bottom: none;
}

.source-picker__account-head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 7px;
    color: #1f2937;
    font-size: 13px;
    font-weight: 600;
}

.source-picker__account-head .q-icon {
    color: #0f766e;
}

.source-picker__account-options {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.source-picker__account-options :deep(.q-btn) {
    min-height: 28px;
    font-size: 11.5px;
}
</style>
