<template>
    <div class="tx-row" :class="rowClasses" role="button" tabindex="0"
        :aria-label="`Операция ${transaction.title}, ${formatSignedMoney(transaction.amount)}`"
        @click="openEditor()" @keydown.enter.prevent="openEditor()">
        <div class="tx-date">{{ formatShortDate(transaction.date) }}</div>

        <div class="tx-main">
            <div class="tx-title-line">
                <span class="tx-title" :title="titleText">{{ transaction.title }}</span>
                <span v-if="routeText" class="tx-route" :title="routeText">· {{ routeText }}</span>
                <span v-if="technical" class="tx-tech" title="Техническая операция: скрывается переключателем «Скрыть технические»">тех.</span>
            </div>
            <div class="tx-decision-line" :class="`tx-decision-line--${decision.tone}`" :title="decision.tooltip">
                <span class="tx-decision-text">
                    {{ decision.lead }}<template v-if="state === 'review'"> → {{ primaryPocketName || 'Без счёта' }}</template>
                </span>
                <template v-if="decision.amount !== undefined">
                    <span class="tx-dot">·</span>
                    <span class="money-blur">{{ formatMoney(decision.amount) }}</span>
                </template>
                <span v-if="decision.tail" class="tx-decision-tail">{{ decision.tail }}</span>
                <q-icon v-if="decision.mismatch" name="sym_o_warning" size="13px" class="tx-warning">
                    <q-tooltip max-width="260px">Знак решения не совпадает с банковской суммой</q-tooltip>
                </q-icon>
                <q-icon v-if="decision.hasComment" name="sym_o_comment" size="13px" class="tx-comment">
                    <q-tooltip max-width="240px">{{ commentTooltip }}</q-tooltip>
                </q-icon>
            </div>
        </div>

        <div class="tx-bank money-blur" :class="{ 'tx-bank--positive': transaction.amount > 0 }">
            {{ formatSignedMoney(transaction.amount) }}
        </div>

        <div class="tx-actions" @click.stop @keydown.stop>
            <q-btn v-if="primaryQuick" flat dense no-caps size="sm" class="tx-quick"
                :color="isUnreviewed ? 'primary' : undefined" :label="primaryQuick.label"
                :aria-label="primaryQuick.aria" @click="primaryQuick.run">
                <q-tooltip>{{ primaryQuick.tooltip }}</q-tooltip>
            </q-btn>
            <q-btn v-else flat round dense size="sm" icon="sym_o_edit" class="tx-edit"
                aria-label="Изменить решение" @click="openEditor()">
                <q-tooltip>Изменить решение</q-tooltip>
            </q-btn>

            <q-btn flat round dense size="sm" icon="sym_o_more_vert" class="tx-menu-btn"
                :aria-label="`Действия: ${transaction.title}`">
                <q-menu anchor="bottom right" self="top right">
                    <q-list dense style="min-width: 232px">
                        <q-item clickable v-close-popup @click="openEditor()">
                            <q-item-section>Открыть</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="emit('edit', transaction, 'expense')">
                            <q-item-section>Расход…</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="emit('edit', transaction, 'compensation')">
                            <q-item-section>Компенсация…</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="emit('edit', transaction, 'income')">
                            <q-item-section>Поступление…</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="emit('edit', transaction, 'split')">
                            <q-item-section>Разделить на части…</q-item-section>
                        </q-item>
                        <q-separator />
                        <q-item clickable v-close-popup :disable="state === 'transfer'" @click="emit('state', transaction, 'transfer')">
                            <q-item-section>Перевод себе</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup :disable="state === 'ignore'" @click="emit('state', transaction, 'ignore')">
                            <q-item-section>Не учитывать</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup :disable="state === 'review'" @click="emit('state', transaction, 'review')">
                            <q-item-section>К разбору</q-item-section>
                        </q-item>
                    </q-list>
                </q-menu>
            </q-btn>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { formatMoney } from 'src/domain/budget/format'
import {
    isTechnicalTransaction,
    isUnreviewedTransaction,
    suggestSpendingAction,
    transactionMagnitude,
} from 'src/domain/spending/calc'
import { SPENDING_ACTION_LABELS } from 'src/domain/spending/labels'
import type { SpendingPartAction, SpendingTransactionData } from 'src/domain/spending/types'
import {
    decisionSummary,
    formatSignedMoney,
    formatShortDate,
} from './format'

const props = defineProps<{
    transaction: SpendingTransactionData
    pocketNameById: Map<string, string>
    primaryPocketName?: string
}>()

const emit = defineEmits<{
    quick: [transaction: SpendingTransactionData]
    state: [transaction: SpendingTransactionData, state: 'review' | 'transfer' | 'ignore']
    edit: [transaction: SpendingTransactionData, action?: SpendingPartAction | 'split']
}>()

const state = computed(() => props.transaction.decision?.state ?? 'review')
const isUnreviewed = computed(() => isUnreviewedTransaction(props.transaction))
const technical = computed(() => isTechnicalTransaction(props.transaction))
const decision = computed(() => decisionSummary(props.transaction, props.pocketNameById))

const rowClasses = computed(() => ({
    'tx-row--review': isUnreviewed.value,
    'tx-row--muted': state.value === 'transfer' || state.value === 'ignore',
    'tx-row--technical': technical.value,
}))

const titleText = computed(() => [
    props.transaction.title,
    props.transaction.route && props.transaction.route !== props.transaction.title ? props.transaction.route : '',
    props.transaction.source,
].filter(Boolean).join(' · '))

const routeText = computed(() => props.transaction.route && props.transaction.route !== props.transaction.title
    ? props.transaction.route : '')

const commentTooltip = computed(() => {
    const comments = (props.transaction.decision?.parts ?? [])
        .map(part => part.comment?.trim())
        .filter((value): value is string => !!value)
    return comments.join(' · ')
})

const primaryQuick = computed<{ label: string; aria: string; tooltip: string; run: () => void } | null>(() => {
    if (state.value === 'review') {
        const action = suggestSpendingAction(props.transaction.amount)
        const label = SPENDING_ACTION_LABELS[action]
        const target = action === 'expense' || action === 'compensation'
            ? (props.primaryPocketName ? `«${props.primaryPocketName}»` : '«Без счёта»')
            : ''
        return {
            label,
            aria: `${label}${target ? ' · ' + target : ''}: ${props.transaction.title}`,
            tooltip: `${label}${target ? ' · ' + target : ''} · ${formatMoney(transactionMagnitude(props.transaction))}`,
            run: () => emit('quick', props.transaction),
        }
    }
    if (state.value === 'partial') {
        return {
            label: 'Довести',
            aria: `Довести до конца: ${props.transaction.title}`,
            tooltip: 'Открыть части и решить остаток',
            run: () => emit('edit', props.transaction, 'split'),
        }
    }
    return null
})

const openEditor = () => emit('edit', props.transaction)
</script>

<style lang="scss" scoped>
.tx-row {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 104px 132px;
    align-items: center;
    column-gap: 8px;
    min-height: 42px;
    padding: 3px 10px;
    border-bottom: 1px solid #edf0f3;
    background: #fff;
    cursor: pointer;
    outline: none;
}

.tx-row:last-child {
    border-bottom: 0;
}

.tx-row:hover,
.tx-row:focus-visible {
    background: #f8fbfa;
}

.tx-row:focus-visible {
    box-shadow: inset 0 0 0 2px rgba(6, 95, 70, 0.28);
}

.tx-row--review {
    background: #fffaf2;
}

.tx-row--review:hover,
.tx-row--review:focus-visible {
    background: #fff5e6;
}

.tx-row--muted {
    color: #6b7280;
}

.tx-row--technical .tx-title {
    color: #6b7280;
}

.tx-date {
    font-size: 12px;
    color: #475569;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.tx-main {
    min-width: 0;
}

.tx-title-line {
    display: flex;
    align-items: baseline;
    gap: 2px;
    min-width: 0;
    font-size: 13px;
    line-height: 17px;
}

.tx-title {
    min-width: 0;
    overflow: hidden;
    color: #1f2937;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.tx-route {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    color: #94a3b8;
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.tx-tech {
    flex: none;
    margin-left: 4px;
    padding: 0 4px;
    border-radius: 4px;
    background: #f1f5f9;
    color: #64748b;
    font-size: 10px;
    line-height: 14px;
}

.tx-decision-line {
    display: flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    overflow: hidden;
    font-size: 11px;
    line-height: 15px;
    white-space: nowrap;
    color: #475569;
}

.tx-decision-line--review {
    color: #b45309;
}

.tx-decision-line--muted {
    color: #94a3b8;
}

.tx-decision-text,
.tx-decision-tail {
    overflow: hidden;
    text-overflow: ellipsis;
}

.tx-dot {
    color: #94a3b8;
    flex: none;
}

.tx-warning {
    flex: none;
    color: #d97706;
}

.tx-comment {
    flex: none;
    color: #64748b;
}

.tx-bank {
    font-size: 13px;
    font-weight: 500;
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.tx-bank--positive {
    color: #15803d;
}

.tx-actions {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 1px;
    min-height: 32px;
}

.tx-quick {
    min-height: 28px;
    padding: 0 7px;
    font-size: 12px;
}

.tx-edit,
.tx-menu-btn {
    color: #64748b;
}

@media (max-width: 599px) {
    .tx-row {
        grid-template-columns: 42px minmax(0, 1fr) auto;
        grid-template-areas:
            "date main amount"
            "date decision actions";
        row-gap: 1px;
        column-gap: 6px;
        min-height: 58px;
        padding: 5px 8px;
    }

    .tx-date {
        grid-area: date;
        align-self: start;
        padding-top: 2px;
    }

    .tx-main {
        display: contents;
    }

    .tx-title-line {
        grid-area: main;
        min-width: 0;
    }

    .tx-decision-line {
        grid-area: decision;
        min-width: 0;
    }

    .tx-bank {
        grid-area: amount;
        align-self: start;
        padding-top: 1px;
    }

    .tx-actions {
        grid-area: actions;
        align-self: end;
        justify-content: flex-end;
        min-height: 26px;
    }

    .tx-quick {
        min-height: 26px;
        padding: 0 6px;
        font-size: 11.5px;
    }
}
</style>
