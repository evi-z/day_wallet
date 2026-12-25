<template>
    <q-dialog :model-value="true" :persistent="saving" @hide="emit('close')">
        <q-card class="journal-settings">
            <header>
                <h2>Настройки Трат</h2>
                <q-btn v-close-popup flat round dense icon="sym_o_close" aria-label="Закрыть" />
            </header>
            <nav aria-label="Раздел настроек">
                <button v-for="(label, key) in tabs" :key="key" :aria-pressed="tab === key" @click="tab = key">
                    <q-icon v-if="key === 'filter' && invalid" name="sym_o_error" class="text-negative" size="15px" />
                    {{ label }}
                </button>
            </nav>
            <div class="body">
                <template v-if="tab === 'view'">
                    <section>
                        <h3>Порядок дней</h3>
                        <div class="choices">
                            <q-radio v-model="view.desc" :val="false" dense label="Сначала старые" />
                            <q-radio v-model="view.desc" :val="true" dense label="Сначала новые" />
                        </div>
                    </section>
                    <section>
                        <h3>Банки</h3>
                        <div class="choices">
                            <q-radio v-model="view.bankDisplay" val="icon" dense label="Только значки" />
                            <q-radio v-model="view.bankDisplay" val="both" dense label="Значки и названия" />
                            <q-radio v-model="view.bankDisplay" val="name" dense label="Только названия" />
                        </div>
                    </section>
                    <section>
                        <h3>Колонки таблицы</h3>
                        <div class="choices">
                            <q-checkbox v-for="(label,key) in optionalColumns" :key="key" dense v-model="view.visible[key]" :label="label" />
                        </div>
                    </section>
                    <small>Вид таблицы сохраняется на этом устройстве.</small>
                </template>
                <template v-else-if="tab === 'filter'">
                    <section>
                        <h3><SpendingColumnLabel label="Скрывать по типу движения"
                            hint="Операция скрывается, если подходит хотя бы под одно правило. Фильтры действуют только в таблице «Все» и сохраняются в аккаунте." /></h3>
                        <div class="chips">
                            <button v-for="kind in kinds" :key="kind" :aria-pressed="filter.kinds.includes(kind)" @click="toggle(kind)">
                                <q-icon :name="'sym_o_' + (kind === 'external_transfer' ? 'compare_arrows' : movement({ kind, amount: -1 }).icon)" size="16px" />
                                {{ kind === 'card_top_up' ? 'Автопополнение' : labels[kind] }}
                            </button>
                        </div>
                    </section>
                    <section>
                        <div class="limit">
                            <q-checkbox dense v-model="byAmount" label="Скрывать до" />
                            <q-input v-model="amount" :disable="!byAmount" dense outlined inputmode="decimal" suffix="₽"
                                aria-label="Сумма включительно" class="amount" :error="invalid" hide-bottom-space />
                            <span class="inclusive">включительно</span>
                            <select v-model="direction" :disabled="!byAmount" aria-label="Направление операции">
                                <option value="both">Все операции</option>
                                <option value="out">Списания</option>
                                <option value="in">Поступления</option>
                            </select>
                        </div>
                        <small v-if="invalid" class="text-negative">Введите сумму больше нуля, с точностью до копейки.</small>
                    </section>
                    <section>
                        <h3>Скрывать по решению</h3>
                        <div class="choices">
                            <q-checkbox dense v-model="filter.decisions" val="transfer" label="Перевод себе" />
                            <q-checkbox dense v-model="filter.decisions" val="ignore" label="Не учитывать" />
                        </div>
                    </section>
                    <section>
                        <q-checkbox dense v-model="filter.keepReview" label="Всегда показывать неразобранные операции" />
                    </section>
                    <div class="preview">
                        <button :disabled="!hidden.length" :aria-expanded="expanded" @click="expanded = !expanded">
                            Будет скрыто {{ hidden.length }} из {{ rows.length }}
                            <q-icon v-if="hidden.length" :name="expanded ? 'sym_o_expand_less' : 'sym_o_expand_more'" size="18px" />
                        </button>
                        <small v-if="hidden.length">{{ counts }}</small>
                        <small>Итоги и список «К разбору» не изменятся.</small>
                        <div v-if="expanded && hidden.length" class="examples">
                            <div v-for="tx in hidden" :key="tx.id">
                                <span>{{ formatShortDate(tx.date) }}</span>
                                <span class="ellipsis" :title="tx.title">{{ tx.title }}</span>
                                <span class="money-blur">{{ formatSignedMoney(tx.amount) }}</span>
                            </div>
                        </div>
                    </div>
                </template>
                <template v-else>
                    <section>
                        <h3><SpendingColumnLabel label="Счёт для новых расходов"
                            hint="Подставляется при выборе расхода или компенсации. В каждой операции его можно изменить." /></h3>
                        <select v-model="primary" aria-label="Счёт для новых расходов">
                            <option value="">Без счёта</option>
                            <option v-for="item in accounts" :key="item.id" :value="item.id">{{ item.name }}</option>
                        </select>
                    </section>
                    <section>
                        <h3>Справочники</h3>
                        <div class="choices">
                            <q-btn flat no-caps dense icon="sym_o_label" label="Статьи расходов" @click="emit('articles')" />
                            <q-btn flat no-caps dense icon="sym_o_open_in_new" label="Счета" :href="accountsUrl" target="_blank" rel="noopener" />
                        </div>
                    </section>
                </template>
            </div>
            <footer>
                <q-btn flat no-caps dense label="Сбросить раздел" @click="reset" />
                <q-space />
                <q-btn v-close-popup flat no-caps label="Отмена" />
                <q-btn unelevated no-caps color="primary" label="Применить" :disable="invalid" :loading="saving"
                    @click="emit('apply', { view, filter: changedFilter, primary })" />
            </footer>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { defaultJournalFilter } from 'src/domain/spending/defaults'
import { hiddenInJournal, parseSpendingAmount } from 'src/domain/spending/calc'
import { SPENDING_MOVEMENT_KINDS as kinds, SPENDING_MOVEMENT_KIND_LABELS as labels } from 'src/domain/spending/labels'
import { movement } from 'src/domain/spending/presentation'
import { optionalColumns } from 'src/domain/spending/table'
import type { ExpenseAccount, JournalFilter, SpendingMovementKind, SpendingTransactionData } from 'src/domain/spending/types'
import { defaultView, type JournalSettings, type JournalView } from 'src/domain/spending/view'
import { formatShortDate, formatSignedMoney } from './format'
import SpendingColumnLabel from './SpendingColumnLabel.vue'

const props = defineProps<{
    accountsUrl: string
    saving: boolean
    view: JournalView
    filter?: JournalFilter
    primary?: string
    accounts: ExpenseAccount[]
    rows: SpendingTransactionData[]
}>()
const emit = defineEmits<{ close: [], apply: [settings: JournalSettings], accounts: [], articles: [] }>()
const tabs = { view: 'Отображение', filter: 'Фильтрация', accounting: 'Учёт' }
const tab = ref<keyof typeof tabs>('view')
const view = ref({ ...props.view, visible: { ...props.view.visible } })
const primary = ref(props.primary ?? '')
const filter = ref<JournalFilter>(props.filter ? {
    ...props.filter, kinds: [...props.filter.kinds], decisions: [...props.filter.decisions],
} : defaultJournalFilter())
const byAmount = ref(!!props.filter?.amount)
const amount = ref(String(props.filter?.amount?.limit ?? 15))
const direction = ref<NonNullable<JournalFilter['amount']>['direction']>(props.filter?.amount?.direction ?? 'both')
const limit = computed(() => parseSpendingAmount(amount.value))
const invalid = computed(() => byAmount.value && !(Number(limit.value) > 0))
const rules = computed<JournalFilter>(() => ({
    kinds: filter.value.kinds, decisions: filter.value.decisions, keepReview: filter.value.keepReview,
    ...(byAmount.value && !invalid.value ? { amount: { limit: limit.value!, direction: direction.value } } : {}),
}))
const initialFilter = JSON.stringify(rules.value)
const changedFilter = computed(() => JSON.stringify(rules.value) === initialFilter ? undefined : rules.value)
const expanded = ref(false)
const hidden = computed(() => props.rows.filter(tx => hiddenInJournal(tx, rules.value)))
const counts = computed(() => kinds.flatMap(kind => {
    const count = hidden.value.filter(tx => tx.kind === kind).length
    return count ? [labels[kind] + ' · ' + count] : []
}).join('   /   '))
function toggle(kind: SpendingMovementKind) {
    const list = filter.value.kinds
    if (list.includes(kind)) list.splice(list.indexOf(kind), 1)
    else list.push(kind)
}
function reset() {
    if (tab.value === 'view') view.value = defaultView()
    else if (tab.value === 'accounting') primary.value = ''
    else {
        filter.value = defaultJournalFilter()
        byAmount.value = false
        amount.value = '15'
        direction.value = 'both'
        expanded.value = false
    }
}
</script>

<style scoped lang="scss">
.journal-settings {
    width: 570px; max-width: 96vw; max-height: 92vh; display: flex; flex-direction: column;
    border-radius: 14px; color: #233f39; font-size: 13px;
}
header, nav, footer, .choices, .chips, .limit, .chips button, .preview button {
    display: flex; align-items: center;
}
header, nav, footer { flex: none; }
header { justify-content: space-between; padding: 14px 16px 8px 22px; }
h2, h3 { margin: 0; line-height: 1.4; font-weight: 600; letter-spacing: normal; }
h2 { font-size: 19px; }
h3 { margin-bottom: 10px; font-size: 13px; }
button { cursor: pointer; background: transparent; border: 0; font: inherit; color: inherit; }
nav { padding: 0 22px; gap: 24px; border-bottom: 1px solid #e0e9e6; }
nav button { padding: 9px 0; font-weight: 500; color: #647875; border-bottom: 2px solid transparent; }
nav button[aria-pressed=true] { color: #04624f; border-color: currentColor; }
.body { padding: 2px 22px 18px; overflow: auto; }
section { padding: 16px 0; }
section + section { border-top: 1px solid #edf1ef; }
.choices, .limit, .chips { flex-wrap: wrap; gap: 12px 20px; }
.chips { gap: 6px; }
.chips button {
    gap: 5px; padding: 5px 9px; font-size: 12px; border: 1px solid #d8e2df; border-radius: 7px;
    color: #445c57; min-height: 30px;
}
.chips button:hover, .chips button[aria-pressed=true] { background: #e6f5f0; color: #02614b; border-color: #67ae9c; }
.limit { gap: 8px; }
.amount { width: 94px; }
select { border: 1px solid #cbd8d5; color: inherit; background: white; border-radius: 5px; height: 40px; padding: 0 10px; width: 100%; }
.limit select { width: auto; margin-left: auto; }
select:disabled { opacity: .55; }
small { display: block; color: #647975; font-size: 12px; line-height: 1.55; }
.preview { background: #eff7f4; border-radius: 9px; padding: 11px 14px; }
.preview button { padding: 0; justify-content: space-between; width: 100%; font-weight: 600; color: #085e4b; margin-bottom: 3px; }
.preview button:disabled { cursor: default; }
.examples { max-height: 155px; overflow: auto; margin-top: 8px; }
.examples > div { display: grid; grid-template-columns: auto 1fr auto; gap: 12px; border-top: 1px solid #dce9e4; padding: 5px 0; }
footer { padding: 12px 18px; gap: 6px; border-top: 1px solid #e0e9e6; }
footer :deep(.q-btn) { font-size: 13px; }
footer :deep(.q-btn:first-child) { color: #637974; }
@media (max-width: 540px) {
    nav { gap: 16px; padding: 0 14px; }
    .body { padding-inline: 14px; }
    .limit select { width: 100%; }
    .limit { gap: 6px; }
    .amount { width: 80px; }
    .inclusive { font-size: 11px; }
    .chips button { padding-inline: 6px; gap: 4px; }
    .chips { gap: 5px; }
    section { padding: 12px 0; }
    footer { gap: 2px; padding: 10px; }
    footer :deep(.q-btn) { padding-inline: 6px; font-size: 12px; }
}
@media (max-width: 375px) {
    .inclusive { font-size: 0; }
    .inclusive::before { content: 'вкл.'; font-size: 11px; }
    footer :deep(.q-btn) { padding-inline: 3px; }
}
</style>
