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
                        <DateInput v-model="form.date" label="Дата операции" class="date-field" />
                        <q-select v-model="form.kind" :options="kindOptions" emit-value map-options dense outlined
                            label="Тип движения" class="kind-field" />
                    </div>
                    <q-input v-model="form.title" dense outlined :label="form.kind === 'external_transfer' ? 'Контрагент' : 'Название или маршрут'"
                        :placeholder="form.kind === 'external_transfer' ? 'Имя отправителя или получателя' : 'Пятёрочка, ПейСейв → Карта Пэй…'" hide-bottom-space
                        :error="!!form.title && !form.title.trim()" />
                    <div class="form-row">
                        <q-input v-model="form.amount" dense outlined label="Банковская сумма, ₽"
                            placeholder="−800 или +1 000" inputmode="decimal" class="amount-field dw-money-field"
                            :error="!!form.amount && parsedAmount === undefined" hide-bottom-space />
                        <q-input v-model="form.route" dense outlined :label="form.kind === 'external_transfer' ? 'Мой счёт' : 'Счёт или маршрут'" placeholder="Карта Пэй"
                            class="route-field" hide-bottom-space />
                    </div>
                    <SpendingBankSelect v-model="form.bank" :external="form.kind === 'external_transfer'" />
                    <div v-if="form.amount && parsedAmount === undefined" class="field-error">
                        Укажите ненулевую сумму, минус для списания, плюс для поступления
                    </div>
                </q-card-section>
                <q-card-actions align="right" class="dialog-actions">
                    <q-btn v-close-popup flat no-caps label="Отмена" />
                    <q-btn type="submit" unelevated no-caps color="primary" label="Добавить" :loading="saving" :disable="!canSave" />
                </q-card-actions>
            </form>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { bankFields, type BankChoice } from './banks'
import SpendingBankSelect from './SpendingBankSelect.vue'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { computed, reactive, watch } from 'vue'
import { SPENDING_MOVEMENT_KINDS, SPENDING_MOVEMENT_KIND_LABELS } from 'src/domain/spending/labels'
import { isSpendingIsoDate, parseSpendingAmount } from 'src/domain/spending/calc'
import { createReviewDecision } from 'src/domain/spending/defaults'
import type { SpendingMovementKind, SpendingTransactionData } from 'src/domain/spending/types'

const props = defineProps<{
    modelValue: boolean
    defaultDate: string
    saving: boolean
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
    bank: {} as BankChoice,
})

const reset = () => {
    form.date = props.defaultDate
    form.title = ''
    form.amount = ''
    form.kind = 'purchase'
    form.route = ''
    form.bank = {}
}

watch(() => props.modelValue, value => {
    if (value) reset()
}, { immediate: true })

const isIsoDate = (value: string): boolean => isSpendingIsoDate(value)

const parsedAmount = computed(() => parseSpendingAmount(form.amount))

const canSave = computed(() => isIsoDate(form.date) && !!form.title.trim() && parsedAmount.value !== undefined)

const save = () => {
    if (!canSave.value || parsedAmount.value === undefined) return
    emit('create', {
        date: form.date,
        title: form.title.trim(),
        amount: parsedAmount.value,
        currency: 'RUB',
        kind: form.kind,
        source: 'manual',
        ...bankFields(form.bank),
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
