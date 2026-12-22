<template>
    <div class="breakdown">
        <header>
            <div>
                <strong>{{ name }} · {{ period.name }}</strong>
                <div class="text-caption">
                    {{ period.from_date }} — {{ period.to_date }}
                    <template v-if="day"> · зачёт {{ displayDate(day) }}</template>
                    <template v-else-if="pulseIso(period.to_date) > today"> · по {{ displayDate(today) }} включительно</template>
                </div>
            </div>
            <q-space />
            <span>Расходы за вычетом компенсаций</span>
            <strong class="money-blur">{{ formatMoney(detail.total) }}</strong>
        </header>
        <div v-if="detail.pending.length" class="q-px-md q-py-sm text-orange-10">
            Есть операции к разбору по банковской дате
            <q-btn v-for="date in detail.pending" :key="date" dense flat no-caps :label="displayDate(date)"
                :to="{ name: PAGES.Expenses, query: { ...$route.query, transaction: undefined, review: '1', day: date } }" />
        </div>
        <div class="entries">
            <div class="line heading"><span>Дата зачёта</span><span>Операция</span><span>По банку</span><span>Зачтено</span></div>
            <button v-for="(row,i) in detail.rows" :key="i" class="line" @click="emit('edit', row.id)">
                <span>{{ displayDate(row.date) }}</span><span>{{ row.title }}</span>
                <span>{{ displayDate(row.bankDate) }}</span>
                <strong class="money-blur" :class="{ 'text-primary': row.amount < 0 }">{{ formatMoney(row.amount) }}</strong>
            </button>
            <p v-if="!detail.rows.length" class="q-pa-md">Нет зачтённых частей по этому счёту за выбранные даты.</p>
        </div>
    </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { PAGES } from 'src/router/models'
import { displayDate } from 'src/components/DateInput/date'
import { formatMoney } from 'src/domain/budget/format'
import { pulseDays, pulseIso, spendingBreakdown, type PulsePeriod } from 'src/domain/pulseFacts'
import type { SpendingTransactionData } from 'src/domain/spending/types'

const props = defineProps<{ period: PulsePeriod, transactions: SpendingTransactionData[], name: string, today: string, day: string }>()
const emit = defineEmits<{ edit: [id: string] }>()
const detail = computed(() => spendingBreakdown(pulseDays(props.period.accountId, [], props.transactions),
    props.period, props.today, props.day))
</script>
<style scoped>
.breakdown { display: flex; flex-direction: column; min-height: 0; background: white; border: 1px solid #dce5e2; border-radius: 10px; }
header { display: flex; align-items: center; gap: 14px; padding: 12px 16px; }
.entries { overflow: auto; font-variant-numeric: tabular-nums; }
.line { display: grid; grid-template-columns: 130px 1fr 130px 130px; width: 100%; text-align: left;
    padding: 9px 16px; background: white; border: none; border-bottom: 1px solid #edf1f0; color: #233f39; }
.line > :last-child { text-align: right; }
.line > :nth-child(2) { overflow-wrap: anywhere; }
.heading { background: #f4f8f7; position: sticky; top: 0; font-size: 12px; color: #627871; }
button:hover { background: #eff8f6; cursor: pointer; }
</style>
