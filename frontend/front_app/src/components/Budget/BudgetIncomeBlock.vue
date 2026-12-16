<template>
    <div class="income" :class="{ 'income--collapsed': !expanded }">
        <div class="income-head" @click="expanded = !expanded">
            <q-btn flat round dense size="sm" class="income-toggle"
                :icon="expanded ? 'sym_o_expand_less' : 'sym_o_expand_more'"
                :aria-label="expanded ? 'Свернуть приход' : 'Раскрыть приход'" @click.stop="expanded = !expanded" />

            <span class="income-title" :title="income.name">{{ income.name || 'Приход' }}</span>

            <div class="income-chips">
                <span class="chip chip--muted">Распределено <span class="money-blur">{{ formatMoney(totals.allocated) }}</span></span>
                <span class="chip" :class="totals.free < 0 ? 'chip--negative' : 'chip--positive'">
                    Свободно <span class="money-blur">{{ formatMoney(totals.free) }}</span>
                </span>
            </div>

            <MoneyInput v-model="income.amount" class="income-amount budget-field" dense outlined
                @click.stop />

            <ReorderControls v-if="reorderMode" :can-up="canMoveUp" :can-down="canMoveDown"
                @up="emit('move', -1)" @down="emit('move', 1)" />
            <q-btn v-else flat round dense size="sm" icon="sym_o_more_horiz" class="income-menu"
                @click.stop>
                <q-menu>
                    <q-list dense style="min-width: 220px">
                        <q-item v-if="totals.free > 0.004" clickable v-close-popup @click="offerSendRemainder">
                            <q-item-section avatar><q-icon name="sym_o_savings" size="18px" /></q-item-section>
                            <q-item-section>Направить остаток в счёт…</q-item-section>
                        </q-item>
                        <q-separator v-if="totals.free > 0.004" />
                        <q-item clickable v-close-popup @click="renameIncome">
                            <q-item-section avatar><q-icon name="sym_o_edit" size="18px" /></q-item-section>
                            <q-item-section>Переименовать приход</q-item-section>
                        </q-item>
                        <q-item v-if="canRemove" clickable v-close-popup @click="confirmRemove">
                            <q-item-section avatar><q-icon name="sym_o_delete" size="18px" color="negative" /></q-item-section>
                            <q-item-section>Удалить приход</q-item-section>
                        </q-item>
                    </q-list>
                </q-menu>
            </q-btn>
        </div>

        <div v-show="expanded" class="income-body">
            <div v-if="totals.orphaned" class="orphan-warning">
                Суммы по удалённым статьям: <span class="money-blur">{{ formatMoney(totals.orphaned) }}</span>
            </div>

            <BudgetPeriodRows :categories="period.categories" :accounts="accounts"
                :ensure-account="ensureAccount" :income="income" :has-allocations="hasAllocations"
                :catalog="catalog" :save-to-catalog="saveToCatalog" :reorder-mode="reorderMode"
                :show-category-percents="showCategoryPercents"
                :show-subcategory-percents="showSubcategoryPercents" />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useQuasar } from 'quasar';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import BudgetPeriodRows from './BudgetPeriodRows.vue';
import ReorderControls from './ReorderControls.vue';
import {
    calcIncomeTotals,
    hasLeafAllocations,
    listSavingsLeaves,
    sendIncomeRemainderToLeaf,
} from 'src/domain/budget/calc';
import { formatMoney } from 'src/domain/budget/format';
import { budgetStateKey, usePersistentBoolean } from './useBudgetPageState';
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetIncome,
    BudgetPeriodData,
    BudgetSavingsAccount,
    BudgetSubcategory,
} from 'src/domain/budget/types';

const props = withDefaults(defineProps<{
    income: BudgetIncome,
    period: BudgetPeriodData,
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    catalog?: BudgetCategoryDefinition[],
    saveToCatalog?: (node: BudgetCategory | BudgetSubcategory, parent?: BudgetCategory) => void | Promise<void>,
    canRemove?: boolean,
    reorderMode?: boolean,
    showCategoryPercents?: boolean,
    showSubcategoryPercents?: boolean,
    canMoveUp?: boolean,
    canMoveDown?: boolean,
}>(), {
    catalog: () => [],
    canRemove: true,
    reorderMode: false,
    showCategoryPercents: true,
    showSubcategoryPercents: false,
    canMoveUp: false,
    canMoveDown: false,
})

const emit = defineEmits<{
    remove: [income: BudgetIncome],
    move: [delta: number],
}>()

const $q = useQuasar()
const { state: expanded } = usePersistentBoolean({
    key: () => budgetStateKey('income', props.income.id, 'expanded'),
    defaultValue: () => true,
})

const totals = computed(() => calcIncomeTotals(props.period, props.income))
const hasAllocations = (leafId: string) => hasLeafAllocations(props.period, leafId)

const savingsTargets = computed(() => listSavingsLeaves(props.period.categories)
    .map(leaf => ({
        leafId: leaf.id,
        label: leaf.categoryName === leaf.name
            ? leaf.name
            : `${leaf.categoryName} · ${leaf.name}`,
    })))

const offerSendRemainder = () => {
    const free = totals.value.free
    if (free <= 0.004) return
    const targets = savingsTargets.value
    if (!targets.length) {
        $q.notify({
            type: 'warning',
            message: 'Сначала свяжите сберегательный счёт со статьёй в меню статьи',
        })
        return
    }

    $q.dialog({
        title: 'Направить свободный остаток',
        message: `Свободно ${formatMoney(free)}. Куда направить остаток?`,
        options: {
            type: 'radio',
            model: targets[0]!.leafId,
            items: targets.map(target => ({ label: target.label, value: target.leafId })),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Направить', color: 'primary', flat: true },
        persistent: true,
    }).onOk((leafId: string) => {
        const sent = sendIncomeRemainderToLeaf(props.income, leafId)
        if (!sent) return
        const target = targets.find(item => item.leafId === leafId)
        $q.notify({
            type: 'positive',
            message: `Направлено ${formatMoney(sent)}${target ? ` · ${target.label}` : ''}`,
        })
    })
}

const renameIncome = () => {
    $q.dialog({
        title: 'Название прихода',
        prompt: {
            model: props.income.name,
            type: 'text',
            isValid: value => !!String(value).trim(),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Сохранить', color: 'primary', flat: true },
        persistent: true,
    }).onOk((name: string) => {
        props.income.name = String(name).trim()
    })
}

const confirmRemove = () => {
    $q.dialog({
        title: 'Удалить приход?',
        message: `«${props.income.name || 'Приход'}» со всеми распределениями будет удалён. Это действие нельзя отменить.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => emit('remove', props.income))
}
</script>

<style lang="scss" scoped>
.income {
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
    overflow: hidden;
}

.income--collapsed {
    background: #fafafa;
}

.income-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    cursor: pointer;
}

.income-head:hover {
    background: rgba(6, 95, 70, 0.04);
}

.income-toggle {
    color: #6b7280;
}

.income-title {
    flex: 1 1 auto;
    min-width: 90px;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    color: #1f2937;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.income-amount {
    flex: 0 0 112px;
    width: 112px;
}

.income-amount :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.income-amount :deep(.q-field__marginal) {
    height: 30px;
}

.income-amount :deep(input) {
    font-size: 12.5px;
}

.income-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: flex-end;
}

.chip {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    line-height: 18px;
    white-space: nowrap;
}

.chip--muted {
    color: #4b5563;
    background: #f3f4f6;
}

.chip--positive {
    color: #065f46;
    background: #ecfdf5;
}

.chip--negative {
    color: #b91c1c;
    background: #fef2f2;
}

.income-menu {
    color: #6b7280;
}

.income-body {
    padding: 2px 12px 8px;
}

.orphan-warning {
    margin: 4px 0 6px;
    padding: 4px 8px;
    border-radius: 6px;
    background: #fffbeb;
    color: #92400e;
    font-size: 11px;
}

@media (max-width: 599px) {
    .income-head {
        flex-wrap: wrap;
    }

    .income-title {
        flex: 1 1 120px;
    }

    .income-amount {
        flex: 0 0 104px;
        width: 104px;
    }

    .income-chips {
        order: 5;
        width: 100%;
        justify-content: flex-start;
    }
}
</style>
