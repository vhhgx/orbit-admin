<script setup lang="ts">
import { computed } from 'vue'
import { cn } from '@/lib/utils'

type Variant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'accent'
type Size = 'sm' | 'default' | 'lg' | 'icon'

const props = withDefaults(defineProps<{
  variant?: Variant
  size?: Size
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  class?: string
}>(), { variant: 'default', size: 'default', type: 'button' })

const classes = computed(() => cn(
  'focus-ring inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4',
  {
    'bg-primary text-primary-foreground hover:bg-[#982820] dark:hover:bg-[#a53730]': props.variant === 'default',
    'bg-secondary text-secondary-foreground hover:bg-[#dcd9d1] dark:hover:bg-[#363a37]': props.variant === 'secondary',
    'border border-border bg-card hover:border-foreground/30 hover:bg-muted': props.variant === 'outline',
    'hover:bg-muted': props.variant === 'ghost',
    'bg-destructive text-white hover:bg-[#8f1c14] dark:hover:bg-[#b8493f]': props.variant === 'destructive',
    'bg-accent text-accent-foreground hover:bg-[#095f59] dark:hover:bg-[#1f7d74]': props.variant === 'accent',
    'h-8 px-3 text-xs': props.size === 'sm',
    'h-9 px-4 text-sm': props.size === 'default',
    'h-10 px-5 text-sm': props.size === 'lg',
    'size-9 p-0': props.size === 'icon',
  },
  props.class,
))
</script>

<template>
  <button :type="type" :disabled="disabled" :class="classes">
    <slot />
  </button>
</template>
