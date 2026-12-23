<template>
    <span class="pulse-number">
        <i v-for="(char, index) in text" :key="(text.length - index) + ':' + char">{{ char }}</i>
    </span>
</template>

<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<style scoped>
.pulse-number { white-space: pre; font-variant-numeric: tabular-nums; }
i { display: inline-block; font-style: normal; }
/* Replace each changed digit immediately so the old and new values never coexist. */
@media (prefers-reduced-motion: no-preference) {
    i { animation: roll 190ms ease-out; }
}
@keyframes roll {
    from { transform: translateY(0.28em); opacity: 0.45; }
    to { transform: translateY(0); opacity: 1; }
}
</style>
