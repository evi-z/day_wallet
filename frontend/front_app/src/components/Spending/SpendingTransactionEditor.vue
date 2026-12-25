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
                            <span>{{ SPENDING_NATURE_LABELS[nature] }}</span>
                            <template v-if="routeSummary">
                                <span>·</span>
                                <span>{{ routeSummary }}</span>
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
                        <div class="section-caption">Стороны движения</div>
                        <div class="sides-grid">
                            <SpendingSideEditor v-model="fromSide" label="Откуда" :financial-accounts="financialAccounts" />
                            <SpendingSideEditor v-model="toSide" label="Куда" :financial-accounts="financialAccounts" />
                        </div>
                        <div v-if="incompleteSides" class="sides-hint">
                            Стороны указаны не полностью. Неизвестная сторона не получает выдуманное имя или счёт.
                        </div>
                    </div>

                    <div>
                        <div class="section-caption">Банковская природа</div>
                        <q-select v-model="nature" :options="natureOptions" emit-value map-options dense outlined
                            class="nature-field" />
                    </div>

                    <div>
                        <div class="section-caption">Разбор и бюджетный эффект</div>
                        <div class="mode-tabs" role="tablist" aria-label="Разбор и бюджетный эффект">
                            <button v-for="option in modeOptions" :key="option.value" type="button" role="tab"
                                class="mode-tab" :class="{ 'mode-tab--active': mode === option.value }"
                                :aria-selected="mode === option.value" @click="setMode(option.value)">
                                {{ option.label }}
                            </button>
                        </div>
                        <div v-if="suggestionText" class="suggestion-box">
                            <q-icon name="sym_o_lightbulb" size="16px" />
                            <span>{{ suggestionText }}. Можно выбрать другой эффект.</span>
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
                                    <q-select :model-value="partEffect(part)" :options="effectOptions" emit-value map-options
                                        dense outlined label="Бюджетный эффект" class="part-action"
                                        @update:model-value="value => changePartEffect(part, value)" />
                                    <MoneyInput :model-value="part.amount" dense outlined class="part-amount budget-field"
                                        aria-label="Сумма части"
                                        @update:model-value="value => part.amount = Math.abs(Number(value) || 0)" />
                                    <q-select :model-value="part.accountId ?? ''" :options="accountOptions"
                                        emit-value map-options dense outlined label="Счёт" class="part-account"
                                        :disable="partEffect(part) === 'income' || partEffect(part) === 'none'"
                                        @update:model-value="value => changeAccount(part, value)" />
                                    <q-select :model-value="part.articleId ?? ''" :options="articleOptions(part)"
                                        dense outlined emit-value map-options label="Статья" class="part-article"
                                        @update:model-value="value => changeArticle(part, value)" />
                                    <DateInput v-model="part.accrualDate" label="Дата зачёта"
                                        :reset-date="transaction.date" class="part-date" />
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

                    <template v-else-if="mode === 'expense' || mode === 'compensation' || mode === 'income'">
                        <div v-if="mismatchText" class="warning-box">
                            <q-icon name="sym_o_warning" size="17px" />
                            <span>{{ mismatchText }}</span>
                        </div>
                        <div class="part-card single-part">
                            <div class="single-part-grid">
                                <q-select v-if="mode !== 'income'" :model-value="singlePart?.accountId ?? ''"
                                    :options="accountOptions" emit-value map-options dense outlined label="Счёт"
                                    class="part-account" @update:model-value="value => changeSingleAccount(value)" />
                                <q-select :model-value="singlePart?.articleId ?? ''" :options="articleOptions(singlePart)"
                                    dense outlined emit-value map-options label="Статья" class="part-article"
                                    @update:model-value="value => changeSingleArticle(value)" />
                                <DateInput v-if="singlePart" v-model="singlePart.accrualDate" label="Дата зачёта"
                                    :reset-date="transaction.date" class="part-date" />
                            </div>
                            <div class="single-part-hint">
                                Весь банковский платёж <strong class="money-blur">{{ formatMoney(bankMagnitude) }}</strong>.
                                Для нескольких эффектов выберите «Части».
                            </div>
                        </div>
                    </template>

                    <div v-else-if="mode === 'review'" class="state-hint">
                        Операция останется в фильтре «К разбору» и не попадёт в итоги по счетам
                    </div>
                    <div v-else class="state-hint">
                        Без влияния: запись сохраняется в журнале, но не меняет расходы и доходы. Можно выбрать другой эффект.
                    </div>

                    <div v-if="labels.length" class="labels-line">
                        <span class="section-caption">Метки</span>
                        <span v-for="label in labels" :key="label.id + label.name" class="label-chip">{{ label.name }}</span>
                    </div>

                    <q-input v-model="note" dense outlined autogrow label="Комментарий к операции" />
                    <div v-if="transaction.source" class="editor-meta origin">
                        Источник · {{ sourceNames[transaction.source] ?? transaction.source }}
                    </div>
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
import DateInput from 'src/components/DateInput/DateInput.vue'
import SpendingSideEditor from './SpendingSideEditor.vue'
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import MoneyInput from 'src/components/MoneyInput/index.vue'
import { formatMoney } from 'src/domain/budget/format'
import {
    hasSpendingSignMismatch,
    isSpendingIsoDate as isIsoDate,
    roundSpendingMoney,
    sumSpendingParts,
    transactionMagnitude,
} from 'src/domain/spending/calc'
import { createSpendingId } from 'src/domain/spending/defaults'
import {
    hasIncompleteSpendingSides,
    normalizeSpendingTransaction,
    normalizeSpendingPart,
    resolveSpendingLabels,
    spendingPartEffect,
    suggestSpendingEffect,
    spendingTransactionParts,
} from 'src/domain/spending/normalize'
import {
    SPENDING_EFFECTS,
    SPENDING_EFFECT_LABELS,
    SPENDING_NATURES,
    SPENDING_NATURE_LABELS,
} from 'src/domain/spending/labels'
import { sidesSummary } from 'src/domain/spending/presentation'
import type {
    SpendingArticle,
    SpendingBudgetEffect,
    SpendingFinancialAccount,
    SpendingNature,
    SpendingPart,
    SpendingRule,
    SpendingSide,
    SpendingTransactionData,
    ExpenseAccount,
} from 'src/domain/spending/types'
import {
    decisionMismatchText,
    formatShortDate,
    formatSignedMoney,
} from './format'

type EditorMode = 'review' | 'none' | 'expense' | 'compensation' | 'income' | 'parts'

const props = defineProps<{
    modelValue: boolean
    transaction: SpendingTransactionData | null
    articles: SpendingArticle[]
    createArticle: (select: (id: string) => void) => void
    accounts: ExpenseAccount[]
    defaultAccountId?: string
    initialAction?: SpendingBudgetEffect | 'split' | null
    createAccount: (select: (id: string) => void) => void
    financialAccounts?: SpendingFinancialAccount[]
    rules?: SpendingRule[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    save: [updated: SpendingTransactionData]
    delete: [transactionId: string]
}>()

const $q = useQuasar()
const sourceNames = {
    manual: 'Ручной ввод', 'google-sheets': 'Google Таблицы', demo: 'Демоданные', 'Демо': 'Демоданные',
} satisfies Record<NonNullable<SpendingTransactionData['source']>, string>
const note = ref('')
const mode = ref<EditorMode>('review')
const nature = ref<SpendingNature>('purchase')
const fromSide = ref<SpendingSide | undefined>(undefined)
const toSide = ref<SpendingSide | undefined>(undefined)
const parts = ref<SpendingPart[]>([])
const remainderChoice = ref<'exclude' | 'review' | undefined>(undefined)
const suggestionEffect = ref<SpendingBudgetEffect | undefined>(undefined)

const natureOptions = SPENDING_NATURES.map(value => ({ label: SPENDING_NATURE_LABELS[value], value }))
const effectOptions = SPENDING_EFFECTS.map(value => ({ label: SPENDING_EFFECT_LABELS[value], value }))
const modeOptions: Array<{ label: string; value: EditorMode }> = [
    { label: 'К разбору', value: 'review' },
    { label: 'Без влияния', value: 'none' },
    { label: 'Расход', value: 'expense' },
    { label: 'Компенсация', value: 'compensation' },
    { label: 'Доход', value: 'income' },
    { label: 'Части', value: 'parts' },
]

const accountOptions = computed(() => [
    ...props.accounts.map(account => ({
        label: account.archived ? `${account.name} (архив)` : account.name,
        value: account.id,
        disable: !!account.archived,
    })),
    { label: 'Без счёта', value: '' },
    { label: '+ Новый счёт…', value: '__new__' },
])

const bankMagnitude = computed(() => props.transaction ? transactionMagnitude(props.transaction) : 0)
const partsSum = computed(() => sumSpendingParts(parts.value))
const remainder = computed(() => roundSpendingMoney(Math.max(0, bankMagnitude.value - partsSum.value)))
const partsInvalidDate = computed(() => parts.value.some(part => !isIsoDate(part.accrualDate)))
const partsZero = computed(() => parts.value.some(part => !(Number(part.amount) > 0)))
const singlePart = computed(() => mode.value === 'expense' || mode.value === 'compensation' || mode.value === 'income'
    ? parts.value[0] : undefined)

const routeSummary = computed(() => {
    if (!props.transaction) return ''
    const current: SpendingTransactionData = {
        ...props.transaction,
        sides: { ...(fromSide.value ? { from: fromSide.value } : {}), ...(toSide.value ? { to: toSide.value } : {}) },
        nature: nature.value,
    }
    return sidesSummary(current)
})
const incompleteSides = computed(() => {
    if (!props.transaction) return false
    return hasIncompleteSpendingSides({
        ...props.transaction,
        sides: { ...(fromSide.value ? { from: fromSide.value } : {}), ...(toSide.value ? { to: toSide.value } : {}) },
        nature: nature.value,
    })
})

const suggestionText = computed(() => {
    if (!suggestionEffect.value) return ''
    return `Предложено по данным операции: ${SPENDING_EFFECT_LABELS[suggestionEffect.value]}`
})

const labels = computed(() => {
    if (!props.transaction) return []
    const current: SpendingTransactionData = {
        ...props.transaction,
        sides: { ...(fromSide.value ? { from: fromSide.value } : {}), ...(toSide.value ? { to: toSide.value } : {}) },
        nature: nature.value,
    }
    return resolveSpendingLabels(current, props.rules)
})

const mismatchText = computed(() => {
    if (!props.transaction) return ''
    const currentParts = mode.value === 'parts'
        ? parts.value.map(part => normalizeSpendingPart(part))
        : singlePart.value ? [normalizeSpendingPart(singlePart.value)] : []
    const mismatched = currentParts.some(part => hasSpendingSignMismatch(props.transaction!, part))
    return mismatched ? decisionMismatchText(props.transaction, currentParts) : ''
})

const partEffect = (part: SpendingPart) => spendingPartEffect(part)
const clonePart = (part: SpendingPart): SpendingPart => ({ ...part })
const cloneSide = (side?: SpendingSide): SpendingSide | undefined => side ? { ...side } : undefined

const createSuggestedPart = (
    transaction: SpendingTransactionData,
    effect: SpendingBudgetEffect = 'expense',
    accountId = props.defaultAccountId,
): SpendingPart => ({
    id: createSpendingId('part'),
    effect,
    amount: transactionMagnitude(transaction),
    accrualDate: transaction.date,
    ...(effect !== 'income' && effect !== 'none' && accountId ? { accountId } : {}),
})

const initialize = () => {
    const transaction = props.transaction
    if (!transaction) return
    const normalized = normalizeSpendingTransaction(transaction)
    note.value = normalized.comment ?? ''
    nature.value = normalized.nature
    fromSide.value = cloneSide(normalized.sides.from)
    toSide.value = cloneSide(normalized.sides.to)
    const existing = normalized.parts.map(clonePart)
    const action = props.initialAction
    suggestionEffect.value = undefined

    if (action === 'split') {
        mode.value = 'parts'
        parts.value = existing.length && normalized.reviewState !== 'review'
            ? existing
            : [createSuggestedPart(transaction, suggestSpendingEffect(normalized) === 'none' ? 'expense' : suggestSpendingEffect(normalized) ?? 'expense')]
        remainderChoice.value = normalized.reviewState === 'partial' ? 'review' : normalized.remainder
        return
    }

    if (action) {
        if (action === 'none') {
            mode.value = 'none'
            parts.value = []
        } else {
            mode.value = action
            const existingPart = existing[0] ? { ...existing[0], effect: action } : createSuggestedPart(transaction, action)
            parts.value = [existingPart]
        }
        remainderChoice.value = undefined
        return
    }

    if (normalized.reviewState === 'resolved') {
        if (existing.length > 1 || normalized.remainder) {
            mode.value = 'parts'
            parts.value = existing
            remainderChoice.value = normalized.remainder
        } else if (existing.length === 1 && existing[0]!.effect !== 'none') {
            mode.value = existing[0]!.effect as EditorMode
            parts.value = existing
            remainderChoice.value = undefined
        } else {
            mode.value = 'none'
            parts.value = []
            remainderChoice.value = undefined
        }
        return
    }

    if (normalized.reviewState === 'partial') {
        mode.value = 'parts'
        parts.value = existing.length ? existing : [createSuggestedPart(transaction, 'expense')]
        remainderChoice.value = 'review'
        return
    }

    const suggested = suggestSpendingEffect(normalized)
    suggestionEffect.value = suggested
    if (suggested === 'none') {
        mode.value = 'none'
        parts.value = []
    } else if (suggested) {
        mode.value = suggested
        parts.value = [createSuggestedPart(transaction, suggested)]
    } else {
        mode.value = 'review'
        parts.value = []
    }
    remainderChoice.value = undefined
}

watch(() => props.modelValue, value => {
    if (value) initialize()
}, { immediate: true })
watch(() => props.transaction?.id, () => {
    if (props.modelValue) initialize()
})

const setMode = (next: EditorMode) => {
    if (!props.transaction) return
    if (next === 'review' || next === 'none') {
        mode.value = next
        if (next === 'review' || next === 'none') parts.value = []
        remainderChoice.value = undefined
        return
    }
    if (next === 'parts') {
        if (!parts.value.length) {
            const suggested = suggestSpendingEffect(normalizeSpendingTransaction(props.transaction))
            parts.value = [createSuggestedPart(props.transaction, suggested && suggested !== 'none' ? suggested : 'expense')]
            remainderChoice.value = undefined
        }
        mode.value = next
        return
    }
    const existing = parts.value[0]
    if (existing) parts.value = [{ ...existing, effect: next }]
    else parts.value = [createSuggestedPart(props.transaction, next)]
    mode.value = next
    remainderChoice.value = undefined
}

const changePartEffect = (part: SpendingPart, effect: SpendingBudgetEffect) => {
    part.effect = effect
    delete part.action
    if (effect === 'income' || effect === 'none') delete part.accountId
}

const addPart = () => {
    if (!props.transaction) return
    const last = parts.value[parts.value.length - 1]
    const effect = last?.effect ?? 'expense'
    const accountId = last ? props.accounts.find(a => a.id === last.accountId && !a.archived)?.id : props.defaultAccountId
    const amount = remainder.value > 0.004 ? remainder.value : 0
    parts.value.push({
        id: createSpendingId('part'),
        effect,
        amount,
        accrualDate: last?.accrualDate ?? props.transaction.date,
        ...(effect !== 'income' && effect !== 'none' && accountId ? { accountId } : {}),
    })
}

const removePart = (index: number) => {
    if (parts.value.length <= 1) return
    parts.value.splice(index, 1)
}

const articleOptions = (part: SpendingPart | undefined) => [
    { label: 'Без статьи', value: '' },
    ...props.articles.filter(a => !a.archived || a.id === part?.articleId)
        .map(a => ({ label: a.name, value: a.id })),
    { label: '+ Новая статья', value: 'new' },
]
const changeArticle = (part: SpendingPart, id: string) => {
    if (id === 'new') props.createArticle(value => { part.articleId = value })
    else if (id) part.articleId = id
    else delete part.articleId
}

const changeAccount = (part: SpendingPart, value: string) => {
    if (value === '__new__') {
        props.createAccount(id => { part.accountId = id })
        return
    }
    if (!value) delete part.accountId
    else part.accountId = value
}

const changeSingleAccount = (value: string) => {
    const part = parts.value[0]
    if (!part) return
    changeAccount(part, value)
}
const changeSingleArticle = (value: string) => {
    const part = parts.value[0]
    if (!part) return
    changeArticle(part, value)
}

const canSave = computed(() => {
    if (!props.transaction) return false
    if (mode.value === 'parts') {
        if (!parts.value.length) return false
        if (partsInvalidDate.value || partsZero.value) return false
        if (partsSum.value > bankMagnitude.value + 0.004) return false
        if (remainder.value > 0.004 && !remainderChoice.value) return false
        return true
    }
    if (mode.value === 'expense' || mode.value === 'compensation' || mode.value === 'income') {
        const part = parts.value[0]
        return !!part && isIsoDate(part.accrualDate)
    }
    return true
})

const cleanSides = () => {
    const sides: SpendingTransactionData['sides'] = {}
    if (fromSide.value) sides.from = { ...fromSide.value }
    if (toSide.value) sides.to = { ...toSide.value }
    return sides
}

const buildUpdated = (): SpendingTransactionData => {
    const transaction = props.transaction!
    const base = normalizeSpendingTransaction(transaction)
    const updated: SpendingTransactionData = {
        ...base,
        schemaVersion: 2,
        sides: cleanSides(),
        nature: nature.value,
        labels: base.labels,
        comment: note.value.trim() || undefined,
    }
    if (!updated.comment) delete updated.comment
    delete updated.effect
    delete updated.parts
    delete updated.remainder

    if (mode.value === 'review') {
        updated.reviewState = 'review'
        updated.parts = []
        return updated
    }
    if (mode.value === 'none') {
        updated.reviewState = 'resolved'
        updated.effect = 'none'
        updated.parts = []
        return updated
    }
    if (mode.value === 'parts') {
        const cleanParts: SpendingPart[] = parts.value.map(part => ({
            id: part.id || createSpendingId('part'),
            effect: spendingPartEffect(part),
            amount: roundSpendingMoney(Math.max(0, Number(part.amount) || 0)),
            accrualDate: part.accrualDate,
            ...(part.accountId ? { accountId: part.accountId } : {}),
            ...(part.articleId ? { articleId: part.articleId } : {}),
        }))
        updated.parts = cleanParts
        if (remainder.value <= 0.004) {
            updated.reviewState = 'resolved'
        } else if (remainderChoice.value === 'exclude') {
            updated.reviewState = 'resolved'
            updated.remainder = 'exclude'
        } else {
            updated.reviewState = 'partial'
            updated.remainder = 'review'
        }
        return updated
    }

    const part = parts.value[0]
    updated.reviewState = 'resolved'
    updated.parts = [{
        id: part?.id || createSpendingId('part'),
        effect: mode.value,
        amount: bankMagnitude.value,
        accrualDate: part?.accrualDate ?? transaction.date,
        ...(mode.value !== 'income' && part?.accountId ? { accountId: part.accountId } : {}),
        ...(part?.articleId ? { articleId: part.articleId } : {}),
    }]
    return updated
}

const save = () => {
    if (!canSave.value) return
    emit('save', buildUpdated())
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
    width: 860px;
    max-width: 96vw;
    max-height: 88dvh;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.editor-scroll { overflow-y: auto; min-height: 0; }
.editor-head { display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px; }
.editor-head__main { flex: 1 1 auto; min-width: 0; }
h2 { margin: 0 0 4px; font-size: 16px; line-height: 21px; font-weight: 600; color: #111827; overflow-wrap: anywhere; }
.editor-meta { display: flex; flex-wrap: wrap; gap: 4px; color: #64748b; font-size: 12px; }
.editor-bank { flex: none; text-align: right; }
.editor-bank__amount { font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; color: #111827; }
.editor-bank__amount.positive { color: #15803d; }
.editor-bank__label { color: #94a3b8; font-size: 10px; }
.editor-body { padding: 12px 16px 14px; }
.section-caption { margin-bottom: 5px; color: #64748b; font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.03em; }
.sides-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
.sides-hint { margin-top: 6px; color: #a45513; font-size: 11.5px; line-height: 1.4; }
.nature-field :deep(.q-field__control) { min-height: 40px; }
.mode-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px; border-radius: 9px; background: #f1f5f5; }
.mode-tab { flex: 1 1 auto; min-height: 30px; padding: 4px 10px; border: 0; border-radius: 7px; background: transparent; color: #4b5563; font: inherit; font-size: 12.5px; cursor: pointer; }
.mode-tab:hover { background: rgba(255, 255, 255, 0.55); }
.mode-tab--active { background: #fff; color: #065f46; font-weight: 500; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08); }
.suggestion-box { display: flex; gap: 6px; align-items: flex-start; margin-top: 6px; padding: 7px 9px; border-radius: 8px; background: #eff7f4; color: #085e4b; font-size: 12px; }
.parts-list, .parts-footer, .single-part { margin-top: 8px; }
.parts-list { display: flex; flex-direction: column; gap: 8px; }
.part-card { padding: 8px; border: 1px solid #e5e7eb; border-radius: 9px; background: #fbfcfc; }
.part-grid { display: grid; grid-template-columns: 150px 112px minmax(0, 1fr) minmax(0, 1fr) 142px 30px; gap: 6px; align-items: center; }
.part-grid > * { min-width: 0; }
.part-grid :deep(.q-field__native) { flex-wrap: nowrap; }
.part-grid :deep(.q-select .q-field__native > span) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.part-amount :deep(input) { text-align: center; padding-block: 0; height: 40px; }
.part-remove { justify-self: center; }
.single-part-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 150px; gap: 8px; align-items: start; }
.single-part-grid > * { min-width: 0; }
.single-part-hint { margin-top: 7px; color: #64748b; font-size: 11.5px; }
.parts-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.parts-totals { display: flex; flex-wrap: wrap; gap: 4px 12px; color: #475569; font-size: 12px; font-variant-numeric: tabular-nums; }
.parts-totals strong { color: #111827; font-weight: 600; }
.warning-box, .error-box, .remainder-box { display: flex; gap: 8px; padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.4; }
.warning-box { align-items: flex-start; border: 1px solid #fde68a; background: #fffbeb; color: #92400e; }
.warning-box .q-icon { flex: none; margin-top: 1px; }
.error-box { border: 1px solid #fecaca; background: #fef2f2; color: #b91c1c; }
.remainder-box { flex-direction: column; gap: 6px; border: 1px solid #dbe4e6; background: #f8fafb; color: #334155; }
.remainder-box__title { font-weight: 500; }
.remainder-options { display: flex; flex-wrap: wrap; gap: 6px; }
.remainder-option { padding: 4px 10px; border: 1px solid #cbd5e1; border-radius: 7px; background: #fff; color: #475569; font: inherit; font-size: 12px; cursor: pointer; }
.remainder-option--active { border-color: #065f46; background: #e9f5f1; color: #065f46; font-weight: 500; }
.state-hint { padding: 9px 10px; border-radius: 8px; background: #f8fafb; color: #64748b; font-size: 12px; line-height: 1.45; }
.labels-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.labels-line .section-caption { margin: 0; text-transform: none; letter-spacing: 0; }
.label-chip { padding: 2px 8px; border-radius: 12px; background: #e6f5f0; color: #02614b; font-size: 11.5px; }
.editor-actions { padding: 8px 14px 10px; gap: 6px; }
@media (max-width: 720px) {
    .sides-grid { grid-template-columns: minmax(0, 1fr); }
    .single-part-grid { grid-template-columns: minmax(0, 1fr); }
    .part-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .part-account { grid-column: 1 / 2; }
    .part-date { grid-column: 2 / 3; }
    .part-remove { grid-column: 1 / -1; justify-self: end; margin-top: -2px; }
}
@media (max-width: 599px) {
    .editor-head { flex-wrap: wrap; padding: 12px; }
    .editor-bank { margin-left: auto; }
    .editor-body { padding: 10px 12px 12px; }
    .editor-delete { padding-inline: 4px; }
}
</style>
