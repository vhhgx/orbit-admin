<script setup lang="ts">
import { computed, onActivated, onDeactivated, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowUpRight, ChevronRight, RefreshCw } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import WorkDecision from '@/components/work/WorkDecision.vue'
import { Button } from '@/components/ui'
import { formatDate } from '@/lib/utils'
import { listWork, itemPath, problem, type WorkPage } from '@/lib/work'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{ report?: boolean; compact?: boolean }>()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const apps = computed(() => auth.modules.filter(m => ['customer', 'equipment'].includes(m.id)
  && auth.can(m.prefix + (props.report ? ':statistics' : ':list'))))
const record = !props.compact && !props.report && route.query.record && route.query.module ? Number(route.query.record) : 0
const tabs = [{ key: 'pending', label: '待办' }, { key: 'handled', label: '已办' }, { key: 'requested', label: '我发起的' }]
const filter = reactive({
  mode: props.report ? 'report' : record ? 'all' : 'pending',
  module: record ? String(route.query.module) : '', state: 'all', assignee: 0,
})
const page = ref(1)
const size = props.compact ? 3 : 15
const active = ref(!props.compact && !props.report ? String(route.query.work || '') : '')
const data = ref<WorkPage>()
const error = ref('')
const success = ref('')
const loading = ref(false)
let generation = 0
let left = false
async function load(message = '') {
  const current = ++generation
  success.value = message
  loading.value = true
  error.value = ''
  try {
    const result = await listWork({
      ...filter, module: filter.module || undefined, ref: record || undefined,
      assignee: filter.assignee || undefined, pageNum: page.value, pageSize: size,
    })
    if (generation !== current) return
    data.value = result
    if (page.value > 1 && !result.rows.length) page.value--
  } catch (e) {
    if (generation === current) { error.value = problem(e); data.value = undefined }
  } finally { if (generation === current) loading.value = false }
}
function mode(key: string) {
  filter.mode = key
  filter.state = 'all'
}
function view(id: string) {
  if (props.compact) void router.push(itemPath(id))
  else active.value = id
}
watch(filter, () => { page.value = 1; void load() }, { immediate: true })
watch(page, () => load())
onDeactivated(() => { active.value = ''; left = true })
onActivated(() => {
  if (left) {
    left = false
    if (!props.compact && !props.report) active.value = String(route.query.work || '')
    void load()
  }
})
defineExpose({ load })
</script>

<template>
  <div v-if="apps.length || !compact" :class="compact ? 'space-y-3' : 'mx-auto max-w-[1440px] space-y-6'">
    <PageHeader v-if="!compact" eyebrow="WORKSPACE / WORK" :title="report ? '工作负载' : record ? '关联事项' : '我的待办'"
      :description="report ? '按授权数据范围统计。平均用时从申请到最终办结，撤回不计入办结。' : '集中处理客户转交和设备报修，查看流转过程。'">
      <template #actions>
        <Button variant="outline" @click="$router.push('/workspace/messages')">业务消息</Button>
        <Button variant="outline" :disabled="loading" @click="load()"><RefreshCw />刷新</Button>
      </template>
    </PageHeader>
    <div v-else class="flex items-center justify-between">
      <h2 class="rh-heading">我的待办 <span class="text-sm text-muted-foreground">{{ data?.total ?? '—' }} 项</span></h2>
      <Button variant="ghost" size="sm" @click="$router.push('/workspace/todo')">全部事项<ArrowUpRight /></Button>
    </div>
    <section v-if="report && data" class="space-y-3">
      <div class="grid grid-cols-2 gap-px border border-border bg-border md:grid-cols-4">
        <button v-for="metric in [{ label: '积压', value: data.open, key: 'open' }, { label: '逾期', value: data.overdue, key: 'overdue' }, { label: '办结', value: data.completed, key: 'done' }]" :key="metric.key"
          class="bg-card p-4 text-left hover:bg-muted" :class="filter.state === metric.key && 'text-primary'" @click="filter.state = metric.key">
          <span class="text-xs">{{ metric.label }}</span><strong class="mt-1 block text-2xl">{{ metric.value }}</strong>
        </button>
        <div class="bg-card p-4"><span class="text-xs">办结平均用时</span><strong class="mt-1 block text-2xl">{{ data.avgMinutes === null ? '—' : data.avgMinutes + ' 分钟' }}</strong></div>
      </div>
      <div v-if="data.workload.length || filter.assignee" class="flex flex-wrap items-center gap-2">
        <span class="rh-hint">按当前处理人下钻</span>
        <Button v-for="group in data.workload" :key="group.id" size="sm" variant="outline" @click="filter.assignee = group.id">{{ group.name }} · {{ group.total }} 项 · 逾期 {{ group.overdue }}</Button>
        <Button v-if="filter.assignee" size="sm" variant="ghost" @click="filter.assignee = 0">回到所有人</Button>
      </div>
    </section>
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="!report && !record">
        <Button v-for="tab in tabs" :key="tab.key" size="sm" :variant="filter.mode === tab.key ? 'default' : 'outline'" @click="mode(tab.key)">{{ tab.label }}</Button>
      </template>
      <RouterLink v-if="record" to="/workspace/todo" class="text-sm text-accent">返回我的待办</RouterLink>
      <span v-if="compact && data?.overdue" class="ml-auto text-xs text-destructive">{{ data.overdue }} 项已逾期</span>
      <template v-if="!compact">
        <select v-if="!record" v-model="filter.module" class="rh-select ml-auto" aria-label="业务应用" @change="filter.assignee = 0">
          <option value="">全部应用</option><option v-for="app in apps" :key="app.id" :value="app.id">{{ app.title }}</option>
        </select>
        <select v-model="filter.state" class="rh-select" aria-label="事项状态">
          <option value="all">全部状态</option><option value="open">处理中</option><option value="overdue">已逾期</option><option v-if="filter.mode !== 'pending'" value="done">已办结</option>
        </select>
      </template>
    </div>
    <p v-if="error" role="alert" class="rh-error">{{ error }} <button class="underline" @click="load()">重试</button></p>
    <p v-if="success" role="status" class="rh-hint">{{ success }}操作已完成</p>
    <section v-if="data || loading" class="divide-y divide-border border border-border bg-card" :aria-busy="loading">
      <button v-for="item in data?.rows" :key="item.id" class="flex w-full items-center gap-3 p-4 text-left hover:bg-muted" @click="view(item.id)">
        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="flex flex-wrap items-baseline gap-2">
            <span class="font-semibold">{{ item.name }}</span><span class="text-xs text-muted-foreground">{{ item.title }} · {{ item.requester }}</span>
            <span class="text-sm text-accent sm:ml-auto">{{ item.state }}</span>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span class="truncate" :class="item.returned && 'text-destructive'">{{ item.returned ? '退回原因　' + item.comment : item.description }}</span>
            <span :class="item.overdue && 'text-destructive'">{{ item.closed ? '结束于' : item.assignee + (item.overdue ? ' · 已逾期' : ' · 截止') }} {{ formatDate(item.closed || item.due) }}</span>
          </div>
        </div>
        <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
      </button>
      <p v-if="!data?.rows.length" class="rh-hint p-5">{{ loading ? '正在读取事项…' : '当前范围内没有事项' }}</p>
    </section>
    <div v-if="!compact && data" class="flex items-center justify-end gap-2">
      <span class="rh-hint mr-auto">共 {{ data.total }} 项 · 第 {{ page }} 页</span>
      <Button size="sm" variant="outline" :disabled="page === 1 || loading" @click="page--">上一页</Button>
      <Button size="sm" variant="outline" :disabled="page * size >= data.total || loading" @click="page++">下一页</Button>
    </div>
    <WorkDecision v-if="!compact" v-model="active" @changed="load" />
  </div>
</template>
