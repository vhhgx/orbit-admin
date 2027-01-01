<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ value?: number; label: string; detail?: string; tone?: 'primary' | 'accent' | 'warning' }>()
const width = computed(() => `${Math.max(0, Math.min(100, Number(props.value || 0)))}%`)
</script>

<template>
  <div>
    <div class="mb-2 flex items-end justify-between"><div><p class="text-xs font-semibold">{{ label }}</p><p v-if="detail" class="mt-0.5 text-[11px] text-muted-foreground">{{ detail }}</p></div><strong class="font-display text-xl">{{ Number(value || 0).toFixed(1) }}%</strong></div>
    <div class="h-1.5 overflow-hidden rounded-full bg-secondary"><div class="h-full rounded-full transition-[width] duration-500" :class="tone === 'accent' ? 'bg-accent' : tone === 'warning' ? 'bg-[#a8750e] dark:bg-[#d9a63f]' : 'bg-primary'" :style="{ width }" /></div>
  </div>
</template>
