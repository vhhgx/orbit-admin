<script setup lang="ts">
defineOptions({ name: 'CacheListView' })
import { onMounted, ref } from 'vue'
import { Eraser, KeyRound, RefreshCw, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import { Button, Dialog } from '@/components/ui'
import { apiBody, apiData } from '@/lib/http'
import { useToastStore } from '@/stores/toast'

interface CacheName { cacheName: string; remark: string }
const names = ref<CacheName[]>([])
const keys = ref<string[]>([])
const activeName = ref('')
const activeKey = ref('')
const value = ref('')
const toast = useToastStore()
const confirmOpen = ref(false)
const pendingAction = ref<'name' | 'key' | 'all' | null>(null)
const pendingTarget = ref('')
const clearing = ref(false)

async function loadNames() { names.value = await apiData<CacheName[]>({ url: '/monitor/cache/getNames', method: 'GET' }); if (!activeName.value && names.value[0]) await selectName(names.value[0].cacheName) }
async function selectName(name: string) { activeName.value = name; activeKey.value = ''; value.value = ''; keys.value = await apiData<string[]>({ url: `/monitor/cache/getKeys/${encodeURIComponent(name)}`, method: 'GET' }) }
async function selectKey(key: string) { activeKey.value = key; const result = await apiData<unknown>({ url: `/monitor/cache/getValue/${encodeURIComponent(activeName.value)}/${encodeURIComponent(key)}`, method: 'GET' }); value.value = typeof result === 'string' ? result : JSON.stringify(result, null, 2) }

function requestClear(action: 'name' | 'key' | 'all') {
  const target = action === 'all' ? '' : action === 'name' ? activeName.value : activeKey.value
  if (action !== 'all' && !target) return
  pendingAction.value = action
  pendingTarget.value = target
  confirmOpen.value = true
}

async function confirmClear() {
  if (!pendingAction.value) return
  clearing.value = true
  try {
    const action = pendingAction.value
    if (action === 'all') {
      await apiBody({ url: '/monitor/cache/clearCacheAll', method: 'DELETE' })
      toast.show('全部缓存已清空', 'success')
    } else {
      const isName = action === 'name'
      const path = isName ? 'clearCacheName' : 'clearCacheKey'
      await apiBody({ url: `/monitor/cache/${path}/${encodeURIComponent(pendingTarget.value)}`, method: 'DELETE' })
      toast.show(isName ? '缓存分组已清除' : '缓存键已清除', 'success')
    }
    confirmOpen.value = false
    if (action === 'all') {
      await loadNames()
      if (activeName.value) await selectName(activeName.value)
    } else {
      await selectName(activeName.value)
    }
  } catch (reason) {
    toast.show('缓存清理失败', 'error', reason instanceof Error ? reason.message : '请求未成功')
  } finally {
    clearing.value = false
  }
}
onMounted(() => void loadNames())
</script>

<template><div class="mx-auto max-w-[1500px] space-y-6"><PageHeader eyebrow="MONITOR / CACHE KEYS" title="缓存列表" description="按缓存分组检查键和值，并执行精确清理。"><template #actions><Button variant="destructive" @click="requestClear('all')"><Trash2 />清空全部</Button><Button variant="outline" @click="loadNames"><RefreshCw />刷新</Button></template></PageHeader>
  <section class="grid min-h-[560px] grid-cols-[minmax(0,1fr)] border border-border bg-card lg:grid-cols-[260px_320px_minmax(0,1fr)]">
    <div class="min-w-0 border-b border-border p-3 lg:border-b-0 lg:border-r"><p class="mb-2 px-2 text-xs font-semibold">缓存分组</p><button v-for="item in names" :key="item.cacheName" class="mb-1 w-full rounded px-2 py-2 text-left text-xs hover:bg-muted" :class="activeName === item.cacheName && 'bg-foreground text-background hover:bg-foreground'" @click="selectName(item.cacheName)"><strong class="block font-mono">{{ item.cacheName }}</strong><span class="mt-0.5 block opacity-65">{{ item.remark }}</span></button></div>
    <div class="min-w-0 border-b border-border p-3 lg:border-b-0 lg:border-r"><div class="mb-2 flex items-center justify-between px-2"><p class="text-xs font-semibold">缓存键 · {{ keys.length }}</p><Button variant="ghost" size="icon" class="size-7" aria-label="清空分组" @click="requestClear('name')"><Eraser /></Button></div><button v-for="key in keys" :key="key" class="mb-1 flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs hover:bg-muted" :class="activeKey === key && 'bg-muted font-semibold'" @click="selectKey(key)"><KeyRound class="size-3.5 shrink-0 text-muted-foreground" /><span class="min-w-0 truncate">{{ key }}</span></button><p v-if="!keys.length" class="py-12 text-center text-xs text-muted-foreground">该分组暂无缓存键</p></div>
    <div class="min-w-0 p-4"><div class="mb-3 flex items-center justify-between"><p class="text-xs font-semibold">缓存内容</p><Button v-if="activeKey" variant="destructive" size="sm" @click="requestClear('key')"><Eraser />删除此键</Button></div><pre class="min-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-[#202321] p-4 font-mono text-xs leading-6 text-[#d8dbd5]">{{ value || '选择缓存键后查看内容' }}</pre></div>
  </section>

  <Dialog v-model:open="confirmOpen" :title="pendingAction === 'all' ? '清空全部缓存' : pendingAction === 'name' ? '清空缓存分组' : '删除缓存键'" width="30rem">
    <p class="text-sm leading-6">{{ pendingAction === 'all' ? '确认清空所有缓存分组及其全部缓存键？' : pendingAction === 'name' ? '确认清空该分组下的全部缓存键？' : '确认删除该缓存键？' }}</p>
    <p v-if="pendingTarget" class="mt-2 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5 text-muted-foreground">{{ pendingTarget }}</p>
    <p v-if="pendingAction === 'all'" class="mt-3 text-xs text-destructive">该操作会删除包括登录会话在内的全部缓存，可能导致在线用户立即退出登录，且不可恢复。</p>
    <p v-else-if="pendingAction === 'name' && pendingTarget === 'login_tokens:'" class="mt-3 text-xs text-destructive">清空登录会话分组会使相关用户立即退出登录。</p>
    <div class="mt-6 flex justify-end gap-2"><Button variant="outline" :disabled="clearing" @click="confirmOpen = false">取消</Button><Button variant="destructive" :disabled="clearing" @click="confirmClear"><Eraser />{{ clearing ? '处理中…' : '确认清理' }}</Button></div>
  </Dialog>
</div></template>
