<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { cn } from '@/lib/utils'

const open = defineModel<boolean>('open', { default: false })
const props = withDefaults(defineProps<{
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  contentClass?: string
}>(), { align: 'end', sideOffset: 8 })
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child><slot name="trigger" /></PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        :align="align"
        :side-offset="sideOffset"
        :class="cn('z-50 rounded-md border border-border bg-popover text-popover-foreground shadow-2xl outline-none data-[state=open]:animate-in', props.contentClass)"
      >
        <slot />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
