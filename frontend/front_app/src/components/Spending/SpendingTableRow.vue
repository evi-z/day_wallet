<template>
    <tr class="entry" :class="stateClass" :data-tx="tx.id" @click.capture="emit('focus', tx.id)" @keyup.tab="emit('focus', tx.id)"
        @keydown="navigate">
        <td><button class="cell name" @click="emit('edit',tx)" :title="title">
            <span class="movement" :class="badge.tone" :title="movementLabel" role="img" :aria-label="movementLabel">
                <q-icon :name="'sym_o_' + badge.icon" size="16px" />
            </span>
            <span v-if="bank" class="brand" :title="bank.label">
                <q-icon v-if="!bank.logo && bankDisplay === 'icon'" name="sym_o_account_balance" size="16px"
                    class="q-mr-xs" :aria-label="bank.label" />
                <img v-else-if="bank.logo && bankDisplay !== 'name'" :src="bank.logo" :alt="bankDisplay === 'icon' ? bank.label : ''" />
                <template v-if="bankDisplay !== 'icon'">{{ bank.label }} · </template>
            </span>
            <span class="operation">{{ operationText }}</span>
            <span v-for="label in labels" :key="label.id + label.name" class="label-chip">{{ label.name }}</span>
        </button></td>
        <td class="bank money-blur" :class="{ credit: tx.amount > 0 }">{{ formatSignedMoney(tx.amount) }}</td>
        <td v-if="visible.nature" class="kind" :title="natureLabel">{{ natureLabel }}</td>
        <td>
            <button class="cell accounting" :class="[part?.effect, { pick: !split }]" data-field="decision"
                @click="split ? emit('edit',tx,'split') : openMenu('decision',$event)">
                <span v-if="mismatch" class="alert" title="Знак отличается от банковского. Проверьте повторный учёт">⚠ </span>{{ label }}
            </button>
        </td>
        <td>
            <button v-if="split" class="cell" :title="accountNames" @click="emit('edit',tx,'split')">{{ accountNames }}</button>
            <button v-else-if="part && part.effect !== 'income' && part.effect !== 'none'" class="cell pick" data-field="account"
                @click="openMenu('account',$event)">
                <span v-if="currentAccount" class="dot" :style="{ background: currentAccount.color }" />{{ accountNames }}
            </button>
            <span v-else class="empty">—</span>
        </td>
        <template v-for="field in fields" :key="field">
            <td v-if="visible[field]" class="editable">
                <button v-if="field === 'comment' || part" class="cell" :data-field="field"
                    :aria-label="optionalColumns[field] + ' · ' + tx.title" :class="{ placeholder: !display(field), pick: field === 'article' }"
                    @click="field === 'comment' ? start() : openMenu(field,$event)">{{ display(field) || '—' }}</button>
                <span v-else class="empty">{{ split ? 'По частям' : '—' }}</span>
                <textarea v-if="editing && field === 'comment'" ref="inputs" v-model="draft" aria-label="Комментарий"
                    @blur="finish()" @keydown.esc.prevent="cancel" @keydown.enter.exact.prevent="finish(true)" />
            </td>
        </template>
        <td><button class="cell more" :aria-label="'Открыть операцию · ' + tx.title" @click="emit('edit',tx)">
                <q-icon name="sym_o_edit" size="16px" />
            </button>
            <q-menu v-if="anchor" ref="popup" :target="anchor" no-parent-event anchor="bottom left" self="top left"
                :offset="[0, 3]" @hide="anchor = null" @show="focusOption">
                <DatePanel v-if="menu === 'date' && part" :value="part.accrualDate" :reset-date="tx.date"
                    label="Дата зачёта" @select="setDate" @advance="menuKey" />
                <div v-else ref="choices" class="choices" @keydown="menuKey">
                    <button v-for="item in options" :key="item.value" :class="{ current: item.value === selected }"
                        @click="choose(item.value)">{{ item.label }}</button>
                </div>
            </q-menu>
        </td>
    </tr>
</template>

<script setup lang="ts">
import { banks } from './banks'
import { movement, sideBank, sidesSummary, type BankDisplay } from 'src/domain/spending/presentation'
import DatePanel from 'src/components/DateInput/DatePanel.vue'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { type QMenu } from 'quasar'
import { SPENDING_NATURE_LABELS, spendingDecisionStateLabel } from 'src/domain/spending/labels'
import { transactionHasSignMismatch, isSpendingIsoDate } from 'src/domain/spending/calc'
import {
    normalizeSpendingTransaction,
    resolveSpendingLabels,
    spendingTransactionParts,
} from 'src/domain/spending/normalize'
import { chooseTransaction, complex, optionalColumns, type Choice, type Column } from 'src/domain/spending/table'
import type {
    SpendingArticle,
    ExpenseAccount,
    SpendingRule,
    SpendingTransactionData as Tx,
} from 'src/domain/spending/types'
import { formatSignedMoney, formatShortDate } from './format'

const props = defineProps<{
    tx: Tx
    bankDisplay: BankDisplay
    visible: Record<Column, boolean>
    articles: SpendingArticle[]
    createArticle: (select: (id: string) => void) => void
    accounts: ExpenseAccount[]
    primary?: string
    createAccount: (select: (id: string) => void) => void
    rules?: SpendingRule[]
}>()
const emit = defineEmits<{
    focus: [id: string]
    edit: [tx: Tx, action?: 'split']
    save: [base: Tx, updated: Tx]
}>()

const normalized = computed(() => normalizeSpendingTransaction(props.tx))
const split = computed(() => complex(normalized.value))
const parts = computed(() => spendingTransactionParts(normalized.value))
const part = computed(() => split.value ? undefined : parts.value[0])
const stateClass = computed(() => {
    const n = normalized.value
    if (n.reviewState === 'review') return 'review'
    if (n.reviewState === 'partial') return 'partial'
    if (n.effect === 'none' && !n.parts.length) return 'transfer'
    return 'resolved'
})
const natureLabel = computed(() => SPENDING_NATURE_LABELS[normalized.value.nature])
const movementLabel = computed(() => `${natureLabel.value}${normalized.value.nature === 'transfer' ? ' · ' + sidesSummary(normalized.value) : ''}`)
const bank = computed(() => {
    const side = normalized.value.sides.from ?? normalized.value.sides.to
    const info = sideBank(side) ?? sideBank(normalized.value.sides.to) ?? sideBank(normalized.value.sides.from)
    if (!info) return undefined
    return banks.find(b => b.value === info.bankId) ?? (info.bankName ? { label: info.bankName, logo: undefined } : undefined)
})
const operationText = computed(() => {
    const n = normalized.value
    const route = sidesSummary(n)
    if (n.nature === 'transfer') {
        if (!route) return n.title
        if (route === n.title || route.includes(n.title)) return route
        return `${route} · ${n.title}`
    }
    if (!route || n.title.includes(route)) return n.title
    return `${n.title} · ${route}`
})
const labels = computed(() => resolveSpendingLabels(normalized.value, props.rules))
const badge = computed(() => movement(normalized.value))
const title = computed(() => [movementLabel.value, bank.value?.label, normalized.value.title, sidesSummary(normalized.value)].filter(Boolean).join(' · '))
const label = computed(() => split.value
    ? (normalized.value.reviewState === 'partial' ? 'Частично'
        : normalized.value.parts?.length === 1 ? 'С остатком' : 'Разделено · ' + parts.value.length)
    : spendingDecisionStateLabel(normalized.value))
const mismatch = computed(() => transactionHasSignMismatch(normalized.value))
const currentAccount = computed(() => props.accounts.find(a => a.id === part.value?.accountId))
const accountNames = computed(() => [...new Set(parts.value.map(p =>
    p.accountId ? props.accounts.find(item => item.id === p.accountId)?.name ?? 'Счёт недоступен' : 'Без счёта'))].join(', ') || 'Без счёта')

const fields = ['article', 'date', 'comment'] as const
type Field = typeof fields[number]
const editing = ref(false)
const draft = ref('')
const inputs = ref<HTMLTextAreaElement[]>([])
const display = (field: Field) => {
    if (field === 'date') return part.value?.accrualDate === normalized.value.date ? '' : formatShortDate(part.value?.accrualDate)
    if (field === 'article') return props.articles.find(a => a.id === part.value?.articleId)?.name
    return normalized.value.comment
}
const start = async () => {
    draft.value = normalized.value.comment ?? ''
    editing.value = true
    await nextTick()
    const input = inputs.value[0]
    if (!input) return
    input.focus({ preventScroll: true })
    const bounds = input.closest('.book')!.getBoundingClientRect()
    if (input.getBoundingClientRect().bottom > bounds.bottom) {
        input.style.top = 'auto'
        input.style.bottom = '0'
    }
}
const emitUpdated = (patch: Partial<Tx>) => {
    const updated: Tx = {
        ...normalized.value,
        ...patch,
        schemaVersion: 2,
    }
    emit('save', props.tx, updated)
}
const setDate = (date: string | null) => {
    const current = part.value
    if (!current || !date || !isSpendingIsoDate(date)) return
    popup.value?.hide()
    if (date !== current.accrualDate) {
        emitUpdated({ parts: [{ ...current, accrualDate: date }] })
    }
}
const focusField = () => {
    const button = inputs.value[0]?.parentElement?.querySelector('button')
    nextTick(() => button?.focus({ preventScroll: true }))
}
const cancel = () => {
    if (editing.value) focusField()
    editing.value = false
}
const finish = (restore = false) => {
    if (!editing.value) return
    if (restore) focusField()
    editing.value = false
    const value = draft.value.trim()
    if (value !== (normalized.value.comment ?? '')) emitUpdated({ comment: value || undefined })
}
const navigate = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return
    moveFocus(e, e.target as HTMLElement)
}
const moveFocus = (e: KeyboardEvent, target: HTMLElement) => {
    const current = target.closest('td')?.querySelector('button[data-field]')
    if (!current) return
    const row = target.closest('tr')!
    const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>('button[data-field]'))
    let next = buttons[buttons.indexOf(current as HTMLButtonElement) + (e.shiftKey ? -1 : 1)]
    if (!next) {
        const rows = row.closest('table')!.rows
        const step = e.shiftKey ? -1 : 1
        for (let i = row.rowIndex + step; rows[i] && !next; i += step) {
            const cells = rows[i]!.querySelectorAll<HTMLButtonElement>('button[data-field]')
            next = cells[e.shiftKey ? cells.length - 1 : 0]
        }
    }
    if (!next) return
    e.preventDefault()
    finish()
    next.focus()
}

const anchor = shallowRef<HTMLElement | null>(null)
const popup = ref<QMenu>()
const menu = ref<'decision' | 'account' | 'article' | 'date'>('decision')
const selected = computed(() => menu.value === 'decision'
    ? (normalized.value.reviewState === 'review' ? 'review'
        : normalized.value.reviewState === 'resolved' && !normalized.value.parts.length && normalized.value.effect === 'none' ? 'none'
            : part.value?.effect ?? '')
    : menu.value === 'article' ? part.value?.articleId ?? '' : part.value?.accountId ?? '')
const options = computed(() => {
    if (menu.value === 'account') return [
        { value: '', label: 'Без счёта' },
        ...props.accounts.filter(p => !p.archived).map(p => ({ value: p.id, label: p.name })),
        { value: 'new', label: '+ Новый счёт' },
    ]
    if (menu.value === 'article') return [
        { value: '', label: 'Без статьи' },
        ...props.articles.filter(a => !a.archived).map(a => ({ value: a.id, label: a.name })),
        { value: 'new', label: '+ Новая статья' },
    ]
    return [
        { value: 'review', label: 'К разбору' },
        { value: 'none', label: 'Без влияния' },
        { value: 'expense', label: 'Расход' },
        { value: 'compensation', label: 'Компенсация' },
        { value: 'income', label: 'Доход' },
    ]
})
const openMenu = async (type: typeof menu.value, event: MouseEvent) => {
    menu.value = type
    anchor.value = event.currentTarget as HTMLElement
    await nextTick()
    popup.value?.show()
}
const choices = ref<HTMLElement>()
const focusOption = () => {
    if (menu.value === 'date') return
    const current = choices.value?.querySelector<HTMLButtonElement>('.current')
    const option = current ?? choices.value?.querySelector('button')
    option?.focus({ preventScroll: true })
}
const menuKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
        const button = anchor.value
        popup.value?.hide()
        if (button) {
            e.preventDefault()
            button.focus()
            moveFocus(e, button)
        }
        return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const buttons = Array.from((e.currentTarget as HTMLElement).querySelectorAll('button'))
    buttons[(buttons.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus()
}
const setAccount = (id: string) => {
    const current = part.value
    if (!current) return
    const updated = { ...current }
    if (id) updated.accountId = id
    else delete updated.accountId
    emitUpdated({ parts: [updated] })
}
const choose = (value: string) => {
    popup.value?.hide()
    if (menu.value === 'article') {
        const assign = (id: string) => {
            const current = part.value
            if (!current) return
            const updated = { ...current }
            if (id) updated.articleId = id
            else delete updated.articleId
            emitUpdated({ parts: [updated] })
        }
        if (value === 'new') props.createArticle(assign)
        else if (selected.value !== value) assign(value)
        return
    }
    if (menu.value === 'decision') {
        if (selected.value === value) return
        emit('save', props.tx, chooseTransaction(normalized.value, value as Choice, props.primary))
    } else if (value === 'new') {
        props.createAccount(setAccount)
    } else if (selected.value !== value) setAccount(value)
}
</script>

<style scoped lang="scss">
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
.cell, .editable textarea {
    display: block; width: 100%; height: 33px; padding: 0 9px; border: 0; background: transparent;
    text-align: left; font: inherit; color: inherit; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.cell { cursor: pointer; }
.cell.name { display: flex; align-items: center; gap: 6px; }
.operation { overflow: hidden; text-overflow: ellipsis; }
.movement {
    display: inline-grid; place-items: center; flex: 0 0 22px; height: 22px; border-radius: 6px;
    background: color-mix(in srgb, currentColor 10%, transparent);
}
.purchase { color: #b06a16; }
.external { color: #476dc2; }
.internal { color: #687e87; }
.credit.movement { color: #078369; }
.debit { color: #966245; }
.ignore .movement, .transfer .movement { color: #85908f; }
.arrow { margin: 0 2px; color: #71817e; }
.brand img { width: 17px; height: 17px; border-radius: 50%; margin-right: 4px; vertical-align: -4px; }
.label-chip { flex: none; padding: 1px 6px; border-radius: 10px; background: #e6f5f0; color: #02614b; font-size: 10.5px; line-height: 16px; }
.entry:hover { background: #f7f9f9; }
.review:hover, .partial:hover { background: #fff5dc; }
.transfer:hover { background: #eff1f3; }
.cell:hover { box-shadow: inset 0 -1px #78968c80; }
.pick:hover::after { border-color: currentColor; }
.more:hover { color: #065f46; }
.cell:focus-visible, .editable textarea { outline: none; box-shadow: inset 0 0 0 1.5px #148267; }
.editable { position: relative; }
.editable textarea { position: absolute; inset: 0; z-index: 1; background: white; color: #142e2a; }
.editable textarea { height: 82px; padding-top: 7px; resize: none; white-space: pre-wrap; overflow: auto; }
.pick { padding-right: 19px; position: relative; color: #20584d; }
.pick::after { content: ''; width: 5px; height: 5px; transform: rotate(45deg); position: absolute; top: 13px; right: 9px; border: solid #879f98; border-width: 0 1px 1px 0; }
.bank { text-align: right; font-weight: 500; font-variant-numeric: tabular-nums; }
.credit, .compensation { color: #067254; }
.kind, .route, .more { color: #71817e; }
.route { font-size: 11px; }
.more { text-align: center; padding: 0; font-size: 19px; text-overflow: clip; }
.placeholder, .empty { color: #b9c4c3; }
.empty { padding-left: 9px; }
.review, .partial { background: #fffaed; }
.review .accounting, .partial .accounting, .alert { color: #a5530b; }
.ignore, .transfer { background: #f6f7f8; }
.ignore, .transfer, .ignore .bank, .transfer .bank, .ignore .accounting, .transfer .accounting { color: #85908f; }
.choices { display: grid; padding: 4px; min-width: 170px; }
.choices button { background: white; text-align: left; border: 0; border-radius: 4px; cursor: pointer; padding: 7px 12px; font: inherit; font-size: 13px; }
.choices button.current { color: #065f46; font-weight: 600; }
.choices button:hover, .choices button:focus { outline: none; background: #eaf5f1; }
</style>
