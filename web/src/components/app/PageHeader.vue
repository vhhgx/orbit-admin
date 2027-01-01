<script setup lang="ts">
defineProps<{ title: string; description?: string; eyebrow?: string }>()
</script>

<template>
  <header class="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <p v-if="eyebrow" class="mb-1 text-[10px] font-bold uppercase text-primary">{{ eyebrow }}</p>
      <h1 class="font-display text-2xl font-semibold leading-tight sm:text-[28px]">{{ title }}</h1>
      <p v-if="description" class="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2"><slot name="actions" /></div>
  </header>
</template>
