<template>
    <div class="side-editor">
        <div class="side-heading">{{ label }}</div>
        <div class="side-row">
            <q-select :model-value="modelValue?.role ?? ''" :options="roleOptions" emit-value map-options dense outlined
                label="Роль стороны" class="side-role" @update:model-value="value => update({ role: value || undefined })">
                <template v-if="modelValue?.role === 'unknown'" #hint>
                    Неизвестная сторона не получает выдуманное имя или счёт
                </template>
            </q-select>
            <q-input :model-value="modelValue?.name ?? ''" dense outlined label="Название стороны"
                placeholder="Если известно" class="side-name" hide-bottom-space
                @update:model-value="value => update({ name: String(value ?? '') })" />
        </div>
        <div class="side-row">
            <SpendingBankSelect :model-value="bankChoice" :external="modelValue?.role === 'external'"
                label="Банк стороны · необязательно" class="side-bank"
                @update:model-value="value => update({ bankId: value.bankId, bankName: value.bankName })" />
            <q-select v-if="financialAccounts?.length" :model-value="modelValue?.financialAccountId ?? ''"
                :options="accountOptions" emit-value map-options dense outlined label="Финансовый счёт · необязательно"
                class="side-account" @update:model-value="value => update({ financialAccountId: value || undefined })" />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SpendingBankSelect from './SpendingBankSelect.vue'
import type { BankChoice } from './banks'
import type { SpendingFinancialAccount, SpendingSide } from 'src/domain/spending/types'

const props = defineProps<{
    modelValue?: SpendingSide
    label: string
    financialAccounts?: SpendingFinancialAccount[]
}>()
const emit = defineEmits<{ 'update:modelValue': [value: SpendingSide | undefined] }>()

const roleOptions = [
    { label: 'Не указана', value: '' },
    { label: 'Мой счёт', value: 'own' },
    { label: 'Внешний участник', value: 'external' },
    { label: 'Неизвестная сторона', value: 'unknown' },
]

const accountOptions = computed(() => [
    { label: 'Не выбран', value: '' },
    ...(props.financialAccounts ?? []).filter(account => !account.archived)
        .map(account => ({ label: account.name, value: account.id })),
])

const bankChoice = computed<BankChoice>(() => ({
    ...(props.modelValue?.bankId ? { bankId: props.modelValue.bankId } : {}),
    ...(props.modelValue?.bankName ? { bankName: props.modelValue.bankName } : {}),
}))

const clean = (side: SpendingSide): SpendingSide | undefined => {
    const result: SpendingSide = {}
    if (side.role) result.role = side.role
    const name = side.name?.trim()
    if (name) result.name = name
    if (side.bankId) result.bankId = side.bankId
    const bankName = side.bankName?.trim()
    if (bankName) result.bankName = bankName
    if (side.financialAccountId) result.financialAccountId = side.financialAccountId
    return Object.keys(result).length ? result : undefined
}

const update = (patch: Partial<SpendingSide>) => {
    const next: SpendingSide = { ...(props.modelValue ?? {}), ...patch }
    if (patch.name !== undefined && !patch.name.trim()) delete next.name
    if (patch.bankName !== undefined && !patch.bankName.trim()) delete next.bankName
    if (patch.bankId !== undefined && !patch.bankId) delete next.bankId
    if (patch.financialAccountId !== undefined && !patch.financialAccountId) delete next.financialAccountId
    if (patch.role !== undefined && !patch.role) delete next.role
    emit('update:modelValue', clean(next))
}
</script>

<style scoped lang="scss">
.side-editor {
    border: 1px solid #e3eaec;
    border-radius: 9px;
    padding: 8px 10px 10px;
    background: #fbfcfc;
}
.side-heading {
    margin-bottom: 6px;
    color: #64748b;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}
.side-row {
    display: flex;
    gap: 8px;
    align-items: flex-start;
}
.side-row + .side-row { margin-top: 6px; }
.side-role { flex: 0 0 180px; }
.side-name { flex: 1 1 auto; min-width: 0; }
.side-bank { flex: 1 1 auto; min-width: 0; }
.side-account { flex: 0 0 190px; }
@media (max-width: 599px) {
    .side-row { flex-wrap: wrap; }
    .side-role, .side-name, .side-bank, .side-account { flex: 1 1 100%; }
}
</style>
