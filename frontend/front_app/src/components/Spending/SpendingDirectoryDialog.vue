<template>
    <q-dialog :model-value="modelValue" @update:model-value="value => emit('update:modelValue', value)">
        <q-card class="pockets-dialog">
            <q-card-section class="dialog-head">
                <div>
                    <h2>{{ articles ? 'Статьи расходов' : 'Карманы' }}</h2>
                    <div v-if="articles" class="dialog-hint">Архивные статьи остаются в истории и скрываются при выборе.</div>
                    <div v-else class="dialog-hint">
                        Карман — это условный бюджет, например «Жизнь» или «Операционка». Архив сохраняет историю операций
                    </div>
                </div>
                <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
            </q-card-section>
            <q-separator />
            <q-card-section class="pockets-body">
                <div v-if="!entries.length" class="pockets-empty">{{ articles ? 'Пока нет статей' : 'Пока нет ни одного кармана' }}</div>
                <div v-for="pocket in ordered" :key="pocket.id" class="pocket-row" :class="{ 'pocket-row--archived': pocket.archived }">
                    <div class="pocket-row__name">
                        <span>{{ pocket.name }}</span>
                        <q-badge v-if="pocket.archived" flat color="grey-6">архив</q-badge>
                    </div>
                    <div class="pocket-row__actions">
                        <q-btn flat dense no-caps size="sm" label="Переименовать" @click="rename(pocket)" />
                        <q-btn flat dense no-caps size="sm" :label="pocket.archived ? 'Вернуть' : 'В архив'"
                            :color="pocket.archived ? 'primary' : 'grey-7'"
                            @click="emit('archive', pocket, !pocket.archived)" />
                    </div>
                </div>
            </q-card-section>
            <q-card-actions align="right" class="dialog-actions">
                <q-btn outline no-caps color="primary" icon="sym_o_add" :label="articles ? 'Новая статья' : 'Новый карман'" @click="add" />
                <q-btn flat no-caps label="Готово" v-close-popup />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import type { SpendingArticle, SpendingPocket } from 'src/domain/spending/types'

type Entry = SpendingArticle | SpendingPocket
const props = defineProps<{
    articles?: boolean
    modelValue: boolean
    entries: Entry[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    add: [name: string]
    rename: [id: string, name: string]
    archive: [pocket: Entry, archived: boolean]
}>()

const $q = useQuasar()
const ordered = computed(() => [...props.entries].sort((left, right) =>
    Number(!!left.archived) - Number(!!right.archived) || left.name.localeCompare(right.name, 'ru')))

const validName = (name: string, excludeId?: string): string | null => {
    const trimmed = name.trim()
    if (!trimmed) return 'Введите название'
    if (props.entries.some(pocket => pocket.id !== excludeId
        && pocket.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        return 'Такое название уже есть'
    }
    return null
}

const add = () => {
    $q.dialog({
        title: props.articles ? 'Новая статья' : 'Новый карман',
        prompt: {
            model: '',
            label: 'Название',
            isValid: (value: string) => !validName(value),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Создать', color: 'primary', flat: true },
        persistent: true,
    }).onOk((value: string) => emit('add', value.trim()))
}

const rename = (pocket: Entry) => {
    $q.dialog({
        title: props.articles ? 'Название статьи' : 'Название кармана',
        prompt: {
            model: pocket.name,
            label: 'Название',
            isValid: (value: string) => !validName(value, pocket.id),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Сохранить', color: 'primary', flat: true },
        persistent: true,
    }).onOk((value: string) => emit('rename', pocket.id, value.trim()))
}
</script>

<style lang="scss" scoped>
.pockets-dialog {
    width: 480px;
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

.pockets-body {
    max-height: 52dvh;
    overflow: auto;
    padding: 6px 10px;
}

.pockets-empty {
    padding: 22px 8px;
    color: #64748b;
    font-size: 13px;
    text-align: center;
}

.pocket-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 6px;
    border-bottom: 1px solid #edf0f3;
}

.pocket-row:last-child {
    border-bottom: 0;
}

.pocket-row__name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 13px;
    color: #1f2937;
}

.pocket-row--archived .pocket-row__name {
    color: #94a3b8;
}

.pocket-row__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 2px;
}

.dialog-actions {
    padding: 8px 14px 12px;
    gap: 6px;
}

@media (max-width: 599px) {
    .pocket-row {
        align-items: flex-start;
        flex-direction: column;
        gap: 2px;
    }

    .pocket-row__actions {
        justify-content: flex-start;
    }
}
</style>
