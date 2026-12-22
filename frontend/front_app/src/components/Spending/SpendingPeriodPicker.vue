<template>
    <DateInput v-if="!periods.length" compact label="Период" :model-value="from" :end="to" @range="manual" />
    <div v-else class="picker">
        <q-btn flat dense size="sm" icon="sym_o_chevron_left" aria-label="Предыдущий период"
            :disable="index <= 0" @click="choose(index - 1)" />
        <button class="caption" aria-haspopup="true" @click="open = true">
            <span class="ellipsis">{{ selected?.label ?? 'Свои даты' }}</span>
            <small>{{ caption }}</small>
            <q-icon name="sym_o_expand_more" size="16px" />
            <q-menu v-model="open" no-parent-event :offset="[0, 6]" @before-show="custom = false">
                <q-list dense style="min-width: 285px">
                    <q-item clickable @click="custom = !custom">
                        <q-item-section>{{ custom ? 'Периоды Распределений' : 'Выбрать свои даты' }}</q-item-section>
                        <q-item-section side><q-icon name="sym_o_date_range" size="18px" /></q-item-section>
                    </q-item>
                    <q-separator />
                    <DatePanel v-if="custom" :value="from" :end="to" label="Период" @select="manual" />
                    <div v-else style="max-height: 45vh; overflow: auto">
                        <q-item v-for="period in [...periods].reverse()" :key="period._id" clickable
                            :active="period._id === selectedId" @click="choose(periods.indexOf(period))">
                            <q-item-section>
                                <q-item-label>{{ period.label }}</q-item-label>
                                <q-item-label caption>{{ displayDate(period.date) }} — {{ displayDate(period.endDate) }}</q-item-label>
                            </q-item-section>
                            <q-item-section v-if="period._id === currentId" side>сейчас</q-item-section>
                        </q-item>
                    </div>
                </q-list>
            </q-menu>
        </button>
        <q-btn flat dense size="sm" icon="sym_o_chevron_right" aria-label="Следующий период"
            :disable="index < 0 || index >= periods.length - 1" @click="choose(index + 1)" />
    </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import DateInput from 'src/components/DateInput/DateInput.vue'
import DatePanel from 'src/components/DateInput/DatePanel.vue'
import { displayDate } from 'src/components/DateInput/date'
import { findCurrentPeriodId } from 'src/domain/budget/periods'

const props = defineProps<{
    periods: Array<{ _id: string, label: string, date: string, endDate: string, plannedEndDate: string }>
    selectedId: string
    from: string
    to: string
}>()
const emit = defineEmits<{ select: [id: string], range: [from: string, to: string] }>()
const open = ref(false)
const custom = ref(false)
const index = computed(() => props.periods.findIndex(p => p._id === props.selectedId))
const selected = computed(() => props.periods[index.value])
const currentId = computed(() => findCurrentPeriodId(props.periods))
const caption = computed(() => props.from || props.to
    ? [displayDate(props.from), displayDate(props.to)].join(' — ') : 'Весь период')
const choose = (i: number) => {
    const item = props.periods[i]
    if (item) emit('select', item._id)
    open.value = false
}
const manual = (start: string, end = start) => {
    emit('range', start, end)
    open.value = false
}
</script>
<style scoped>
.picker { display: flex; align-items: center; border: 1px solid #cfd9d6; border-radius: 6px; color: #34564e; }
.caption { display: grid; grid-template-columns: 1fr auto; align-items: center; text-align: left; width: 178px;
    cursor: pointer; background: white; border: 0; padding: 1px 5px; color: inherit; font: inherit; line-height: 14px; }
.caption small { grid-column: 1; color: #60746f; font-size: 11px; }
.caption .q-icon { grid-column: 2; grid-row: 1 / 3; }
</style>
