<template>
    <div class="rows">
        <div v-if="income" class="cat-row cat-head">
            <span class="cat-head__name">Статья</span>
            <span class="cat-head__amount">Сумма</span>
            <span />
        </div>

        <div v-for="category in visibleCategories" :key="category.id" class="group"
            :class="{ 'group--archived': isArchived(category) }">
            <div class="cat-row cat-row--category">
                <div class="cat-name-wrap">
                    <q-input v-model="category.name" dense borderless class="cat-name" placeholder="Статья" />
                    <q-icon v-if="category.savingsAccountId" name="sym_o_savings" size="14px" class="cat-savings" />
                    <q-icon v-if="mode === 'period' && linkState(category) === 'linked'" name="sym_o_link"
                        size="14px" class="cat-link">
                        <q-tooltip>Связана с каталогом</q-tooltip>
                    </q-icon>
                    <q-icon v-else-if="mode === 'period' && linkState(category) === 'missing'" name="sym_o_link_off"
                        size="14px" class="cat-link cat-link--missing">
                        <q-tooltip>Определение в каталоге удалено</q-tooltip>
                    </q-icon>
                    <q-icon v-if="mode === 'catalog' && isCategoryDefault(category)" name="sym_o_check_circle"
                        size="14px" class="cat-default">
                        <q-tooltip>Входит в новые периоды</q-tooltip>
                    </q-icon>
                    <span v-if="mode === 'catalog' && isArchived(category)" class="cat-badge">архив</span>
                </div>

                <MoneyInput v-if="income && !category.children.length" :model-value="amountOf(category.id)"
                    dense outlined class="cat-amount budget-field"
                    @update:model-value="value => setAmount(category.id, value)"
                    @focus="focusedLeafId = category.id" @blur="focusedLeafId = undefined" />
                <div v-else-if="income" class="cat-total">{{ formatMoney(categoryTotal(category.id)) }}</div>

                <q-btn flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu">
                    <q-menu>
                        <q-list dense style="min-width: 250px">
                            <q-item clickable v-close-popup @click="addChild(category)">
                                <q-item-section>Добавить подстатью</q-item-section>
                            </q-item>
                            <q-item v-if="mode === 'period' && missingChildren(category).length" clickable>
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

                            <template v-if="mode === 'period'">
                                <q-separator />
                                <q-item v-if="canSaveCategory(category)" clickable v-close-popup
                                    @click="saveCategory(category)">
                                    <q-item-section>Сохранить в каталог</q-item-section>
                                </q-item>
                                <q-item v-if="canUnlinkCategory(category)" clickable v-close-popup
                                    @click="unlinkCategory(category)">
                                    <q-item-section>Отвязать от каталога</q-item-section>
                                </q-item>
                            </template>

                            <template v-else>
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
                            </template>

                            <template v-if="!category.children.length">
                                <q-separator />
                                <q-item clickable v-close-popup @click="setSavings(category, undefined)">
                                    <q-item-section avatar>
                                        <q-icon :name="category.savingsAccountId ? '' : 'sym_o_check'" size="16px" />
                                    </q-item-section>
                                    <q-item-section>Без счёта</q-item-section>
                                </q-item>
                                <q-item v-for="account in accounts" :key="account.id" clickable v-close-popup
                                    @click="setSavings(category, account.id)">
                                    <q-item-section avatar>
                                        <q-icon :name="category.savingsAccountId === account.id ? 'sym_o_check' : ''"
                                            size="16px" />
                                    </q-item-section>
                                    <q-item-section>{{ account.name }}</q-item-section>
                                </q-item>
                                <q-item clickable v-close-popup @click="createAccount(category)">
                                    <q-item-section>Новый счёт…</q-item-section>
                                </q-item>
                            </template>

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
                    <q-icon v-if="mode === 'period' && childLinkState(category, child) === 'linked'"
                        name="sym_o_link" size="13px" class="cat-link">
                        <q-tooltip>Связана с каталогом</q-tooltip>
                    </q-icon>
                    <q-icon v-else-if="mode === 'period' && childLinkState(category, child) === 'missing'"
                        name="sym_o_link_off" size="13px" class="cat-link cat-link--missing">
                        <q-tooltip>Определение в каталоге удалено</q-tooltip>
                    </q-icon>
                    <span v-if="mode === 'catalog' && isArchived(child)" class="cat-badge">архив</span>
                </div>

                <MoneyInput v-if="income" :model-value="amountOf(child.id)" dense outlined
                    class="cat-amount budget-field"
                    @update:model-value="value => setAmount(child.id, value)"
                    @focus="focusedLeafId = child.id" @blur="focusedLeafId = undefined" />

                <q-btn flat round dense size="sm" icon="sym_o_more_horiz" class="cat-menu">
                    <q-menu>
                        <q-list dense style="min-width: 240px">
                            <template v-if="mode === 'period'">
                                <q-item v-if="canSaveChild(category, child)" clickable v-close-popup
                                    @click="saveChild(category, child)">
                                    <q-item-section>Сохранить в каталог</q-item-section>
                                </q-item>
                                <q-item v-if="canUnlinkChild(category, child)" clickable
                                    v-close-popup @click="unlinkChild(category, child)">
                                    <q-item-section>Отвязать от каталога</q-item-section>
                                </q-item>
                                <q-separator />
                            </template>
                            <template v-else>
                                <q-item clickable v-close-popup @click="toggleArchive(child)">
                                    <q-item-section>
                                        {{ isArchived(child) ? 'Вернуть из архива' : 'Архивировать' }}
                                    </q-item-section>
                                </q-item>
                                <q-separator />
                            </template>

                            <q-item clickable v-close-popup @click="setSavings(child, undefined)">
                                <q-item-section avatar>
                                    <q-icon :name="child.savingsAccountId ? '' : 'sym_o_check'" size="16px" />
                                </q-item-section>
                                <q-item-section>Без счёта</q-item-section>
                            </q-item>
                            <q-item v-for="account in accounts" :key="account.id" clickable v-close-popup
                                @click="setSavings(child, account.id)">
                                <q-item-section avatar>
                                    <q-icon :name="child.savingsAccountId === account.id ? 'sym_o_check' : ''"
                                        size="16px" />
                                </q-item-section>
                                <q-item-section>{{ account.name }}</q-item-section>
                            </q-item>
                            <q-item clickable v-close-popup @click="createAccount(child)">
                                <q-item-section>Новый счёт…</q-item-section>
                            </q-item>
                            <q-separator />
                            <q-item clickable v-close-popup @click="removeChild(category, child)">
                                <q-item-section class="text-negative">Удалить подстатью</q-item-section>
                            </q-item>
                        </q-list>
                    </q-menu>
                </q-btn>
            </div>
        </div>

        <q-btn v-if="mode === 'catalog'" flat dense no-caps color="primary" icon="sym_o_add"
            label="Добавить статью" class="rows-add" @click="addCategory" />
        <q-btn v-else flat dense no-caps color="primary" icon="sym_o_add" label="Добавить статью"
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

        <q-btn v-if="mode === 'period' && income && (showEmpty || hiddenCount > 0)" flat dense no-caps
            size="sm" color="primary" class="rows-toggle"
            :label="showEmpty ? 'Скрыть пустые статьи' : `Показать пустые статьи (${hiddenCount})`"
            @click="toggleShowEmpty" />

        <BudgetCatalogPicker v-if="mode === 'period'" v-model="catalogOpen" :definitions="catalog"
            :is-present="isDefinitionPresent" @add="addFromCatalog" />
    </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import BudgetCatalogPicker from './BudgetCatalogPicker.vue';
import { listLeaves } from 'src/domain/budget/calc';
import { formatMoney } from 'src/domain/budget/format';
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
    BudgetCategoryNode,
    BudgetIncome,
    BudgetSavingsAccount,
    BudgetSubcategory,
    BudgetSubcategoryNode,
} from 'src/domain/budget/types';

const props = withDefaults(defineProps<{
    categories: BudgetCategoryNode[],
    accounts: BudgetSavingsAccount[],
    ensureAccount: (name: string) => string,
    income?: BudgetIncome,
    hasAllocations: (leafId: string) => boolean,
    mode?: 'period' | 'catalog',
    catalog?: BudgetCategoryDefinition[],
    usageOf?: (definitionId: string) => number,
    saveToCatalog?: (node: BudgetCategory | BudgetSubcategory, parent?: BudgetCategory) => void,
}>(), {
    mode: 'period',
    catalog: () => [],
})

const $q = useQuasar()

const catalogDefinitions = computed(() => props.catalog ?? [])
const catalogOpen = ref(false)
const showEmpty = ref(false)
const focusedLeafId = ref<string>()

const asCategory = (node: BudgetCategoryNode) => node as BudgetCategory
const asChild = (node: BudgetSubcategoryNode) => node as BudgetSubcategory
const childrenOf = (category: BudgetCategoryNode) => category.children as BudgetSubcategoryNode[]

const amountOf = (leafId: string) => props.income?.allocations?.[leafId] ?? 0

const setAmount = (leafId: string, value: number) => {
    if (!props.income) return
    if (!props.income.allocations) props.income.allocations = {}
    if (value) props.income.allocations[leafId] = value
    else delete props.income.allocations[leafId]
}

const categoryTotal = (categoryId: string) => {
    if (!props.income) return 0
    return listLeaves(props.categories)
        .filter(leaf => leaf.categoryId === categoryId)
        .reduce((sum, leaf) => sum + amountOf(leaf.id), 0)
}

const isArchived = (node: BudgetCategoryNode | BudgetSubcategoryNode) =>
    'archived' in node && node.archived === true

const isCategoryDefault = (category: BudgetCategoryNode) =>
    (category as BudgetCategoryDefinition).inDefault !== false

const linkState = (category: BudgetCategoryNode): 'linked' | 'missing' | 'local' => {
    const definition = resolveCategoryDefinition(asCategory(category), catalogDefinitions.value)
    if (definition) return 'linked'
    return asCategory(category).originId ? 'missing' : 'local'
}

const childLinkState = (
    category: BudgetCategoryNode,
    child: BudgetSubcategoryNode,
): 'linked' | 'missing' | 'local' => {
    const definition = resolveSubcategoryDefinition(
        asChild(child),
        asCategory(category),
        catalogDefinitions.value,
    )
    if (definition) return 'linked'
    return asChild(child).originId ? 'missing' : 'local'
}

const missingChildren = (category: BudgetCategoryNode) =>
    missingCatalogChildren(asCategory(category), catalogDefinitions.value)

const hasLocalChildren = (category: BudgetCategoryNode) =>
    childrenOf(category).some(child => childLinkState(category, child) !== 'linked')

const canSaveCategory = (category: BudgetCategoryNode) =>
    !!props.saveToCatalog && (linkState(category) !== 'linked' || hasLocalChildren(category))

const canSaveChild = (category: BudgetCategoryNode, child: BudgetSubcategoryNode) =>
    !!props.saveToCatalog && childLinkState(category, child) !== 'linked'

const canUnlinkCategory = (category: BudgetCategoryNode) => linkState(category) !== 'local'

const canUnlinkChild = (category: BudgetCategoryNode, child: BudgetSubcategoryNode) =>
    childLinkState(category, child) !== 'local'

const saveCategory = (category: BudgetCategoryNode) => {
    props.saveToCatalog?.(asCategory(category))
}

const saveChild = (category: BudgetCategoryNode, child: BudgetSubcategoryNode) => {
    props.saveToCatalog?.(asChild(child), asCategory(category))
}

const isDefinitionPresent = (definitionId: string) =>
    hasCategoryDefinition(props.categories as BudgetCategory[], definitionId, catalogDefinitions.value)

const addCategory = () => {
    if (props.mode === 'catalog') {
        props.categories.push({
            id: createBudgetId(),
            name: '',
            inDefault: true,
            children: [],
        })
        return
    }
    props.categories.push({ id: createBudgetId(), name: '', children: [] })
    showEmpty.value = true
}

const addChild = (category: BudgetCategoryNode) => {
    if (props.hasAllocations(category.id)) {
        $q.notify({ type: 'warning', message: 'По статье уже есть распределения. Сначала обнулите их.' })
        return
    }
    category.savingsAccountId = undefined
    childrenOf(category).push({ id: createBudgetId(), name: '' })
    if (props.mode === 'period') showEmpty.value = true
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

const addCatalogChild = (category: BudgetCategoryNode, definition: BudgetCategoryDefinition['children'][number]) => {
    if (props.hasAllocations(category.id)) {
        $q.notify({ type: 'warning', message: 'По статье уже есть распределения. Сначала обнулите их.' })
        return
    }
    category.savingsAccountId = undefined
    childrenOf(category).push(instantiateSubcategory(definition))
    showEmpty.value = true
}

const removeCategory = (category: BudgetCategoryNode) => {
    if (props.mode === 'catalog') {
        const usage = props.usageOf?.(category.id) ?? 0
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
        return
    }

    const leafBlocked = !category.children.length && props.hasAllocations(category.id)
    const childBlocked = childrenOf(category).some(child => props.hasAllocations(child.id))
    if (leafBlocked || childBlocked) {
        $q.notify({ type: 'warning', message: 'По статье есть распределения. Сначала обнулите их.' })
        return
    }
    const index = props.categories.findIndex(item => item.id === category.id)
    if (index !== -1) props.categories.splice(index, 1)
}

const removeChild = (category: BudgetCategoryNode, child: BudgetSubcategoryNode) => {
    if (props.mode === 'catalog') {
        const usage = props.usageOf?.(child.id) ?? 0
        $q.dialog({
            title: 'Удалить подстатью из каталога?',
            message: usage
                ? `Определение используется в ${usage} ${usage === 1 ? 'периоде' : 'периодах'}. Копии в периодах останутся без связи с каталогом.`
                : 'Определение будет удалено из каталога.',
            cancel: { label: 'Отмена', flat: true },
            ok: { label: 'Удалить', color: 'negative', flat: true },
            persistent: true,
        }).onOk(() => {
            const index = childrenOf(category).findIndex(item => item.id === child.id)
            if (index !== -1) childrenOf(category).splice(index, 1)
        })
        return
    }

    if (props.hasAllocations(child.id)) {
        $q.notify({ type: 'warning', message: 'По подстатье есть распределения. Сначала обнулите их.' })
        return
    }
    const index = childrenOf(category).findIndex(item => item.id === child.id)
    if (index !== -1) childrenOf(category).splice(index, 1)
}

const toggleArchive = (node: BudgetCategoryNode | BudgetSubcategoryNode) => {
    const target = node as { archived?: boolean }
    target.archived = !isArchived(node)
    $q.notify({
        type: 'positive',
        message: target.archived ? 'Статья отправлена в архив' : 'Статья возвращена из архива',
    })
}

const toggleDefault = (category: BudgetCategoryNode) => {
    const target = category as BudgetCategoryDefinition
    target.inDefault = !isCategoryDefault(category)
}

const unlinkCategory = (category: BudgetCategoryNode) => {
    $q.dialog({
        title: 'Отвязать статью от каталога?',
        message: 'Статья останется в этом периоде самостоятельной. В сводке она может перестать объединяться с другими периодами.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Отвязать', color: 'primary', flat: true },
        persistent: true,
    }).onOk(() => {
        const periodCategory = asCategory(category)
        periodCategory.originId = undefined
        for (const child of periodCategory.children) child.originId = undefined
        $q.notify({ type: 'positive', message: 'Статья отвязана от каталога' })
    })
}

const unlinkChild = (category: BudgetCategoryNode, child: BudgetSubcategoryNode) => {
    $q.dialog({
        title: 'Отвязать подстатью от каталога?',
        message: 'Подстатья останется в этом периоде самостоятельной.',
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Отвязать', color: 'primary', flat: true },
        persistent: true,
    }).onOk(() => {
        asChild(child).originId = undefined
        $q.notify({ type: 'positive', message: 'Подстатья отвязана от каталога' })
    })
}

const setSavings = (
    node: BudgetCategoryNode | BudgetSubcategoryNode,
    accountId: string | undefined,
) => {
    node.savingsAccountId = accountId
}

const createAccount = (node: BudgetCategoryNode | BudgetSubcategoryNode) => {
    $q.dialog({
        title: 'Новый сберегательный счёт',
        prompt: {
            model: node.name || '',
            type: 'text',
            isValid: value => !!String(value).trim(),
        },
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Создать', color: 'primary', flat: true },
        persistent: true,
    }).onOk((name: string) => {
        node.savingsAccountId = props.ensureAccount(String(name).trim())
    })
}

const hasAllocationsInIncome = () =>
    Object.values(props.income?.allocations ?? {}).some(value => Number(value) !== 0)

const leafVisible = (leafId: string) => {
    if (!props.income || showEmpty.value) return true
    return amountOf(leafId) !== 0 || focusedLeafId.value === leafId
}

const categoryVisible = (category: BudgetCategoryNode) => {
    if (!props.income || showEmpty.value) return true
    if (category.children.length) return category.children.some(child => leafVisible(child.id))
    return leafVisible(category.id)
}

const visibleCategories = computed(() => {
    if (!props.income || showEmpty.value) return props.categories
    return props.categories.filter(categoryVisible)
})

const visibleChildren = (category: BudgetCategoryNode) => {
    if (!props.income || showEmpty.value) return category.children
    return category.children.filter(child => leafVisible(child.id))
}

const hiddenCount = computed(() => {
    if (!props.income || showEmpty.value) return 0
    let count = 0
    for (const category of props.categories) {
        if (category.children.length) {
            count += category.children.filter(child => !leafVisible(child.id)).length
        } else if (!leafVisible(category.id)) {
            count += 1
        }
    }
    return count
})

const toggleShowEmpty = () => {
    showEmpty.value = !showEmpty.value
}

const storageKey = computed(() => props.income
    ? `day-wallet:budget-show-empty:${props.income.id}`
    : '')

onMounted(() => {
    if (!props.income) return
    try {
        const stored = localStorage.getItem(storageKey.value)
        showEmpty.value = stored === null ? !hasAllocationsInIncome() : stored === '1'
    } catch {
        showEmpty.value = !hasAllocationsInIncome()
    }
})

watch(showEmpty, value => {
    if (!storageKey.value) return
    try { localStorage.setItem(storageKey.value, value ? '1' : '0') } catch { /* приватный режим */ }
})
</script>

<style lang="scss" scoped>
.rows {
    display: flex;
    flex-direction: column;
}

.cat-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 128px 28px;
    gap: 8px;
    align-items: center;
    min-height: 32px;
    padding: 0 6px;
    border-radius: 4px;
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
    opacity: 0.62;
}

.cat-head {
    min-height: 24px;
    color: #9ca3af;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
}

.cat-head:hover {
    background: transparent;
}

.cat-head__name {
    padding-left: 2px;
}

.cat-head__amount {
    padding-right: 6px;
    text-align: right;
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

.cat-link {
    flex: 0 0 auto;
    color: #0f766e;
}

.cat-link--missing {
    color: #b45309;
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

.cat-amount :deep(.q-field__control) {
    height: 30px;
    min-height: 30px;
}

.cat-amount {
    width: 100%;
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

.cat-total {
    padding-right: 6px;
    color: #374151;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.cat-menu {
    color: #9ca3af;
}

.rows-add {
    align-self: flex-start;
    margin-top: 2px;
}

.rows-toggle {
    align-self: flex-start;
    margin: 1px 0 0 6px;
    color: #6b7280;
}

@media (max-width: 599px) {
    .cat-row {
        grid-template-columns: minmax(0, 1fr) 104px 24px;
        gap: 6px;
    }
}
</style>
