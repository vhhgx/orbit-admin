<script setup lang="ts">
import { computed } from 'vue'
import { cn } from '@/lib/utils'

const props = withDefaults(defineProps<{
  variant?: 'neutral' | 'success' | 'warning' | 'destructive' | 'outline'
  class?: string
}>(), { variant: 'neutral' })

const classes = computed(() => cn(
  'inline-flex h-6 items-center rounded-full px-2 text-[11px] font-semibold',
  {
    'bg-secondary text-secondary-foreground': props.variant === 'neutral',
    'bg-[#dceee8] text-[#0b655c] dark:bg-[#123b35] dark:text-[#6fd3c3]': props.variant === 'success',
    'bg-[#f5e8c9] text-[#855f0a] dark:bg-[#3a2e12] dark:text-[#e0b34f]': props.variant === 'warning',
    'bg-[#f5deda] text-[#9d251c] dark:bg-[#421a16] dark:text-[#ef8d84]': props.variant === 'destructive',
    'border border-border bg-transparent text-muted-foreground': props.variant === 'outline',
  }, props.class,
))
</script>

<template><span :class="classes"><slot /></span></template>
