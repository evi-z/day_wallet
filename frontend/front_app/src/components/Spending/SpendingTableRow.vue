<template>
    <tr class="entry" :class="state" :data-tx="tx.id" @click.capture="emit('focus', tx.id)" @keyup.tab="emit('focus', tx.id)"
        @keydown="navigate">
        <td><button class="cell name" @click="emit('edit',tx)" :title="title">
            <span class="movement" :class="badge.tone" :title="movementLabel" role="img" :aria-label="movementLabel">
                <q-icon :name="'sym_o_' + badge.icon" size="16px" />
            </span>
            <span class="operation">
                <template v-if="directed && tx.amount < 0">{{ tx.route }} <span class="arrow">→</span> </template>
                <span v-if="bank" class="brand" :title="bank.label">
                    <q-icon v-if="!bank.logo && bankDisplay === 'icon'" name="sym_o_account_balance" size="16px"
                        class="q-mr-xs" :aria-label="bank.label" />
                    <img v-else-if="bank.logo && bankDisplay !== 'name'" :src="bank.logo" :alt="bankDisplay === 'icon' ? bank.label : ''" />
                    <template v-if="bankDisplay !== 'icon'">{{ bank.label }} · </template>
                </span>{{ tx.title }}<template v-if="directed && tx.amount > 0"> <span class="arrow">→</span> {{ tx.route }}</template>
                <span v-else-if="!directed && route" class="route"> · {{ route }}</span>
            </span>
        </button></td>
        <td class="bank money-blur" :class="{ credit: tx.amount > 0 }">{{ formatSignedMoney(tx.amount) }}</td>
        <td v-if="visible.kind" class="kind" :title="kind">{{ kind }}</td>
        <td>
            <button class="cell accounting" :class="[{ pick: !split },part?.action]" data-field="decision"
                @click="split ? emit('edit',tx,'split') : openMenu('decision',$event)">
                <span v-if="mismatch" class="alert" title="Знак отличается от банковского. Проверьте повторный учёт">⚠ </span>{{ label }}
            </button>
        </td>
        <td>
            <button v-if="split" class="cell" :title="accountNames" @click="emit('edit',tx,'split')">{{ accountNames }}</button>
            <button v-else-if="part && part.action !== 'income'" class="cell pick" data-field="account"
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
import { movement, type BankDisplay } from 'src/domain/spending/presentation'
import DatePanel from 'src/components/DateInput/DatePanel.vue'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { type QMenu } from 'quasar'
import { SPENDING_MOVEMENT_KIND_LABELS, spendingDecisionStateLabel } from 'src/domain/spending/labels'
import { transactionHasSignMismatch, isSpendingIsoDate } from 'src/domain/spending/calc'
import { chooseDecision, complex, optionalColumns, type Choice, type Column } from 'src/domain/spending/table'
import type { SpendingTransactionData as Tx, SpendingArticle, ExpenseAccount, SpendingDecision } from 'src/domain/spending/types'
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
}>()
const emit = defineEmits<{
    focus: [id: string]
    edit: [tx: Tx, action?: 'split']
    save: [tx: Tx, decision: SpendingDecision, comment?: string]
}>()

const state = computed(() => props.tx.decision.state)
const split = computed(() => complex(props.tx))
const part = computed(() => split.value ? undefined : props.tx.decision.parts?.[0])
const kind = computed(() => SPENDING_MOVEMENT_KIND_LABELS[props.tx.kind])
const bank = computed(() => banks.find(b => b.value === props.tx.bankId)
    ?? (props.tx.bankName ? { label: props.tx.bankName, logo: undefined } : undefined))
const route = computed(() => props.tx.route !== props.tx.title ? props.tx.route : undefined)
const directed = computed(() => props.tx.kind === 'external_transfer' && route.value &&
    !/[→←↔]/.test(props.tx.title + route.value) && props.tx.amount !== 0)
const badge = computed(() => movement(props.tx))
const movementLabel = computed(() => props.tx.kind === 'external_transfer'
    ? props.tx.amount > 0 ? 'Входящий перевод' : 'Исходящий перевод'
    : kind.value)
const title = computed(() => [movementLabel.value, bank.value?.label, props.tx.title, route.value].filter(Boolean).join(' · '))
const label = computed(() => state.value === 'partial' ? 'Частично' :
    split.value ? (props.tx.decision.parts?.length === 1 ? 'С остатком' : 'Разделено · ' + props.tx.decision.parts?.length)
        : spendingDecisionStateLabel(props.tx))
const mismatch = computed(() => transactionHasSignMismatch(props.tx))
const currentAccount = computed(() => props.accounts.find(a => a.id === part.value?.accountId))
const accountNames = computed(() => [...new Set(props.tx.decision.parts?.map(p =>
    p.accountId ? props.accounts.find(item => item.id === p.accountId)?.name ?? 'Счёт недоступен' : 'Без счёта'))].join(', '))

const fields = ['article','date','comment'] as const
type Field = typeof fields[number]
const editing = ref(false)
const draft = ref('')
const inputs = ref<HTMLTextAreaElement[]>([])
const display = (field: Field) => {
    if (field === 'date') return part.value?.accrualDate === props.tx.date ? '' : formatShortDate(part.value?.accrualDate)
    if (field === 'article') return props.articles.find(a => a.id === part.value?.articleId)?.name
    return props.tx.comment
}
const start = async () => {
    draft.value = props.tx.comment ?? ''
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
const setDate = (date: string | null) => {
    if (!part.value || !date || !isSpendingIsoDate(date)) return
    popup.value?.hide()
    if (date !== part.value.accrualDate) {
        emit('save', props.tx, { ...props.tx.decision, parts: [{ ...part.value, accrualDate: date }] })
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
    if (value !== (props.tx.comment ?? '')) emit('save', props.tx, props.tx.decision, value)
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
const selected = computed(() => menu.value === 'decision' ? part.value?.action ?? state.value :
    menu.value === 'article' ? part.value?.articleId ?? '' : part.value?.accountId ?? '')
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
        { value: 'review', label: 'К разбору' }, { value: 'expense', label: 'Расход' },
        { value: 'compensation', label: 'Компенсация' }, { value: 'income', label: 'Поступление' },
        { value: 'transfer', label: 'Перевод себе' }, { value: 'ignore', label: 'Не учитывать' },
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
    if (!['ArrowDown','ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const buttons = Array.from((e.currentTarget as HTMLElement).querySelectorAll('button'))
    buttons[(buttons.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus()
}
const setAccount = (id: string) => {
    if (!part.value) return
    const updated = { ...part.value }
    if (id) updated.accountId = id
    else delete updated.accountId
    emit('save', props.tx, { ...props.tx.decision, parts: [updated] })
}
const choose = (value: string) => {
    popup.value?.hide()
    if (menu.value === 'article') {
        const assign = (id: string) => {
            if (!part.value) return
            const updated = { ...part.value }
            if (id) updated.articleId = id
            else delete updated.articleId
            emit('save', props.tx, { ...props.tx.decision, parts: [updated] })
        }
        if (value === 'new') props.createArticle(assign)
        else if (selected.value !== value) assign(value)
        return
    }
    if (menu.value === 'decision') {
        if (selected.value === value) return
        const decision = chooseDecision(props.tx, value as Choice, props.primary)
        emit('save', props.tx, decision)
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
.cell.name { display: flex; align-items: center; gap: 8px; }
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
.ignore .movement { color: #85908f; }
.arrow { margin: 0 2px; color: #71817e; }
.brand img { width: 17px; height: 17px; border-radius: 50%; margin-right: 4px; vertical-align: -4px; }
.entry:hover { background: #f7f9f9; }
.review:hover, .partial:hover { background: #fff5dc; }
.ignore:hover { background: #eff1f3; }
.cell:hover { box-shadow: inset 0 -1px #78968c80; }
.pick:hover::after { border-color: currentColor; }
.more:hover { color: #065f46; }
.cell:focus-visible, .editable textarea { outline: none; box-shadow: inset 0 0 0 1.5px #148267; }
.editable { position: relative; }
.editable textarea {
    position: absolute; inset: 0; z-index: 1; background: white; color: #142e2a;
}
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
.ignore { background: #f6f7f8; }
.ignore, .transfer, .ignore .bank, .transfer .bank, .ignore .accounting, .transfer .accounting { color: #85908f; }
.choices { display: grid; padding: 4px; min-width: 170px; }
.choices button { background: white; text-align: left; border: 0; border-radius: 4px; cursor: pointer; padding: 7px 12px; font: inherit; font-size: 13px; }
.choices button.current { color: #065f46; font-weight: 600; }
.choices button:hover, .choices button:focus { outline: none; background: #eaf5f1; }
</style>
