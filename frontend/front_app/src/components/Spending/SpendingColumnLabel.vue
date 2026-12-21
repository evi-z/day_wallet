<template>
    <span class="column-label">{{ label }}
        <button type="button" class="help" :aria-label="'Подсказка · ' + label" :aria-description="hint"
            @click.stop="open = true" @keydown.esc="open = false">
            <q-icon name="sym_o_help" size="13px" />
            <q-tooltip v-model="open" no-parent-event max-width="260px">{{ hint }}</q-tooltip>
        </button>
    </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
    label: string
    hint: string
}>()

const open = ref(false)
</script>

<style scoped>
.column-label {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
}

.help {
    display: inline-flex;
    padding: 0;
    border: 0;
    background: none;
    color: #8291a5;
    cursor: help;
}

.help:hover,
.help:focus-visible {
    color: var(--q-primary);
}

@media (pointer: coarse) {
    .help {
        padding: 4px;
        margin: -4px;
    }
}
</style>
