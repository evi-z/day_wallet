<template>
    <div class="labels-settings">
        <div class="labels-settings__intro">
            Необязательные цветные пометки строк статей. Не влияют на суммы и расчёты;
            при создании нового периода не переносятся.
        </div>

        <div class="labels-settings__layout">
            <div class="labels-settings__editor">
                <div v-for="label in labels" :key="label.id" class="label-edit-row"
                    :class="{ 'label-edit-row--selected': previewLabel?.id === label.id }"
                    @click="selectedId = label.id" @focusin="selectedId = label.id">
                    <q-btn round dense flat class="label-color-button"
                        :style="{ backgroundColor: label.color }" aria-label="Цвет метки">
                        <q-menu>
                            <div class="label-color-grid">
                                <q-btn v-for="color in LABEL_COLORS" :key="color.value" round dense flat
                                    class="label-color-swatch" :style="{ backgroundColor: color.value }"
                                    :aria-label="color.label" @click="setColor(label, color.value)">
                                    <q-icon v-if="sameColor(label.color, color.value)" name="sym_o_check"
                                        size="15px" color="white" />
                                </q-btn>
                            </div>
                        </q-menu>
                        <q-tooltip :delay="400">Цвет метки</q-tooltip>
                    </q-btn>

                    <q-input :model-value="label.name" dense outlined maxlength="40" placeholder="Название метки"
                        class="label-name" :aria-label="'Название метки: ' + (label.name || 'без названия')"
                        @update:model-value="value => rename(label, String(value ?? ''))"
                        @blur="trimName(label)" />

                    <div class="label-style" role="group" aria-label="Оформление метки">
                        <button v-for="option in STYLE_OPTIONS" :key="option.value" type="button"
                            class="label-style__option" :class="{ active: label.style === option.value }"
                            :aria-pressed="label.style === option.value"
                            @click.stop="setStyle(label, option.value)">
                            {{ option.label }}
                        </button>
                    </div>

                    <q-btn flat round dense size="sm" icon="sym_o_delete" class="label-delete"
                        aria-label="Удалить метку" @click.stop="askRemove(label)">
                        <q-tooltip :delay="400">Удалить метку</q-tooltip>
                    </q-btn>
                </div>

                <div v-if="!labels.length" class="labels-settings__empty">
                    Меток пока нет. Добавьте шаблон — и его можно будет выбрать у статьи.
                </div>

                <div class="labels-settings__footer">
                    <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить метку"
                        @click="addLabel" />
                </div>
            </div>

            <aside class="labels-preview">
                <div class="labels-preview__title">Предпросмотр</div>
                <div class="labels-preview__table">
                    <div class="preview-row preview-row--head">
                        <span>Статья</span>
                        <span>Сумма</span>
                    </div>
                    <div class="preview-row" :style="previewRowStyle">
                        <div class="preview-name">
                            <q-icon name="sym_o_label" size="15px"
                                :style="{ color: previewLabel?.color ?? '#cbd5e1' }" />
                            <span>Интернет и связь</span>
                        </div>
                        <div class="preview-amount money-blur" :style="previewAmountStyle">2 000 ₽</div>
                    </div>
                    <div class="preview-row">
                        <div class="preview-name preview-name--plain">
                            <span>Продукты</span>
                        </div>
                        <div class="preview-amount preview-amount--plain money-blur">12 000 ₽</div>
                    </div>
                </div>
                <div class="labels-preview__caption">
                    <template v-if="previewLabel">
                        <span class="labels-preview__dot" :style="{ backgroundColor: previewLabel.color }" />
                        <span>{{ previewLabel.name || 'Без названия' }} · {{ styleLabel(previewLabel.style) }}</span>
                    </template>
                    <template v-else>Добавьте метку, чтобы увидеть её на строке</template>
                </div>
            </aside>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { createBudgetId } from 'src/domain/budget/defaults'
import type { RowLabel } from 'src/domain/budget/types'

const LABEL_COLORS = [
    { value: '#15803d', label: 'Зелёный' },
    { value: '#0f766e', label: 'Бирюзовый' },
    { value: '#2563eb', label: 'Синий' },
    { value: '#7c3aed', label: 'Фиолетовый' },
    { value: '#c02680', label: 'Розовый' },
    { value: '#c2410c', label: 'Оранжевый' },
    { value: '#ca8a04', label: 'Янтарный' },
    { value: '#475569', label: 'Серый' },
]

const STYLE_OPTIONS: Array<{ value: RowLabel['style'], label: string }> = [
    { value: 'amount', label: 'Сумма' },
    { value: 'dot', label: 'Значок' },
    { value: 'row', label: 'Строка' },
]

const props = defineProps<{
    labels: RowLabel[]
}>()

const emit = defineEmits<{
    'update:labels': [value: RowLabel[]]
}>()

const $q = useQuasar()
const selectedId = ref<string>()

const previewLabel = computed(() =>
    props.labels.find(label => label.id === selectedId.value) ?? props.labels[0])

const sameColor = (left: string, right: string) =>
    left.toLowerCase() === right.toLowerCase()

const addAlpha = (color: string) => `color-mix(in srgb, ${color} 19%, white)`

const previewRowStyle = computed(() => {
    const label = previewLabel.value
    if (!label || label.style !== 'row') return {}
    return { backgroundColor: addAlpha(label.color) }
})

const previewAmountStyle = computed(() => {
    const label = previewLabel.value
    if (!label || label.style !== 'amount') return {}
    return { backgroundColor: addAlpha(label.color) }
})

const styleLabel = (style: RowLabel['style']) =>
    STYLE_OPTIONS.find(option => option.value === style)?.label ?? ''

const updateLabel = (id: string, patch: Partial<RowLabel>) => {
    emit('update:labels', props.labels.map(label =>
        label.id === id ? { ...label, ...patch } : label))
}

const setColor = (label: RowLabel, color: string) => updateLabel(label.id, { color })
const setStyle = (label: RowLabel, style: RowLabel['style']) => updateLabel(label.id, { style })
const rename = (label: RowLabel, name: string) => updateLabel(label.id, { name })

const trimName = (label: RowLabel) => {
    const name = label.name.trim() || 'Без названия'
    if (name !== label.name) updateLabel(label.id, { name })
}

const addLabel = () => {
    const color = LABEL_COLORS[props.labels.length % LABEL_COLORS.length]!.value
    const label: RowLabel = {
        id: createBudgetId(),
        name: 'Новая метка',
        color,
        style: 'amount',
    }
    emit('update:labels', [...props.labels, label])
    selectedId.value = label.id
}

const askRemove = (label: RowLabel) => {
    $q.dialog({
        title: 'Удалить метку?',
        message: `«${label.name || 'Без названия'}» исчезнет из строк периодов, где она выбрана.`,
        cancel: { label: 'Отмена', flat: true },
        ok: { label: 'Удалить', color: 'negative', flat: true },
        persistent: true,
    }).onOk(() => {
        emit('update:labels', props.labels.filter(item => item.id !== label.id))
    })
}
</script>

<style lang="scss" scoped>
.labels-settings {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.labels-settings__intro {
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.labels-settings__layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    gap: 18px;
    align-items: start;
}

.labels-settings__editor {
    display: flex;
    min-width: 0;
    flex-direction: column;
}

.label-edit-row {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 196px 30px;
    gap: 8px;
    align-items: center;
    min-height: 46px;
    padding: 5px 8px;
    border-radius: 7px;
    transition: background-color 120ms ease, box-shadow 120ms ease;
}

.label-edit-row:hover {
    background: #f8fafc;
}

.label-edit-row--selected {
    background: #f8fafc;
    box-shadow: inset 0 0 0 1px #e2e8f0;
}

.label-color-button {
    width: 24px;
    height: 24px;
    min-width: 24px;
    min-height: 24px;
    padding: 0;
    box-shadow: 0 0 0 1px #cbd5e1;
}

.label-color-grid {
    display: grid;
    grid-template-columns: repeat(4, 28px);
    gap: 7px;
    padding: 9px;
}

.label-color-swatch {
    width: 26px;
    height: 26px;
    min-width: 26px;
    min-height: 26px;
    padding: 0;
}

.label-name {
    width: 100%;
    min-width: 0;
}

.label-name :deep(.q-field__control) {
    height: 32px;
    min-height: 32px;
    border-radius: 6px;
}

.label-name :deep(.q-field__marginal) {
    height: 32px;
}

.label-name :deep(input) {
    font-size: 13px;
}

.label-style {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 2px;
    padding: 2px;
    border-radius: 7px;
    background: #f1f5f9;
}

.label-style__option {
    padding: 4px 2px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: #64748b;
    font: inherit;
    font-size: 12px;
    line-height: 18px;
    white-space: nowrap;
    cursor: pointer;
}

.label-style__option:hover {
    color: #334155;
}

.label-style__option.active {
    background: #fff;
    color: #047857;
    font-weight: 600;
    box-shadow: 0 1px 2px rgb(15 23 42 / 10%);
}

.label-delete {
    color: #b91c1c;
}

.labels-settings__empty {
    padding: 12px;
    border: 1px dashed #e2e8f0;
    border-radius: 8px;
    color: #6b7280;
    font-size: 12px;
    line-height: 1.45;
}

.labels-settings__footer {
    padding-top: 6px;
}

.labels-preview {
    position: sticky;
    top: 8px;
    padding: 10px 12px 12px;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #fff;
}

.labels-preview__title {
    margin-bottom: 8px;
    color: #6b7280;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.labels-preview__table {
    overflow: hidden;
    border: 1px solid #dce4ec;
    border-radius: 8px;
}

.preview-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 88px;
    gap: 8px;
    align-items: center;
    min-height: 36px;
    padding: 0 8px;
    border-bottom: 1px solid #e2e8f0;
    background: #fff;
    font-size: 12.5px;
}

.preview-row:last-child {
    border-bottom: none;
}

.preview-row--head {
    min-height: 24px;
    color: #94a3b8;
    font-size: 10px;
    letter-spacing: 0.02em;
    text-transform: uppercase;
}

.preview-row--head span:last-child {
    text-align: right;
}

.preview-name {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    color: #1f2937;
}

.preview-name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.preview-name--plain {
    padding-left: 20px;
}

.preview-amount {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    height: 30px;
    padding: 0 6px;
    border-radius: 4px;
    background: #f5f8fb;
    color: #374151;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.preview-amount--plain {
    background: #f5f8fb;
}

.labels-preview__caption {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    overflow-wrap: anywhere;
    color: #64748b;
    font-size: 12px;
}

.labels-preview__dot {
    flex: 0 0 auto;
    width: 10px;
    height: 10px;
    border-radius: 50%;
}

@container (max-width: 770px) {
    .labels-settings__layout {
        grid-template-columns: minmax(0, 1fr);
    }

    .labels-preview {
        position: static;
    }
}

@container (max-width: 460px) {
    .label-edit-row {
        grid-template-columns: 28px minmax(0, 1fr) 30px;
        row-gap: 6px;
    }

    .label-color-button {
        grid-column: 1;
        grid-row: 1;
    }

    .label-name {
        grid-column: 2;
        grid-row: 1;
    }

    .label-delete {
        grid-column: 3;
        grid-row: 1;
    }

    .label-style {
        grid-column: 1 / -1;
        width: min(100%, 196px);
        grid-row: 2;
        justify-self: start;
    }
}
</style>
