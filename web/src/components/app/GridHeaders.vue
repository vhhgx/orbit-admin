<script setup lang="ts">
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-vue-next'
import type { Grid } from '@/lib/grid'
defineProps<{ grid: Grid }>()
</script>

<template>
  <th v-for="column in grid.shown" :key="column.key" :style="grid.style(column.key)" class="whitespace-nowrap px-3 py-3" :aria-sort="column.sortKey && column.sortKey === grid.layout.sort ? (grid.layout.direction === 'asc' ? 'ascending' : 'descending') : undefined">
    <button v-if="column.sortKey" type="button" class="inline-flex items-center gap-1 hover:text-primary" @click="grid.sort(column.sortKey)">
      {{ column.label }}<ArrowUpDown v-if="grid.layout.sort !== column.sortKey" class="size-3 opacity-60" /><ArrowUp v-else-if="grid.layout.direction === 'asc'" class="size-3 text-primary" /><ArrowDown v-else class="size-3 text-primary" />
    </button>
    <template v-else>{{ column.label }}</template>
  </th>
</template>
