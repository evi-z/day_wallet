<template>
    <q-dialog v-model="open">
        <q-card class="column no-wrap" style="width: 420px; max-height: 85vh">
            <q-card-section class="q-pb-sm">
                <div class="text-h6">Видимость периодов</div>
                <div class="text-caption text-grey-8">{{ account }} · только в этом браузере</div>
            </q-card-section>
            <q-list class="scroll q-px-sm" dense>
                <q-item v-for="period in periods" :key="period._id" tag="label" class="rounded-borders q-py-sm">
                    <q-item-section side>
                        <q-checkbox v-model="shown" dense :val="period._id" :aria-label="period.name" />
                    </q-item-section>
                    <q-item-section>
                        <q-item-label>{{ period.name }}</q-item-label>
                        <q-item-label caption>{{ period.from_date }} — {{ period.to_date }}</q-item-label>
                    </q-item-section>
                </q-item>
            </q-list>
            <q-card-section class="text-caption text-grey-8 q-py-sm">
                Скрытые периоды сохраняют свои даты и участвуют в расчётах.
            </q-card-section>
            <q-card-actions class="q-px-md q-pb-md">
                <q-btn flat dense no-caps color="primary" label="Показать все" :disable="shown.length === periods.length"
                    @click="shown = periods.map(p => p._id)" />
                <q-space />
                <q-btn flat no-caps label="Отмена" v-close-popup />
                <q-btn unelevated no-caps color="primary" label="Применить" @click="apply" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { PeriodDocumentDBData } from 'src/models/database'

const props = defineProps<{ account: string, periods: PeriodDocumentDBData[], hidden: string[] }>()
const emit = defineEmits<{ apply: [hidden: string[]] }>()
const open = ref(false)
const shown = ref<string[]>([])
let original: string[] = []
function show() {
    original = props.periods.map(p => p._id)
    shown.value = original.filter(id => !props.hidden.includes(id))
    open.value = true
}
function apply() {
    // Периоды других счетов и новые записи, пришедшие при синхронизации, не меняем.
    emit('apply', [...props.hidden.filter(id => !original.includes(id)), ...original.filter(id => !shown.value.includes(id))])
    open.value = false
}
defineExpose({ show })
</script>
