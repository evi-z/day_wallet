<template>
    <q-page class="budget-page">
        <InnerLoading :showing="loading" />

        <q-tabs v-model="tab" dense no-caps align="left" class="budget-tabs"
            active-color="primary" indicator-color="primary" :mobile-arrows="false">
            <q-tab name="allocations" label="Распределения" />
            <q-tab name="summary" label="Сводка" />
            <q-tab name="structure" label="Структура" />
        </q-tabs>

        <q-tab-panels v-model="tab" class="budget-panels">
            <q-tab-panel name="allocations" class="budget-panel">
                <div class="tab-toolbar">
                    <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Период"
                        @click="createOpen = true" />
                </div>

                <div v-if="!loading && !periods.length" class="budget-empty">
                    <q-icon name="sym_o_trending_up" size="40px" />
                    <div class="budget-empty__title">Пока нет ни одного периода</div>
                    <div class="budget-empty__text">
                        Создайте период, укажите приход и распределите его по статьям.
                        Сберегательные счета настраиваются на вкладке «Структура».
                    </div>
                    <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Создать период"
                        @click="createOpen = true" />
                </div>

                <div v-if="periods.length" class="budget-list">
                    <BudgetPeriodCard v-for="(doc, index) in periods" :key="doc._id" :doc-id="doc._id"
                        :periods="periods" :accounts="accounts" :ensure-account="ensureAccount"
                        :catalog="catalog" :save-to-catalog="saveCategoryToCatalog"
                        :is-latest="index === periods.length - 1" @delete="handleDelete"
                        @changed="scheduleReload" @save-to-catalog="handleSaveToCatalog" />
                </div>
            </q-tab-panel>

            <q-tab-panel name="summary" class="budget-panel">
                <BudgetSummary :periods="periods" :accounts="accounts" />
            </q-tab-panel>

            <q-tab-panel name="structure" class="budget-panel">
                <BudgetStructurePanel :periods="periods" :accounts="accounts"
                    :ensure-account="ensureAccount" :remove-account="removeAccount"
                    :catalog="catalog" :catalog-ready="catalogReady" />
            </q-tab-panel>
        </q-tab-panels>

        <BudgetPeriodDialog v-model="createOpen" :suggested-label="suggestedLabel" @create="handleCreate" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import InnerLoading from 'src/components/InnerLoading/index.vue';
import BudgetPeriodCard from 'src/components/Budget/BudgetPeriodCard.vue';
import BudgetPeriodDialog from 'src/components/Budget/BudgetPeriodDialog.vue';
import BudgetSummary from 'src/components/Budget/BudgetSummary.vue';
import BudgetStructurePanel from 'src/components/Budget/BudgetStructurePanel.vue';
import app from 'src/services/app';
import { useBudgetSettingsRef, useBudgetTemplateRef } from 'src/services/database/wrappers/budget';
import { createBudgetId, createPeriodData, nextPeriodSeq, suggestNextLabel } from 'src/domain/budget/defaults';
import { promotePeriodCategory, promotePeriodSubcategory } from 'src/domain/budget/catalog';
import type { BudgetCategory, BudgetSubcategory } from 'src/domain/budget/types';
import type { BudgetPeriodDBData } from 'src/models/database';

const $q = useQuasar()

const loading = ref(true)
const periods = ref<BudgetPeriodDBData[]>([])
const createOpen = ref(false)
const tab = ref<'allocations' | 'summary' | 'structure'>('allocations')
const settingsRef = useBudgetSettingsRef()
const templateRef = useBudgetTemplateRef()
const catalogReady = ref(false)

const accounts = computed(() => settingsRef.value.savingsAccounts ?? [])
const catalog = computed(() => templateRef.value.categories ?? [])
const suggestedLabel = computed(() => suggestNextLabel(periods.value))

let reloadTimer: ReturnType<typeof setTimeout> | undefined

const loadPeriods = async () => {
    periods.value = await app.userDb!.fetchBudgetPeriods()
}

const scheduleReload = () => {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
        reloadTimer = undefined
        void loadPeriods()
    }, 600)
}

onMounted(async () => {
    try {
        await settingsRef.initFromDB()
        if (!settingsRef.value.savingsAccounts) settingsRef.value.savingsAccounts = []
    } catch (error) {
        console.error('Не удалось загрузить настройки бюджетирования:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить настройки бюджета' })
    }

    try {
        await templateRef.initFromDB()
        if (!templateRef.value.categories) templateRef.value.categories = []
        catalogReady.value = true
    } catch (error) {
        console.error('Не удалось загрузить каталог статей:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить каталог статей' })
    }

    try {
        await loadPeriods()
    } catch (error) {
        console.error('Не удалось загрузить периоды бюджета:', error)
        $q.notify({ type: 'negative', message: 'Не удалось загрузить периоды бюджета' })
    }
    loading.value = false
})

onBeforeUnmount(() => {
    if (reloadTimer) clearTimeout(reloadTimer)
})

const ensureAccount = (name: string): string => {
    const accountsList = settingsRef.value.savingsAccounts || (settingsRef.value.savingsAccounts = [])
    const existing = accountsList.find(account => account.name.toLowerCase() === name.toLowerCase())
    if (existing) return existing.id

    const account = {
        id: createBudgetId(),
        name,
        initialBalance: 0,
        createdAt: new Date().toISOString(),
    }
    accountsList.push(account)
    return account.id
}

const removeAccount = (accountId: string) => {
    const accountsList = settingsRef.value.savingsAccounts || []
    settingsRef.value.savingsAccounts = accountsList.filter(account => account.id !== accountId)
}

const handleCreate = async (payload: { label: string, incomeName: string, incomeAmount: number }) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    try {
        const data = createPeriodData({
            label: payload.label,
            seq: nextPeriodSeq(periods.value),
            categories: catalog.value,
            incomeName: payload.incomeName,
            incomeAmount: payload.incomeAmount,
        })
        await app.userDb!.createBudgetPeriod(data)
        await loadPeriods()
        tab.value = 'allocations'
    } catch (error) {
        console.error('Не удалось создать период бюджета:', error)
        $q.notify({ type: 'negative', message: 'Не удалось создать период' })
    }
}

const handleDelete = async (docId: string) => {
    await app.userDb!.removeBudgetPeriod(docId)
    await loadPeriods()
}

const handleSaveToCatalog = (categories: BudgetCategory[]) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    try {
        let changed = false
        for (const category of categories) {
            if (!category.name.trim()) continue
            const result = promotePeriodCategory(category, catalog.value)
            changed = changed || result.created
        }
        $q.notify({
            type: 'positive',
            message: changed
                ? 'Каталог обновлён. Включать статьи в новые периоды можно в «Структуре».'
                : 'Все статьи уже есть в каталоге',
        })
    } catch (error) {
        console.error('Не удалось сохранить статьи в каталог:', error)
        $q.notify({ type: 'negative', message: 'Не удалось сохранить статьи в каталог' })
    }
}

const saveCategoryToCatalog = (node: BudgetCategory | BudgetSubcategory, parent?: BudgetCategory) => {
    if (!catalogReady.value) {
        $q.notify({ type: 'warning', message: 'Каталог статей ещё не загружен' })
        return
    }
    if (!node.name.trim()) {
        $q.notify({ type: 'warning', message: 'Сначала назовите статью' })
        return
    }
    try {
        const result = parent
            ? promotePeriodSubcategory(node as BudgetSubcategory, parent, catalog.value)
            : promotePeriodCategory(node as BudgetCategory, catalog.value)
        $q.notify({
            type: 'positive',
            message: result.created
                ? 'Добавлено в каталог. Включать статью в новые периоды можно в «Структуре».'
                : 'Уже есть в каталоге',
        })
    } catch (error) {
        console.error('Не удалось сохранить статью в каталог:', error)
        $q.notify({ type: 'negative', message: 'Не удалось сохранить статью в каталог' })
    }
}
</script>

<style lang="scss" scoped>
.budget-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-height: 100%;
    padding: 6px 20px 24px;
}

.budget-tabs {
    margin: 0 -4px 6px;
    border-bottom: 1px solid #e5e7eb;
}

.budget-tabs :deep(.q-tab) {
    min-height: 34px;
    padding: 0 12px;
    color: #4b5563;
}

.budget-tabs :deep(.q-tab--active) {
    color: $primary;
    font-weight: 500;
}

.budget-tabs :deep(.q-tab__indicator) {
    height: 2px;
}

.budget-panels {
    flex: 1 1 auto;
    background: transparent;
}

.budget-panel {
    padding: 0;
}

.tab-toolbar {
    display: flex;
    justify-content: flex-end;
    margin: 4px 0 10px;
}

.budget-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.budget-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    margin-top: 12px;
    padding: 36px 20px;
    border: 1px dashed #d1d5db;
    border-radius: 12px;
    color: #64748b;
    text-align: center;
}

.budget-empty__title {
    color: #111827;
    font-size: 16px;
    font-weight: 600;
}

.budget-empty__text {
    max-width: 460px;
    font-size: 13px;
    line-height: 1.45;
}

@media (max-width: 599px) {
    .budget-page {
        padding: 4px 8px 16px;
    }
}
</style>
