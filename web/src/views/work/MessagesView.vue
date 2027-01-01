<script setup lang="ts">
import { ref, watch } from 'vue'
import { RefreshCw, Settings2 } from 'lucide-vue-next'
import { Button, Dialog } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { apiData } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { problem, itemPath } from '@/lib/work'

type Channel = 'inbox' | 'webhook'
interface Options { external: boolean; topics: { topic: string; inbox: boolean; webhook: boolean }[] }
interface Delivery { id: string; workId: string; topic: string; at: number; name: string; state: string; title: string; status: string; attempts: number; error: string; read: boolean }

const router = useRouter()
const auth = useAuthStore()
const topics: Record<string, string> = { 'work.updated': '事项进度', 'work.overdue': '逾期提醒', 'customer.transferred': '客户已转交', 'equipment.completed': '工单已验收' }
const labels: Record<string, string> = { SENT: '已送达', SENDING: '投递中', PENDING: '等待投递', FAILED: '投递失败', CANCELLED: '已取消' }
const channels = ['inbox', 'webhook'] as const
const channel = ref<Channel>('inbox')
const page = ref(1)
const data = ref<{ total: number; unread: number; rows: Delivery[] }>()
const config = ref<Options>()
const edit = ref(false)
const error = ref('')
const busy = ref(false)
const url = '/atelier/work/messages'
const subscription = '/atelier/work/subscriptions'
async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() }
  catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
async function fetchPage() {
  data.value = await apiData({ url, params: { channel: channel.value, pageNum: page.value } })
}
async function settings() {
  config.value = await apiData({ url: subscription })
  edit.value = true
}
async function toggle(topic: string, ch: Channel, enabled: boolean) {
  config.value = await apiData({ url: subscription, method: 'PUT', data: { topic, channel: ch, enabled } })
  await fetchPage()
}
async function open(row: Delivery) {
  if (channel.value === 'inbox' && !row.read && !auth.enterprise?.readonly) await read([row.id])
  await router.push(itemPath(row.workId))
}
async function read(ids: string[]) {
  await apiData({ url, method: 'PUT', data: { ids } })
  await fetchPage()
}
async function retry(id: string) {
  await apiData({ url: url + '/' + id + '/retry', method: 'POST' })
  await fetchPage()
}
watch([channel, page], () => { data.value = undefined; void run(fetchPage) }, { immediate: true })
</script>

<template>
  <div class="mx-auto max-w-[1200px] space-y-6">
    <PageHeader title="业务消息" eyebrow="WORKSPACE / EVENTS" description="查看事项进展和外部投递结果，点开消息可回到当前有权查看的事项。">
      <template #actions>
        <Button variant="outline" :disabled="busy" @click="run(fetchPage)"><RefreshCw />刷新</Button>
        <Button :disabled="busy" @click="run(settings)"><Settings2 />订阅设置</Button>
      </template>
    </PageHeader>
    <div class="flex flex-wrap items-center gap-2">
      <Button v-for="ch in channels" :key="ch" :disabled="busy" :variant="channel === ch ? 'default' : 'outline'" @click="channel = ch; page = 1">{{ ch === 'inbox' ? '站内通知' : '外部投递记录' }}</Button>
      <Button v-if="channel === 'inbox' && data?.unread && !auth.enterprise?.readonly" class="ml-auto" variant="ghost" :disabled="busy" @click="run(() => read(data!.rows.map(r => r.id)))">本页标为已读</Button>
    </div>
    <p v-if="error && !edit" class="rh-error" role="alert">{{ error }}</p>
    <section class="divide-y divide-border border border-border bg-card">
      <article v-for="row in data?.rows" :key="row.id" class="flex flex-wrap items-center gap-3 p-4">
        <button class="min-w-0 flex-1 text-left text-sm hover:text-accent" :disabled="busy" @click="run(() => open(row))">
          <span v-if="channel === 'inbox' && !row.read" class="mr-2 inline-block size-2 rounded-full bg-primary" aria-label="未读" />
          <strong>{{ topics[row.topic] }}</strong> · {{ row.name }}
          <p class="rh-hint mt-1">{{ row.title }} · 当前{{ row.state }} · {{ formatDate(row.at) }}</p>
          <p v-if="channel === 'webhook'" class="mt-1 break-all text-xs text-muted-foreground">{{ labels[row.status] }} · 尝试 {{ row.attempts }} 次 · {{ row.id }}</p>
          <p v-if="row.error" class="text-xs text-destructive">{{ row.error }}</p>
        </button>
        <Button v-if="row.status === 'FAILED' && row.attempts < 10 && !auth.enterprise?.readonly" :disabled="busy" variant="outline" @click="run(() => retry(row.id))">重新投递</Button>
      </article>
      <p v-if="!data?.rows.length" class="rh-hint p-6">{{ busy ? '正在读取消息…' : '暂无消息' }}</p>
    </section>
    <div v-if="data" class="flex items-center gap-2">
      <span class="rh-hint mr-auto">共 {{ data.total }} 条{{ channel === 'inbox' ? ' · 未读 ' + data.unread + ' 条' : '' }}</span>
      <Button variant="outline" :disabled="busy || page < 2" @click="page--">上一页</Button>
      <Button variant="outline" :disabled="busy || page * 20 >= data.total" @click="page++">下一页</Button>
    </div>
    <Dialog v-model:open="edit" title="订阅设置" width="32rem">
      <div v-if="config" class="space-y-4 text-sm">
        <p class="rh-hint">{{ config.external ? '外部通道由管理员配置，关闭后取消等待中和失败的投递。' : '尚未配置外部 Webhook，可使用站内通知。' }}</p>
        <div class="grid grid-cols-[1fr_4rem_4rem] gap-2 text-center text-xs"><span /><span>站内</span><span>外部</span></div>
        <div v-for="item in config.topics" :key="item.topic" class="grid grid-cols-[1fr_4rem_4rem] items-center gap-2 border-t border-border pt-3">
          <span>{{ topics[item.topic] }}</span>
          <button v-for="ch in channels" :key="ch" class="rounded border border-border px-2 py-1.5 text-xs disabled:opacity-50" :class="item[ch] && 'bg-accent text-accent-foreground'" :aria-pressed="item[ch]" :aria-label="topics[item.topic] + (ch === 'inbox' ? '站内' : '外部')" :disabled="busy || auth.enterprise?.readonly || (ch === 'webhook' && !config.external && !item[ch])" @click="run(() => toggle(item.topic, ch, !item[ch]))">{{ item[ch] ? '已开启' : '已关闭' }}</button>
        </div>
        <p v-if="error" class="rh-error" role="alert">{{ error }}</p>
      </div>
    </Dialog>
  </div>
</template>
