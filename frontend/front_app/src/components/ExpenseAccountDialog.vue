<template>
    <q-dialog v-model="visible" :persistent="busy">
        <q-card style="width: 390px" class="q-pa-lg">
            <form @submit.prevent="submit">
                <div class="text-h6 q-mb-md">{{ current ? 'Изменить счёт' : 'Новый расходный счёт' }}</div>
                <q-input v-model="name" dense outlined autofocus label="Название" :disable="busy"
                    :error="!!name && !!error" :error-message="error" />
                <div class="text-caption text-grey-8 q-mb-sm">Цвет счёта</div>
                <div class="row q-gutter-sm">
                    <button v-for="(item,i) in accountColors" :key="item" type="button" class="swatch"
                        :style="{ background: item }" :aria-label="'Цвет ' + (i+1)" :aria-pressed="item === color"
                        @click="color = item">
                        <q-icon v-if="item === color" name="sym_o_check" size="18px" />
                    </button>
                </div>
                <div class="row justify-end q-mt-lg q-gutter-sm">
                    <q-btn flat no-caps label="Отмена" :disable="busy" v-close-popup />
                    <q-btn unelevated no-caps color="primary" type="submit" :disable="!!error" :loading="busy"
                        :label="current ? 'Сохранить' : 'Создать'" />
                </div>
            </form>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { accountColors, accountNameError, type ExpenseAccount } from 'src/domain/accounts'
import { createSpendingId } from 'src/domain/spending/defaults'
import type { useExpenseAccounts } from 'src/services/database/wrappers/accounts'

const props = defineProps<{ directory: ReturnType<typeof useExpenseAccounts> }>()
const { accounts, busy, save } = props.directory
const visible = ref(false)
const current = ref<ExpenseAccount>()
const name = ref('')
const color = ref('')
const error = computed(() => accountNameError(accounts.value, name.value, current.value?.id))
let select: ((id: string) => void) | undefined
const open = (account?: ExpenseAccount, onCreated?: (id: string) => void) => {
    current.value = account
    name.value = account?.name ?? ''
    color.value = account?.color ?? accountColors[accounts.value.length % accountColors.length]!
    select = onCreated
    visible.value = true
}
const submit = async () => {
    if (error.value || busy.value) return
    const fields = { name: name.value.trim(), color: color.value }
    const id = current.value?.id ?? createSpendingId('account')
    const next = current.value
        ? accounts.value.map(a => a.id === id ? { ...a, ...fields } : a)
        : [...accounts.value, { ...fields, id, createdAt: new Date().toISOString() }]
    if (await save(next)) {
        visible.value = false
        select?.(id)
    }
}
defineExpose({ open })
</script>

<style scoped>
.swatch { width: 32px; height: 32px; color: white; border-radius: 50%; border: none; cursor: pointer; }
.swatch[aria-pressed=true] { outline: 1px solid #78918b; outline-offset: 2px; }
</style>
