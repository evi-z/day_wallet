<template>
    <q-dialog :model-value="modelValue" @update:model-value="value => emit('update:modelValue', value)">
        <q-card class="manual-dialog">
            <form @submit.prevent="save">
                <q-card-section class="dialog-head">
                    <div>
                        <h2>Новая операция</h2>
                        <div class="dialog-hint">Банковское движение без импорта. Решение можно принять сразу в журнале</div>
                    </div>
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
                </q-card-section>
                <q-separator />
                <q-card-section class="manual-body column q-gutter-y-sm">
                    <div class="form-row">
                        <q-input v-model="form.date" type="date" dense outlined label="Дата операции" class="date-field"
                            :error="!!form.date && !isIsoDate(form.date)" hide-bottom-space />
                        <q-select v-model="form.kind" :options="kindOptions" emit-value map-options dense outlined
                            label="Тип движения" class="kind-field" />
                    </div>
                    <q-input v-model="form.title" dense outlined label="Название или маршрут"
                        placeholder="Пятёрочка, ПейСейв → Карта Пэй…" hide-bottom-space
                        :error="!!form.title && !form.title.trim()" />
                    <div class="form-row">
                        <q-input v-model="form.amount" dense outlined label="Банковская сумма, ₽"
                            placeholder="−800 или +1 000" inputmode="decimal" class="amount-field dw-money-field"
                            :error="!!form.amount && parsedAmount === undefined" hide-bottom-space />
                        <q-input v-model="form.route" dense outlined label="Счёт или маршрут" placeholder="Карта Пэй"
                            class="route-field" hide-bottom-space />
                    </div>
                    <div v-if="form.amount && parsedAmount === undefined" class="field-error">
                        Укажите ненулевую сумму, минус для списания, плюс для поступления
                    </div>
                </q-card-section>
                <q-card-actions align="right" class="dialog-actions">
                    <q-btn v-close-popup flat no-caps label="Отмена" />
                    <q-btn type="submit" unelevated no-caps color="primary" label="Добавить" :disable="!canSave" />
                </q-card-actions>
            </form>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { SPENDING_MOVEMENT_KINDS, SPENDING_MOVEMENT_KIND_LABELS } from 'src/domain/spending/labels'
import { isSpendingIsoDate, roundSpendingMoney } from 'src/domain/spending/calc'
import { createReviewDecision } from 'src/domain/spending/defaults'
import type { SpendingMovementKind, SpendingTransactionData } from 'src/domain/spending/types'

const props = defineProps<{
    modelValue: boolean
    defaultDate: string
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    create: [data: Omit<SpendingTransactionData, 'id'>]
}>()

const kindOptions = SPENDING_MOVEMENT_KINDS.map(kind => ({
    label: SPENDING_MOVEMENT_KIND_LABELS[kind],
    value: kind,
}))

const form = reactive({
    date: '',
    title: '',
    amount: '',
    kind: 'purchase' as SpendingMovementKind,
    route: '',
})

const reset = () => {
    form.date = props.defaultDate
    form.title = ''
    form.amount = ''
    form.kind = 'purchase'
    form.route = ''
}

watch(() => props.modelValue, value => {
    if (value) reset()
}, { immediate: true })

const isIsoDate = (value: string): boolean => isSpendingIsoDate(value)

const parsedAmount = computed<number | undefined>(() => {
    const raw = form.amount.trim().replace(/\s/g, '').replace(',', '.')
    if (!raw) return undefined
    if (!/^[+-]?\d+(\.\d{1,2})?$/.test(raw)) return undefined
    const value = roundSpendingMoney(Number(raw))
    if (!Number.isFinite(value) || value === 0) return undefined
    return value
})

const canSave = computed(() => isIsoDate(form.date) && !!form.title.trim() && parsedAmount.value !== undefined)

const save = () => {
    if (!canSave.value || parsedAmount.value === undefined) return
    emit('create', {
        date: form.date,
        title: form.title.trim(),
        amount: parsedAmount.value,
        currency: 'RUB',
        kind: form.kind,
        ...(form.route.trim() ? { route: form.route.trim() } : {}),
        decision: createReviewDecision(),
    })
}
</script>

<style lang="scss" scoped>
.manual-dialog {
    width: 500px;
    max-width: 94vw;
    border-radius: 12px;
}

.dialog-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
}

h2 {
    margin: 0 0 4px;
    font-size: 16px;
    font-weight: 600;
    color: #111827;
}

.dialog-hint {
    color: #64748b;
    font-size: 12px;
    line-height: 1.4;
}

.manual-body {
    padding: 12px 16px;
}

.form-row {
    display: flex;
    gap: 8px;
    align-items: flex-start;
}

.date-field {
    flex: 0 0 150px;
}

.kind-field {
    flex: 1 1 auto;
    min-width: 0;
}

.amount-field {
    flex: 0 0 180px;
}

.route-field {
    flex: 1 1 auto;
    min-width: 0;
}

.amount-field :deep(input) {
    text-align: right;
}

.field-error {
    margin-top: -4px;
    color: #b91c1c;
    font-size: 11px;
}

.dialog-actions {
    padding: 8px 14px 12px;
    gap: 6px;
}

@media (max-width: 599px) {
    .form-row {
        flex-wrap: wrap;
    }

    .date-field,
    .kind-field,
    .amount-field,
    .route-field {
        flex: 1 1 100%;
    }
}
</style>
