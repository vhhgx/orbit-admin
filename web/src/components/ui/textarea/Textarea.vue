<script setup lang="ts">
import { cn } from '@/lib/utils'

const model = defineModel<string | undefined>()
const props = defineProps<{ placeholder?: string; rows?: number; disabled?: boolean; class?: string }>()
</script>

<template>
  <textarea
    v-model="model"
    :rows="props.rows || 4"
    :placeholder="props.placeholder"
    :disabled="props.disabled"
    :class="cn('focus-ring min-h-20 w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-sm placeholder:text-muted-foreground disabled:opacity-50', props.class)"
  />
</template>
