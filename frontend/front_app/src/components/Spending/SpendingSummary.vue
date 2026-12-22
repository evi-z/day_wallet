<template>
    <div class="summary">
        <div class="summary-stats">
            <button v-for="account in summary.accounts" :key="account.id" type="button" class="stat-card"
                :class="{ 'stat-card--inactive': !hasBucket(account.bucket) }"
                :disabled="!hasBucket(account.bucket)"
                :aria-label="`${account.name}: итог ${formatMoney(account.bucket.net)}`"
                @click="openBucket(account.name, account.bucket)">
                <div class="stat-card__name">
                    <q-icon name="circle" size="9px" :style="{ color: account.color }" /> {{ account.name }}
                    <q-badge v-if="account.archived" flat color="grey-6">архив</q-badge>
                </div>
                <div class="stat-card__main money-blur">{{ formatMoney(account.bucket.net) }}</div>
                <div class="stat-card__sub">
                    Расходы <span class="money-blur">{{ formatMoney(account.bucket.expenses) }}</span>
                    · Компенсации <span class="money-blur">{{ formatMoney(account.bucket.compensations) }}</span>
                </div>
            </button>

            <button type="button" class="stat-card"
                :class="{ 'stat-card--inactive': !hasBucket(summary.withoutAccount) }"
                :disabled="!hasBucket(summary.withoutAccount)"
                :aria-label="`Без счёта: итог ${formatMoney(summary.withoutAccount.net)}`"
                @click="openBucket('Без счёта', summary.withoutAccount)">
                <div class="stat-card__name">Без счёта</div>
                <div class="stat-card__main money-blur">{{ formatMoney(summary.withoutAccount.net) }}</div>
                <div class="stat-card__sub">
                    Расходы <span class="money-blur">{{ formatMoney(summary.withoutAccount.expenses) }}</span>
                    · Компенсации <span class="money-blur">{{ formatMoney(summary.withoutAccount.compensations) }}</span>
                </div>
            </button>

            <button type="button" class="stat-card stat-card--income"
                :class="{ 'stat-card--inactive': !summary.incomeParts.length }"
                :disabled="!summary.incomeParts.length"
                :aria-label="`Поступления: ${formatMoney(summary.income)}`"
                @click="openIncome('Поступления за период', summary.incomeParts, summary.income)">
                <div class="stat-card__name">Поступления</div>
                <div class="stat-card__main money-blur">{{ formatMoney(summary.income) }}</div>
                <div class="stat-card__sub">Не уменьшают расходы</div>
            </button>

            <button type="button" class="stat-card stat-card--review"
                :class="{ 'stat-card--inactive': !summary.unreviewedItems.length }"
                :disabled="!summary.unreviewedItems.length"
                :aria-label="`К разбору: ${summary.unreviewedCount}`"
                @click="openUnreviewed('К разбору за период', summary.unreviewedItems, summary.unreviewedDebits, summary.unreviewedCredits)">
                <div class="stat-card__name">К разбору</div>
                <div class="stat-card__main">{{ summary.unreviewedCount }}</div>
                <div class="stat-card__sub">
                    Списания <span class="money-blur">{{ formatMoney(summary.unreviewedDebits) }}</span>
                    · Поступления <span class="money-blur">{{ formatMoney(summary.unreviewedCredits) }}</span>
                </div>
            </button>
        </div>

        <q-card flat bordered class="summary-card">
            <div v-if="!summary.days.length" class="summary-empty">
                За выбранный период нет разобранных операций и неразобранных сумм
            </div>
            <div v-else class="summary-table-wrap">
                <table class="summary-table" aria-label="Сводка по дням">
                    <thead>
                        <tr>
                            <th>Дата</th>
                            <th v-for="account in summary.accounts" :key="account.id">{{ account.name }}</th>
                            <th>Без счёта</th>
                            <th>
                                <SpendingColumnLabel label="Поступления"
                                    hint="Обычные поступления и проценты; не уменьшают расходы" />
                            </th>
                            <th>
                                <SpendingColumnLabel label="К разбору"
                                    hint="Неразобранные списания и поступления; в итоги по счетам не входят" />
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="day in summary.days" :key="day.date">
                            <td class="day-cell" :title="formatDayTitle(day.date)">{{ formatDayShort(day.date) }}</td>
                            <td v-for="account in summary.accounts" :key="account.id" class="amount-cell"
                                :data-label="account.name">
                                <button v-if="hasBucket(day.accounts[account.id] ?? emptyBucket)"
                                    type="button" class="cell-btn money-blur"
                                    :aria-label="`${account.name}, ${formatDayTitle(day.date)}: ${formatMoney((day.accounts[account.id] ?? emptyBucket).net)}`"
                                    @click="openDayBucket(day.date, account.name, day.accounts[account.id] ?? emptyBucket)">
                                    {{ formatMoney((day.accounts[account.id] ?? emptyBucket).net) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="Без счёта">
                                <button v-if="hasBucket(day.withoutAccount)" type="button" class="cell-btn money-blur"
                                    :aria-label="`Без счёта, ${formatDayTitle(day.date)}: ${formatMoney(day.withoutAccount.net)}`"
                                    @click="openDayBucket(day.date, 'Без счёта', day.withoutAccount)">
                                    {{ formatMoney(day.withoutAccount.net) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="Поступления">
                                <button v-if="day.incomeParts.length" type="button" class="cell-btn money-blur"
                                    :aria-label="`Поступления, ${formatDayTitle(day.date)}: ${formatMoney(day.income)}`"
                                    @click="openIncome(`${formatDayTitle(day.date)} · поступления`, day.incomeParts, day.income)">
                                    {{ formatMoney(day.income) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="К разбору">
                                <button v-if="day.unreviewedItems.length" type="button"
                                    class="cell-btn cell-btn--review"
                                    :aria-label="`К разбору, ${formatDayTitle(day.date)}: списания ${formatMoney(day.unreviewedDebits)}, поступления ${formatMoney(day.unreviewedCredits)}`"
                                    @click="openUnreviewed(formatDayTitle(day.date) + ' · к разбору', day.unreviewedItems, day.unreviewedDebits, day.unreviewedCredits)">
                                    <span class="money-blur">{{ unreviewedLabel(day.unreviewedDebits, day.unreviewedCredits) }}</span>
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                        </tr>
                    </tbody>
                    <tfoot>
                        <tr>
                            <td class="day-cell">Итого</td>
                            <td v-for="account in summary.accounts" :key="account.id" class="amount-cell"
                                :data-label="account.name">
                                <button v-if="hasBucket(account.bucket)" type="button" class="cell-btn money-blur"
                                    @click="openBucket(account.name, account.bucket)">
                                    {{ formatMoney(account.bucket.net) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="Без счёта">
                                <button v-if="hasBucket(summary.withoutAccount)" type="button" class="cell-btn money-blur"
                                    @click="openBucket('Без счёта', summary.withoutAccount)">
                                    {{ formatMoney(summary.withoutAccount.net) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="Поступления">
                                <button v-if="summary.incomeParts.length" type="button" class="cell-btn money-blur"
                                    @click="openIncome('Поступления за период', summary.incomeParts, summary.income)">
                                    {{ formatMoney(summary.income) }}
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                            <td class="amount-cell" data-label="К разбору">
                                <button v-if="summary.unreviewedItems.length" type="button" class="cell-btn cell-btn--review"
                                    @click="openUnreviewed('К разбору за период', summary.unreviewedItems, summary.unreviewedDebits, summary.unreviewedCredits)">
                                    <span class="money-blur">{{ unreviewedLabel(summary.unreviewedDebits, summary.unreviewedCredits) }}</span>
                                </button>
                                <span v-else class="cell-empty">—</span>
                            </td>
                        </tr>
                    </tfoot>
                </table>
            </div>
            <div class="summary-note">
                Расходы и компенсации считаются по датам зачёта. Неразобранные суммы в итоги по счетам не входят;
                при сверке с исходной таблицей неразобранные списания входят в её общий расход.
            </div>
        </q-card>

        <q-dialog v-model="compositionOpen">
            <q-card v-if="composition" class="composition-dialog">
                <q-card-section class="composition-head">
                    <div>
                        <h2>{{ composition.title }}</h2>
                        <div v-if="composition.kind === 'bucket'" class="composition-sub">
                            Расходы <span class="money-blur">{{ formatMoney(composition.bucket.expenses) }}</span>
                            · Компенсации <span class="money-blur">{{ formatMoney(composition.bucket.compensations) }}</span>
                            · Итог <strong class="money-blur">{{ formatMoney(composition.bucket.net) }}</strong>
                        </div>
                        <div v-else-if="composition.kind === 'income'" class="composition-sub">
                            Всего поступлений <strong class="money-blur">{{ formatMoney(composition.total) }}</strong>
                            · не уменьшают расходы
                        </div>
                        <div v-else class="composition-sub">
                            Списания <span class="money-blur">{{ formatMoney(composition.debits) }}</span>
                            · Поступления <span class="money-blur">{{ formatMoney(composition.credits) }}</span>
                        </div>
                    </div>
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
                </q-card-section>
                <q-separator />
                <q-card-section class="composition-body">
                    <template v-if="composition.kind === 'unreviewed'">
                        <button v-for="item in composition.items" :key="item.transactionId" type="button"
                            class="composition-item" @click="editTransaction(item.transactionId)">
                            <div class="composition-item__main">
                                <div class="composition-item__title">
                                    {{ item.transactionTitle }}
                                    <q-badge v-if="item.partial" flat color="warning">частично</q-badge>
                                </div>
                                <div class="composition-item__meta">
                                    {{ formatShortDate(item.transactionDate) }}
                                    · банк <span class="money-blur">{{ formatSignedMoney(item.bankAmount) }}</span>
                                    · {{ SPENDING_MOVEMENT_KIND_LABELS[item.kind] ?? item.kind }}
                                </div>
                            </div>
                            <div class="composition-item__amount money-blur">
                                {{ formatMoney(item.unreviewedAmount) }}
                            </div>
                        </button>
                    </template>
                    <template v-else>
                        <button v-for="part in compositionParts" :key="part.part.id + part.transactionId"
                            type="button" class="composition-item" @click="editTransaction(part.transactionId)">
                            <div class="composition-item__main">
                                <div class="composition-item__title">
                                    {{ part.transactionTitle }}
                                    <q-icon v-if="part.signMismatch" name="sym_o_warning" size="14px" class="item-warning">
                                        <q-tooltip max-width="240px">
                                            Банковская сумма {{ formatSignedMoney(part.bankAmount) }} · знак отличается от решения
                                        </q-tooltip>
                                    </q-icon>
                                </div>
                                <div class="composition-item__meta">
                                    {{ formatShortDate(part.part.accrualDate) }}
                                    · {{ SPENDING_ACTION_LABELS[part.part.action] }}
                                    · {{ part.part.accountId ? (accountNameById.get(part.part.accountId) ?? 'Счёт недоступен') : 'Без счёта' }}
                                    <template v-if="part.part.articleId"> · {{ articles.find(a => a.id === part.part.articleId)?.name }}</template>
                                    <template v-if="part.transactionComment"> · {{ part.transactionComment }}</template>
                                </div>
                            </div>
                            <div class="composition-item__amount money-blur">
                                {{ formatMoney(part.part.amount) }}
                            </div>
                        </button>
                    </template>
                </q-card-section>
            </q-card>
        </q-dialog>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatMoney } from 'src/domain/budget/format'
import { emptySpendingBucket } from 'src/domain/spending/calc'
import { SPENDING_ACTION_LABELS, SPENDING_MOVEMENT_KIND_LABELS } from 'src/domain/spending/labels'
import type {
    SpendingSummary,
    SpendingSummaryBucket,
    SpendingSummaryPart,
    SpendingSummaryUnreviewedItem,
} from 'src/domain/spending/calc'
import SpendingColumnLabel from './SpendingColumnLabel.vue'
import {
    formatDayShort,
    formatDayTitle,
    formatShortDate,
    formatSignedMoney,
} from './format'

type CompositionState =
    | { kind: 'bucket'; title: string; bucket: SpendingSummaryBucket }
    | { kind: 'income'; title: string; total: number; parts: SpendingSummaryPart[] }
    | { kind: 'unreviewed'; title: string; items: SpendingSummaryUnreviewedItem[]; debits: number; credits: number }

const props = defineProps<{
    summary: SpendingSummary
    articles: { id: string; name: string }[]
}>()

const emit = defineEmits<{
    'edit-transaction': [transactionId: string]
}>()

const emptyBucket = emptySpendingBucket()
const compositionOpen = ref(false)
const composition = ref<CompositionState | null>(null)
const compositionParts = computed<SpendingSummaryPart[]>(() => {
    const value = composition.value
    if (!value) return []
    if (value.kind === 'bucket') return value.bucket.parts
    if (value.kind === 'income') return value.parts
    return []
})

const accountNameById = computed(() => new Map(props.summary.accounts.map(account => [account.id, account.name])))

const hasBucket = (bucket: SpendingSummaryBucket): boolean => bucket.parts.length > 0

const unreviewedLabel = (debits: number, credits: number): string => {
    const parts: string[] = []
    if (debits > 0.004) parts.push(`−${formatMoney(debits)}`)
    if (credits > 0.004) parts.push(`+${formatMoney(credits)}`)
    return parts.length ? parts.join(' / ') : '—'
}

const openBucket = (title: string, bucket: SpendingSummaryBucket) => {
    if (!hasBucket(bucket)) return
    composition.value = { kind: 'bucket', title, bucket }
    compositionOpen.value = true
}

const openDayBucket = (date: string, label: string, bucket: SpendingSummaryBucket) => {
    openBucket(`${label} · ${formatDayTitle(date)}`, bucket)
}

const openIncome = (title: string, parts: SpendingSummaryPart[], total: number) => {
    if (!parts.length) return
    composition.value = { kind: 'income', title, total, parts }
    compositionOpen.value = true
}

const openUnreviewed = (
    title: string,
    items: SpendingSummaryUnreviewedItem[],
    debits: number,
    credits: number,
) => {
    if (!items.length) return
    composition.value = { kind: 'unreviewed', title, items, debits, credits }
    compositionOpen.value = true
}

const editTransaction = (transactionId: string) => {
    compositionOpen.value = false
    emit('edit-transaction', transactionId)
}
</script>

<style lang="scss" scoped>
.summary {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
    max-width: 1160px;
}

.summary-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.stat-card {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 158px;
    max-width: 250px;
    padding: 8px 11px;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
    color: #1f2937;
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.stat-card:hover:not(:disabled) {
    border-color: #b7d2ca;
    background: #f9fcfb;
}

.stat-card:disabled {
    cursor: default;
}

.stat-card--inactive {
    opacity: 0.72;
}

.stat-card__name {
    display: flex;
    align-items: center;
    gap: 5px;
    color: #64748b;
    font-size: 11px;
    font-weight: 500;
}

.stat-card__main {
    font-size: 16px;
    font-weight: 600;
    line-height: 22px;
    font-variant-numeric: tabular-nums;
}

.stat-card--review .stat-card__main {
    color: #b45309;
}

.stat-card__sub {
    color: #64748b;
    font-size: 10.5px;
    line-height: 15px;
    font-variant-numeric: tabular-nums;
}

.stat-card--income .stat-card__main {
    color: #15803d;
}

.summary-card {
    border-radius: 10px;
    overflow: hidden;
}

.summary-empty {
    padding: 28px 16px;
    color: #64748b;
    font-size: 13px;
    text-align: center;
}

.summary-table-wrap {
    overflow-x: auto;
}

.summary-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
}

.summary-table th,
.summary-table td {
    padding: 7px 10px;
    border-bottom: 1px solid #edf0f3;
}

.summary-table th {
    background: #f8faf9;
    color: #64748b;
    font-size: 11px;
    font-weight: 500;
    text-align: right;
    white-space: nowrap;
}

.summary-table th:first-child,
.summary-table td:first-child {
    text-align: left;
    padding-left: 14px;
}

.summary-table td.amount-cell {
    text-align: right;
    white-space: nowrap;
}

.summary-table tbody tr:hover {
    background: #fafcfb;
}

.day-cell {
    color: #334155;
    font-size: 12px;
    white-space: nowrap;
}

.cell-btn {
    padding: 0;
    border: 0;
    background: transparent;
    color: #1f2937;
    font: inherit;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
}

.cell-btn:hover,
.cell-btn:focus-visible {
    color: #065f46;
    text-decoration: underline;
    outline: none;
}

.cell-btn--review {
    color: #b45309;
}

.cell-empty {
    color: #cbd5e1;
}

.summary-table tfoot td {
    background: #f6f8fa;
    border-bottom: 0;
    font-weight: 600;
}

.summary-table tfoot .cell-btn {
    font-weight: 600;
}

.summary-note {
    padding: 8px 14px 10px;
    border-top: 1px solid #edf0f3;
    color: #64748b;
    font-size: 11px;
    line-height: 1.45;
}

.composition-dialog {
    width: 560px;
    max-width: 95vw;
    max-height: 85dvh;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.composition-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
}

h2 {
    margin: 0 0 4px;
    color: #111827;
    font-size: 16px;
    font-weight: 600;
}

.composition-sub {
    color: #64748b;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
}

.composition-body {
    overflow-y: auto;
    padding: 4px 10px 10px;
}

.composition-item {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 8px 6px;
    border: 0;
    border-bottom: 1px solid #edf0f3;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.composition-item:last-child {
    border-bottom: 0;
}

.composition-item:hover {
    background: #f8fbfa;
}

.composition-item__main {
    min-width: 0;
}

.composition-item__title {
    display: flex;
    align-items: center;
    gap: 4px;
    color: #1f2937;
    font-size: 13px;
    font-weight: 500;
    overflow-wrap: anywhere;
}

.item-warning {
    color: #d97706;
}

.composition-item__meta {
    margin-top: 2px;
    color: #64748b;
    font-size: 11.5px;
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.composition-item__amount {
    flex: none;
    color: #1f2937;
    font-size: 13px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
}

@media (max-width: 599px) {
    .stat-card {
        flex: 1 1 148px;
        min-width: 0;
        max-width: none;
    }

    .summary-table,
    .summary-table tbody,
    .summary-table tfoot {
        display: block;
    }

    .summary-table thead {
        display: none;
    }

    .summary-table tr {
        display: block;
        padding: 8px 10px;
        border-bottom: 1px solid #edf0f3;
    }

    .summary-table tbody tr:last-child {
        border-bottom: 0;
    }

    .summary-table td,
    .summary-table td.amount-cell {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 3px 0;
        border: 0;
        text-align: right;
        white-space: normal;
    }

    .summary-table td::before {
        content: attr(data-label);
        color: #64748b;
        font-size: 12px;
        font-weight: 400;
        text-align: left;
    }

    .summary-table td.day-cell {
        padding: 0 0 4px;
        font-size: 13px;
        font-weight: 600;
        color: #111827;
    }

    .summary-table td.day-cell::before {
        content: none;
    }

    .summary-table tfoot tr {
        background: #f6f8fa;
    }

    .summary-table tfoot td {
        background: transparent;
    }

    .composition-head {
        padding: 12px;
    }
}
</style>
