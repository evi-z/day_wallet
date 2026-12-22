<template>
    <q-dialog v-model="open" :maximized="$q.screen.lt.sm" persistent>
        <q-card class="create-card">
            <q-bar class="create-bar">
                <q-icon name="sym_o_add_card" size="18px" />
                <span class="q-ml-xs">{{ editing ? 'Изменить период' : 'Новый финансовый период' }}</span>
                <q-space />
                <q-btn dense flat icon="close" @click="close" />
            </q-bar>

            <q-card-section class="q-gutter-y-md">
                <div class="create-row">
                    <q-input v-model="form.label" outlined dense label="Название периода"
                        placeholder="Например, Ноябрь 2026" :error="!!labelError" :error-message="labelError"
                        class="create-label" @update:model-value="labelError = ''" hide-bottom-space />
                </div>
                <div class="create-row items-center">
                    <DateInput label="Начало" :model-value="form.date" @update:model-value="changeStart" />
                    <DateInput v-if="!next" label="Окончание" v-model="form.plannedEndDate" />
                    <div v-else class="locked-end">
                        <div class="create-hint">Окончание</div>{{ formatPeriodDate(bounds.endDate) }}
                        <q-icon name="sym_o_lock" />
                    </div>
                    <span v-if="days" class="create-hint">Дней в периоде · {{ days }}</span>
                </div>
                <div class="create-hint">
                    <div v-if="dateError" class="text-negative">{{ dateError }}</div>
                    <template v-else>
                        <div v-if="previous && previousEnd !== oldEnd">
                            «{{ previous.label }}» закончится {{ formatPeriodDate(previousEnd) }} вместо {{ formatPeriodDate(oldEnd) }}.
                        </div>
                        <div v-if="next">Окончание зависит от начала периода «{{ next.label }}».</div>
                        <div v-else>Обе даты включены. Когда появится следующий период, граница уточнится по его началу.</div>
                    </template>
                </div>
                <div v-if="!editing" class="create-hint" :class="{ 'create-hint--warning': defaultCount === 0 }">
                    <div>Финансовый месяц начинается {{ cycle }}-го числа. Изменить можно в параметрах Бюджета.</div>
                    <template v-if="defaultCount > 0">
                        В новый период попадут статьи из набора постоянных статей: {{ defaultCount }}.
                        Их можно изменить позже.
                    </template>
                    <template v-else>
                        В наборе по умолчанию нет статей — период создастся без статей.
                        Их можно добавить позже.
                    </template>
                </div>

                <div v-if="!editing" class="create-row">
                    <q-input v-model="form.incomeName" outlined dense label="Первый приход" placeholder="Зарплата"
                        class="create-income-name" />
                    <MoneyInput v-model="form.incomeAmount" class="create-income-amount" />
                </div>
            </q-card-section>

            <q-separator />
            <q-card-actions align="right" class="q-pa-sm">
                <q-btn flat no-caps label="Отмена" @click="close" />
                <q-btn unelevated no-caps color="primary" :label="editing ? 'Сохранить' : 'Создать период'" :loading="submitting"
                    :disable="submitting || !!dateError" @click="submit" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import DateInput from 'src/components/DateInput/DateInput.vue'
import type { BudgetPeriodDBData } from 'src/models/database'
import { formatPeriodDate, periodBounds, periodDays, plannedEnd, suggestPeriodEnd, suggestPeriodLabel } from 'src/domain/budget/periods';

const props = withDefaults(defineProps<{
    modelValue: boolean,
    suggestedLabel: string,
    suggestedDate: string,
    defaultCount?: number,
    cycle: number,
    periods: BudgetPeriodDBData[],
    editing?: BudgetPeriodDBData,
    submitting?: boolean,
}>(), {
    defaultCount: 0,
    submitting: false,
})

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    create: [payload: { label: string, date: string, plannedEndDate: string, incomeName: string, incomeAmount: number }],
}>()

const labelError = ref('')


const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const form = reactive({
    label: '',
    date: '',
    plannedEndDate: '',
    incomeName: 'Зарплата',
    incomeAmount: 0,
})

const others = computed(() => props.periods.filter(p => p._id !== props.editing?._id))
const previous = computed(() => others.value.filter(p => p.date < form.date).at(-1))
const next = computed(() => others.value.find(p => p.date > form.date))
const bounds = computed(() => periodBounds(form, others.value))
const days = computed(() => periodDays(form.date, bounds.value.endDate))
const oldEnd = computed(() => previous.value && periodBounds(previous.value, props.periods).endDate)
const previousEnd = computed(() => previous.value && periodBounds(previous.value, [...others.value, form]).endDate)
const dateError = computed(() => {
    if (others.value.some(p => p.date === form.date)) return 'Период с такой датой уже есть'
    if (props.editing && others.value.some(p => (p.date < props.editing!.date) !== (p.date < form.date)))
        return 'Начало должно оставаться между соседними периодами'
    return days.value ? '' : 'Окончание не может быть раньше начала'
})

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen) return
    form.label = props.suggestedLabel
    form.date = props.suggestedDate
    form.plannedEndDate = props.editing ? plannedEnd(props.editing) : suggestPeriodEnd(form.date, props.cycle)
    form.incomeName = 'Зарплата'
    form.incomeAmount = 0
    labelError.value = ''
}, { immediate: true })

const changeStart = (date: string) => {
    const autoLabel = form.label === suggestPeriodLabel(form.date)
    const autoEnd = !props.editing && form.plannedEndDate === suggestPeriodEnd(form.date, props.cycle)
    form.date = date
    if (autoLabel) form.label = suggestPeriodLabel(date)
    if (autoEnd || (form.plannedEndDate < date && next.value))
        form.plannedEndDate = suggestPeriodEnd(date, props.cycle)
}

const close = () => { open.value = false }

const submit = () => {
    // MoneyInput обновляет v-model на blur: фиксируем сумму до чтения формы.
    ; (document.activeElement as HTMLElement | null)?.blur()

    const label = form.label.trim()
    const date = form.date.trim()
    labelError.value = label ? '' : 'Укажите название периода'
    if (labelError.value || dateError.value) return

    emit('create', {
        label,
        date,
        plannedEndDate: form.plannedEndDate,
        incomeName: form.incomeName.trim() || 'Приход',
        incomeAmount: Number(form.incomeAmount) || 0,
    })
}
</script>

<style lang="scss" scoped>
.create-card {
    width: 520px;
    max-width: 96vw;
}

.create-bar {
    background: #065f46;
    color: #fff;
    font-size: 13px;
}

.create-hint {
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.create-hint--warning {
    color: #b45309;
}

.create-row {
    display: flex;
    gap: 8px;
}

.create-label {
    flex: 1 1 auto;
}

.locked-end { font-size: 13px; padding: 0 10px; color: #51625d; }

.create-income-name {
    flex: 1 1 auto;
}

.create-income-amount {
    flex: 0 0 150px;
    width: 150px;
}

@media (max-width: 599px) {
    .create-row {
        flex-direction: column;
    }

    .create-income-amount {
        width: auto;
        flex: 1 1 auto;
    }
}

</style>
