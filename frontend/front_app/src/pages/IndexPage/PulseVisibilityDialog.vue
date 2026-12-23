<template>
    <q-dialog v-model="open" :persistent="saving" :maximized="$q.screen.lt.sm">
        <q-card class="visibility column no-wrap">
            <q-card-section class="q-pb-sm">
                <div class="row items-center justify-between">
                    <div class="text-h6">Видимость периодов</div>
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" :disable="saving" v-close-popup />
                </div>
                <div class="text-caption text-grey-8">{{ account }} · Видно {{ visibleCount }} из {{ periods.length }}</div>
                <div class="tools q-mt-md">
                    <q-input v-model="query" dense outlined clearable placeholder="Название, дата или год" aria-label="Поиск периодов">
                        <template #prepend><q-icon name="sym_o_search" size="20px" /></template>
                    </q-input>
                    <q-btn-toggle v-model="filter" no-caps unelevated color="grey-2" text-color="grey-9" toggle-color="primary"
                        :options="filters" />
                </div>
                <div class="row items-center q-mt-sm text-caption selection">
                    <span class="text-grey-8">Найдено {{ rows.length }}</span>
                    <q-space />
                    <q-btn flat dense no-caps color="primary" :disable="saving || !rows.some(isHidden)" @click="setAll(false)"
                        :label="filtered ? 'Показать найденные' : 'Показать все'" />
                    <q-btn flat dense no-caps color="primary" :disable="saving || !rows.some(p => !isHidden(p))" @click="setAll(true)"
                        :label="filtered ? 'Скрыть найденные' : 'Скрыть все'" />
                </div>
            </q-card-section>
            <div class="scroll list">
                <div class="period-row headings" aria-hidden="true">
                    <span>Период</span><span>Даты</span><span>Бюджет</span><span>Расходы</span>
                </div>
                <label v-for="p in rows" :key="p._id" class="period-row period">
                    <span class="period-name">
                        <q-checkbox dense :model-value="!isHidden(p)" :disable="saving" :aria-label="p.name"
                            @update:model-value="setHidden(p, !$event)" />
                        <span>{{ p.name }}<small>{{ p.from_date }} — {{ p.to_date }}</small></span>
                    </span>
                    <span v-for="source in sources(p)" :key="source.label" class="source" :class="{ linked: source.linked }">
                        <span class="mobile-label">{{ source.label }} · </span>{{ source.text }}
                    </span>
                </label>
                <div v-if="!rows.length" class="text-center text-grey-8 q-pa-lg">Нет подходящих периодов</div>
            </div>
            <q-card-actions class="q-pa-md">
                <span class="text-caption text-grey-8">Скрытие не меняет расчёты и даты.</span>
                <q-space />
                <q-btn flat no-caps label="Отмена" :disable="saving" v-close-popup />
                <q-btn unelevated no-caps color="primary" label="Применить" :loading="saving" @click="apply" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import type { PeriodDocumentDBData as Period } from 'src/models/database'

const props = defineProps<{
    account: string, periods: Period[], hidden: Set<string>, save: (changes: Map<string, boolean>) => Promise<void>
}>()
const $q = useQuasar()
const open = ref(false)
const saving = ref(false)
const query = ref<string | null>('')
const filter = ref('all')
const filters = [{ label: 'Все', value: 'all' }, { label: 'Видимые', value: 'shown' }, { label: 'Скрытые', value: 'hidden' }]
// Неизменённые строки продолжают получать настройки с других устройств.
const changes = ref(new Map<string, boolean>())
const isHidden = (p: Period) => changes.value.get(p._id) ?? props.hidden.has(p._id)
const visibleCount = computed(() => props.periods.filter(p => !isHidden(p)).length)
const search = computed(() => query.value?.trim().toLowerCase() ?? '')
const filtered = computed(() => !!search.value || filter.value !== 'all')
const rows = computed(() => props.periods.filter(p =>
    (filter.value === 'all' || isHidden(p) === (filter.value === 'hidden')) &&
    [p.name, p.from_date, p.to_date].some(value => value.toLowerCase().includes(search.value))
).reverse())
const sources = (p: Period) => {
    const expenses = { label: 'Расходы', linked: p.source === 'spending', text: p.source === 'spending' ? 'Из Трат' : 'Вручную' }
    if ($q.screen.lt.sm && !!p.datesId === !!p.allocation) {
        return [{ label: 'Даты и бюджет', linked: !!p.datesId, text: p.datesId ? 'Распределения' : 'Вручную' }, expenses]
    }
    return [
        { label: 'Даты', linked: !!p.datesId, text: p.datesId ? 'Распределения' : 'Вручную' },
        { label: 'Бюджет', linked: !!p.allocation, text: p.allocation ? 'Распределения' : 'Вручную' },
        expenses,
    ]
}
function setHidden(p: Period, value: boolean) {
    if (props.hidden.has(p._id) === value) changes.value.delete(p._id)
    else changes.value.set(p._id, value)
}
function setAll(value: boolean) {
    for (const p of rows.value) setHidden(p, value)
}
function show() {
    changes.value.clear()
    query.value = ''
    filter.value = 'all'
    open.value = true
}
async function apply() {
    saving.value = true
    try {
        await props.save(new Map(changes.value))
        open.value = false
    } catch {
        $q.notify({ type: 'negative', message: 'Не все изменения сохранены. Повторите попытку.' })
    } finally { saving.value = false }
}
defineExpose({ show })
</script>

<style scoped>
.visibility { width: 720px; max-width: 94vw; max-height: 85vh; color: #233f39; }
.selection { gap: 6px; }
.tools { display: grid; grid-template-columns: 1fr auto; gap: 12px; }
.list { min-height: 0; border-block: 1px solid #dce6e3; }
.period-row { display: grid; grid-template-columns: minmax(190px, 1fr) 112px 112px 78px; gap: 8px; padding: 10px 16px; align-items: center; }
.headings { position: sticky; top: 0; z-index: 1; background: #f4f8f7; font-size: 12px; color: #506860; }
.headings span:first-child { padding-left: 30px; }
.period { cursor: pointer; border-top: 1px solid #edf1ef; }
.period:hover { background: #f8faf9; }
.period-name { display: flex; align-items: center; gap: 10px; overflow-wrap: anywhere; }
small { display: block; color: #637871; font-size: 12px; }
.source { justify-self: start; background: #f0f2f4; color: #53606d; border-radius: 6px; font-size: 12px; padding: 3px 7px; }
.linked { background: #e2f4ec; color: #09614d; }
.mobile-label { display: none; }
@media (max-width: 599px) {
    .visibility { max-width: 100vw; max-height: 100dvh; }
    .tools { grid-template-columns: 1fr; gap: 8px; }
    .tools :deep(.q-btn) { flex: 1; }
    .selection :deep(.q-btn) { font-size: 12px; }
    .q-card__actions { justify-content: flex-end; }
    .q-card__actions > span { text-align: left; }
    .period { display: flex; flex-wrap: wrap; gap: 5px; }
    .period-name { width: 100%; }
    .headings { display: none; }
    .mobile-label { display: inline; }
    .source { font-size: 11px; }
    .q-card__actions > span { width: 100%; margin-bottom: 6px; }
}
</style>
