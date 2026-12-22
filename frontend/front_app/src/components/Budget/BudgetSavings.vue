<template>
    <div class="savings">
        <q-card flat bordered class="records">
            <header>
                <h2>Размещения</h2>
                <q-btn v-if="accounts.length" no-caps flat dense color="primary" icon="sym_o_add" label="Размещение"
                    @click="edit()" />
            </header>
            <q-chip v-if="selected" removable color="teal-1" @remove="filterId = ''">
                {{ selected.name }}
            </q-chip>
            <p v-if="!accounts.length">Создайте сберегательный счёт, затем укажите, где лежат деньги.</p>
            <p v-else-if="!visible.length">Добавьте размещение, например наличные или вклад.</p>
            <table v-else aria-label="Размещения">
                <thead>
                    <tr>
                        <th>Счёт</th>
                        <th>Размещение</th>
                        <th>Сумма</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody :class="{ limited: !allRecords }">
                    <tr v-for="item in visible" :key="item.id">
                        <td>{{ names.get(item.accountId) }}</td>
                        <td>
                            <button class="placement" title="Изменить название и ставку для всех счетов"
                                @click="editPlacement(item.placementId)">
                                {{ byId.get(item.placementId)?.name }}
                                <span v-if="byId.get(item.placementId)?.rate != null" class="rate">
                                    {{ rateLabel(byId.get(item.placementId)!) }}
                                </span>
                            </button>
                        </td>
                        <td data-label="Сумма"><span class="money-blur">{{ formatMoney(item.amount) }}</span></td>
                        <td class="actions">
                            <q-btn flat round dense size="sm" icon="sym_o_edit" aria-label="Изменить сумму или привязку"
                                @click="edit(item)" />
                            <q-btn flat round dense size="sm" icon="sym_o_delete" aria-label="Удалить запись"
                                @click="remove(item)" />
                        </td>
                    </tr>
                    <tr v-if="visible.length > 3" class="more">
                        <td colspan="4">
                            <q-btn flat dense no-caps color="primary" :aria-expanded="allRecords"
                                :label="allRecords ? 'Свернуть' : 'Показать все (' + visible.length + ')'"
                                @click="allRecords = !allRecords" />
                        </td>
                    </tr>
                </tbody>
                <tfoot>
                    <tr>
                        <td colspan="2">Итого</td>
                        <td><span class="money-blur">{{ formatMoney(total) }}</span></td>
                        <td></td>
                    </tr>
                </tfoot>
            </table>
        </q-card>

        <q-card flat bordered class="overview">
            <header>
                <h2>Сберегательные счета</h2>
                <q-btn v-if="accounts.length > 1" flat dense no-caps size="sm"
                    :icon="reorder ? 'sym_o_check' : 'sym_o_swap_vert'" :label="reorder ? 'Готово' : 'Порядок'"
                    @click="reorder = !reorder" />
                <q-btn flat dense round icon="sym_o_view_column" aria-label="Колонки счетов">
                    <q-tooltip>Колонки счетов</q-tooltip>
                    <q-menu anchor="bottom right" self="top right">
                        <div class="column q-pa-sm">
                            <q-toggle dense class="q-pa-sm" label="Начальный остаток" :model-value="showInitial"
                                @update:model-value="emit('update:showInitial', $event)" />
                            <q-toggle dense class="q-pa-sm" label="Разница" :model-value="showDifference"
                                @update:model-value="emit('update:showDifference', $event)" />
                        </div>
                    </q-menu>
                </q-btn>
                <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Счёт" @click="editAccount()" />
            </header>
            <p v-if="!accounts.length">Счёт показывает, на что вы копите. Например, «Подушка» или «Авто».</p>
            <template v-else>
                <table aria-label="Сберегательные счета">
                    <thead>
                        <tr>
                            <th>Счёт</th>
                            <th v-if="showInitial">Начальный остаток</th>
                            <th>Из распределений</th>
                            <th><SavingsColumnLabel v-bind="columnHelp.balance" /></th>
                            <th><SavingsColumnLabel v-bind="columnHelp.actual" /></th>
                            <th v-if="showDifference"><SavingsColumnLabel v-bind="columnHelp.difference" /></th>
                            <th aria-label="Действия"></th>
                        </tr>
                    </thead>
                    <tbody :class="{ limited: !allAccounts && !reorder }">
                        <tr v-for="(row, index) in rows" :key="row.account.id"
                            :class="{ active: selected?.id === row.account.id }">
                            <td>
                                <button :aria-pressed="selected?.id === row.account.id"
                                    title="Показать размещения счёта"
                                    @click="filterId = selected?.id === row.account.id ? '' : row.account.id">
                                    {{ row.account.name }}
                                </button>
                            </td>
                            <td v-if="showInitial" data-label="Начальный остаток" class="initial">
                                <MoneyInput v-model="row.account.initialBalance" class="account-money budget-field"
                                    :aria-label="'Начальный остаток · ' + row.account.name" />
                            </td>
                            <td data-label="Из распределений"><span class="money-blur">{{ formatMoney(row.allocated)
                            }}</span></td>
                            <td class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.balance" />
                                <span class="money-blur">{{ formatMoney(row.balance)
                            }}</span></td>
                            <td class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.actual" />
                                <strong class="money-blur">{{ money(row.actual) }}</strong></td>
                            <td v-if="showDifference" class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.difference" />
                                <span class="money-blur">{{ money(row.difference) }}</span>
                            </td>
                            <td class="actions">
                                <ReorderControls v-if="reorder" :can-up="index > 0" :can-down="index < rows.length - 1"
                                    @up="moveById(accounts, row.account.id, -1)"
                                    @down="moveById(accounts, row.account.id, 1)" />
                                <q-btn v-else flat dense round size="sm" icon="sym_o_more_vert"
                                    :aria-label="'Действия · ' + row.account.name">
                                    <q-menu>
                                        <q-list dense>
                                            <q-item clickable v-close-popup @click="editAccount(row.account)">
                                                <q-item-section>Переименовать</q-item-section>
                                            </q-item>
                                            <q-item clickable v-close-popup class="text-negative"
                                                @click="emit('removeAccount', row.account)">
                                                <q-item-section>Удалить счёт</q-item-section>
                                            </q-item>
                                        </q-list>
                                    </q-menu>
                                </q-btn>
                            </td>
                        </tr>
                        <tr v-if="rows.length > 3 && !reorder" class="more">
                            <td :colspan="5 + Number(showDifference) + Number(showInitial)">
                                <q-btn flat dense no-caps color="primary" :aria-expanded="allAccounts"
                                    :label="allAccounts ? 'Свернуть' : 'Показать все (' + rows.length + ')'"
                                    @click="allAccounts = !allAccounts" />
                            </td>
                        </tr>
                    </tbody>
                    <tfoot>
                        <tr>
                            <td>Итого</td>
                            <td v-if="showInitial" data-label="Начальный остаток">
                                <span class="money-blur">{{ formatMoney(totals.initial) }}</span>
                            </td>
                            <td data-label="Из распределений"><span class="money-blur">{{ formatMoney(totals.allocated)
                            }}</span></td>
                            <td class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.balance" />
                                <span class="money-blur">{{ formatMoney(totals.balance)
                            }}</span></td>
                            <td class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.actual" />
                                <span class="money-blur">{{ money(totals.actual) }}</span></td>
                            <td v-if="showDifference" class="metric">
                                <SavingsColumnLabel class="mobile-label" v-bind="columnHelp.difference" />
                                <span class="money-blur">{{
                                money(totals.difference) }}</span></td>
                            <td class="actions"></td>
                        </tr>
                    </tfoot>
                </table>
            </template>
        </q-card>

        <SavingsHistory v-if="accounts.length" class="history" :accounts="selected ? [selected] : accounts" :periods="periods"
            :current-date="currentDate" />

        <q-dialog v-model="open">
            <q-card class="editor">
                <form @submit.prevent="save">
                    <q-card-section class="column q-gutter-y-md">
                        <h2>{{ draft.id ? 'Изменить запись' : 'Разместить деньги' }}</h2>
                        <q-select v-model="draft.accountId" label="Сберегательный счёт" :options="accounts"
                            option-value="id" option-label="name" emit-value map-options dense outlined />
                        <div class="row items-center no-wrap q-gutter-x-sm">
                            <q-select class="col" v-model="draft.placementId" label="Размещение" :options="options"
                                option-value="id" option-label="label" emit-value map-options dense outlined />
                            <q-btn v-if="draft.placementId" flat round dense icon="sym_o_edit"
                                aria-label="Изменить общее размещение" @click="editPlacement(draft.placementId)" />
                        </div>
                        <template v-if="!draft.placementId">
                            <q-input v-model="draft.name" dense outlined label="Название размещения"
                                placeholder="Наличные, Яндекс Сейв, вклад…" />
                            <q-input v-model="draft.rate" dense outlined label="Ставка, % годовых (необязательно)"
                                inputmode="decimal" :error="!!draft.rate && rate === undefined"
                                error-message="Укажите неотрицательное число" hide-bottom-space />
                            <div v-if="match" class="text-caption text-grey-8">Будет использовано существующее
                                размещение.</div>
                        </template>
                        <q-input v-model="draft.amount" dense outlined label="Сумма, ₽" inputmode="decimal"
                            class="dw-money-field" :error="!!draft.amount && amount === undefined"
                            error-message="Укажите сумму от нуля, до двух знаков после запятой" hide-bottom-space />
                    </q-card-section>
                    <q-card-actions align="right">
                        <q-btn v-close-popup flat no-caps label="Отмена" />
                        <q-btn type="submit" unelevated no-caps color="primary" label="Сохранить" :disable="!valid" />
                    </q-card-actions>
                </form>
            </q-card>
        </q-dialog>

        <q-dialog v-model="editing">
            <q-card class="editor">
                <form @submit.prevent="savePlacement">
                    <q-card-section class="column q-gutter-y-md">
                        <h2>Изменить размещение</h2>
                        <div class="text-caption text-grey-8">Обновится во всех связанных записях
                            ({{ uses }})</div>
                        <q-input v-model="definition.name" dense outlined autofocus label="Название размещения" />
                        <q-input v-model="definition.rate" dense outlined label="Ставка, % годовых (необязательно)"
                            inputmode="decimal" :error="!!definition.rate && editedRate === undefined"
                            error-message="Укажите неотрицательное число" hide-bottom-space />
                        <div v-if="duplicate" class="text-negative">Размещение с таким названием и ставкой уже есть.
                        </div>
                    </q-card-section>
                    <q-card-actions align="right">
                        <q-btn v-if="!uses" flat no-caps color="negative" label="Удалить" @click="deletePlacement" />
                        <q-btn v-close-popup flat no-caps label="Отмена" />
                        <q-btn type="submit" unelevated no-caps color="primary" label="Сохранить" :disable="!canEdit" />
                    </q-card-actions>
                </form>
            </q-card>
        </q-dialog>
    </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useQuasar } from 'quasar'
import MoneyInput from 'src/components/MoneyInput/index.vue'
import SavingsColumnLabel from './SavingsColumnLabel.vue'
import ReorderControls from './ReorderControls.vue'
import { moveById } from 'src/domain/budget/order'
import { calcSavingsOverview, roundMoney } from 'src/domain/budget/calc'
import { formatMoney } from 'src/domain/budget/format'
import { createBudgetId } from 'src/domain/budget/defaults'
import { samePlacement } from 'src/domain/budget/placements'
import type { BudgetSavingsAccount, SavingsBook, SavingsHolding, SavingsPlacement } from 'src/domain/budget/types'
import type { BudgetPeriodDBData } from 'src/models/database'

const columnHelp = {
    balance: {
        label: 'Расчётный остаток',
        hint: 'Начальный остаток плюс взносы и корректировки по текущий период включительно.',
    },
    actual: {
        label: 'Факт',
        hint: 'Сумма размещений счёта. Для общего факта нужны размещения по всем счетам.',
    },
    difference: {
        label: 'Разница',
        hint: 'Факт минус расчётный остаток.',
    },
}

const SavingsHistory = defineAsyncComponent(() => import('./SavingsHistory.vue'))

const props = defineProps<{
    initialAccount: string
    accounts: BudgetSavingsAccount[]
    periods: BudgetPeriodDBData[]
    book: SavingsBook
    currentDate: string
    showInitial: boolean
    showDifference: boolean
    ensureAccount: (name: string) => string
}>()
const emit = defineEmits<{
    'update:book': [value: SavingsBook]
    removeAccount: [account: BudgetSavingsAccount]
    'update:showInitial': [value: boolean]
    'update:showDifference': [value: boolean]
}>()
const $q = useQuasar()
const filterId = ref(props.initialAccount)
const allRecords = ref(false)
const allAccounts = ref(!!props.initialAccount)
const reorder = ref(false)
const selected = computed(() => props.accounts.find(a => a.id === filterId.value))
const names = computed(() => new Map(props.accounts.map(a => [a.id, a.name])))
const visible = computed(() => selected.value
    ? props.book.holdings.filter(item => item.accountId === selected.value?.id) : props.book.holdings)
const total = computed(() => roundMoney(visible.value.reduce((sum, item) => sum + item.amount, 0)))
const rows = computed(() => calcSavingsOverview(props.periods, props.accounts, props.book.holdings, props.currentDate))
const money = (value?: number) => value === undefined ? '—' : formatMoney(value)
const totals = computed(() => {
    const initial = roundMoney(rows.value.reduce((sum, row) => sum + row.account.initialBalance, 0))
    const allocated = roundMoney(rows.value.reduce((sum, row) => sum + row.allocated, 0))
    const balance = roundMoney(rows.value.reduce((sum, row) => sum + row.balance, 0))
    const actual = rows.value.every(row => row.actual !== undefined)
        ? roundMoney(rows.value.reduce((sum, row) => sum + (row.actual ?? 0), 0)) : undefined
    return { initial, allocated, balance, actual, difference: actual === undefined ? undefined : roundMoney(actual - balance) }
})

const editAccount = (account?: BudgetSavingsAccount) => {
    $q.dialog({
        title: account ? 'Переименовать счёт' : 'Новый сберегательный счёт',
        prompt: { model: account?.name ?? '', label: 'Название', isValid: (name: string) => !!name.trim() },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: account ? 'Сохранить' : 'Создать', flat: true },
    }).onOk((value: string) => {
        const name = value.trim()
        if (props.accounts.some(item => item.id !== account?.id && item.name.toLowerCase() === name.toLowerCase())) {
            $q.notify({ type: 'warning', message: 'Счёт с таким названием уже есть.' })
            return
        }
        if (account) account.name = name
        else {
            filterId.value = props.ensureAccount(name)
            allAccounts.value = true
        }
    })
}

const byId = computed(() => new Map(props.book.placements.map(p => [p.id, p])))
const rateLabel = (p: SavingsPlacement) => p.rate === undefined ? ''
    : p.rate.toLocaleString('ru-RU', { maximumFractionDigits: 12 }) + '%'
const options = computed(() => [
    ...props.book.placements.map(p => ({ id: p.id, label: [p.name, rateLabel(p)].filter(Boolean).join(' · ') })),
    { id: '', label: '+ Новое размещение' },
])
const open = ref(false)
const draft = ref({ id: '', accountId: '', placementId: '', name: '', amount: '', rate: '' })
const edit = (item?: SavingsHolding) => {
    draft.value = {
        id: item?.id ?? '',
        accountId: item?.accountId ?? selected.value?.id ?? props.accounts[0]?.id ?? '',
        placementId: item?.placementId ?? '',
        name: '', rate: '',
        amount: item?.amount.toString().replace('.', ',') ?? '',
    }
    open.value = true
}
const decimal = (value: string, currency = false) => {
    const raw = value.trim().replace(',', '.')
    if (!/^\d+(\.\d+)?$/.test(raw)) return undefined
    if (currency && (raw.split('.')[1]?.length ?? 0) > 2) return undefined
    const number = Number(raw)
    return Number.isFinite(number) && number <= Number.MAX_SAFE_INTEGER / 100 ? number : undefined
}
const amount = computed(() => decimal(draft.value.amount.replace(/\s/g, ''), true))
const rate = computed(() => decimal(draft.value.rate))
const makePlacement = (id: string, name: string, value?: number): SavingsPlacement =>
    value === undefined ? { id, name: name.trim() } : { id, name: name.trim(), rate: value }
const match = computed(() => props.book.placements.find(p =>
    samePlacement(p, makePlacement('', draft.value.name, rate.value))))
const valid = computed(() => names.value.has(draft.value.accountId) && amount.value !== undefined
    && (draft.value.placementId ? byId.value.has(draft.value.placementId)
        : !!draft.value.name.trim() && (!draft.value.rate || rate.value !== undefined)))
const save = () => {
    if (!valid.value || amount.value === undefined) return
    const { id, accountId, name } = draft.value
    let placementId = draft.value.placementId || match.value?.id
    let placements = props.book.placements
    if (!placementId) {
        placementId = createBudgetId()
        placements = [...placements, makePlacement(placementId, name, rate.value)]
    }
    const item = { id: id || createBudgetId(), accountId, placementId, amount: amount.value }
    const holdings = id ? props.book.holdings.map(old => old.id === id ? item : old)
        : [...props.book.holdings, item]
    emit('update:book', { placements, holdings })
    if (!id && holdings.length > 3) allRecords.value = true
    if (selected.value) filterId.value = accountId
    open.value = false
}
const remove = (item: SavingsHolding) => {
    $q.dialog({
        title: 'Удалить запись?',
        message: [names.value.get(item.accountId), byId.value.get(item.placementId)?.name].join(' · '),
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
    }).onOk(() => emit('update:book', {
        ...props.book, holdings: props.book.holdings.filter(p => p.id !== item.id),
    }))
}

const editing = ref(false)
const definition = ref({ id: '', name: '', rate: '' })
const editPlacement = (id: string) => {
    const placement = byId.value.get(id)
    if (!placement) return
    definition.value = { id, name: placement.name, rate: placement.rate?.toString().replace('.', ',') ?? '' }
    editing.value = true
}
const uses = computed(() => props.book.holdings.filter(h => h.placementId === definition.value.id).length)
const editedRate = computed(() => decimal(definition.value.rate))
const edited = computed(() => makePlacement(definition.value.id, definition.value.name, editedRate.value))
const duplicate = computed(() => props.book.placements.some(p =>
    p.id !== edited.value.id && samePlacement(p, edited.value)))
const canEdit = computed(() => !!edited.value.name && !duplicate.value
    && (!definition.value.rate || editedRate.value !== undefined))
const savePlacement = () => {
    if (!canEdit.value) return
    const placements = props.book.placements.map(p => p.id === edited.value.id ? edited.value : p)
    emit('update:book', { ...props.book, placements })
    editing.value = false
}
const deletePlacement = () => {
    if (uses.value) return
    const placements = props.book.placements.filter(p => p.id !== definition.value.id)
    emit('update:book', { ...props.book, placements })
    draft.value.placementId = ''
    editing.value = false
}
</script>

<style scoped lang="scss">
.savings {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
    gap: 14px;
    align-items: start;
    padding-top: 8px;
    container: savings / inline-size;
}

.history {
    grid-column: 1 / -1;
    min-width: 0;
}

.records,
.overview {
    min-width: 0;
    container-type: inline-size;
    overflow: auto;
}

@container (min-width: 961px) {

    .records,
    .overview {
        align-self: stretch;
        max-height: clamp(270px, 38dvh, 430px);
    }

    header {
        position: sticky;
        top: 0;
        background: white;
        z-index: 2;
    }

    tfoot {
        position: sticky;
        bottom: 0;
        z-index: 1;
    }
}

header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    padding: 10px 14px;
    border-bottom: 1px solid #e5e7eb;
    font-size: 12px;
}

h2 {
    margin: 0 auto 0 0;
    font-size: 16px;
    line-height: 24px;
    font-weight: 600;
    letter-spacing: normal;
}

p {
    margin: 12px 14px;
    font-size: 12px;
    color: #64748b;
}

.q-chip {
    margin: 10px 12px 0;
    max-width: 90%;
}

table {
    width: 100%;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    border-collapse: collapse;
}

th,
td {
    text-align: right;
    padding: 10px 8px;
    border-bottom: 1px solid #edf0f3;
}

th {
    color: #64748b;
    font-size: 12px;
    font-weight: 500;
}

td {
    white-space: nowrap;
}

th:first-child,
td:first-child,
.savings> :first-child tbody td:nth-child(2),
.savings> :first-child th:nth-child(2) {
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
}

td:first-child,
th:first-child {
    padding-left: 14px;
}

td:last-child,
th:last-child {
    padding-right: 14px;
}

tfoot {
    font-weight: 600;
    background: #f6f8fa;
}

.active {
    background: #e1efec;
}

button[aria-pressed],
.placement {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--q-primary);
    font: inherit;
    font-weight: 500;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
}

button[aria-pressed]:hover,
.placement:hover {
    text-decoration: underline;
}

.rate {
    display: inline-block;
    margin-left: 4px;
    padding: 1px 6px;
    border-radius: 5px;
    background: #e1efec;
    color: #22675c;
    font-size: 12px;
    white-space: nowrap;
}

.actions {
    color: #64748b;
    padding-block: 4px;
}

.mobile-label { display: none; }

.overview header {
    gap: 6px;
}

.overview td {
    padding-inline: 6px;
}

.overview td:first-child {
    padding-left: 14px;
    min-width: 108px;
}

.overview .actions {
    width: 34px;
}

.initial {
    padding-block: 4px;
    align-items: center;
}

.account-money {
    width: 116px;
    margin-left: auto;
}

.account-money :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.editor {
    width: 390px;
    max-width: 94vw;
}

.more {
    display: none;
}

@container savings (max-width: 960px) {
    .more {
        display: table-row;
    }

    .limited tr:nth-child(n + 4):not(.more) {
        display: none;
    }

    .savings>.q-card {
        grid-column: 1 / -1;
    }
}

@container (min-width: 521px) and (max-width: 670px) {
    .overview table {
        font-size: 12px;
    }

    .overview th,
    .overview td {
        padding-inline: 4px;
    }

    .overview th {
        font-size: 11px;
    }

    .overview td:first-child {
        min-width: 82px;
        padding-left: 8px;
    }

    .account-money {
        width: 94px;
    }

    .account-money :deep(input) {
        padding-inline: 4px;
        font-size: 12px;
    }
}

@container (max-width: 520px) {
    .overview h2 {
        width: 100%;
    }

    .overview header {
        gap: 4px 12px;
    }

    .overview header> :last-child {
        margin-left: auto;
    }

    table,
    tbody,
    tfoot {
        display: block;
    }

    thead {
        display: none;
    }

    tr {
        display: flex;
        flex-direction: column;
        padding: 10px 14px;
        border-bottom: 1px solid #e5e7eb;
    }

    tr td,
    tr td:first-child,
    tr td:last-child {
        padding: 3px 0;
        border: 0;
    }

    td:first-child {
        font-weight: 600;
    }

    td[data-label], td.metric {
        display: flex;
        justify-content: space-between;
        gap: 8px;
    }

    td[data-label]::before { content: attr(data-label); }
    td[data-label]::before, .mobile-label {
        display: inline;
        color: #64748b;
        font-size: 12px;
        font-weight: 400;
    }

    .actions {
        align-self: end;
    }

    .overview tbody tr {
        position: relative;
    }

    .overview tbody td:first-child {
        padding: 4px 36px 8px 6px;
    }

    .overview tbody .actions {
        position: absolute;
        top: 5px;
        right: 8px;
    }

    .overview tfoot .actions {
        display: none;
    }

    .more {
        display: flex;
    }

    .savings> :first-child tfoot tr {
        flex-direction: row;
        justify-content: space-between;
    }

    .savings> :first-child tfoot td:last-child {
        display: none;
    }
}
</style>
