<script setup lang="ts">
import { useBrandStore } from '@/stores/brand'
const brand = useBrandStore()
withDefaults(defineProps<{ compact?: boolean; inverse?: boolean }>(), { compact: false, inverse: false })
</script>

<template>
  <div class="flex items-center gap-3" :class="inverse ? 'text-white' : 'text-foreground'">
    <span class="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border" :class="inverse ? 'border-white/20 bg-white/10' : 'border-foreground/15 bg-foreground'">
      <img v-if="brand.value.logo" :src="brand.value.logo" alt="" class="size-full object-cover" />
      <span v-else class="font-display text-lg font-bold leading-none text-white">{{ brand.value.name === '揽星控制台' ? '衡' : brand.value.name.slice(0, 1) }}</span>
      <span class="absolute bottom-0 left-0 h-0.5 w-full bg-primary" />
    </span>
    <span v-if="!compact" class="min-w-0">
      <strong class="block truncate font-display text-[17px] font-semibold leading-5">{{ brand.value.name }}</strong>
      <small class="block truncate text-[9px] font-semibold uppercase tracking-[.18em] text-muted-foreground">{{ brand.value.subtitle }}</small>
    </span>
  </div>
</template>
