<template>
    <div class="reorder-controls">
        <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_up" :disable="!canUp"
            aria-label="Переместить выше" @click.stop="emit('up')" />
        <q-btn flat round dense size="sm" icon="sym_o_keyboard_arrow_down" :disable="!canDown"
            aria-label="Переместить ниже" @click.stop="emit('down')" />
    </div>
</template>

<script setup lang="ts">
defineProps<{
    canUp: boolean,
    canDown: boolean,
}>()

const emit = defineEmits<{
    up: [],
    down: [],
}>()
</script>

<style lang="scss" scoped>
.reorder-controls {
    display: flex;
    flex-direction: column;
    align-items: center;
    line-height: 0;
}

.reorder-controls :deep(.q-btn) {
    width: 24px;
    height: 18px;
    min-height: 18px;
    padding: 0;
    color: #6b7280;
}

.reorder-controls :deep(.q-icon) {
    font-size: 16px;
}

.reorder-controls :deep(.q-btn.disabled) {
    opacity: 0.3;
}
</style>
