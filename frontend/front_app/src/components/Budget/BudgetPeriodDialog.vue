<template>
    <q-dialog v-model="open" :maximized="$q.screen.lt.sm" persistent>
        <q-card class="create-card">
            <q-bar class="create-bar">
                <q-icon name="sym_o_add_card" size="18px" />
                <span class="q-ml-xs">Новый финансовый период</span>
                <q-space />
                <q-btn dense flat icon="close" @click="close" />
            </q-bar>

            <q-card-section class="q-gutter-y-md">
                <div class="create-row">
                    <q-input v-model="form.label" outlined dense label="Название периода"
                        placeholder="Например, Ноябрь 2026" :error="!!labelError" :error-message="labelError"
                        class="create-label" @update:model-value="labelError = ''" hide-bottom-space />
                    <q-input v-model="form.date" type="date" outlined dense label="Дата периода" :error="!!dateError"
                        :error-message="dateError" class="create-date" @update:model-value="dateError = ''"
                        hide-bottom-space />
                </div>

                <div class="create-hint" :class="{ 'create-hint--warning': defaultCount === 0 }">
                    Дата задаёт порядок периодов; точный день можно выбрать примерно. Период —
                    это бакет для приходов и распределений.
                    <template v-if="defaultCount > 0">
                        В новый период попадут статьи из набора постоянных статей: {{ defaultCount }}.
                        Их можно изменить позже.
                    </template>
                    <template v-else>
                        В наборе по умолчанию нет статей — период создастся без статей.
                        Их можно добавить позже.
                    </template>
                </div>

                <div class="create-row">
                    <q-input v-model="form.incomeName" outlined dense label="Первый приход" placeholder="Зарплата"
                        class="create-income-name" />
                    <MoneyInput v-model="form.incomeAmount" class="create-income-amount" />
                </div>
            </q-card-section>

            <q-separator />
            <q-card-actions align="right" class="q-pa-sm">
                <q-btn flat no-caps label="Отмена" @click="close" />
                <q-btn unelevated no-caps color="primary" label="Создать период" :loading="submitting"
                    :disable="submitting" @click="submit" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import { isIsoDate, suggestPeriodLabel } from 'src/domain/budget/periods';

const props = withDefaults(defineProps<{
    modelValue: boolean,
    suggestedLabel: string,
    suggestedDate: string,
    defaultCount: number,
    submitting?: boolean,
}>(), {
    submitting: false,
})

const emit = defineEmits<{
    'update:modelValue': [value: boolean],
    create: [payload: { label: string, date: string, incomeName: string, incomeAmount: number }],
}>()

const labelError = ref('')
const dateError = ref('')
const initialSuggestedLabel = ref('')

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
})

const form = reactive({
    label: '',
    date: '',
    incomeName: 'Зарплата',
    incomeAmount: 0,
})

watch(() => props.modelValue, (isOpen) => {
    if (!isOpen) return
    form.label = props.suggestedLabel
    initialSuggestedLabel.value = props.suggestedLabel
    form.date = props.suggestedDate
    form.incomeName = 'Зарплата'
    form.incomeAmount = 0
    labelError.value = ''
    dateError.value = ''
}, { immediate: true })

watch(() => form.date, date => {
    if (!isIsoDate(date)) return
    if (form.label !== initialSuggestedLabel.value) return
    form.label = suggestPeriodLabel(date)
    initialSuggestedLabel.value = form.label
})

const close = () => { open.value = false }

const submit = () => {
    // MoneyInput обновляет v-model на blur: фиксируем сумму до чтения формы.
    ; (document.activeElement as HTMLElement | null)?.blur()

    const label = form.label.trim()
    const date = form.date.trim()
    labelError.value = label ? '' : 'Укажите название периода'
    dateError.value = isIsoDate(date) ? '' : 'Укажите дату периода'
    if (labelError.value || dateError.value) return

    emit('create', {
        label,
        date,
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

.create-date {
    flex: 0 0 160px;
    width: 160px;
}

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

@media (max-width: 599px) {
    .create-row {
        flex-wrap: wrap;
    }

    .create-date {
        flex: 1 1 100%;
        width: 100%;
    }
}
</style>
