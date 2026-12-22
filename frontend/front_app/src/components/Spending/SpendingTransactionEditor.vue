<template>
    <q-dialog :model-value="modelValue" @update:model-value="value => emit('update:modelValue', value)">
        <q-card v-if="transaction" class="editor-dialog">
            <div class="editor-scroll">
                <q-card-section class="editor-head">
                    <div class="editor-head__main">
                        <h2>{{ transaction.title }}</h2>
                        <div class="editor-meta">
                            <span>{{ formatShortDate(transaction.date) }}</span>
                            <span>·</span>
                            <span>{{ SPENDING_MOVEMENT_KIND_LABELS[transaction.kind] ?? transaction.kind }}</span>
                            <template v-if="transaction.route && transaction.route !== transaction.title">
                                <span>·</span>
                                <span>{{ transaction.route }}</span>
                            </template>
                            <template v-if="transaction.source">
                                <span>·</span>
                                <span>{{ transaction.source }}</span>
                            </template>
                        </div>
                    </div>
                    <div class="editor-bank">
                        <div class="editor-bank__amount money-blur" :class="{ positive: transaction.amount > 0 }">
                            {{ formatSignedMoney(transaction.amount) }}
                        </div>
                        <div class="editor-bank__label">сумма банка</div>
                    </div>
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
                </q-card-section>
                <q-separator />

                <q-card-section class="editor-body column q-gutter-y-md">
                    <div>
                        <div class="section-caption">Решение</div>
                        <div class="mode-tabs" role="tablist" aria-label="Решение по операции">
                            <button v-for="option in modeOptions" :key="option.value" type="button" role="tab"
                                class="mode-tab" :class="{ 'mode-tab--active': mode === option.value }"
                                :aria-selected="mode === option.value" @click="setMode(option.value)">
                                {{ option.label }}
                            </button>
                        </div>
                    </div>

                    <template v-if="mode === 'parts'">
                        <div v-if="mismatchText" class="warning-box">
                            <q-icon name="sym_o_warning" size="17px" />
                            <span>{{ mismatchText }}</span>
                        </div>

                        <div class="parts-list">
                            <div v-for="(part, index) in parts" :key="part.id" class="part-card">
                                <div class="part-grid">
                                    <q-select :model-value="part.action" :options="actionOptions" emit-value map-options
                                        dense outlined label="Действие" class="part-action"
                                        @update:model-value="value => part.action = value" />
                                    <MoneyInput :model-value="part.amount" dense outlined class="part-amount budget-field"
                                        aria-label="Сумма части"
                                        @update:model-value="value => part.amount = Math.abs(Number(value) || 0)" />
                                    <q-select :model-value="part.pocketId ?? ''" :options="pocketOptions"
                                        emit-value map-options dense outlined label="Карман" class="part-pocket"
                                        @update:model-value="value => changePocket(part, value)" />
                                    <q-select :model-value="part.articleId ?? ''" :options="articleOptions(part)"
                                        dense outlined emit-value map-options label="Статья" class="part-article"
                                        @update:model-value="value => changeArticle(part, value)" />
                                    <q-input :model-value="part.accrualDate" type="date" dense outlined
                                        label="Дата зачёта" class="part-date" hide-bottom-space
                                        :error="!isIsoDate(part.accrualDate)"
                                        @update:model-value="value => part.accrualDate = String(value ?? '')" />
                                    <q-btn flat round dense size="sm" icon="sym_o_delete" color="grey-7"
                                        class="part-remove" :disable="parts.length <= 1"
                                        aria-label="Удалить часть" @click="removePart(index)">
                                        <q-tooltip>Удалить часть</q-tooltip>
                                    </q-btn>
                                </div>
                            </div>
                        </div>

                        <div class="parts-footer">
                            <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить часть"
                                @click="addPart" />
                            <div class="parts-totals">
                                <span>Частей: <strong>{{ parts.length }}</strong></span>
                                <span>Сумма частей: <strong class="money-blur">{{ formatMoney(partsSum) }}</strong></span>
                                <span :class="{ 'text-negative': partsSum > bankMagnitude + 0.004 }">
                                    Остаток:
                                    <strong class="money-blur">{{ formatMoney(Math.max(0, remainder)) }}</strong>
                                </span>
                            </div>
                        </div>

                        <div v-if="partsSum > bankMagnitude + 0.004" class="error-box">
                            Сумма частей больше банковской операции на
                            <span class="money-blur">{{ formatMoney(partsSum - bankMagnitude) }}</span>
                        </div>

                        <div v-else-if="remainder > 0.004" class="remainder-box">
                            <div class="remainder-box__title">
                                Остаток <span class="money-blur">{{ formatMoney(remainder) }}</span> — что с ним сделать?
                            </div>
                            <div class="remainder-options">
                                <button type="button" class="remainder-option"
                                    :class="{ 'remainder-option--active': remainderChoice === 'review' }"
                                    :aria-pressed="remainderChoice === 'review'"
                                    @click="remainderChoice = 'review'">
                                    Оставить к разбору
                                </button>
                                <button type="button" class="remainder-option"
                                    :class="{ 'remainder-option--active': remainderChoice === 'exclude' }"
                                    :aria-pressed="remainderChoice === 'exclude'"
                                    @click="remainderChoice = 'exclude'">
                                    Не учитывать остаток
                                </button>
                            </div>
                        </div>

                        <div v-if="partsInvalidDate" class="error-box">У каждой части должна быть корректная дата зачёта</div>
                        <div v-else-if="partsZero" class="error-box">У каждой части должна быть положительная сумма</div>
                    </template>

                    <div v-else-if="mode === 'review'" class="state-hint">
                        Операция останется в фильтре «К разбору» и не попадёт в итоги по карманам
                    </div>
                    <div v-else-if="mode === 'transfer'" class="state-hint">
                        Перевод себе исключает обе стороны перемещения денег из расходов
                    </div>
                    <div v-else class="state-hint">
                        Операция исключена из всех итогов, но сохраняется в журнале
                    </div>
                    <q-input v-model="note" dense outlined autogrow label="Комментарий к операции" />
                </q-card-section>
            </div>

            <q-separator />
            <q-card-actions class="editor-actions">
                <q-btn flat dense no-caps color="negative" icon="sym_o_delete" label="Удалить"
                    class="editor-delete" @click="confirmDelete" />
                <q-space />
                <q-btn v-close-popup flat no-caps label="Отмена" />
                <q-btn unelevated no-caps color="primary" label="Сохранить" :disable="!canSave" @click="save" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import MoneyInput from 'src/components/MoneyInput/index.vue'
import { formatMoney } from 'src/domain/budget/format'
import {
    hasSpendingSignMismatch,
    isSpendingIsoDate as isIsoDate,
    roundSpendingMoney,
    suggestSpendingAction,
    sumSpendingParts,
    transactionMagnitude,
} from 'src/domain/spending/calc'
import { createSpendingId } from 'src/domain/spending/defaults'
import {
    SPENDING_ACTION_LABELS,
    SPENDING_MOVEMENT_KIND_LABELS,
    SPENDING_PART_ACTIONS,
} from 'src/domain/spending/labels'
import type {
    SpendingDecision,
    SpendingPart,
    SpendingArticle,
    SpendingPartAction,
    SpendingPocket,
    SpendingTransactionData,
} from 'src/domain/spending/types'
import {
    decisionMismatchText,
    formatShortDate,
    formatSignedMoney,
} from './format'

type EditorMode = 'review' | 'transfer' | 'ignore' | 'parts'

const props = defineProps<{
    modelValue: boolean
    transaction: SpendingTransactionData | null
    articles: SpendingArticle[]
    createArticle: (select: (id: string) => void) => void
    pockets: SpendingPocket[]
    defaultPocketId?: string
    initialAction?: SpendingPartAction | 'split' | null
    ensurePocket: (name: string) => string
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    save: [decision: SpendingDecision, comment: string]
    delete: [transactionId: string]
}>()

const $q = useQuasar()
const note = ref('')
const mode = ref<EditorMode>('review')
const parts = ref<SpendingPart[]>([])
const remainderChoice = ref<'exclude' | 'review' | undefined>(undefined)

const modeOptions: Array<{ label: string; value: EditorMode }> = [
    { label: 'К разбору', value: 'review' },
    { label: 'Разобрать', value: 'parts' },
    { label: 'Перевод себе', value: 'transfer' },
    { label: 'Не учитывать', value: 'ignore' },
]

const actionOptions = SPENDING_PART_ACTIONS.map(action => ({
    label: SPENDING_ACTION_LABELS[action],
    value: action,
}))

const pocketOptions = computed(() => {
    const ordered = [...props.pockets].sort((left, right) =>
        Number(!!left.archived) - Number(!!right.archived) || left.name.localeCompare(right.name, 'ru'))
    return [
        ...ordered.map(pocket => ({
            label: pocket.archived ? `${pocket.name} (архив)` : pocket.name,
            value: pocket.id,
        })),
        { label: 'Без счёта', value: '' },
        { label: '+ Новый карман…', value: '__new__' },
    ]
})

const bankMagnitude = computed(() => props.transaction ? transactionMagnitude(props.transaction) : 0)
const partsSum = computed(() => sumSpendingParts(parts.value))
const remainder = computed(() => roundSpendingMoney(Math.max(0, bankMagnitude.value - partsSum.value)))
const partsInvalidDate = computed(() => parts.value.some(part => !isIsoDate(part.accrualDate)))
const partsZero = computed(() => parts.value.some(part => !(Number(part.amount) > 0)))

const mismatchText = computed(() => {
    if (!props.transaction) return ''
    const mismatched = parts.value.some(part => hasSpendingSignMismatch(props.transaction!, part))
    return mismatched ? decisionMismatchText(props.transaction, parts.value) : ''
})

const clonePart = (part: SpendingPart): SpendingPart => ({ ...part })

const createSuggestedPart = (
    transaction: SpendingTransactionData,
    action?: SpendingPartAction,
    pocketId = props.defaultPocketId,
): SpendingPart => {
    const resolvedAction = action ?? suggestSpendingAction(transaction.amount)
    return {
        id: createSpendingId('part'),
        action: resolvedAction,
        amount: transactionMagnitude(transaction),
        accrualDate: transaction.date,
        ...(resolvedAction !== 'income' && pocketId ? { pocketId } : {}),
    }
}

const initialize = () => {
    const transaction = props.transaction
    if (!transaction) return
    note.value = transaction.comment ?? ''
    const existing = (transaction.decision?.parts ?? []).map(clonePart)
    const action = props.initialAction
    const state = transaction.decision?.state ?? 'review'

    if (action) {
        mode.value = 'parts'
        if (action === 'split' && existing.length && (state === 'resolved' || state === 'partial')) {
            parts.value = existing
            remainderChoice.value = state === 'partial' ? 'review' : transaction.decision?.remainder
        } else {
            const resolvedAction = action === 'split' ? suggestSpendingAction(transaction.amount) : action
            parts.value = [createSuggestedPart(transaction, resolvedAction)]
            remainderChoice.value = undefined
        }
        return
    }

    if (state === 'resolved' || state === 'partial') {
        mode.value = 'parts'
        parts.value = existing.length ? existing : [createSuggestedPart(transaction)]
        remainderChoice.value = state === 'partial' ? 'review' : transaction.decision?.remainder
        return
    }

    if (state === 'transfer' || state === 'ignore') {
        mode.value = state
        parts.value = []
        remainderChoice.value = undefined
        return
    }

    mode.value = 'review'
    parts.value = []
    remainderChoice.value = undefined
}

watch(() => props.modelValue, value => {
    if (value) initialize()
}, { immediate: true })

watch(() => props.transaction?.id, () => {
    if (props.modelValue) initialize()
})

const setMode = (next: EditorMode) => {
    if (next === 'parts' && !parts.value.length && props.transaction) {
        parts.value = [createSuggestedPart(props.transaction)]
        remainderChoice.value = undefined
    }
    mode.value = next
}

const addPart = () => {
    if (!props.transaction) return
    const last = parts.value[parts.value.length - 1]
    const action = last?.action ?? suggestSpendingAction(props.transaction.amount)
    const pocketId = last?.pocketId ?? props.defaultPocketId
    const amount = remainder.value > 0.004 ? remainder.value : 0
    parts.value.push({
        id: createSpendingId('part'),
        action,
        amount,
        accrualDate: last?.accrualDate ?? props.transaction.date,
        ...(action !== 'income' && pocketId ? { pocketId } : {}),
    })
}

const removePart = (index: number) => {
    if (parts.value.length <= 1) return
    parts.value.splice(index, 1)
}

const articleOptions = (part: SpendingPart) => [
    { label: 'Без статьи', value: '' },
    ...props.articles.filter(a => !a.archived || a.id === part.articleId)
        .map(a => ({ label: a.name, value: a.id })),
    { label: '+ Новая статья', value: 'new' },
]
const changeArticle = (part: SpendingPart, id: string) => {
    if (id === 'new') props.createArticle(value => { part.articleId = value })
    else if (id) part.articleId = id
    else delete part.articleId
}

const changePocket = (part: SpendingPart, value: string) => {
    if (value === '__new__') {
        $q.dialog({
            title: 'Новый карман',
            prompt: {
                model: '',
                label: 'Название',
                isValid: (name: string) => {
                    const trimmed = String(name).trim()
                    if (!trimmed) return false
                    return !props.pockets.some(pocket =>
                        pocket.name.trim().toLowerCase() === trimmed.toLowerCase())
                },
            },
            cancel: { label: 'Отмена', flat: true },
            ok: { label: 'Создать', color: 'primary', flat: true },
            persistent: true,
        }).onOk((name: string) => {
            part.pocketId = props.ensurePocket(String(name).trim())
        })
        return
    }
    if (!value) delete part.pocketId
    else part.pocketId = value
}

const canSave = computed(() => {
    if (!props.transaction) return false
    if (mode.value !== 'parts') return true
    if (!parts.value.length) return false
    if (partsInvalidDate.value || partsZero.value) return false
    if (partsSum.value > bankMagnitude.value + 0.004) return false
    if (remainder.value > 0.004 && !remainderChoice.value) return false
    return true
})

const buildDecision = (): SpendingDecision => {
    if (mode.value === 'review') return { state: 'review' }
    if (mode.value === 'transfer') return { state: 'transfer' }
    if (mode.value === 'ignore') return { state: 'ignore' }

    const cleanParts: SpendingPart[] = parts.value.map(part => {
        const result: SpendingPart = {
            id: part.id || createSpendingId('part'),
            action: part.action,
            amount: roundSpendingMoney(Math.max(0, Number(part.amount) || 0)),
            accrualDate: part.accrualDate,
        }
        const pocketId = part.pocketId?.trim()
        if (pocketId) result.pocketId = pocketId
        if (part.articleId) result.articleId = part.articleId
        return result
    })
    if (remainder.value <= 0.004) return { state: 'resolved', parts: cleanParts }
    if (remainderChoice.value === 'exclude') {
        return { state: 'resolved', parts: cleanParts, remainder: 'exclude' }
    }
    return { state: 'partial', parts: cleanParts, remainder: 'review' }
}

const save = () => {
    if (!canSave.value) return
    emit('save', buildDecision(), note.value.trim())
}

const confirmDelete = () => {
    if (!props.transaction) return
    const id = props.transaction.id
    $q.dialog({
        title: 'Удалить операцию?',
        message: `«${props.transaction.title}» будет удалена вместе с решением.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => emit('delete', id))
}
</script>

<style lang="scss" scoped>
.editor-dialog {
    width: 820px;
    max-width: 96vw;
    max-height: 88dvh;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.editor-scroll {
    overflow-y: auto;
    min-height: 0;
}

.editor-head {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
}

.editor-head__main {
    flex: 1 1 auto;
    min-width: 0;
}

h2 {
    margin: 0 0 4px;
    font-size: 16px;
    line-height: 21px;
    font-weight: 600;
    color: #111827;
    overflow-wrap: anywhere;
}

.editor-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    color: #64748b;
    font-size: 12px;
}

.editor-bank {
    flex: none;
    text-align: right;
}

.editor-bank__amount {
    font-size: 16px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: #111827;
}

.editor-bank__amount.positive {
    color: #15803d;
}

.editor-bank__label {
    color: #94a3b8;
    font-size: 10px;
}

.editor-body {
    padding: 12px 16px 14px;
}

.section-caption {
    margin-bottom: 5px;
    color: #64748b;
    font-size: 11px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.03em;
}

.mode-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 3px;
    border-radius: 9px;
    background: #f1f5f5;
}

.mode-tab {
    flex: 1 1 auto;
    min-height: 30px;
    padding: 4px 10px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: #4b5563;
    font: inherit;
    font-size: 12.5px;
    cursor: pointer;
}

.mode-tab:hover {
    background: rgba(255, 255, 255, 0.55);
}

.mode-tab--active {
    background: #fff;
    color: #065f46;
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.parts-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.part-card {
    padding: 8px;
    border: 1px solid #e5e7eb;
    border-radius: 9px;
    background: #fbfcfc;
}

.part-grid {
    display: grid;
    grid-template-columns: 144px 112px minmax(0, 1fr) minmax(0, 1fr) 142px 30px;
    gap: 6px;
    align-items: center;
}

.part-grid > * { min-width: 0; }
.part-grid :deep(.q-field__native) { flex-wrap: nowrap; }
.part-grid :deep(.q-select .q-field__native > span) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.part-amount :deep(input) { text-align: center; padding-block: 0; height: 40px; }
.part-remove { justify-self: center; }

.parts-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
}

.parts-totals {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    color: #475569;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
}

.parts-totals strong {
    color: #111827;
    font-weight: 600;
}

.warning-box,
.error-box,
.remainder-box {
    display: flex;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    font-size: 12px;
    line-height: 1.4;
}

.warning-box {
    align-items: flex-start;
    border: 1px solid #fde68a;
    background: #fffbeb;
    color: #92400e;
}

.warning-box .q-icon {
    flex: none;
    margin-top: 1px;
}

.error-box {
    border: 1px solid #fecaca;
    background: #fef2f2;
    color: #b91c1c;
}

.remainder-box {
    flex-direction: column;
    gap: 6px;
    border: 1px solid #dbe4e6;
    background: #f8fafb;
    color: #334155;
}

.remainder-box__title {
    font-weight: 500;
}

.remainder-options {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.remainder-option {
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 7px;
    background: #fff;
    color: #475569;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
}

.remainder-option--active {
    border-color: #065f46;
    background: #e9f5f1;
    color: #065f46;
    font-weight: 500;
}

.state-hint {
    padding: 9px 10px;
    border-radius: 8px;
    background: #f8fafb;
    color: #64748b;
    font-size: 12px;
    line-height: 1.45;
}

.editor-actions {
    padding: 8px 14px 10px;
    gap: 6px;
}

@media (max-width: 599px) {
    .editor-head {
        flex-wrap: wrap;
        padding: 12px;
    }

    .editor-bank {
        margin-left: auto;
    }

    .editor-body {
        padding: 10px 12px 12px;
    }

    .part-grid {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }

    .part-action,
    .part-amount {
        grid-column: auto;
    }

    .part-pocket {
        grid-column: 1 / 2;
    }

    .part-date {
        grid-column: 2 / 3;
    }

    .part-remove {
        grid-column: 1 / -1;
        justify-self: end;
        margin-top: -2px;
    }


    .editor-delete {
        padding-inline: 4px;
    }
}
</style>
