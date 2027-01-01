<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowUpRight, Clock3 } from 'lucide-vue-next'
import { Button, Dialog, Textarea } from '@/components/ui'
import { apiData } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { problem, type WorkInfo } from '@/lib/work'
import { useAuthStore } from '@/stores/auth'
import MemberChooser from './MemberChooser.vue'

const id = defineModel<string>({ default: '' })
const emit = defineEmits<{ changed: [label: string] }>()
const auth = useAuthStore()
const data = ref<WorkInfo>()
const busy = ref(false)
const action = ref('')
const error = ref('')
const comment = ref('')
const reviewer = ref<number>()
const recipient = ref<number>()
const url = () => '/atelier/work/item/' + id.value
let generation = 0
async function load() {
  const current = ++generation
  data.value = undefined
  action.value = error.value = comment.value = ''
  if (!id.value) return
  try {
    const result = await apiData<WorkInfo>({ url: url() })
    if (generation !== current) return
    data.value = result
    reviewer.value = result.reviewerId
    recipient.value = result.recipientId ?? undefined
  } catch (e) { if (generation === current) error.value = problem(e) }
}
async function decide() {
  if (!data.value || busy.value || !action.value) return
  busy.value = true
  error.value = ''
  try {
    const key = action.value
    const label = data.value.actions.find(entry => entry.key === key)?.label
    await apiData({ url: url(), method: 'POST', data: {
      action: key, revision: data.value.version, comment: comment.value,
      ...(key === 'resubmit' ? { reviewerId: reviewer.value } : {}),
      ...(['assign', 'resubmit'].includes(key) ? { recipientId: recipient.value } : {}),
    } })
    id.value = ''
    emit('changed', label || '处理')
  } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
watch(id, load, { immediate: true })
</script>

<template>
  <Dialog :open="Boolean(id)" :title="data ? data.title + ' · ' + data.name : '事项详情'" @update:open="!$event && !busy && (id = '')">
    <div class="space-y-5">
      <p v-if="!data && !error" class="rh-hint">正在读取事项…</p>
      <template v-if="data">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="rounded bg-muted px-2 py-1 font-medium">{{ data.state }}</span>
          <span class="flex items-center gap-1 text-xs" :class="data.overdue && 'text-destructive'"><Clock3 class="size-3.5" />{{ data.closed ? '结束于' : data.overdue ? '已逾期' : '截止' }} {{ formatDate(data.closed || data.due) }}</span>
          <RouterLink v-if="data.path" class="ml-auto flex items-center gap-1 text-accent" :to="data.path" @click="id = ''">业务详情<ArrowUpRight class="size-4" /></RouterLink>
        </div>
        <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt class="rh-hint">申请人</dt><dd>{{ data.requester }}</dd></div>
          <div><dt class="rh-hint">{{ data.module === 'customer' ? '主管' : '受理人' }}</dt><dd>{{ data.reviewer }}</dd></div>
          <div><dt class="rh-hint">{{ data.module === 'customer' ? '接收人' : '维修人' }}</dt><dd>{{ data.recipient }}</dd></div>
          <div><dt class="rh-hint">当前处理人</dt><dd>{{ data.assignee }}</dd></div>
        </dl>
        <p class="whitespace-pre-wrap break-words text-sm">{{ data.description }}</p>
        <p v-if="data.returned" class="rh-error">上次退回原因　{{ data.comment }}</p>
        <section v-if="data.actions.length && !auth.enterprise?.readonly" class="space-y-3 border-y border-border py-4">
          <div class="flex flex-wrap gap-2">
            <Button v-for="entry in data.actions" :key="entry.key" :disabled="busy" :variant="action === entry.key ? 'default' : 'outline'" @click="action = entry.key; error = ''">{{ entry.label }}</Button>
          </div>
          <form v-if="action" class="space-y-3" @submit.prevent="decide">
            <MemberChooser v-if="action === 'resubmit'" v-model="reviewer" :app="data.module" :record="data.ref" kind="reviewer" :label="data.module === 'customer' ? '审批主管' : '受理人'" />
            <MemberChooser v-if="action === 'assign' || (action === 'resubmit' && data.module === 'customer')" v-model="recipient" :app="data.module" :record="data.ref" kind="recipient" :label="data.module === 'customer' ? '接收人' : '维修人'" />
            <label class="rh-field">{{ action === 'return' ? '退回原因（必填）' : action === 'complete' ? '处理结果（必填）' : action === 'resubmit' ? '修订说明（留空沿用原申请）' : '处理意见（选填）' }}<Textarea v-model="comment" maxlength="1000" /></label>
            <Button type="submit" :disabled="busy || (['return', 'complete'].includes(action) && !comment.trim())">确认操作</Button>
          </form>
        </section>
      </template>
      <p v-if="error" class="rh-error" role="alert">{{ error }} <button class="underline" @click="load">重新读取</button></p>
      <ol class="space-y-3 border-l border-border pl-4">
        <li v-for="item in data?.history" :key="item.version" class="relative text-sm">
          <span class="absolute -left-[1.28rem] top-1.5 size-2 rounded-full bg-accent" />
          <div class="flex flex-wrap items-baseline gap-2"><strong>{{ item.label }}</strong>{{ item.actor }}<time class="rh-hint ml-auto">{{ formatDate(item.at) }}</time></div>
          <p v-if="item.comment" class="whitespace-pre-wrap break-words text-muted-foreground">{{ item.comment }}</p>
        </li>
      </ol>
    </div>
  </Dialog>
</template>
