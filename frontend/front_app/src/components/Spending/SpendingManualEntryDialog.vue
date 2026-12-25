<template>
    <q-dialog :model-value="modelValue" @update:model-value="value => emit('update:modelValue', value)">
        <q-card class="manual-dialog">
            <form @submit.prevent="save">
                <q-card-section class="dialog-head">
                    <div>
                        <h2>Новая операция</h2>
                        <div class="dialog-hint">Банковское движение без импорта. Бюджетный эффект можно выбрать сразу в журнале</div>
                    </div>
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
                </q-card-section>
                <q-separator />
                <q-card-section class="manual-body column q-gutter-y-sm">
                    <div class="form-row">
                        <DateInput v-model="form.date" label="Дата операции" class="date-field" />
                        <q-select v-model="form.nature" :options="natureOptions" emit-value map-options dense outlined
                            label="Банковская природа" class="nature-field" />
                    </div>
                    <q-input v-model="form.title" dense outlined label="Название или продавец"
                        placeholder="Пятёрочка, ПейСейв → Карта Пэй…" hide-bottom-space
                        :error="!!form.title && !form.title.trim()" />
                    <div class="form-row">
                        <q-input v-model="form.amount" dense outlined label="Банковская сумма, ₽"
                            placeholder="−800 или +1 000" inputmode="decimal" class="amount-field dw-money-field"
                            :error="!!form.amount && parsedAmount === undefined" hide-bottom-space />
                    </div>
                    <q-expansion-item v-model="sidesOpen" dense switch-toggle-side
                        :label="form.nature === 'transfer' ? 'Стороны перевода · необязательно' : 'Стороны и банк · необязательно'"
                        class="sides-expansion">
                        <div class="column q-gutter-y-sm q-pt-sm">
                            <SpendingSideEditor v-model="form.from" label="Откуда" :financial-accounts="financialAccounts" />
                            <SpendingSideEditor v-model="form.to" label="Куда" :financial-accounts="financialAccounts" />
                        </div>
                    </q-expansion-item>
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
import SpendingSideEditor from './SpendingSideEditor.vue'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { computed, reactive, ref, watch } from 'vue'
import { SPENDING_NATURES, SPENDING_NATURE_LABELS } from 'src/domain/spending/labels'
import { isSpendingIsoDate, parseSpendingAmount } from 'src/domain/spending/calc'
import type {
    SpendingFinancialAccount,
    SpendingNature,
    SpendingSide,
    SpendingSides,
    SpendingTransactionData,
} from 'src/domain/spending/types'

const props = defineProps<{
    modelValue: boolean
    defaultDate: string
    saving: boolean
    financialAccounts?: SpendingFinancialAccount[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    create: [data: Omit<SpendingTransactionData, 'id'>]
}>()

const natureOptions = SPENDING_NATURES.map(nature => ({
    label: SPENDING_NATURE_LABELS[nature],
    value: nature,
}))

const form = reactive({
    date: '',
    title: '',
    amount: '',
    nature: 'purchase' as SpendingNature,
    from: undefined as SpendingSide | undefined,
    to: undefined as SpendingSide | undefined,
})
const sidesOpen = ref(false)

const reset = () => {
    form.date = props.defaultDate
    form.title = ''
    form.amount = ''
    form.nature = 'purchase'
    form.from = undefined
    form.to = undefined
    sidesOpen.value = false
}

watch(() => props.modelValue, value => {
    if (value) reset()
}, { immediate: true })
watch(() => form.nature, nature => {
    if (nature === 'transfer') sidesOpen.value = true
})

const parsedAmount = computed(() => parseSpendingAmount(form.amount))
const canSave = computed(() => isSpendingIsoDate(form.date) && !!form.title.trim() && parsedAmount.value !== undefined)

const save = () => {
    if (!canSave.value || parsedAmount.value === undefined) return
    const sides: SpendingSides = {}
    if (form.from) sides.from = form.from
    if (form.to) sides.to = form.to
    emit('create', {
        date: form.date,
        title: form.title.trim(),
        amount: parsedAmount.value,
        currency: 'RUB',
        schemaVersion: 2,
        nature: form.nature,
        reviewState: 'review',
        ...(Object.keys(sides).length ? { sides } : {}),
        source: 'manual',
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
h2 { margin: 0 0 4px; font-size: 16px; font-weight: 600; color: #111827; }
.dialog-hint { color: #64748b; font-size: 12px; line-height: 1.4; }
.manual-body { padding: 12px 16px; }
.form-row { display: flex; gap: 8px; align-items: flex-start; }
.date-field { flex: 0 0 150px; }
.nature-field { flex: 1 1 auto; min-width: 0; }
.amount-field { flex: 0 0 180px; }
.amount-field :deep(input) { text-align: right; }
.sides-expansion { border: 1px solid #e3eaec; border-radius: 9px; padding: 2px 10px 6px; }
.field-error { margin-top: -4px; color: #b91c1c; font-size: 11px; }
.dialog-actions { padding: 8px 14px 12px; gap: 6px; }
@media (max-width: 599px) {
    .form-row { flex-wrap: wrap; }
    .date-field, .nature-field, .amount-field { flex: 1 1 100%; }
}
</style>
