<template>
    <q-card flat bordered class="journal-card">
        <div class="journal-head">
            <span>Дата</span>
            <span>Операция и решение</span>
            <span class="journal-head__right">Сумма банка</span>
            <span class="journal-head__right">Действия</span>
        </div>
        <div v-if="!transactions.length" class="journal-empty">
            {{ emptyText || 'За выбранный период операций нет' }}
        </div>
        <div v-else class="journal-list">
            <SpendingTransactionRow v-for="transaction in transactions" :key="transaction.id"
                :transaction="transaction" :pocket-name-by-id="pocketNameById"
                :primary-pocket-name="primaryPocketName"
                @quick="tx => emit('quick', tx)"
                @state="(tx, state) => emit('state', tx, state)"
                @edit="(tx, action) => emit('edit', tx, action)" />
        </div>
    </q-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SpendingPartAction, SpendingPocket, SpendingTransactionData } from 'src/domain/spending/types'
import SpendingTransactionRow from './SpendingTransactionRow.vue'

const props = defineProps<{
    transactions: SpendingTransactionData[]
    pockets: SpendingPocket[]
    primaryPocketId?: string
    emptyText?: string
}>()

const emit = defineEmits<{
    quick: [transaction: SpendingTransactionData]
    state: [transaction: SpendingTransactionData, state: 'review' | 'transfer' | 'ignore']
    edit: [transaction: SpendingTransactionData, action?: SpendingPartAction | 'split']
}>()

const pocketNameById = computed(() => new Map(props.pockets.map(pocket => [pocket.id, pocket.name])))
const primaryPocketName = computed(() => props.primaryPocketId
    ? pocketNameById.value.get(props.primaryPocketId) : undefined)
</script>

<style lang="scss" scoped>
.journal-card {
    border-radius: 10px;
    overflow: hidden;
    width: 100%;
    max-width: 1160px;
}

.journal-head {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 104px 132px;
    column-gap: 8px;
    align-items: center;
    min-height: 30px;
    padding: 0 10px;
    border-bottom: 1px solid #e5e7eb;
    background: #f8faf9;
    color: #64748b;
    font-size: 11px;
    font-weight: 500;
}

.journal-head__right {
    text-align: right;
}

.journal-empty {
    padding: 26px 16px;
    color: #64748b;
    font-size: 13px;
    text-align: center;
}

@media (max-width: 599px) {
    .journal-head {
        display: none;
    }
}
</style>
