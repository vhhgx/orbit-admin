<script setup lang="ts">
import { cn } from '@/lib/utils'
defineProps<{ class?: string }>()
</script>

<template><section :class="cn('rounded-md border border-border bg-card', $props.class)"><slot /></section></template>
