<template>
    <q-separator />

    <q-item clickable v-close-popup @click="emit('change', undefined)">
        <q-item-section avatar>
            <q-icon :name="accountId ? '' : 'sym_o_check'" size="16px" />
        </q-item-section>
        <q-item-section>Без счёта</q-item-section>
    </q-item>

    <q-item v-for="account in accounts" :key="account.id" clickable v-close-popup
        @click="emit('change', account.id)">
        <q-item-section avatar>
            <q-icon :name="accountId === account.id ? 'sym_o_check' : ''" size="16px" />
        </q-item-section>
        <q-item-section>{{ account.name }}</q-item-section>
    </q-item>

    <q-item clickable v-close-popup @click="createAccount">
        <q-item-section>Новый счёт…</q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { useQuasar } from 'quasar';
import type { BudgetSavingsAccount } from 'src/domain/budget/types';

const props = defineProps<{
    accountId?: string,
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    defaultName?: string,
}>()

const emit = defineEmits<{
    change: [accountId: string | undefined],
}>()

const $q = useQuasar()

const createAccount = () => {
    $q.dialog({
        title: 'Новый сберегательный счёт',
        prompt: {
            model: props.defaultName || '',
            type: 'text',
            isValid: value => !!String(value).trim(),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Создать', color: 'primary', flat: true },
        persistent: true,
    }).onOk((name: string) => {
        emit('change', props.ensureAccount(String(name).trim()))
    })
}
</script>
