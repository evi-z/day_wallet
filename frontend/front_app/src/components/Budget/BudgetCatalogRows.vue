<template>
    <div class="rows rows--catalog">
        <div v-for="category in visibleCategories" :key="category.id" class="group"
            :class="{ 'group--archived': isArchived(category) }">
            <div class="cat-row cat-row--category">
                <div class="cat-name-wrap">
                    <q-input v-model="category.name" dense borderless class="cat-name" placeholder="Статья" />
                    <q-icon v-if="category.savingsAccountId" name="sym_o_savings" size="14px" class="cat-savings" />
                    <q-icon v-if="isCategoryDefault(category)" name="sym_o_check_circle" size="14px"
                        class="cat-default">
                        <q-tooltip>Входит в новые периоды</q-tooltip>
                    </q-icon>
                    <span v-if="isArchived(category)" class="cat-badge">архив</span>
                </div>

                <ReorderControls v-if="reorderMode" :can-up="canMoveCategory(category, -1)"
                    :can-down="canMoveCategory(category, 1)"
                    @up="moveCategory(category, -1)" @down="moveCategory(category, 1)" />
                <q-btn v-else flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu"
                    aria-label="Действия со статьёй">
                    <q-menu>
                        <q-list dense style="min-width: 250px">
                            <q-item clickable v-close-popup @click="addChild(category)">
                                <q-item-section>Добавить подстатью</q-item-section>
                            </q-item>
                            <q-separator />
                            <q-item clickable v-close-popup @click="toggleDefault(category)">
                                <q-item-section>
                                    {{ isCategoryDefault(category)
                                        ? 'Не включать в новые периоды'
                                        : 'Включать в новые периоды' }}
                                </q-item-section>
                            </q-item>
                            <q-item clickable v-close-popup @click="toggleArchive(category)">
                                <q-item-section>
                                    {{ isArchived(category) ? 'Вернуть из архива' : 'Архивировать' }}
                                </q-item-section>
                            </q-item>
                            <BudgetSavingsMenuItems v-if="!category.children.length"
                                :account-id="category.savingsAccountId" :accounts="accounts"
                                :ensure-account="ensureAccount" :default-name="category.name"
                                @change="accountId => setSavings(category, accountId)" />
                            <q-separator />
                            <q-item clickable v-close-popup @click="removeCategory(category)">
                                <q-item-section class="text-negative">Удалить статью</q-item-section>
                            </q-item>
                        </q-list>
                    </q-menu>
                </q-btn>
            </div>

            <div v-for="child in visibleChildren(category)" :key="child.id" class="cat-row cat-row--sub"
                :class="{ 'cat-row--archived': isArchived(child) }">
                <div class="cat-name-wrap">
                    <q-input v-model="child.name" dense borderless class="cat-name" placeholder="Подстатья" />
                    <q-icon v-if="child.savingsAccountId" name="sym_o_savings" size="14px" class="cat-savings" />
                    <span v-if="isArchived(child)" class="cat-badge">архив</span>
                </div>

                <ReorderControls v-if="reorderMode" :can-up="canMoveChild(category, child, -1)"
                    :can-down="canMoveChild(category, child, 1)"
                    @up="moveChild(category, child, -1)" @down="moveChild(category, child, 1)" />
                <q-btn v-else flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu"
                    aria-label="Действия с подстатьёй">
                    <q-menu>
                        <q-list dense style="min-width: 240px">
                            <q-item clickable v-close-popup @click="toggleArchive(child)">
                                <q-item-section>
                                    {{ isArchived(child) ? 'Вернуть из архива' : 'Архивировать' }}
                                </q-item-section>
                            </q-item>
                            <BudgetSavingsMenuItems :account-id="child.savingsAccountId" :accounts="accounts"
                                :ensure-account="ensureAccount" :default-name="child.name"
                                @change="accountId => setSavings(child, accountId)" />
                            <q-separator />
                            <q-item clickable v-close-popup @click="removeChild(category, child)">
                                <q-item-section class="text-negative">Удалить подстатью</q-item-section>
                            </q-item>
                        </q-list>
                    </q-menu>
                </q-btn>
            </div>
        </div>

        <div v-if="!visibleCategories.length" class="catalog-empty">
            {{ categories.length ? 'Все статьи в архиве.' : 'Постоянных статей пока нет.' }}
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useQuasar } from 'quasar';
import BudgetSavingsMenuItems from './BudgetSavingsMenuItems.vue';
import ReorderControls from './ReorderControls.vue';
import { createBudgetId } from 'src/domain/budget/defaults';
import { moveVisibleById } from 'src/domain/budget/order';
import type {
    BudgetCategoryDefinition,
    BudgetSavingsAccount,
    BudgetSubcategoryDefinition,
} from 'src/domain/budget/types';

const props = withDefaults(defineProps<{
    categories: BudgetCategoryDefinition[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    usageOf?: (definitionId: string) => number,
    showArchived?: boolean,
    reorderMode?: boolean,
}>(), {
    showArchived: false,
    reorderMode: false,
})

const $q = useQuasar()

const isArchived = (node: BudgetCategoryDefinition | BudgetSubcategoryDefinition) =>
    node.archived === true

const isCategoryDefault = (category: BudgetCategoryDefinition) => category.inDefault !== false

const visibleCategories = computed(() => props.categories
    .filter(category => props.showArchived || category.archived !== true))
const visibleChildren = (category: BudgetCategoryDefinition) => category.children
    .filter(child => props.showArchived || child.archived !== true)
const visibleCategoryIds = computed(() => visibleCategories.value.map(category => category.id))

const canMoveCategory = (category: BudgetCategoryDefinition, delta: number) => {
    const index = visibleCategoryIds.value.indexOf(category.id)
    return index >= 0 && index + delta >= 0 && index + delta < visibleCategoryIds.value.length
}

const moveCategory = (category: BudgetCategoryDefinition, delta: number) => {
    moveVisibleById(props.categories, visibleCategoryIds.value, category.id, delta)
}

const canMoveChild = (category: BudgetCategoryDefinition, child: BudgetSubcategoryDefinition, delta: number) => {
    const ids = visibleChildren(category).map(item => item.id)
    const index = ids.indexOf(child.id)
    return index >= 0 && index + delta >= 0 && index + delta < ids.length
}

const moveChild = (
    category: BudgetCategoryDefinition,
    child: BudgetSubcategoryDefinition,
    delta: number,
) => {
    const ids = visibleChildren(category).map(item => item.id)
    moveVisibleById(category.children, ids, child.id, delta)
}

const addChild = (category: BudgetCategoryDefinition) => {
    category.savingsAccountId = undefined
    category.children.push({ id: createBudgetId(), name: '' })
}

const toggleArchive = (node: BudgetCategoryDefinition | BudgetSubcategoryDefinition) => {
    node.archived = !isArchived(node)
    $q.notify({
        type: 'positive',
        message: node.archived ? 'Статья отправлена в архив' : 'Статья возвращена из архива',
    })
}

const toggleDefault = (category: BudgetCategoryDefinition) => {
    category.inDefault = !isCategoryDefault(category)
}

const setSavings = (
    node: BudgetCategoryDefinition | BudgetSubcategoryDefinition,
    accountId: string | undefined,
) => {
    node.savingsAccountId = accountId
}

const confirmUsage = (definitionId: string) => props.usageOf?.(definitionId) ?? 0

const removeCategory = (category: BudgetCategoryDefinition) => {
    const usage = confirmUsage(category.id)
    const branch = category.children.length ? ' вместе с подстатьями' : ''
    $q.dialog({
        title: 'Удалить статью из каталога?',
        message: usage
            ? `Определение${branch} используется в ${usage} ${usage === 1 ? 'периоде' : 'периодах'}. Статьи в периодах останутся, но связь с каталогом пропадёт.`
            : `Определение${branch} будет удалено из каталога.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => {
        const index = props.categories.findIndex(item => item.id === category.id)
        if (index !== -1) props.categories.splice(index, 1)
    })
}

const removeChild = (category: BudgetCategoryDefinition, child: BudgetSubcategoryDefinition) => {
    const usage = confirmUsage(child.id)
    $q.dialog({
        title: 'Удалить подстатью из каталога?',
        message: usage
            ? `Определение используется в ${usage} ${usage === 1 ? 'периоде' : 'периодах'}. Копии в периодах останутся без связи с каталогом.`
            : 'Определение будет удалено из каталога.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => {
        const index = category.children.findIndex(item => item.id === child.id)
        if (index !== -1) category.children.splice(index, 1)
    })
}
</script>

<style lang="scss" scoped>
.rows {
    display: flex;
    flex-direction: column;
}

.cat-row {
    display: grid;
    gap: 8px;
    align-items: center;
    min-height: 32px;
    padding: 0 6px;
    border-radius: 4px;
}

.rows--catalog .cat-row {
    grid-template-columns: minmax(0, 1fr) 28px;
}

.cat-row:hover {
    background: rgba(6, 95, 70, 0.045);
}

.group:nth-child(even) .cat-row {
    background: #fbfcfd;
}

.group:nth-child(even) .cat-row:hover {
    background: rgba(6, 95, 70, 0.045);
}

.group--archived .cat-row {
    opacity: 0.72;
}

.cat-row--archived {
    opacity: 0.72;
}

.cat-row--sub {
    padding-left: 16px;
}

.cat-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 13px;
    color: #1f2937;
}

.cat-name-wrap {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
}

.cat-savings {
    flex: 0 0 auto;
    color: #0f766e;
}

.cat-default {
    flex: 0 0 auto;
    color: #6b7280;
}

.cat-badge {
    flex: 0 0 auto;
    padding: 0 5px;
    border-radius: 3px;
    background: #f3f4f6;
    color: #6b7280;
    font-size: 10px;
    line-height: 16px;
    text-transform: lowercase;
}

.cat-name :deep(.q-field__control) {
    height: 28px;
    min-height: 28px;
}

.cat-name :deep(input) {
    font-size: 12.5px;
}

.cat-row--sub .cat-name :deep(input) {
    color: #4b5563;
    font-size: 12.5px;
}

.cat-menu {
    color: #9ca3af;
}

.catalog-empty {
    padding: 6px;
    color: #6b7280;
    font-size: 12px;
}

@media (max-width: 599px) {
    .rows--catalog .cat-row {
        grid-template-columns: minmax(0, 1fr) 24px;
        gap: 6px;
    }
}
</style>
