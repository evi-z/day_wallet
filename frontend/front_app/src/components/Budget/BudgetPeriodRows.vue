<template>
    <div class="rows" :class="{ shares: showCategoryPercents || showSubcategoryPercents }" @keyup.enter="nextAmount">
        <div class="cat-row cat-head">
            <div class="cat-head__name">
                <q-btn v-if="parentCategories.length" flat round dense size="xs" class="cat-head__toggle"
                    :icon="allParentsCollapsed ? 'sym_o_unfold_more' : 'sym_o_unfold_less'"
                    :aria-label="allParentsCollapsed ? 'Развернуть все подстатьи' : 'Свернуть все подстатьи'"
                    @click.stop="toggleAllCollapsed">
                    <q-tooltip :delay="400">
                        {{ allParentsCollapsed ? 'Развернуть все подстатьи' : 'Свернуть все подстатьи' }}
                    </q-tooltip>
                </q-btn>
                <span>Статья</span>
            </div>
            <span />
            <span class="cat-head__amount">Сумма</span>
            <span class="share">{{ showCategoryPercents || showSubcategoryPercents ? 'Доля' : '' }}</span>
            <span class="comment-heading">Комментарий</span>
            <span />
        </div>

        <div v-for="category in visibleCategories" :key="category.id" class="group">
            <div class="cat-row cat-row--category" :style="labelStyle(category.id)" :class="{ 'cat-row--parent': category.children.length }"
                @click="handleCategoryRowClick(category, $event)">
                <div class="cat-name-wrap">
                    <q-input v-if="editingId === category.id" v-model="draftName" dense borderless autofocus
                        :data-name-id="nameId(category.id)" class="cat-name cat-name-edit" :style="{ width: editWidth + 'px' }" placeholder="Статья"
                        @blur="commitEditing(category)" @keyup.enter="commitEditing(category)"
                        @keyup.esc="cancelEditing" />
                    <button v-else type="button" class="cat-name-button"
                        :class="{ 'cat-name-button--parent': category.children.length }"
                        :aria-label="category.children.length
                            ? (isCollapsed(category.id) ? 'Развернуть подстатьи' : 'Свернуть подстатьи')
                            : `Переименовать: ${category.name || 'статья'}`"
                        @click.stop="handleNameClick(category)">
                        <q-icon v-if="category.children.length"
                            :name="isCollapsed(category.id) ? 'sym_o_chevron_right' : 'sym_o_expand_more'"
                            size="16px" class="cat-collapse-icon" />
                        <span>{{ category.name || 'Статья' }}</span>
                        <q-tooltip :delay="400">
                            {{ category.children.length
                                ? (isCollapsed(category.id) ? 'Развернуть подстатьи' : 'Свернуть подстатьи')
                                : 'Переименовать' }}
                        </q-tooltip>
                    </button>
                    <q-icon v-if="category.savingsAccountId" name="sym_o_savings" size="14px" class="cat-savings" />
                    <q-icon v-if="linkState(category) === 'linked'" name="sym_o_link" size="14px" class="cat-link">
                        <q-tooltip :delay="400">Связана с каталогом</q-tooltip>
                    </q-icon>
                    <q-icon v-else-if="linkState(category) === 'missing'" name="sym_o_link_off" size="14px"
                        class="cat-link cat-link--missing">
                        <q-tooltip :delay="400">Определение в каталоге удалено</q-tooltip>
                    </q-icon>
                </div>

                <BudgetRowLabel :income="income" :row-id="category.id" />
                <MoneyInput v-if="!category.children.length" :model-value="amountOf(category.id)"
                    dense :outlined="false" class="cat-amount cat-amount--editable budget-field"
                    @update:model-value="value => setAmount(category.id, value)"
                    @focus="focusedLeafId = category.id" @blur="focusedLeafId = undefined" />
                <div v-else class="cat-total money-blur">{{ formatMoney(categoryTotal(category.id)) }}</div>

                <span class="share">
                    <span v-if="showCategoryPercents" class="cat-percent">
                        {{ formatPercent(percentOf(categoryAmount(category))) }}
                    </span>
                </span>
                <textarea rows="1" class="row-comment" :class="{ filled: income.comments?.[category.id] || editingComment === category.id }"
                    :id="commentId(category.id)" @blur="editingComment = undefined" :value="income.comments?.[category.id]" :aria-label="'Комментарий: ' + category.name"
                    placeholder="+ Комментарий" @input="comment(category.id, $event)" @click.stop
                    @keydown.enter.exact.prevent="($event.target as HTMLTextAreaElement).blur()" />
                <ReorderControls v-if="reorderMode" :can-up="canMoveCategory(category, -1)"
                    :can-down="canMoveCategory(category, 1)"
                    @up="moveCategory(category, -1)" @down="moveCategory(category, 1)" />
                <q-btn v-else flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu"
                    aria-label="Действия со статьёй">
                    <q-menu no-focus no-refocus @hide="focusAfterMenu(category.id)">
                        <q-list dense style="min-width: 250px">
                            <q-item class="lt-sm" clickable v-close-popup @click="editingComment = category.id">
                                <q-item-section>Комментарий</q-item-section>
                            </q-item>
                            <q-item v-if="category.children.length" clickable v-close-popup
                                @click="startEditing(category, false)">
                                <q-item-section>Переименовать</q-item-section>
                            </q-item>
                            <q-item clickable v-close-popup @click="addChild(category)">
                                <q-item-section>Добавить подстатью</q-item-section>
                            </q-item>
                            <q-item v-if="missingChildren(category).length" clickable>
                                <q-item-section>Добавить подстатью из каталога</q-item-section>
                                <q-item-section side><q-icon name="sym_o_chevron_right" size="16px" /></q-item-section>
                                <q-menu anchor="top end" self="top start">
                                    <q-list dense style="min-width: 210px">
                                        <q-item v-for="childDefinition in missingChildren(category)"
                                            :key="childDefinition.id" clickable v-close-popup
                                            @click="addCatalogChild(category, childDefinition)">
                                            <q-item-section>{{ childDefinition.name }}</q-item-section>
                                        </q-item>
                                    </q-list>
                                </q-menu>
                            </q-item>

                            <q-separator v-if="canSaveCategory(category) || canUnlinkCategory(category)" />
                            <q-item v-if="canSaveCategory(category)" clickable v-close-popup
                                @click="saveCategory(category)">
                                <q-item-section>Сохранить в каталог</q-item-section>
                            </q-item>
                            <q-item v-if="canUnlinkCategory(category)" clickable v-close-popup
                                @click="unlinkCategory(category)">
                                <q-item-section>Отвязать от каталога</q-item-section>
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

            <div v-for="child in visibleChildren(category)" :key="child.id" class="cat-row cat-row--sub" :style="labelStyle(child.id)">
                <div class="cat-name-wrap">
                    <q-input v-if="editingId === child.id" v-model="draftName" dense borderless autofocus
                        :data-name-id="nameId(child.id)" class="cat-name cat-name-edit" :style="{ width: editWidth + 'px' }" placeholder="Подстатья"
                        @blur="commitEditing(child)" @keyup.enter="commitEditing(child)"
                        @keyup.esc="cancelEditing" />
                    <button v-else type="button" class="cat-name-button"
                        :aria-label="`Переименовать: ${child.name || 'подстатья'}`"
                        @click.stop="startEditing(child, true)">
                        <span>{{ child.name || 'Подстатья' }}</span>
                        <q-tooltip :delay="400">Переименовать</q-tooltip>
                    </button>
                    <q-icon v-if="child.savingsAccountId" name="sym_o_savings" size="14px" class="cat-savings" />
                    <q-icon v-if="childLinkState(category, child) === 'linked'" name="sym_o_link" size="13px"
                        class="cat-link">
                        <q-tooltip :delay="400">Связана с каталогом</q-tooltip>
                    </q-icon>
                    <q-icon v-else-if="childLinkState(category, child) === 'missing'" name="sym_o_link_off"
                        size="13px" class="cat-link cat-link--missing">
                        <q-tooltip :delay="400">Определение в каталоге удалено</q-tooltip>
                    </q-icon>
                </div>

                <BudgetRowLabel :income="income" :row-id="child.id" />
                <MoneyInput :model-value="amountOf(child.id)" dense :outlined="false"
                    class="cat-amount cat-amount--editable budget-field"
                    @update:model-value="value => setAmount(child.id, value)"
                    @focus="focusedLeafId = child.id" @blur="focusedLeafId = undefined" />

                <span class="share">
                    <span v-if="showSubcategoryPercents" class="cat-percent">
                        {{ formatPercent(percentOf(amountOf(child.id))) }}
                    </span>
                </span>
                <textarea rows="1" class="row-comment" :class="{ filled: income.comments?.[child.id] || editingComment === child.id }"
                    :id="commentId(child.id)" @blur="editingComment = undefined" :value="income.comments?.[child.id]" :aria-label="'Комментарий: ' + child.name"
                    placeholder="+ Комментарий" @input="comment(child.id, $event)" @click.stop
                    @keydown.enter.exact.prevent="($event.target as HTMLTextAreaElement).blur()" />
                <ReorderControls v-if="reorderMode" :can-up="canMoveChild(category, child, -1)"
                    :can-down="canMoveChild(category, child, 1)"
                    @up="moveChild(category, child, -1)" @down="moveChild(category, child, 1)" />
                <q-btn v-else flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu"
                    aria-label="Действия с подстатьёй">
                    <q-menu no-focus no-refocus @hide="focusAfterMenu(child.id)">
                        <q-list dense style="min-width: 240px">
                            <q-item class="lt-sm" clickable v-close-popup @click="editingComment = child.id">
                                <q-item-section>Комментарий</q-item-section>
                            </q-item>
                            <q-item v-if="canSaveChild(category, child)" clickable v-close-popup
                                @click="saveChild(category, child)">
                                <q-item-section>Сохранить в каталог</q-item-section>
                            </q-item>
                            <q-item v-if="canUnlinkChild(category, child)" clickable v-close-popup
                                @click="unlinkChild(category, child)">
                                <q-item-section>Отвязать от каталога</q-item-section>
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

        <div class="rows-footer">
            <q-btn v-if="showEmpty || hiddenCount > 0" flat dense no-caps size="sm" color="primary"
                class="rows-toggle"
                :label="showEmpty ? 'Скрыть пустые' : `Показать пустые (${hiddenCount})`"
                @click="toggleShowEmpty" />

            <q-space />

            <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить"
                class="rows-add">
                <q-menu>
                    <q-list dense style="min-width: 220px">
                        <q-item clickable v-close-popup :disable="!catalog.length" @click="catalogOpen = true">
                            <q-item-section>Из каталога…</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="addCategory">
                            <q-item-section>Новая статья</q-item-section>
                        </q-item>
                    </q-list>
                </q-menu>
            </q-btn>
        </div>

        <BudgetCatalogPicker v-model="catalogOpen" :definitions="catalog"
            :is-present="isDefinitionPresent" @add="addFromCatalog" />

        <span ref="measureRef" class="cat-name-measure"
            :class="{ 'cat-name-measure--sub': editingIsChild }" aria-hidden="true">
            {{ draftName || (editingIsChild ? 'Подстатья' : 'Статья') }}
        </span>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import BudgetRowLabel from './BudgetRowLabel.vue'
import { usePeriodLayout } from './periodLayout'
import MoneyInput from 'src/components/MoneyInput/index.vue';
import BudgetCatalogPicker from './BudgetCatalogPicker.vue';
import BudgetSavingsMenuItems from './BudgetSavingsMenuItems.vue';
import ReorderControls from './ReorderControls.vue';
import { useBudgetCategoryVisibility } from './useBudgetCategoryVisibility';
import { moveVisibleById } from 'src/domain/budget/order';
import { listLeaves } from 'src/domain/budget/calc';
import { formatMoney, formatPercent } from 'src/domain/budget/format';
import { budgetStateKey, usePersistentState } from './useBudgetPageState';
import {
    createBudgetId,
    instantiateCategory,
    instantiateSubcategory,
} from 'src/domain/budget/defaults';
import {
    hasCategoryDefinition,
    missingCatalogChildren,
    resolveCategoryDefinition,
    resolveSubcategoryDefinition,
} from 'src/domain/budget/catalog';
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetIncome,
    BudgetSavingsAccount,
    BudgetSubcategory,
    BudgetSubcategoryDefinition,
} from 'src/domain/budget/types';

const props = withDefaults(defineProps<{
    categories: BudgetCategory[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    income: BudgetIncome,
    hasAllocations: (leafId: string) => boolean,
    catalog: BudgetCategoryDefinition[],
    saveToCatalog?: (node: BudgetCategory | BudgetSubcategory, parent?: BudgetCategory) => void | Promise<void>,
    reorderMode?: boolean,
    showCategoryPercents?: boolean,
    showSubcategoryPercents?: boolean,
}>(), {
    reorderMode: false,
    showCategoryPercents: true,
    showSubcategoryPercents: false,
})

const $q = useQuasar()
const catalogOpen = ref(false)
const catalogDefinitions = computed(() => props.catalog ?? [])
const editingId = ref<string>()
const draftName = ref('')
const editingIsChild = ref(false)
const editWidth = ref(80)
const measureRef = ref<HTMLSpanElement>()
const { state: collapsedIds } = usePersistentState<string[]>({
    key: () => budgetStateKey('income', props.income.id, 'collapsed-categories'),
    defaultValue: () => [],
    parse: raw => {
        try {
            const parsed = JSON.parse(raw)
            return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : undefined
        } catch {
            return undefined
        }
    },
    serialize: value => JSON.stringify(value),
})
const parentCategories = computed(() => props.categories.filter(category => category.children.length))
const allParentsCollapsed = computed(() => parentCategories.value.length > 0
    && parentCategories.value.every(category => collapsedIds.value.includes(category.id)))

const startEditing = (node: BudgetCategory | BudgetSubcategory, isChild: boolean) => {
    editingId.value = node.id
    draftName.value = node.name
    editingIsChild.value = isChild
    void nextTick(() => focusName(node.id))
}

const commitEditing = (node: BudgetCategory | BudgetSubcategory) => {
    if (editingId.value !== node.id) return
    const name = draftName.value.trim()
    if (name) node.name = name
    editingId.value = undefined
}

const cancelEditing = () => {
    editingId.value = undefined
}

const updateEditWidth = async () => {
    await nextTick()
    const contentWidth = measureRef.value?.offsetWidth ?? 0
    editWidth.value = Math.min(360, Math.max(64, Math.ceil(contentWidth + 28)))
}

watch([editingId, draftName], () => {
    if (editingId.value) void updateEditWidth()
})

const visibleCategoryIds = computed(() => visibleCategories.value.map(category => category.id))

const canMoveCategory = (category: BudgetCategory, delta: number) => {
    const index = visibleCategoryIds.value.indexOf(category.id)
    return index >= 0 && index + delta >= 0 && index + delta < visibleCategoryIds.value.length
}

const moveCategory = (category: BudgetCategory, delta: number) => {
    moveVisibleById(props.categories, visibleCategoryIds.value, category.id, delta)
}

const canMoveChild = (category: BudgetCategory, child: BudgetSubcategory, delta: number) => {
    const ids = visibleChildren(category).map(item => item.id)
    const index = ids.indexOf(child.id)
    return index >= 0 && index + delta >= 0 && index + delta < ids.length
}

const moveChild = (category: BudgetCategory, child: BudgetSubcategory, delta: number) => {
    const ids = visibleChildren(category).map(item => item.id)
    moveVisibleById(category.children, ids, child.id, delta)
}

const layout = usePeriodLayout()
const labelStyle = (id: string) => {
    const label = layout.labels.find(item => item.id === props.income.labelIds?.[id])
    if (!label || label.style === 'dot') return {}
    const background = `color-mix(in srgb, ${label.color} 19%, white)`
    return label.style === 'row' ? { '--row-bg': background }
        : { '--amount-bg': background, '--amount-line': 'transparent' }
}
const editingComment = ref<string>()
const commentId = (id: string) => 'comment-' + props.income.id + '-' + id
const nameId = (id: string) => 'name-' + props.income.id + '-' + id
const focusName = (id: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[data-name-id="${nameId(id)}"]`)
    input?.focus()
}
const focusAfterMenu = (id: string) => {
    if (editingId.value === id) focusName(id)
    else if (editingComment.value) {
        document.getElementById(commentId(editingComment.value))?.focus()
    }
}
const comment = (id: string, event: Event) => {
    const value = (event.target as HTMLTextAreaElement).value
    if (value) (props.income.comments ??= {})[id] = value
    else if (props.income.comments) delete props.income.comments[id]
}
const nextAmount = (event: KeyboardEvent) => {
    const input = event.target as HTMLInputElement
    if (!input.matches('.cat-amount input')) return
    const inputs = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLInputElement>('.cat-amount input'))
        .filter(el => el.getClientRects().length)
    inputs[inputs.indexOf(input) + (event.shiftKey ? -1 : 1)]?.focus()
}

const amountOf = (leafId: string) => props.income.allocations?.[leafId] ?? 0

const setAmount = (leafId: string, value: number) => {
    if (!props.income.allocations) props.income.allocations = {}
    if (value) props.income.allocations[leafId] = value
    else delete props.income.allocations[leafId]
}

const categoryTotal = (categoryId: string) => listLeaves(props.categories)
    .filter(leaf => leaf.categoryId === categoryId)
    .reduce((sum, leaf) => sum + amountOf(leaf.id), 0)

const {
    showEmpty,
    focusedLeafId,
    visibleCategories,
    visibleChildren: visibleChildrenByAmount,
    leafVisible,
    toggleShowEmpty,
} = useBudgetCategoryVisibility({
    categories: () => props.categories,
    income: () => props.income,
    hasLabel: id => layout.labels.some(label => label.id === props.income.labelIds?.[id]),
    amountOf,
})

const isCollapsed = (categoryId: string) => collapsedIds.value.includes(categoryId)

const visibleChildren = (category: BudgetCategory) =>
    isCollapsed(category.id) ? [] : visibleChildrenByAmount(category)

const hiddenCount = computed(() => {
    if (showEmpty.value) return 0
    let count = 0
    for (const category of props.categories) {
        if (category.children.length) {
            if (isCollapsed(category.id)) continue
            count += category.children.filter(child => !leafVisible(child.id)).length
        } else if (!leafVisible(category.id)) {
            count += 1
        }
    }
    return count
})

const toggleCollapsed = (categoryId: string) => {
    collapsedIds.value = isCollapsed(categoryId)
        ? collapsedIds.value.filter(id => id !== categoryId)
        : [...collapsedIds.value, categoryId]
}

const toggleAllCollapsed = () => {
    const ids = parentCategories.value.map(category => category.id)
    if (!ids.length) return
    if (allParentsCollapsed.value) {
        collapsedIds.value = collapsedIds.value.filter(id => !ids.includes(id))
    } else {
        collapsedIds.value = [...new Set([...collapsedIds.value, ...ids])]
    }
}

const handleNameClick = (category: BudgetCategory) => {
    if (category.children.length) toggleCollapsed(category.id)
    else startEditing(category, false)
}

const handleCategoryRowClick = (category: BudgetCategory, event: MouseEvent) => {
    if (!category.children.length) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, button, .q-field, .q-menu, .q-btn')) return
    toggleCollapsed(category.id)
}

const categoryAmount = (category: BudgetCategory) =>
    category.children.length ? categoryTotal(category.id) : amountOf(category.id)

const percentOf = (amount: number) => {
    const incomeAmount = Number(props.income.amount) || 0
    return incomeAmount ? amount / incomeAmount * 100 : 0
}

const linkState = (category: BudgetCategory): 'linked' | 'missing' | 'local' => {
    if (resolveCategoryDefinition(category, catalogDefinitions.value)) return 'linked'
    return category.originId ? 'missing' : 'local'
}

const childLinkState = (
    category: BudgetCategory,
    child: BudgetSubcategory,
): 'linked' | 'missing' | 'local' => {
    if (resolveSubcategoryDefinition(child, category, catalogDefinitions.value)) return 'linked'
    return child.originId ? 'missing' : 'local'
}

const missingChildren = (category: BudgetCategory) =>
    missingCatalogChildren(category, catalogDefinitions.value)

const hasLocalChildren = (category: BudgetCategory) =>
    category.children.some(child => childLinkState(category, child) !== 'linked')

const canSaveCategory = (category: BudgetCategory) =>
    !!props.saveToCatalog && (linkState(category) !== 'linked' || hasLocalChildren(category))

const canSaveChild = (category: BudgetCategory, child: BudgetSubcategory) =>
    !!props.saveToCatalog && childLinkState(category, child) !== 'linked'

const canUnlinkCategory = (category: BudgetCategory) => linkState(category) !== 'local'

const canUnlinkChild = (category: BudgetCategory, child: BudgetSubcategory) =>
    childLinkState(category, child) !== 'local'

const saveCategory = (category: BudgetCategory) => {
    void props.saveToCatalog?.(category)
}

const saveChild = (category: BudgetCategory, child: BudgetSubcategory) => {
    void props.saveToCatalog?.(child, category)
}

const isDefinitionPresent = (definitionId: string) =>
    hasCategoryDefinition(props.categories, definitionId, catalogDefinitions.value)

const addCategory = () => {
    props.categories.push({ id: createBudgetId(), name: '', children: [] })
    showEmpty.value = true
}

const addChild = (category: BudgetCategory) => {
    if (props.hasAllocations(category.id)) {
        $q.notify({ type: 'warning', message: 'По статье уже есть распределения. Сначала обнулите их.' })
        return
    }
    category.savingsAccountId = undefined
    category.children.push({ id: createBudgetId(), name: '' })
    showEmpty.value = true
}

const addFromCatalog = (definitionIds: string[]) => {
    let added = 0
    for (const definitionId of definitionIds) {
        if (isDefinitionPresent(definitionId)) continue
        const definition = catalogDefinitions.value.find(item => item.id === definitionId)
        if (!definition || definition.archived === true) continue
        props.categories.push(instantiateCategory(definition))
        added += 1
    }
    if (added) {
        showEmpty.value = true
        $q.notify({ type: 'positive', message: `Добавлено статей: ${added}` })
    }
}

const addCatalogChild = (category: BudgetCategory, definition: BudgetSubcategoryDefinition) => {
    if (props.hasAllocations(category.id)) {
        $q.notify({ type: 'warning', message: 'По статье уже есть распределения. Сначала обнулите их.' })
        return
    }
    category.savingsAccountId = undefined
    category.children.push(instantiateSubcategory(definition))
    showEmpty.value = true
}

const removeCategory = (category: BudgetCategory) => {
    const leafBlocked = !category.children.length && props.hasAllocations(category.id)
    const childBlocked = category.children.some(child => props.hasAllocations(child.id))
    if (leafBlocked || childBlocked) {
        $q.notify({ type: 'warning', message: 'По статье есть распределения. Сначала обнулите их.' })
        return
    }
    const index = props.categories.findIndex(item => item.id === category.id)
    if (index !== -1) props.categories.splice(index, 1)
}

const removeChild = (category: BudgetCategory, child: BudgetSubcategory) => {
    if (props.hasAllocations(child.id)) {
        $q.notify({ type: 'warning', message: 'По подстатье есть распределения. Сначала обнулите их.' })
        return
    }
    const index = category.children.findIndex(item => item.id === child.id)
    if (index !== -1) category.children.splice(index, 1)
}

const unlinkCategory = (category: BudgetCategory) => {
    $q.dialog({
        title: 'Отвязать статью от каталога?',
        message: 'Статья останется в этом периоде самостоятельной. В сводке она может перестать объединяться с другими периодами.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Отвязать', color: 'primary', flat: true },
        persistent: true,
    }).onOk(() => {
        category.originId = undefined
        for (const child of category.children) child.originId = undefined
        $q.notify({ type: 'positive', message: 'Статья отвязана от каталога' })
    })
}

const unlinkChild = (category: BudgetCategory, child: BudgetSubcategory) => {
    $q.dialog({
        title: 'Отвязать подстатью от каталога?',
        message: 'Подстатья останется в этом периоде самостоятельной.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Отвязать', color: 'primary', flat: true },
        persistent: true,
    }).onOk(() => {
        child.originId = undefined
        $q.notify({ type: 'positive', message: 'Подстатья отвязана от каталога' })
    })
}

const setSavings = (node: BudgetCategory | BudgetSubcategory, accountId: string | undefined) => {
    node.savingsAccountId = accountId
}
</script>

<style lang="scss" scoped>
.rows {
    position: relative;
    display: flex;
    flex-direction: column;
}

.shares { --share-track: 54px; }
.share { text-align: right; }
.cat-row {
    display: grid;
    grid-template-columns: minmax(0, 262px) 24px 124px var(--share-track, 0px) minmax(115px, 1fr) 28px;
    gap: 5px;
    align-items: center;
    min-height: 35px;
    padding: 0 6px;
    border-bottom: 1px solid #dce4ec;
    background: var(--row-bg, white);
    font-variant-numeric: tabular-nums;
}
.cat-row--parent { background: var(--row-bg, #eceff2); font-weight: 600; }
.cat-row:not(.cat-head):hover { box-shadow: inset 0 0 0 100px #3341550a; }
.cat-row:not(.cat-head):focus-within { background: #e0efeb; box-shadow: inset 3px 0 #00796b; }
.row-comment {
    field-sizing: content; resize: none; max-height: 130px; line-height: 19px;
    width: 100%; min-width: 0; padding: 5px 6px; border: none; background: transparent;
    color: #334155; font-size: 13px; font-weight: 400; border-radius: 4px;
}
.row-comment:focus { outline: 1px solid #00796b; background: white; }
.row-comment::placeholder { color: transparent; }
.cat-row:hover .row-comment::placeholder, .row-comment:focus::placeholder { color: #64748b; }
.comment-heading { padding-left: 6px; }
.cat-row:not(:hover):not(:focus-within) .label-trigger:not(.marked) { opacity: 0; }
@media (hover: none) { .cat-row .label-trigger:not(.marked) { opacity: .65 !important; } }

.cat-head {
    min-height: 24px;
    color: #64748b;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.cat-head:hover {
    background: transparent;
}

.cat-head__name {
    display: flex;
    align-items: center;
    gap: 2px;
    padding-left: 2px;
}

.cat-head__toggle {
    color: #6b7280;
}

.cat-head__amount {
    padding-right: 6px;
    text-align: right;
}

.cat-row--sub .cat-name-wrap {
    padding-left: 14px;
}

.cat-row--parent {
    cursor: pointer;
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

.cat-name-button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: #1f2937;
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: text;
}

.cat-name-button span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.cat-name-button:hover span,
.cat-name-button:focus-visible span {
    text-decoration: underline dotted #9ca3af;
    text-underline-offset: 2px;
}

.cat-name-button--parent {
    cursor: pointer;
}

.cat-name-button--parent:hover span,
.cat-name-button--parent:focus-visible span {
    text-decoration: none;
}

.cat-collapse-icon {
    flex: 0 0 auto;
    color: #6b7280;
}

.cat-name-edit {
    flex: 0 0 auto;
    max-width: 360px;
}

.cat-name-measure {
    position: absolute;
    top: 0;
    left: -9999px;
    visibility: hidden;
    white-space: pre;
    font-size: 13px;
    pointer-events: none;
}

.cat-name-measure--sub {
    font-size: 12.5px;
}

.cat-percent {
    flex: 0 0 auto;
    min-width: 34px;
    margin-left: 2px;
    color: #64748b;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.cat-savings {
    flex: 0 0 auto;
    color: #0f766e;
}

.cat-link {
    flex: 0 0 auto;
    color: #0f766e;
}

.cat-link--missing {
    color: #b45309;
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

.cat-row--sub .cat-name-button {
    color: #4b5563;
    font-size: 12.5px;
}

.cat-amount :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.cat-amount {
    width: 100%;
}

.cat-amount--editable :deep(.q-field__control) {
    padding: 0 6px;
    background: var(--amount-bg, #f5f8fb);
    border-radius: 4px;
}

.cat-amount--editable :deep(.q-field__control:hover) {
    background: var(--amount-bg, #f1f5f9);
}

.cat-amount--editable.q-field--focused :deep(.q-field__control) {
    background: var(--amount-bg, white);
    box-shadow: inset 0 0 0 1px #059669;
}

.cat-amount :deep(.q-field__inner),
.cat-amount :deep(.q-field__control) {
    width: 100%;
}

.cat-amount :deep(.q-field__marginal) {
    height: 30px;
}

.cat-amount :deep(input) {
    font-size: 12.5px;
}

.cat-amount :deep(.q-field__control::before) {
    border-bottom-color: var(--amount-line, #dce4ec);
}

.cat-total {
    height: 30px;
    line-height: 30px;
    border-radius: 4px;
    background: var(--amount-bg);
    padding: 0 6px;
    color: #374151;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.cat-menu {
    color: #64748b;
}

.rows-footer {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
}

.rows-add {
    margin-left: 0;
}

.rows-toggle {
    color: #6b7280;
}

@media (max-width: 599px) {
    .cat-row {
        grid-template-columns: minmax(0, 1fr) 22px 92px var(--share-track, 0px) 24px;
        gap: 2px;
        padding: 2px;
    }
    .shares { --share-track: 41px; }
    .comment-heading { display: none; }
    .row-comment { grid-column: 1 / -1; grid-row: 2; }
    .row-comment:not(.filled):not(:focus) { display: none; }
    .row-comment::placeholder { color: #64748b; }

}
</style>
