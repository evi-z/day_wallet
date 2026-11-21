<template>
    <q-dialog :model-value="modelValue" @update:model-value="updateOpen">
        <q-card class="catalog-picker">
            <q-card-section class="catalog-picker__title">Добавить из каталога</q-card-section>
            <q-separator />
            <q-card-section class="catalog-picker__body">
                <div class="catalog-picker__tools">
                    <q-input v-model="search" dense outlined placeholder="Поиск статьи" clearable>
                        <template #prepend>
                            <q-icon name="sym_o_search" size="18px" />
                        </template>
                    </q-input>
                    <q-toggle v-model="showArchived" dense label="Архивные" />
                </div>

                <div v-if="!visible.length" class="catalog-picker__empty">
                    Нет доступных статей
                </div>
                <q-list v-else dense class="catalog-picker__list">
                    <q-item v-for="definition in visible" :key="definition.id" tag="label" clickable
                        :disable="isUnavailable(definition)">
                        <q-item-section side top>
                            <q-checkbox v-model="selected" :val="definition.id"
                                :disable="isUnavailable(definition)" />
                        </q-item-section>
                        <q-item-section>
                            <q-item-label>{{ definition.name || 'Без названия' }}</q-item-label>
                            <q-item-label caption>
                                {{ childLabel(definition) }}
                                <span v-if="isPresent(definition.id)"> · уже добавлена</span>
                                <span v-if="definition.archived"> · архив</span>
                            </q-item-label>
                        </q-item-section>
                    </q-item>
                </q-list>
            </q-card-section>
            <q-separator />
            <q-card-actions align="right" class="catalog-picker__actions">
                <q-btn flat no-caps label="Отмена" @click="close" />
                <q-btn unelevated no-caps color="primary" label="Добавить"
                    :disable="!selected.length" @click="confirm" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { BudgetCategoryDefinition } from 'src/domain/budget/types';

const props = defineProps<{
    modelValue: boolean,
    definitions: BudgetCategoryDefinition[],
    isPresent: (definitionId: string) => boolean,
}>()

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    add: [definitionIds: string[]],
}>()

const search = ref('')
const showArchived = ref(false)
const selected = ref<string[]>([])

const matches = (definition: BudgetCategoryDefinition, query: string) => {
    if (!query) return true
    const haystack = [definition.name, ...definition.children.map(child => child.name)]
        .join(' ')
        .toLowerCase()
    return haystack.includes(query)
}

const visible = computed(() => {
    const query = search.value.trim().toLowerCase()
    return props.definitions
        .filter(definition => showArchived.value || definition.archived !== true)
        .filter(definition => matches(definition, query))
})

const isUnavailable = (definition: BudgetCategoryDefinition) =>
    definition.archived === true || props.isPresent(definition.id)

const plural = (count: number, one: string, few: string, many: string) => {
    const mod10 = count % 10
    const mod100 = count % 100
    if (mod10 === 1 && mod100 !== 11) return one
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
    return many
}

const childLabel = (definition: BudgetCategoryDefinition) => {
    const count = definition.children.filter(child => child.archived !== true).length
    if (!count) return 'без подстатей'
    return `${count} ${plural(count, 'подстатья', 'подстатьи', 'подстатей')}`
}

const updateOpen = (value: boolean) => emit('update:modelValue', value)

const close = () => emit('update:modelValue', false)

const confirm = () => {
    if (!selected.value.length) return
    emit('add', [...selected.value])
    close()
}

watch(() => props.modelValue, open => {
    if (!open) return
    search.value = ''
    showArchived.value = false
    selected.value = []
})
</script>

<style lang="scss" scoped>
.catalog-picker {
    width: min(560px, calc(100vw - 32px));
    max-width: 560px;
}

.catalog-picker__title {
    font-size: 15px;
    font-weight: 600;
}

.catalog-picker__body {
    padding-top: 10px;
    padding-bottom: 10px;
}

.catalog-picker__tools {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
}

.catalog-picker__tools .q-input {
    flex: 1 1 auto;
}

.catalog-picker__list {
    max-height: min(52vh, 420px);
    overflow-y: auto;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
}

.catalog-picker__empty {
    padding: 22px 8px;
    color: #6b7280;
    font-size: 13px;
    text-align: center;
}

.catalog-picker__actions {
    padding: 8px 12px;
}

@media (max-width: 599px) {
    .catalog-picker__tools {
        align-items: stretch;
        flex-direction: column;
        gap: 6px;
    }
}
</style>
