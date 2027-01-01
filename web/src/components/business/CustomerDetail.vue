<script setup lang="ts">
import WorkEntry from '@/components/work/WorkEntry.vue'
import { computed, onMounted, ref } from 'vue'
import { Download, Paperclip, RefreshCw } from 'lucide-vue-next'
import { Button, Textarea } from '@/components/ui'
import { apiData, downloadGetFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'

interface TimelineItem {
  id: number; actor: string; createdAt: string; action: string; note?: string
  changes?: { key: string; label: string; before?: string; after?: string }[]
}
interface Overview {
  customer: Record<string, unknown>; creator: string; timeline: TimelineItem[]; next: number | null
  files: { id: string; name: string; size: number }[]
}
const props = defineProps<{ id: number }>()
const auth = useAuthStore()
const url = '/business/customer/' + props.id
const result = ref<Overview>()
const busy = ref(false)
const note = ref('')
const error = ref('')
const picker = ref<HTMLInputElement>()
const fields = computed(() => {
  if (!result.value) return []
  const row = result.value.customer
  return [
    ['负责人', row.ownerName], ['所属部门', row.deptName], ['创建人', result.value.creator],
    ['创建时间', formatDate(row.createTime as string)], ['联系人', row.contactName],
    ...(Object.hasOwn(row, 'phone') ? [['联系电话', row.phone]] : []),
    ['邮箱', row.email], ['状态', row.status === '0' ? '正常' : '停用'], ['当前版本', row.revision], ['备注', row.remark],
  ]
})

async function load(more = false) {
  const latest = await apiData<Overview>({ url: url + '/overview', params: { before: more ? result.value?.next : undefined } })
  if (more && result.value) latest.timeline = [...result.value.timeline, ...latest.timeline]
  result.value = latest
}
async function run(fn: () => Promise<void>) {
  busy.value = true
  error.value = ''
  try { await fn() }
  catch (e) { error.value = e instanceof Error ? e.message : '读取失败，请稍后再试' }
  finally { busy.value = false }
}
async function follow() {
  await apiData({ url: url + '/follow', method: 'POST', data: { note: note.value } })
  note.value = ''
  await load()
}
async function upload() {
  const file = picker.value?.files?.[0]
  if (!file || !picker.value) return
  const data = new FormData()
  data.append('file', file)
  picker.value.value = ''
  await apiData({ url: url + '/files', method: 'POST', data })
  await load()
}
onMounted(() => run(load))
</script>

<template>
  <div class="space-y-5">
    <p v-if="error" role="alert" class="rh-error">{{ error }} <button class="ml-2 underline" @click="run(load)">重试</button></p>
    <p v-if="busy && !result" class="rh-hint">正在读取客户档案…</p>
    <template v-if="result">
      <dl class="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div v-for="[label, value] in fields" :key="String(label)" class="min-w-0">
          <dt class="text-xs text-muted-foreground">{{ label }}</dt><dd class="mt-1 break-words text-sm">{{ value || '—' }}</dd>
        </div>
      </dl>
      <WorkEntry app="customer" :record="id" :revision="Number(result.customer.revision)" @changed="run(load)" />
      <section class="border-y border-border py-4">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold">客户附件 · {{ result.files.length }}</h3>
          <Button v-if="auth.can('business:customer:attach')" size="sm" variant="outline" :disabled="busy" @click="picker?.click()"><Paperclip />添加附件</Button>
          <input ref="picker" hidden type="file" @change="run(upload)" />
        </div>
        <button v-for="file in result.files" :key="file.id" class="mt-2 flex w-full items-center gap-2 text-sm hover:text-primary" @click="run(() => downloadGetFile(url + '/files/' + file.id, {}, file.name))">
          <Download class="size-4 shrink-0" /><span class="truncate">{{ file.name }}</span><span class="ml-auto shrink-0 text-xs text-muted-foreground">{{ Math.ceil(file.size / 1024) }} KB</span>
        </button>
      </section>
      <form v-if="auth.can('business:customer:follow')" class="space-y-2 text-right" @submit.prevent="run(follow)">
        <Textarea v-model="note" placeholder="记录本次联系、结论或下一步安排" maxlength="2000" />
        <Button type="submit" size="sm" :disabled="busy || !note.trim()">添加跟进</Button>
      </form>
      <div class="flex items-center justify-between"><h3 class="text-sm font-semibold">跟进与变更</h3><Button variant="ghost" size="sm" :disabled="busy" @click="run(load)"><RefreshCw />刷新</Button></div>
      <p v-if="!result.timeline.length" class="rh-hint">暂无后续记录，创建人和创建时间可在档案中查看。</p>
      <ol class="ml-1 border-l border-border pl-5">
        <li v-for="event in result.timeline" :key="event.id" class="relative pb-4 last:pb-0">
          <i class="absolute -left-[25px] top-1.5 size-2 rounded-full bg-primary" />
          <div class="flex flex-wrap justify-between gap-1 text-sm"><strong>{{ event.actor }} · {{ event.action }}</strong><span class="text-xs text-muted-foreground">{{ formatDate(event.createdAt) }}</span></div>
          <p v-if="event.note" class="mt-1 whitespace-pre-wrap break-words text-sm">{{ event.note }}</p>
          <p v-for="item in event.changes" :key="item.key" class="mt-1 break-words text-sm">
            {{ item.label }} <del class="text-muted-foreground">{{ item.before || '空' }}</del> → {{ item.after || '空' }}
          </p>
        </li>
      </ol>
      <Button v-if="result.next" variant="outline" size="sm" :disabled="busy" @click="run(() => load(true))">加载更早记录</Button>
    </template>
  </div>
</template>
