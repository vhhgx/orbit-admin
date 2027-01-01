<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ArrowUpRight, ClipboardPlus } from 'lucide-vue-next'
import { Button, Textarea, Input } from '@/components/ui'
import { apiData } from '@/lib/http'
import { listWork, itemPath, problem, type WorkPage } from '@/lib/work'
import { useAuthStore } from '@/stores/auth'
import MemberChooser from './MemberChooser.vue'

const props = defineProps<{ app: 'customer' | 'equipment'; record: number; revision: number }>()
const emit = defineEmits<{ changed: [] }>()
const auth = useAuthStore()
const customer = computed(() => props.app === 'customer')
const canStart = computed(() => auth.can(customer.value ? 'business:customer:transfer' : 'business:equipment:report') &&
  (customer.value || auth.can('business:equipment:accept')) && !auth.enterprise?.readonly)
const form = reactive({ description: '', dueHours: 24, reviewerId: undefined as number | undefined, recipientId: undefined as number | undefined })
const page = ref<WorkPage>()
const opened = ref(false)
const busy = ref(false)
const error = ref('')
const sent = ref('')
let requestId = ''
async function load() {
  try { page.value = await listWork({ mode: 'all', module: props.app, ref: props.record, pageSize: 3 }) }
  catch (e) { error.value = problem(e) }
}
async function submit() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    requestId ||= crypto.randomUUID()
    const result = await apiData<{ id: string }>({ url: '/atelier/work', method: 'POST', data: {
      ...form, dueHours: Number(form.dueHours), module: props.app, ref: props.record, revision: props.revision, requestId,
    } })
    opened.value = false
    requestId = ''
    sent.value = result.id
    form.description = ''
    await load()
    emit('changed')
  } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <section class="space-y-3 border-t border-border pt-4">
    <div class="flex items-center justify-between">
      <h3 class="text-sm font-semibold">{{ customer ? '转交记录' : '报修工单' }} · {{ page?.total ?? '—' }}</h3>
      <Button v-if="canStart && page && !page.open" size="sm" variant="outline" @click="opened = !opened"><ClipboardPlus />{{ opened ? '取消发起' : customer ? '发起转交' : '设备报修' }}</Button>
    </div>
    <div v-if="opened" class="space-y-3 rounded border border-border p-3">
      <p class="rh-hint">{{ customer ? '主管同意、接收人确认后才会变更负责人。三方需相互独立。' : '受理人将负责派工，维修完成后由你验收。' }}</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <MemberChooser v-model="form.reviewerId" :app="app" :record="record" kind="reviewer" :label="customer ? '审批主管' : '受理人'" />
        <MemberChooser v-if="customer" v-model="form.recipientId" :app="app" :record="record" kind="recipient" label="接收人" />
      </div>
      <label class="rh-field">{{ customer ? '转交说明' : '故障描述' }}<Textarea v-model="form.description" maxlength="1000" /></label>
      <div class="flex flex-wrap items-end justify-between gap-3">
        <label class="rh-field">首步时限（小时）<Input v-model="form.dueHours" type="number" min="1" max="720" /></label>
        <Button :disabled="busy || !form.description.trim() || !form.reviewerId || (customer && !form.recipientId) || !(Number(form.dueHours) >= 1 && Number(form.dueHours) <= 720)" @click="submit">提交申请</Button>
      </div>
    </div>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
    <RouterLink v-for="item in page?.rows" :key="item.id" :to="itemPath(item.id)" class="flex flex-wrap items-center gap-2 text-sm hover:text-primary">
      <span v-if="sent === item.id" class="font-medium text-accent">已提交</span>
      <span>{{ item.state }}</span><span class="truncate text-muted-foreground">{{ item.assignee }} · {{ item.description }}</span><ArrowUpRight class="ml-auto size-4" />
    </RouterLink>
    <p v-if="page && !page.total && !opened" class="rh-hint">暂无相关事项</p>
    <RouterLink v-if="page && page.total > 3" :to="'/workspace/todo?module=' + app + '&record=' + record" class="text-sm text-accent">查看全部相关事项</RouterLink>
  </section>
</template>
