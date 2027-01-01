<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import { apiData } from '@/lib/http'

interface Hit { path: string; label: string; hint: string }
interface Suggestions { tasks: Hit[]; recent: Hit[]; records: Hit[] }
const props = defineProps<{ query: string; matched: boolean }>()
const emit = defineEmits<{ navigate: [path: string] }>()
const data = ref<Suggestions>()
const error = ref(false)
const groups = computed(() => [
  { label: '待办', rows: data.value?.tasks }, { label: '业务记录', rows: data.value?.records },
  { label: '最近操作', rows: data.value?.recent },
].filter(item => item.rows?.length))
watch(() => props.query.trim(), (q, _, cleanup) => {
  data.value = undefined
  error.value = false
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const result = await apiData<Suggestions>({ url: '/atelier/search', params: { q }, signal: controller.signal })
      if (!controller.signal.aborted) data.value = result
    } catch { if (!controller.signal.aborted) error.value = true }
  }, q ? 180 : 0)
  cleanup(() => { controller.abort(); clearTimeout(timer) })
}, { immediate: true })
</script>

<template>
  <div v-for="group in groups" :key="group.label" class="py-1">
    <p class="px-3 py-1 text-xs font-medium text-muted-foreground">{{ group.label }}</p>
    <button v-for="item in group.rows" :key="item.path" class="flex w-full items-center gap-3 rounded px-3 py-2.5 text-left text-sm hover:bg-muted" @click="emit('navigate', item.path)">
      <ArrowUpRight class="size-4 shrink-0 text-accent" /><span class="flex-1 truncate">{{ item.label }}</span><span class="max-w-44 truncate text-xs text-muted-foreground">{{ item.hint }}</span>
    </button>
  </div>
  <p v-if="error" class="p-3 text-sm text-destructive">业务搜索暂时不可用</p>
  <p v-else-if="query && !matched && !groups.length" class="p-4 text-center text-sm text-muted-foreground">{{ data ? '没有匹配的功能或业务记录' : '正在查找…' }}</p>
</template>
