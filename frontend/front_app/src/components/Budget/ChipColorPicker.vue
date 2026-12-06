<template>
    <q-btn round dense flat class="chip-color" :style="swatchStyle" aria-label="Цвет чипа">
        <q-icon name="sym_o_palette" size="15px" />
        <q-menu>
            <div class="chip-color__grid">
                <q-btn v-for="token in CHIP_COLORS" :key="token.value" round dense flat
                    class="chip-color__option" :style="tokenStyle(token)"
                    :aria-label="token.label" @click="select(token.value)">
                    <q-icon v-if="token.value === modelValue" name="sym_o_check" size="15px" />
                </q-btn>
            </div>
        </q-menu>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetChipColor } from 'src/domain/budget/types'
import { CHIP_COLORS, chipColorToken } from './chipColors'

const props = defineProps<{
    modelValue: BudgetChipColor
}>()

const emit = defineEmits<{
    'update:modelValue': [value: BudgetChipColor]
}>()

const swatchStyle = computed(() => {
    const token = chipColorToken(props.modelValue)
    return { backgroundColor: token.background, color: token.color }
})

const tokenStyle = (token: typeof CHIP_COLORS[number]) => ({
    backgroundColor: token.background,
    color: token.color,
})

const select = (value: BudgetChipColor) => {
    emit('update:modelValue', value)
}
</script>

<style lang="scss" scoped>
.chip-color {
    flex: 0 0 auto;
    border: 1px solid #e5e7eb;
}

.chip-color__grid {
    display: grid;
    grid-template-columns: repeat(4, 32px);
    gap: 6px;
    padding: 8px;
}

.chip-color__option {
    border: 1px solid #e5e7eb;
}
</style>
