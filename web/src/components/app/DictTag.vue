<script setup lang="ts">
import { computed } from 'vue'
import { Badge } from '@/components/ui'
import type { DictDataItem } from '@/types/api'

type BadgeVariant = 'neutral' | 'success' | 'warning' | 'destructive' | 'outline'

const props = defineProps<{ options?: DictDataItem[]; value: unknown }>()

// 若依 listClass → 现有 Badge variant 的最接近映射，未匹配回退 neutral
const listClassVariants: Record<string, BadgeVariant> = {
  default: 'neutral',
  primary: 'neutral',
  success: 'success',
  info: 'outline',
  warning: 'warning',
  danger: 'destructive',
}

const matched = computed(() => {
  if (props.value === null || props.value === undefined || props.value === '') return undefined
  return props.options?.find((item) => item.value === String(props.value))
})
const variant = computed<BadgeVariant>(() => (matched.value ? listClassVariants[matched.value.listClass || ''] ?? 'neutral' : 'neutral'))
const fallback = computed(() => (props.value === null || props.value === undefined ? '' : String(props.value)))
</script>

<template>
  <Badge v-if="matched" :variant="variant" :class="matched.cssClass || undefined">{{ matched.label }}</Badge>
  <span v-else>{{ fallback }}</span>
</template>
