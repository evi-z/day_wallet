<template>
    <div class="ledger">
        <div class="tools">
            <slot />
            <q-btn flat dense no-caps icon="sym_o_keyboard_double_arrow_down" label="К следующей"
                title="Перейти к следующей неразобранной операции" :disable="!days.some(d => d.count)" @click="jump" />
            <q-space />
            <q-btn flat dense no-caps icon="sym_o_undo" label="Отменить" :disable="!undoable" @click="emit('undo')" />
            <q-separator vertical inset />
            <q-btn flat dense no-caps :icon="allClosed ? 'sym_o_unfold_more' : 'sym_o_unfold_less'"
                :label="allClosed ? 'Развернуть дни' : 'Свернуть дни'"
                @click="closed = allClosed ? new Set() : new Set(days.map(d => d.date))" />
            <q-btn flat dense no-caps icon="sym_o_tune" label="Вид">
                <q-menu anchor="bottom right" self="top right" :offset="[0,5]">
                    <div class="column q-pa-sm view-options">
                        <strong>Порядок дней</strong>
                        <q-radio :model-value="prefs.desc" :val="true" size="sm" label="Сначала новые" @update:model-value="setOrder" />
                        <q-radio :model-value="prefs.desc" :val="false" size="sm" label="Сначала старые" @update:model-value="setOrder" />
                        <q-separator class="q-my-sm" />
                        <strong>Колонки</strong>
                        <q-checkbox v-for="(label,key) in optionalColumns" :key="key" v-model="prefs.visible[key]" :label="label" size="sm" />
                    </div>
                </q-menu>
            </q-btn>
        </div>
        <q-markup-table ref="grid" flat dense separator="none" class="book" :style="{ '--min': minWidth + 'px' }">
            <colgroup>
                <col><col style="width: clamp(118px, 8vw, 145px)"><col v-if="prefs.visible.kind" style="width: clamp(137px, 10vw, 182px)">
                <col style="width: clamp(139px, 9vw, 164px)"><col style="width: clamp(130px, 9vw, 170px)">
                <col v-if="prefs.visible.article" style="width: clamp(125px, 10vw, 190px)">
                <col v-if="prefs.visible.date" style="width: 111px">
                <col v-if="prefs.visible.comment"><col style="width: 36px">
            </colgroup>
            <thead><tr>
                <th>Операция</th><th class="text-right">Сумма банка</th><th v-if="prefs.visible.kind">Тип движения</th>
                <th>Учёт</th><th>Счёт</th><th v-if="prefs.visible.article">Статья</th>
                <th v-if="prefs.visible.date">Дата зачёта</th><th v-if="prefs.visible.comment">Комментарий</th><th aria-label="Действия" />
            </tr></thead>
            <tbody v-for="day in days" :key="day.date">
                <tr class="band"><th :colspan="span" scope="rowgroup">
                    <button class="day" :aria-expanded="!closed.has(day.date)" @click="toggle(day.date)">
                        <q-icon :name="closed.has(day.date) ? 'sym_o_chevron_right' : 'sym_o_expand_more'" size="18px" />
                        <strong>{{ dateLabel(day.date) }}</strong>
                        <span class="count">{{ filtered ? 'Видно ' : '' }}{{ day.items.length }} оп.</span>
                        <span v-if="day.count" class="pending">{{ day.count }} к разбору</span>
                        <template v-if="closed.has(day.date)">
                            <span class="ellipsis money-blur">{{ detail(day) }}</span>
                            <strong class="money-blur net">{{ formatMoney(day.net) }}</strong>
                        </template>
                    </button>
                </th></tr>
                <template v-if="!closed.has(day.date)">
                    <SpendingTableRow v-for="tx in day.items" :key="tx.id" :tx="tx" :articles="articles" :create-article="createArticle"
                        :visible="prefs.visible"
                        :accounts="accounts" :primary="primary" :create-account="createAccount"
                        @edit="edit" @focus="focusRow" @save="save" />
                    <tr class="subtotal"><td :colspan="span">
                        <div class="totals">
                            <strong>{{ filtered ? 'Итого за весь день' : 'Итого за день' }}</strong>
                            <span v-if="day.breakdown.length" class="money-blur">{{ detail(day) }}</span>
                            <span v-if="day.income" class="money-blur">Поступления {{ formatMoney(day.income) }}</span>
                            <span v-if="day.debits || day.credits" class="pending money-blur">К разбору
                                {{ [day.debits ? formatSignedMoney(-day.debits) : '', day.credits ? formatSignedMoney(day.credits) : ''].filter(Boolean).join(' / ') }}
                            </span>
                            <span v-for="p in day.incoming" :key="p.transactionId + p.part.id" class="money-blur">
                                Включено с {{ formatShortDate(p.transactionDate) }} · {{ formatMoney(p.part.amount) }}
                            </span>
                            <span v-for="p in day.outgoing" :key="p.id" class="money-blur">
                                На {{ formatShortDate(p.accrualDate) }} · {{ formatMoney(p.amount) }}
                            </span>
                            <strong class="net money-blur">{{ formatMoney(day.net) }}</strong>
                        </div>
                    </td></tr>
                </template>
            </tbody>
            <tbody v-if="!days.length"><tr><td :colspan="span" class="text-center q-pa-lg">{{ emptyText }}</td></tr></tbody>
        </q-markup-table>
    </div>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { groupDays, optionalColumns } from 'src/domain/spending/table'
import type { SpendingSummary } from 'src/domain/spending/calc'
import { isUnreviewedTransaction } from 'src/domain/spending/calc'
import type { SpendingTransactionData as Tx, SpendingArticle, SpendingDecision, ExpenseAccount } from 'src/domain/spending/types'
import { formatMoney } from 'src/domain/budget/format'
import { formatShortDate, formatSignedMoney } from './format'
import SpendingTableRow from './SpendingTableRow.vue'

const props = defineProps<{
    rows: Tx[]
    summary: SpendingSummary
    articles: SpendingArticle[]
    createArticle: (select: (id: string) => void) => void
    accounts: ExpenseAccount[]
    primary?: string
    createAccount: (select: (id: string) => void) => void
    emptyText: string
    filtered: boolean
    undoable: boolean
}>()
const emit = defineEmits<{
    focus: [id: string]
    edit: [tx: Tx, action?: 'split']
    save: [tx: Tx, decision: SpendingDecision, comment?: string]
    undo: []
}>()

const prefs = ref({ desc: false, visible: { kind: true, article: true, date: true, comment: true } })
const storageKey = 'dw-spending-columns-v1'
try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    prefs.value.desc = saved.desc === true
    for (const key of Object.keys(optionalColumns) as (keyof typeof optionalColumns)[]) {
        prefs.value.visible[key] = saved.visible?.[key] !== false
    }
} catch { /* Повреждённые настройки вида не мешают работе с журналом. */ }
watch(prefs, value => localStorage.setItem(storageKey, JSON.stringify(value)), { deep: true })
const span = computed(() => 5 + Object.values(prefs.value.visible).filter(Boolean).length)
const minWidth = computed(() => {
    const v = prefs.value.visible
    return 610 + (v.kind ? 137 : 0) + (v.article ? 125 : 0) + (v.date ? 111 : 0) + (v.comment ? 128 : 0)
})
const closed = ref(new Set<string>())
const days = computed(() => groupDays(props.rows, props.summary, prefs.value.desc, props.filtered))
const allClosed = computed(() => days.value.every(d => closed.value.has(d.date)))
const formatter = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
const dateLabel = (date: string) => formatter.format(new Date(date + 'T12:00:00')).replace(' г.', '')
const detail = (day: ReturnType<typeof groupDays>[number]) =>
    day.breakdown.map(b => b.name + '  ' + formatMoney(b.net)).join('    ·    ')
const grid = ref<{ $el: HTMLElement }>()
const toggle = (date: string) => {
    if (closed.value.has(date)) closed.value.delete(date)
    else closed.value.add(date)
}
const setOrder = (descending: boolean) => {
    prefs.value.desc = descending
    grid.value?.$el.scrollTo(0, 0)
}
let current = ''
const focusRow = (id: string) => {
    current = id
    emit('focus', id)
}
const jump = async () => {
    const rows = days.value.flatMap(d => d.items)
    const start = rows.findIndex(tx => tx.id === current) + 1
    const tx = [...rows.slice(start), ...rows.slice(0,start)].find(isUnreviewedTransaction)
    if (!tx) return
    closed.value.delete(tx.date)
    await nextTick()
    const button = grid.value?.$el.querySelector<HTMLButtonElement>('[data-tx="' + CSS.escape(tx.id) + '"] .accounting')
    button?.scrollIntoView({ block: 'center' })
    button?.focus({ preventScroll: true })
}
const edit = (tx: Tx, action?: 'split') => emit('edit', tx, action)
const save = (tx: Tx, decision: SpendingDecision, comment?: string) => emit('save',tx,decision,comment)
</script>

<style scoped lang="scss">
.ledger { display: flex; flex-direction: column; min-height: 0; flex: 1; border: 1px solid #dce5e2; border-radius: 10px; overflow: hidden; background: white; }
.tools { display: flex; align-items: center; gap: 8px; padding: 4px 9px; white-space: nowrap; color: #49635e; border-bottom: 1px solid #e1e8e6; }
.tools :deep(.q-btn) { font-size: 12px; min-height: 28px; padding-inline: 6px; }
.view-options { font-size: 13px; min-width: 200px; }
.view-options strong { padding: 3px 8px; color: #50645f; font-size: 12px; }

.tools :deep(.q-icon) { font-size: 17px; }
.book { flex: 1; min-height: 0; overflow: auto; border-radius: 0; scroll-padding-top: 74px; scrollbar-gutter: stable; }
.book :deep(table) { width: 100%; min-width: var(--min); table-layout: fixed; border-spacing: 0; border-collapse: separate; }
.book :deep(.q-table tr), .book :deep(.q-table tr > *) { height: 34px; padding: 0; font-size: 12px; }
.book :deep(.q-table .entry td) { border-bottom: 1px solid #edf1f0; }
.book :deep(.q-table .entry .kind), .book :deep(.q-table .entry .bank), .book :deep(.q-table thead th) { padding: 0 9px; overflow: hidden; text-overflow: ellipsis; }
.book :deep(.entry td::before) { display: none; }

.book th { position: sticky; text-align: left; }
.book thead th { top: 0; z-index: 4; background: #fff; color: #586b6a; font-weight: 500; border-bottom: 1px solid #dbe5e1; }
.book thead th.text-right { text-align: right; }
.band th { top: 34px; z-index: 3; background: #214f62; }
.day, .totals { display: flex; align-items: center; gap: 6px 14px; width: 100%; padding: 0 12px; font-size: 12px; }
.day { height: 34px; border: none; background: transparent; cursor: pointer; color: white; }
.day strong { font-size: 13px; }
.day .q-icon { margin-right: -8px; }
.day:hover { background: #2c6175; }
.count { color: #d2e6ed; }
.day .net { color: white; }
.day .pending { color: #693706; background: #ffe3ae; padding: 1px 8px; border-radius: 10px; font-weight: 500; }
.day[aria-expanded="false"] { border-bottom: 2px solid white; }
.day:focus-visible { outline: 2px solid #91d3cc; outline-offset: -3px; }
.pending { color: #a45513; }
.totals { flex-wrap: wrap; min-height: 35px; padding-block: 6px; background: #dff1e7; color: #225342; border-top: 1px solid #c6e1d2; font-variant-numeric: tabular-nums; }
.net { margin-left: auto; font-size: 13px; color: #065f46; }
.subtotal td { border-bottom: 12px solid white; }
</style>
