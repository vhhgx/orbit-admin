<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { Button } from '@/components/ui'

const props = defineProps<{ page: number; pageSize: number; total: number }>()
const emit = defineEmits<{ change: [page: number] }>()
const pageCount = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
</script>

<template>
  <div class="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
    <p class="text-xs text-muted-foreground">共 {{ total }} 条，第 {{ page }} / {{ pageCount }} 页</p>
    <div class="flex items-center gap-1">
      <Button variant="outline" size="icon" class="size-8" :disabled="page <= 1" aria-label="上一页" @click="emit('change', page - 1)"><ChevronLeft /></Button>
      <Button variant="outline" size="icon" class="size-8" :disabled="page >= pageCount" aria-label="下一页" @click="emit('change', page + 1)"><ChevronRight /></Button>
    </div>
  </div>
</template>
