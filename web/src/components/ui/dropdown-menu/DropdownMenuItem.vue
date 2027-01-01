<script setup lang="ts">
import { DropdownMenuItem } from 'reka-ui'
defineProps<{ destructive?: boolean }>()
</script>

<template>
  <DropdownMenuItem class="flex cursor-default select-none items-center gap-2 rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted" :class="destructive && 'text-destructive'">
    <slot />
  </DropdownMenuItem>
</template>
