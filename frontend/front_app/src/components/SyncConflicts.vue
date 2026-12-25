<template>
    <q-dialog v-model="open" :persistent="saving">
        <q-card class="q-pa-md" style="width: 680px; max-width: 94vw">
            <div class="row items-center">
                <strong class="text-h6">Конфликт синхронизации</strong>
                <q-space /><q-btn flat dense round icon="close" aria-label="Закрыть" :disable="saving" v-close-popup />
            </div>
            <p>Несколько устройств изменили одну запись. Проверьте различия перед выбором.</p>
            <section v-for="[id, versions] in groups" :key="id" class="q-mt-md">
                <strong>{{ versions[0]?.title || versions[0]?.name || versions[0]?.label || id }}</strong>
                <div v-for="(version, index) in versions" :key="version._rev" class="version">
                    <div class="row items-center">
                        Версия {{ index + 1 }}
                        <q-space />
                        <q-btn v-if="canChooseVersion(version.type)" flat dense no-caps
                            color="primary" :disable="saving" :label="'Оставить версию ' + (index+1)"
                            @click="choose(version, versions, index)" />
                    </div>
                    <div v-if="version.type === 'pulse_fact'" class="money-blur">
                        {{ version.date }} · {{ version.amount == null ? 'Не заполнено' : formatMoney(version.amount) }}
                    </div>
                    <div v-if="version.type === 'document_main_values'" class="money-blur">
                        Ручной бюджет {{ formatMoney(version.total_budget ?? 0) }} · выходные {{ formatMoney(version.weekend_plan ?? 0) }}
                    </div>
                    <template v-if="version.type === 'pulse_adjustment'">
                        <div>Поправка Пульса · {{ adjustmentKind(version.kind) }} · <span class="money-blur">{{ formatMoney(version.amount ?? 0) }}</span></div>
                        <div v-if="version.sourcePeriodId" class="text-caption">Источник переноса: {{ version.sourcePeriodId }}</div>
                    </template>
                    <template v-if="version.type === 'pulse_scenario'">
                        <div>Сценарий «{{ version.name || 'Без названия' }}» · <span class="money-blur">{{ version.limit == null ? 'по доступной сумме' : formatMoney(version.limit) }}</span></div>
                        <div class="text-caption">Частей: {{ version.parts?.length ?? 0 }} · резервов: {{ version.reserves?.length ?? 0 }}</div>
                    </template>
                    <div v-if="version.type === 'pulse_scenario_state'">
                        Основной вариант: {{ version.activeId || 'по доступной сумме' }} · период {{ version.periodId }}
                    </div>
                    <template v-if="version.type === 'spending_transaction'">
                        <div>{{ version.date }} · {{ version.title }} · <span class="money-blur">{{ formatMoney(version.amount ?? 0) }}</span></div>
                        <div v-for="(part,i) in parts(version)" :key="i" class="text-caption">
                            {{ part.accrualDate }} · {{ names.get(part.accountId ?? '') ?? part.accountId ?? 'Без счёта' }}
                            · {{ SPENDING_EFFECT_LABELS[part.effect] }}
                            · <strong class="money-blur">{{ formatMoney(part.amount) }}</strong>
                        </div>
                    </template>
                    <details>
                        <summary>Все поля записи</summary>
                        <pre class="money-blur">{{ JSON.stringify(version, null, 2) }}</pre>
                    </details>
                </div>
                <p v-if="!canChooseVersion(versions[0]!.type)">
                    Для этого типа записи доступно только сравнение версий.
                </p>
            </section>
        </q-card>
    </q-dialog>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { canChooseVersion, conflicts, keepVersion } from 'src/services/database/conflicts'
import { formatMoney } from 'src/domain/budget/format'
import type { SyncRevision } from 'src/domain/pulseFacts'
import { normalizeSpendingTransaction, spendingTransactionParts } from 'src/domain/spending/normalize'
import { SPENDING_EFFECT_LABELS } from 'src/domain/spending/labels'
import type { SpendingTransactionData } from 'src/domain/spending/types'
import app from 'src/services/app'

const open = defineModel<boolean>()
const saving = ref(false)
const $q = useQuasar()
const names = ref(new Map<string, string>())
const transaction = (v: SyncRevision) => v as unknown as SpendingTransactionData
const parts = (v: SyncRevision) => spendingTransactionParts(normalizeSpendingTransaction(transaction(v)))
const adjustmentKind = (kind?: string) => kind === 'carryover' ? 'перенос остатка' : kind === 'reconcile' ? 'сверка остатка' : 'ручная'
const groups = computed(() => {
    const map = new Map<string, SyncRevision[]>()
    for (const v of conflicts.value) map.set(v._id, [...(map.get(v._id) ?? []), v])
    return map
})
watch(groups, value => { if (!value.size) open.value = false })
watch(open, async value => {
    if (value) names.value = new Map((await app.userDb!.loadExpenseAccounts()).accounts.map(a => [a.id, a.name]))
})
function choose(version: SyncRevision, shown: SyncRevision[], index: number) {
    const db = app.userDb!.db
    $q.dialog({
        title: 'Оставить версию ' + (index + 1) + '?',
        message: 'Остальные показанные версии этой записи будут удалены на всех устройствах после синхронизации.',
        cancel: 'Отмена', ok: 'Подтвердить выбор',
    }).onOk(async () => {
        saving.value = true
        try {
            await keepVersion(db, version, shown)
        } catch {
            $q.notify({ type: 'negative', message: 'Не удалось завершить выбор. Обновите страницу и проверьте версии.' })
        } finally { saving.value = false }
    })
}
</script>
<style scoped>
.version { background: #f4f8f7; margin-top: 8px; padding: 10px 14px; border-radius: 8px; }
summary { cursor: pointer; color: #076452; font-size: 12px; margin-top: 6px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
