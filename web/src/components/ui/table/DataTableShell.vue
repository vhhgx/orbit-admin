<script setup lang="ts">
import { cn } from '@/lib/utils'
defineProps<{ class?: string }>()
</script>

<template>
  <div :class="cn('overflow-hidden rounded-md border border-border bg-card', $props.class)">
    <div class="overflow-x-auto scrollbar-thin"><table class="w-full min-w-max border-collapse text-left text-sm"><slot /></table></div>
    <slot name="status" />
  </div>
</template>
