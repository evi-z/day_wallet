<template>
    <q-input v-if="model.bankName !== undefined" :model-value="model.bankName" autofocus dense outlined
        :label="label" placeholder="Название банка" maxlength="100" class="custom-bank"
        @update:model-value="model = { bankName: String($event ?? '') }">
        <template #append>
            <q-btn flat dense round icon="sym_o_close" aria-label="Вернуться к списку банков" @click="model = {}" />
        </template>
    </q-input>
    <q-select v-else :model-value="model.bankId ?? null" :options="options" emit-value map-options outlined dense
        clearable :label="label" @update:model-value="select">
        <template v-if="selected" #prepend><img :src="selected.logo" width="20" height="20" alt="" /></template>
        <template #option="{ opt, itemProps }">
            <q-item v-bind="itemProps" dense>
                <q-item-section side>
                    <img v-if="opt.logo" :src="opt.logo" width="20" height="20" alt="" />
                    <q-icon v-else :name="opt.icon" size="20px" />
                </q-item-section>
                <q-item-section>{{ opt.label }}</q-item-section>
            </q-item>
        </template>
    </q-select>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SpendingBank } from 'src/domain/spending/types'
import { banks, type BankChoice } from './banks'

const props = defineProps<{ external: boolean, label?: string }>()
const model = defineModel<BankChoice>({ required: true })
const label = computed(() => props.label ?? ((props.external ? 'Банк контрагента' : 'Банк операции') + ' · необязательно'))
const selected = computed(() => banks.find(b => b.value === model.value.bankId))
const options = [
    { value: 'none', label: 'Не указывать', icon: 'sym_o_remove' },
    ...banks,
    { value: 'custom', label: 'Другой банк', icon: 'sym_o_edit' },
]
function select(value: SpendingBank | 'none' | 'custom' | null) {
    if (value === 'custom') model.value = { bankName: '' }
    else model.value = value && value !== 'none' ? { bankId: value } : {}
}
</script>
