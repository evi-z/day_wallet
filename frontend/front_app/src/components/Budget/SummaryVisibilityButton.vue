<template>
    <q-btn flat round dense size="sm" :color="hidden ? 'grey-6' : 'primary'"
        :icon="hidden ? 'sym_o_visibility_off' : 'sym_o_visibility'"
        :aria-label="action + ' · ' + label">
        <q-tooltip>{{ action }}</q-tooltip>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ hidden: boolean, label: string }>()
const action = computed(() => props.hidden ? 'Показать колонку' : 'Скрыть колонку')
</script>
