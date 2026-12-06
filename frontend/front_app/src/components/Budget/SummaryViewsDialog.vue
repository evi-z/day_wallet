<template>
    <q-dialog v-model="open" persistent>
        <q-card class="summary-views">
            <q-bar class="summary-views__bar">
                <q-icon name="sym_o_view_column" size="18px" />
                <span class="q-ml-xs">Виды сводки</span>
                <q-space />
                <q-btn dense flat icon="close" aria-label="Закрыть" @click="open = false" />
            </q-bar>

            <q-card-section class="summary-views__hint">
                Готовые виды — правила: состав берётся из текущих счетов и статей, можно менять порядок
                и вывод. Мои виды — сохранённые снимки колонок, их можно менять целиком.
            </q-card-section>
            <q-separator />

            <div class="summary-views__body">
                <div class="summary-views__section-title">Готовые</div>
                <div v-for="rule in rules" :key="rule.id" class="summary-views__row">
                    <div class="summary-views__info">
                        <div class="summary-views__name">
                            <q-icon :name="ruleIcon(rule.id)" size="17px" class="summary-views__icon" />
                            <span>{{ rule.name }}</span>
                            <span v-if="isCustomized(rule.id)" class="summary-views__badge">изменён</span>
                        </div>
                        <div class="summary-views__caption">{{ rule.hint }}</div>
                    </div>
                    <div class="summary-views__actions">
                        <q-btn unelevated dense no-caps color="primary" label="Применить"
                            @click="emit('apply-rule', rule)" />
                        <q-btn flat dense no-caps label="Настроить"
                            @click="emit('configure-rule', rule)" />
                        <q-btn flat dense no-caps label="Копировать"
                            @click="emit('copy-rule', rule)" />
                    </div>
                </div>

                <div class="summary-views__section-title summary-views__section-title--mine">Мои</div>
                <div v-if="!views.length" class="summary-views__empty">
                    Пока нет своих видов. Сохраните текущие колонки или скопируйте готовый вид.
                </div>
                <div v-for="view in views" :key="view.id" class="summary-views__row">
                    <div class="summary-views__info">
                        <div class="summary-views__name">
                            <q-icon name="sym_o_bookmark" size="17px" class="summary-views__icon" />
                            <span>{{ view.name }}</span>
                        </div>
                        <div class="summary-views__caption">
                            {{ view.columns.length }} {{ columnWord(view.columns.length) }}
                        </div>
                    </div>
                    <div class="summary-views__actions">
                        <q-btn unelevated dense no-caps color="primary" label="Применить"
                            @click="emit('apply-view', view)" />
                        <q-btn flat dense no-caps label="Изменить"
                            @click="emit('edit-view', view)" />
                        <q-btn flat dense no-caps label="Копировать"
                            @click="emit('copy-view', view)" />
                        <q-btn flat dense round icon="sym_o_delete" color="negative"
                            aria-label="Удалить вид" @click="emit('delete-view', view)" />
                    </div>
                </div>
            </div>

            <q-separator />
            <q-card-actions class="summary-views__footer">
                <q-btn flat no-caps color="primary" icon="sym_o_add" label="Сохранить текущие как вид"
                    :disable="!columnsCount" @click="emit('save-current')" />
                <q-space />
                <q-btn flat no-caps label="Закрыть" @click="open = false" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetSummaryRule } from 'src/domain/budget/summary'
import type {
    BudgetSummaryRuleId,
    BudgetSummaryRuleOverride,
    BudgetSummaryView,
} from 'src/domain/budget/types'

const props = defineProps<{
    modelValue: boolean,
    rules: BudgetSummaryRule[],
    views: BudgetSummaryView[],
    overrides: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>,
    columnsCount: number,
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    'apply-rule': [rule: BudgetSummaryRule],
    'configure-rule': [rule: BudgetSummaryRule],
    'copy-rule': [rule: BudgetSummaryRule],
    'apply-view': [view: BudgetSummaryView],
    'edit-view': [view: BudgetSummaryView],
    'copy-view': [view: BudgetSummaryView],
    'delete-view': [view: BudgetSummaryView],
    'save-current': [],
}>()

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const ruleIcon = (ruleId: BudgetSummaryRuleId): string => {
    if (ruleId === 'savings') return 'sym_o_savings'
    if (ruleId === 'articles') return 'sym_o_label'
    return 'sym_o_view_column'
}

const columnWord = (count: number): string => {
    const mod10 = count % 10
    const mod100 = count % 100
    if (mod10 === 1 && mod100 !== 11) return 'колонка'
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'колонки'
    return 'колонок'
}

const isCustomized = (ruleId: BudgetSummaryRuleId): boolean => {
    const override = props.overrides[ruleId]
    return !!override && (
        (override.order?.length ?? 0) > 0
        || Object.keys(override.display ?? {}).length > 0
    )
}
</script>

<style lang="scss" scoped>
.summary-views {
    display: flex;
    width: 680px;
    max-width: 96vw;
    height: min(560px, 80vh);
    flex-direction: column;
    overflow: hidden;
}

.summary-views__bar {
    flex: 0 0 auto;
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.summary-views__hint {
    flex: 0 0 auto;
    padding: 10px 14px;
    color: #4b5563;
    font-size: 12px;
    line-height: 1.45;
}

.summary-views__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 14px 12px;
}

.summary-views__section-title {
    margin: 4px 0 6px;
    color: #9ca3af;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.summary-views__section-title--mine {
    margin-top: 14px;
}

.summary-views__row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 8px;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fbfcfd;
}

.summary-views__row + .summary-views__row {
    margin-top: 6px;
}

.summary-views__info {
    flex: 1 1 auto;
    min-width: 0;
}

.summary-views__name {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #1f2937;
    font-size: 12.5px;
    font-weight: 500;
}

.summary-views__icon {
    flex: 0 0 auto;
    color: #0f766e;
}

.summary-views__badge {
    padding: 0 5px;
    border-radius: 999px;
    background: #ecfdf5;
    color: #047857;
    font-size: 9.5px;
    font-weight: 600;
}

.summary-views__caption {
    margin-top: 1px;
    color: #6b7280;
    font-size: 10.5px;
    line-height: 1.3;
}

.summary-views__actions {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
}

.summary-views__actions :deep(.q-btn) {
    min-height: 28px;
    font-size: 11px;
}

.summary-views__empty {
    padding: 14px 10px;
    border: 1px dashed #d1d5db;
    border-radius: 9px;
    color: #6b7280;
    font-size: 11.5px;
    text-align: center;
}

.summary-views__footer {
    flex: 0 0 auto;
    padding: 6px 10px;
}

@media (max-width: 700px) {
    .summary-views__row {
        flex-direction: column;
        align-items: stretch;
    }

    .summary-views__actions {
        justify-content: flex-end;
    }
}
</style>
