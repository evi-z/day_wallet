<template>
    <q-dialog :model-value="modelValue" @update:model-value="value => emit('update:modelValue', value)">
        <q-card class="articles-dialog">
            <q-card-section class="dialog-head">
                <div>
                    <h2>Статьи расходов</h2>
                    <div class="dialog-hint">Архивные статьи остаются в истории и скрываются при выборе.</div>
                </div>
                <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
            </q-card-section>
            <q-separator />
            <q-card-section class="articles-body">
                <div v-if="!entries.length" class="articles-empty">Пока нет статей</div>
                <div v-for="article in ordered" :key="article.id" class="article-row" :class="{ 'article-row--archived': article.archived }">
                    <div class="article-row__name">
                        <span>{{ article.name }}</span>
                        <q-badge v-if="article.archived" flat color="grey-6">архив</q-badge>
                    </div>
                    <div class="article-row__actions">
                        <q-btn flat dense no-caps size="sm" label="Переименовать" @click="rename(article)" />
                        <q-btn flat dense no-caps size="sm" :label="article.archived ? 'Вернуть' : 'В архив'"
                            :color="article.archived ? 'primary' : 'grey-7'"
                            @click="emit('archive', article, !article.archived)" />
                    </div>
                </div>
            </q-card-section>
            <q-card-actions align="right" class="dialog-actions">
                <q-btn outline no-caps color="primary" icon="sym_o_add" label="Новая статья" @click="add" />
                <q-btn flat no-caps label="Готово" v-close-popup />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import type { SpendingArticle } from 'src/domain/spending/types'

type Entry = SpendingArticle
const props = defineProps<{
    modelValue: boolean
    entries: Entry[]
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    add: [name: string]
    rename: [id: string, name: string]
    archive: [article: Entry, archived: boolean]
}>()

const $q = useQuasar()
const ordered = computed(() => [...props.entries].sort((left, right) =>
    Number(!!left.archived) - Number(!!right.archived) || left.name.localeCompare(right.name, 'ru')))

const validName = (name: string, excludeId?: string): string | null => {
    const trimmed = name.trim()
    if (!trimmed) return 'Введите название'
    if (props.entries.some(article => article.id !== excludeId
        && article.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        return 'Такое название уже есть'
    }
    return null
}

const add = () => {
    $q.dialog({
        title: 'Новая статья',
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

const rename = (article: Entry) => {
    $q.dialog({
        title: 'Название статьи',
        prompt: {
            model: article.name,
            label: 'Название',
            isValid: (value: string) => !validName(value, article.id),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Сохранить', color: 'primary', flat: true },
        persistent: true,
    }).onOk((value: string) => emit('rename', article.id, value.trim()))
}
</script>

<style lang="scss" scoped>
.articles-dialog {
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

.articles-body {
    max-height: 52dvh;
    overflow: auto;
    padding: 6px 10px;
}

.articles-empty {
    padding: 22px 8px;
    color: #64748b;
    font-size: 13px;
    text-align: center;
}

.article-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 6px;
    border-bottom: 1px solid #edf0f3;
}

.article-row:last-child {
    border-bottom: 0;
}

.article-row__name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 13px;
    color: #1f2937;
}

.article-row--archived .article-row__name {
    color: #94a3b8;
}

.article-row__actions {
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
    .article-row {
        align-items: flex-start;
        flex-direction: column;
        gap: 2px;
    }

    .article-row__actions {
        justify-content: flex-start;
    }
}
</style>
