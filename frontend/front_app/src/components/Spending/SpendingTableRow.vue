<template>
    <tr class="entry" :class="state" :data-tx="tx.id" @click.capture="emit('focus', tx.id)" @keyup.tab="emit('focus', tx.id)"
        @keydown="navigate">
        <td><button class="cell name" @click="emit('edit',tx)" :title="title">
            {{ tx.title }} <span v-if="tx.route && tx.route !== tx.title" class="route">· {{ tx.route }}</span>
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
            <button v-if="split" class="cell" :title="pocketNames" @click="emit('edit',tx,'split')">{{ pocketNames }}</button>
            <button v-else-if="part && part.action !== 'income'" class="cell pick" data-field="pocket"
                @click="openMenu('pocket',$event)">{{ pocketNames }}</button>
            <span v-else class="empty">—</span>
        </td>
        <template v-for="field in fields" :key="field">
            <td v-if="visible[field]" class="editable">
                <button v-if="field === 'comment' || part" class="cell" :data-field="field"
                    :aria-label="optionalColumns[field] + ' · ' + tx.title" :class="{ placeholder: !display(field) }"
                    @click="field === 'date' ? openMenu('date',$event) : start(field)">{{ display(field) || '—' }}</button>
                <span v-else class="empty">{{ split ? 'По частям' : '—' }}</span>
                <template v-if="editing === field">
                    <textarea v-if="field === 'comment'" ref="inputs" v-model="draft" aria-label="Комментарий"
                        @blur="finish()" @keydown.esc.prevent="cancel" @keydown.enter.exact.prevent="finish(true)" />
                    <input v-else ref="inputs" v-model="draft" :aria-label="optionalColumns[field]"
                        type="text" list="articles"
                        @blur="finish()" @keydown.esc.prevent="cancel" @keydown.enter.prevent="finish(true)" />
                </template>
            </td>
        </template>
        <td><button class="cell more" :aria-label="'Действия · ' + tx.title" @click="openMenu('more',$event)">⋮</button>
            <q-menu v-if="anchor" ref="popup" :target="anchor" no-parent-event anchor="bottom left" self="top left"
                :offset="[0, 3]" @hide="anchor = null" @show="focusOption">
                <div v-if="menu === 'date'" class="date-panel">
                    <div class="row items-center q-pa-sm">
                        <input ref="dateInput" v-model="draft" type="date" aria-label="Дата зачёта"
                            @keydown.enter.prevent="setDate(draft)" @keydown.tab="menuKey" />
                        <q-btn flat dense no-caps color="primary" label="Применить" :disable="!isSpendingIsoDate(draft)"
                            @click="setDate(draft)" />
                    </div>
                    <q-date flat minimal mask="YYYY-MM-DD" :model-value="draft" :first-day-of-week="1"
                        @update:model-value="setDate" />
                    <q-btn flat dense no-caps class="full-width q-mb-sm" color="primary"
                        :label="'В день операции · ' + formatShortDate(tx.date)" @click="setDate(tx.date)" />
                </div>
                <div v-else ref="choices" class="choices" @keydown="menuKey">
                    <button v-for="item in options" :key="item.value" :class="{ current: item.value === selected }"
                        @click="choose(item.value)">{{ item.label }}</button>
                </div>
            </q-menu>
        </td>
    </tr>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { useQuasar, type QMenu } from 'quasar'
import { SPENDING_MOVEMENT_KIND_LABELS, spendingDecisionStateLabel } from 'src/domain/spending/labels'
import { transactionHasSignMismatch, isSpendingIsoDate } from 'src/domain/spending/calc'
import { chooseDecision, complex, optionalColumns, type Choice, type Column } from 'src/domain/spending/table'
import type { SpendingTransactionData as Tx, SpendingPocket, SpendingDecision } from 'src/domain/spending/types'
import { formatSignedMoney, formatShortDate } from './format'

const props = defineProps<{
    tx: Tx
    visible: Record<Column, boolean>
    pockets: SpendingPocket[]
    primary?: string
    ensurePocket: (name: string) => string
}>()
const emit = defineEmits<{
    focus: [id: string]
    edit: [tx: Tx, action?: 'split']
    save: [tx: Tx, decision: SpendingDecision, comment?: string]
}>()
const $q = useQuasar()
const state = computed(() => props.tx.decision.state)
const split = computed(() => complex(props.tx))
const part = computed(() => split.value ? undefined : props.tx.decision.parts?.[0])
const kind = computed(() => SPENDING_MOVEMENT_KIND_LABELS[props.tx.kind])
const title = computed(() => [props.tx.title, props.tx.route].filter(Boolean).join(' · '))
const label = computed(() => state.value === 'partial' ? 'Частично' :
    split.value ? (props.tx.decision.parts?.length === 1 ? 'С остатком' : 'Разделено · ' + props.tx.decision.parts?.length)
        : spendingDecisionStateLabel(props.tx))
const mismatch = computed(() => transactionHasSignMismatch(props.tx))
const pocketNames = computed(() => [...new Set(props.tx.decision.parts?.map(p =>
    props.pockets.find(item => item.id === p.pocketId)?.name ?? 'Без счёта'))].join(', '))

const fields = ['article','date','comment'] as const
type Field = typeof fields[number]
const editing = ref<Exclude<Field, 'date'>>()
const draft = ref('')
const inputs = ref<(HTMLInputElement | HTMLTextAreaElement)[]>([])
const display = (field: Field) => {
    if (field === 'date') return part.value?.accrualDate === props.tx.date ? '' : formatShortDate(part.value?.accrualDate)
    if (field === 'article') return part.value?.article
    return props.tx.comment || props.tx.decision.parts?.map(p => p.comment).filter(Boolean).join(' · ')
}
const start = async (field: Exclude<Field, 'date'>) => {
    draft.value = field === 'comment' ? props.tx.comment || part.value?.comment || '' : part.value?.article ?? ''
    editing.value = field
    await nextTick()
    const input = inputs.value[0]
    input?.focus({ preventScroll: true })
    if (field === 'comment' && input) {
        const bounds = input.closest('.book')!.getBoundingClientRect()
        if (input.getBoundingClientRect().bottom > bounds.bottom) {
            input.style.top = 'auto'
            input.style.bottom = '0'
        }
    }
}
const dateInput = ref<HTMLInputElement>()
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
    editing.value = undefined
}
const finish = (restore = false) => {
    const field = editing.value
    if (!field) return
    if (restore) focusField()
    editing.value = undefined
    const tx = props.tx
    const value = draft.value.trim()
    if (field === 'comment' && (tx.comment || !part.value?.comment)) {
        if (value !== (tx.comment ?? '')) emit('save', tx, tx.decision, value)
        return
    }
    if (!part.value) return
    if (value !== (part.value[field] ?? '')) {
        emit('save', tx, { ...tx.decision, parts: [{ ...part.value, [field]: value }] })
    }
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
const menu = ref<'decision' | 'pocket' | 'more' | 'date'>('decision')
const selected = computed(() => menu.value === 'decision' ? part.value?.action ?? state.value : part.value?.pocketId ?? '')
const options = computed(() => {
    if (menu.value === 'pocket') return [
        { value: '', label: 'Без счёта' },
        ...props.pockets.filter(p => !p.archived).map(p => ({ value: p.id, label: p.name })),
        { value: 'new', label: '+ Новый карман' },
    ]
    const actions = [{ value: 'split', label: 'Разделить…' }]
    if (menu.value === 'more') return [{ value: 'edit', label: 'Открыть операцию' }, ...actions]
    return [
        { value: 'review', label: 'К разбору' }, { value: 'expense', label: 'Расход' },
        { value: 'compensation', label: 'Компенсация' }, { value: 'income', label: 'Поступление' },
        { value: 'transfer', label: 'Перевод себе' }, { value: 'ignore', label: 'Не учитывать' }, ...actions,
    ]
})
const openMenu = async (type: typeof menu.value, event: MouseEvent) => {
    menu.value = type
    if (type === 'date') draft.value = part.value!.accrualDate
    anchor.value = event.currentTarget as HTMLElement
    await nextTick()
    popup.value?.show()
}
const choices = ref<HTMLElement>()
const focusOption = () => {
    if (menu.value === 'date') return dateInput.value?.focus({ preventScroll: true })
    const current = choices.value?.querySelector<HTMLButtonElement>('.current')
    const option = current ?? choices.value?.querySelector('button')
    option?.focus({ preventScroll: true })
}
const menuKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
        const button = anchor.value
        if (menu.value === 'date') setDate(draft.value)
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
const setPocket = (id: string) => {
    if (!part.value) return
    const updated = { ...part.value }
    if (id) updated.pocketId = id
    else delete updated.pocketId
    emit('save', props.tx, { ...props.tx.decision, parts: [updated] })
}
const choose = (value: string) => {
    popup.value?.hide()
    if (menu.value !== 'pocket' && (value === 'edit' || value === 'split')) return emit('edit', props.tx, value === 'split' ? 'split' : undefined)
    if (menu.value === 'decision') {
        if (selected.value === value) return
        const decision = chooseDecision(props.tx, value as Choice, props.primary)
        const comment = props.tx.comment || (!decision.parts ? part.value?.comment : undefined)
        emit('save', props.tx, decision, comment)
    } else if (value === 'new') {
        $q.dialog({ title: 'Новый карман', prompt: { model: '', label: 'Название',
            isValid: (name: string) => !!name.trim() && !props.pockets.some(p => p.name.toLowerCase() === name.trim().toLowerCase()) },
            cancel: 'Отмена', ok: 'Создать' }).onOk((name: string) => setPocket(props.ensurePocket(name)))
    } else if (selected.value !== value) setPocket(value)
}
</script>

<style scoped lang="scss">
.cell, .editable input, .editable textarea {
    display: block; width: 100%; height: 33px; padding: 0 9px; border: 0; background: transparent;
    text-align: left; font: inherit; color: inherit; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.cell { cursor: pointer; }
.cell:hover { background: #065f460b; }
.cell:focus-visible, .editable input, .editable textarea { outline: none; box-shadow: inset 0 0 0 1.5px #148267; }
.editable { position: relative; }
.editable input, .editable textarea {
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
.date-panel input { border: 1px solid #d5e1dc; border-radius: 5px; padding: 5px; margin-right: auto; }
.choices { display: grid; padding: 4px; min-width: 170px; }
.choices button { background: white; text-align: left; border: 0; border-radius: 4px; cursor: pointer; padding: 7px 12px; font: inherit; font-size: 13px; }
.choices button.current { color: #065f46; font-weight: 600; }
.choices button:hover, .choices button:focus { outline: none; background: #eaf5f1; }
</style>
