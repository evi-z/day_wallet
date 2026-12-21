<template>
    <span>{{ prefix }}<span class="suffix">{{ lastWord }}
        <button type="button" class="help" :aria-label="'Подсказка · ' + label"
            :aria-description="hint" @focus="open = true" @blur="open = false"
            @pointerenter="event => { if (event.pointerType === 'mouse') open = true }"
            @pointerleave="event => { if (event.pointerType === 'mouse') open = false }"
            @click="open = true" @keydown.esc="open = false">
            <q-icon name="sym_o_help" size="14px" />
            <q-tooltip v-model="open" no-parent-event max-width="260px">{{ hint }}</q-tooltip>
        </button></span></span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{ label: string, hint: string }>()
// При переносе заголовка значок остаётся рядом с последним словом.
const split = computed(() => props.label.lastIndexOf(' ') + 1)
const prefix = computed(() => props.label.slice(0, split.value))
const lastWord = computed(() => props.label.slice(split.value))
const open = ref(false)
</script>

<style scoped>
.suffix { white-space: nowrap; }
.help {
    display: inline-flex;
    vertical-align: middle;
    margin-left: 0;
    padding: 0;
    background: none;
    border: none;
    color: #8291a5;
    cursor: help;
}
.help:hover, .help:focus-visible { color: var(--q-primary); }
@media (pointer: coarse) {
    .help { padding: 5px; margin: -5px -5px -5px 0; }
}
</style>
