<script setup lang="ts">
import { cn } from '@/lib/utils'

const model = defineModel<string | number | undefined>()
const props = withDefaults(defineProps<{
  type?: string
  placeholder?: string
  disabled?: boolean
  autocomplete?: string
  class?: string
}>(), { type: 'text' })
</script>

<template>
  <input
    v-model="model"
    :type="props.type"
    :placeholder="props.placeholder"
    :disabled="props.disabled"
    :autocomplete="props.autocomplete"
    :class="cn('focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50', props.class)"
  />
</template>
