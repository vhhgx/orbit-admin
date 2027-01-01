<script setup lang="ts">
defineOptions({ name: 'CacheView' })
import { computed, onMounted, ref } from 'vue'
import { Boxes, Database, RefreshCw, Users } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import { Button } from '@/components/ui'
import { apiData } from '@/lib/http'

interface CacheInfo { info: Record<string, string>; dbSize: number; commandStats: Array<{ name: string; value: string }> }
const data = ref<CacheInfo | null>(null)
const loading = ref(false)
const commandStats = computed(() => {
  const list = (data.value?.commandStats ?? []).map((item) => ({ name: item.name, calls: Number(item.value) || 0 }))
  const max = Math.max(1, ...list.map((item) => item.calls))
  return list.sort((a, b) => b.calls - a.calls).map((item) => ({ ...item, percent: Math.max(2, Math.round((item.calls / max) * 100)) }))
})
async function load() { loading.value = true; try { data.value = await apiData<CacheInfo>({ url: '/monitor/cache', method: 'GET' }) } finally { loading.value = false } }
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6"><PageHeader eyebrow="MONITOR / CACHE" title="缓存监控" description="查看缓存引擎、键数量与命令统计。"><template #actions><Button variant="outline" @click="load"><RefreshCw :class="loading && 'animate-spin'" />刷新</Button></template></PageHeader>
    <section v-if="data" class="grid border-y border-l border-border bg-card sm:grid-cols-3"><article v-for="item in [{ label: '缓存引擎', value: data.info.redis_version, icon: Database }, { label: '缓存键数量', value: data.dbSize, icon: Boxes }, { label: '连接客户端', value: data.info.connected_clients, icon: Users }]" :key="item.label" class="border-r border-border p-5"><component :is="item.icon" class="size-4 text-muted-foreground" /><p class="mt-5 font-display text-3xl font-semibold">{{ item.value }}</p><p class="mt-1 text-xs text-muted-foreground">{{ item.label }}</p></article></section>
    <section v-if="data" class="border-y border-border bg-card"><h2 class="border-b border-border px-4 py-3 font-display text-base font-semibold">运行参数</h2><dl class="grid gap-px bg-border sm:grid-cols-2"><div v-for="(value, key) in data.info" :key="key" class="flex items-center justify-between bg-card px-4 py-3 text-sm"><dt class="font-mono text-xs text-muted-foreground">{{ key }}</dt><dd class="font-medium">{{ value }}</dd></div></dl></section>
    <section v-if="data" class="border-y border-border bg-card"><h2 class="border-b border-border px-4 py-3 font-display text-base font-semibold">命令统计</h2>
      <div v-if="commandStats.length" class="space-y-3 p-4"><div v-for="item in commandStats" :key="item.name" class="flex items-center gap-4 text-sm"><span class="w-28 shrink-0 truncate font-mono text-xs text-muted-foreground">{{ item.name }}</span><div class="h-2 min-w-0 flex-1 rounded-full bg-muted"><div class="h-full rounded-full bg-primary" :style="{ width: item.percent + '%' }" /></div><span class="w-20 shrink-0 text-right font-mono text-xs">{{ item.calls.toLocaleString() }}</span></div></div>
      <p v-else class="px-4 py-12 text-center text-xs text-muted-foreground">暂无命令统计数据</p>
    </section>
  </div>
</template>
