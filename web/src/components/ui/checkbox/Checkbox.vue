<script setup lang="ts">
import { Check, Minus } from 'lucide-vue-next'
const model = defineModel<boolean>({ default: false })
defineProps<{ disabled?: boolean; label?: string; indeterminate?: boolean }>()
</script>

<template>
  <label class="inline-flex cursor-pointer items-center gap-2 text-sm" :class="disabled && 'cursor-not-allowed opacity-50'">
    <span class="relative grid size-4 place-items-center rounded-[3px] border border-input bg-card" :class="(model || indeterminate) && 'border-primary bg-primary text-white'">
      <input v-model="model" type="checkbox" :disabled="disabled" :indeterminate="indeterminate" :aria-checked="indeterminate ? 'mixed' : model" class="absolute inset-0 cursor-pointer opacity-0" />
      <Minus v-if="indeterminate" class="size-3" :stroke-width="3" />
      <Check v-else-if="model" class="size-3" :stroke-width="3" />
    </span>
    <span v-if="label">{{ label }}</span>
  </label>
</template>
