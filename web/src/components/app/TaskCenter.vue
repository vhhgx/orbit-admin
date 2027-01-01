<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Download, ListTodo, LoaderCircle, RefreshCw, XCircle } from 'lucide-vue-next'
import { Badge, Button, Popover } from '@/components/ui'
import { apiBody, apiPage, downloadGetFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useToastStore } from '@/stores/toast'

type DataTaskStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'CANCELLED'

interface DataTask {
  taskId: string
  taskType: string
  status: DataTaskStatus
  progress: number
  totalCount: number
  processedCount: number
  successCount: number
  failureCount: number
  skippedCount?: number
  cancelRequested: boolean
  errorMessage?: string | null
  hasOutputFile: boolean
  hasErrorFile: boolean
  createTime?: string | number | null
  finishedAt?: string | number | null
}

const PAGE_SIZE = 10
const ACTIVE_STATUSES: DataTaskStatus[] = ['PENDING', 'RUNNING']

const statusMeta: Record<DataTaskStatus, { label: string; variant: 'neutral' | 'success' | 'warning' | 'destructive' | 'outline' }> = {
  PENDING: { label: '排队中', variant: 'warning' },
  RUNNING: { label: '进行中', variant: 'warning' },
  SUCCEEDED: { label: '已完成', variant: 'success' },
  PARTIAL: { label: '部分成功', variant: 'warning' },
  FAILED: { label: '失败', variant: 'destructive' },
  CANCELLED: { label: '已取消', variant: 'outline' },
}

const statusFilters: Array<{ label: string; value: DataTaskStatus | '' }> = [
  { label: '全部', value: '' },
  { label: '排队中', value: 'PENDING' },
  { label: '进行中', value: 'RUNNING' },
  { label: '已完成', value: 'SUCCEEDED' },
  { label: '部分成功', value: 'PARTIAL' },
  { label: '失败', value: 'FAILED' },
  { label: '已取消', value: 'CANCELLED' },
]

const typeLabels: Record<string, string> = {
  USER_IMPORT: '用户导入',
  USER_EXPORT: '用户导出',
  CUSTOMER_EXPORT: '客户导出',
  CUSTOMER_IMPORT: '客户导入',
}

const toast = useToastStore()
const open = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const loadError = ref('')
const tasks = ref<DataTask[]>([])
const total = ref(0)
const pageNum = ref(1)
const statusFilter = ref<DataTaskStatus | ''>('')
const activeCount = ref(0)
const cancellingId = ref('')
let pollTimer: number | undefined
let badgeTimer: number | undefined

const hasMore = computed(() => tasks.value.length < total.value)

function queryParams(page: number, size: number) {
  return { pageNum: page, pageSize: size, status: statusFilter.value || undefined }
}

async function load(silent = false) {
  if (!silent) {
    loading.value = true
    loadError.value = ''
  }
  try {
    const result = await apiPage<DataTask>('/system/dataTask/list', queryParams(1, PAGE_SIZE))
    tasks.value = result.rows
    total.value = result.total
    pageNum.value = 1
  } catch (reason) {
    if (silent) return
    loadError.value = reason instanceof Error ? reason.message : '任务列表加载失败'
  } finally {
    loading.value = false
  }
}

async function refreshLoaded(silent = true) {
  try {
    const size = Math.max(tasks.value.length, PAGE_SIZE)
    const result = await apiPage<DataTask>('/system/dataTask/list', queryParams(1, size))
    tasks.value = result.rows
    total.value = result.total
    pageNum.value = Math.max(1, Math.ceil(result.rows.length / PAGE_SIZE))
  } catch {
    if (!silent) toast.show('任务列表刷新失败', 'error')
  }
}

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  try {
    const next = pageNum.value + 1
    const result = await apiPage<DataTask>('/system/dataTask/list', queryParams(next, PAGE_SIZE))
    tasks.value = [...tasks.value, ...result.rows]
    total.value = result.total
    pageNum.value = next
  } catch (reason) {
    toast.show('加载更多失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    loadingMore.value = false
  }
}

function changeFilter(value: DataTaskStatus | '') {
  if (statusFilter.value === value) return
  statusFilter.value = value
  void load()
}

async function cancelTask(task: DataTask) {
  if (cancellingId.value) return
  cancellingId.value = task.taskId
  try {
    const { data } = await apiBody<{ data: DataTask }>({ url: `/system/dataTask/${task.taskId}/cancel`, method: 'PUT' })
    if (data.status === 'CANCELLED') toast.show('任务已取消', 'success')
    else if (ACTIVE_STATUSES.includes(data.status)) toast.show('已请求取消，等待任务停止', 'info')
    else toast.show('任务已结束，当前状态为' + statusMeta[data.status].label, 'info')
    await refreshLoaded()
    void refreshActiveCount()
  } catch (reason) {
    toast.show('取消失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    cancellingId.value = ''
  }
}

function download(task: DataTask, kind: 'output' | 'error') {
  const label = typeLabels[task.taskType] || '任务'
  const filename = `${label}${kind === 'output' ? '结果' : '错误明细'}-${task.taskId.slice(0, 8)}.xlsx`
  downloadGetFile(`/system/dataTask/${task.taskId}/download`, { kind }, filename).catch((reason: unknown) => {
    toast.show('文件下载失败', 'error', reason instanceof Error ? reason.message : undefined)
  })
}

async function refreshActiveCount() {
  try {
    const [pending, running] = await Promise.all([
      apiPage<DataTask>('/system/dataTask/list', { pageNum: 1, pageSize: 1, status: 'PENDING' }),
      apiPage<DataTask>('/system/dataTask/list', { pageNum: 1, pageSize: 1, status: 'RUNNING' }),
    ])
    activeCount.value = pending.total + running.total
  } catch {
    // 徽章静默失败,不打扰用户
  }
}

function startPolling() {
  stopPolling()
  pollTimer = window.setInterval(() => void refreshLoaded(), 3_000)
}

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = undefined
}

watch(open, (value) => {
  if (value) {
    void load()
    void refreshActiveCount()
    startPolling()
  } else {
    stopPolling()
  }
})

const router = useRouter()
function retryCustomer(task: DataTask) {
  open.value = false
  void router.push({ path: '/business/customer', query: { retry: task.taskId } })
}

function openTasks() {
  statusFilter.value = ''
  if (open.value) void load()
  open.value = true
}

onMounted(() => {
  window.addEventListener('open-data-tasks', openTasks)
  void refreshActiveCount()
  badgeTimer = window.setInterval(() => void refreshActiveCount(), 30_000)
})

onBeforeUnmount(() => {
  window.removeEventListener('open-data-tasks', openTasks)
  stopPolling()
  if (badgeTimer) window.clearInterval(badgeTimer)
})
</script>

<template>
  <Popover v-model:open="open" content-class="w-[min(420px,calc(100vw-1rem))] overflow-hidden p-0">
    <template #trigger>
      <Button variant="ghost" size="icon" class="relative" aria-label="任务中心">
        <ListTodo />
        <span
          v-if="activeCount"
          class="absolute right-0 top-0 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-bold leading-4 text-primary-foreground ring-2 ring-background"
          aria-live="polite"
        >{{ activeCount > 99 ? '99+' : activeCount }}</span>
      </Button>
    </template>

    <header class="flex items-center justify-between border-b border-border px-4 py-3">
      <div>
        <p class="font-display text-base font-semibold">任务中心</p>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ activeCount ? `${activeCount} 个任务进行中` : '暂无进行中的任务' }}</p>
      </div>
      <Button variant="ghost" size="icon" class="size-8" :disabled="loading" aria-label="刷新" @click="load()">
        <RefreshCw class="size-4" :class="loading && 'animate-spin'" />
      </Button>
    </header>

    <div class="flex flex-wrap gap-1.5 border-b border-border px-4 py-2.5">
      <button
        v-for="filter in statusFilters"
        :key="filter.value"
        class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors"
        :class="statusFilter === filter.value ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground'"
        @click="changeFilter(filter.value)"
      >{{ filter.label }}</button>
    </div>

    <div class="max-h-[min(420px,65vh)] overflow-y-auto">
      <div v-if="loading" class="grid place-items-center py-14 text-muted-foreground"><LoaderCircle class="size-5 animate-spin" /></div>

      <div v-else-if="loadError" class="grid place-items-center gap-3 px-4 py-14">
        <p class="text-sm text-muted-foreground">{{ loadError }}</p>
        <Button variant="outline" size="sm" @click="load()">重试</Button>
      </div>

      <p v-else-if="!tasks.length" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无任务记录</p>

      <template v-else>
        <div
          v-for="task in tasks"
          :key="task.taskId"
          class="border-b border-border/70 px-4 py-3.5 last:border-0"
        >
          <div class="flex items-center justify-between gap-3">
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate text-sm font-medium">{{ typeLabels[task.taskType] || task.taskType }}</span>
              <Badge :variant="statusMeta[task.status]?.variant || 'neutral'" class="shrink-0 px-1.5 py-0 text-[10px]">
                {{ statusMeta[task.status]?.label || task.status }}
              </Badge>
            </span>
            <span class="shrink-0 text-[11px] text-muted-foreground">{{ formatDate(task.createTime) }}</span>
          </div>

          <div v-if="ACTIVE_STATUSES.includes(task.status)" class="mt-2.5">
            <div class="h-1.5 overflow-hidden rounded-full bg-muted">
              <div class="h-full rounded-full bg-primary transition-all" :style="{ width: `${Math.min(100, Math.max(0, task.progress))}%` }" />
            </div>
            <p class="mt-1.5 text-[11px] text-muted-foreground">
              {{ task.progress }}%
              <template v-if="task.totalCount > 0"> · 已处理 {{ task.processedCount }}/{{ task.totalCount }}</template>
              <template v-if="task.status === 'RUNNING' && task.cancelRequested"> · 正在取消…</template>
            </p>
          </div>

          <p v-else-if="task.totalCount > 0 || task.failureCount > 0" class="mt-1.5 text-[11px] text-muted-foreground">
            共 {{ task.totalCount }} 条 · 成功 {{ task.successCount }} · 失败 {{ task.failureCount }}<span v-if="task.skippedCount"> · 跳过 {{ task.skippedCount }}</span>
          </p>

          <p v-if="task.errorMessage" class="mt-1.5 line-clamp-2 text-[11px] text-destructive">{{ task.errorMessage }}</p>

          <div class="mt-2.5 flex items-center gap-2">
            <Button
              v-if="ACTIVE_STATUSES.includes(task.status) && !task.cancelRequested"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs text-destructive"
              :disabled="cancellingId === task.taskId"
              @click="cancelTask(task)"
            >
              <XCircle class="size-3.5" />{{ cancellingId === task.taskId ? '取消中' : '取消' }}
            </Button>
            <Button
              v-if="task.hasOutputFile"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs"
              @click="download(task, 'output')"
            >
              <Download class="size-3.5" />下载结果
            </Button>
            <Button
              v-if="task.hasErrorFile"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs"
              @click="download(task, 'error')"
            >
              <Download class="size-3.5" />下载错误明细
            </Button>
            <Button v-if="task.taskType === 'CUSTOMER_IMPORT' && task.hasErrorFile" size="sm" variant="ghost" class="h-7 px-2 text-xs" @click="retryCustomer(task)">重试失败行</Button>
          </div>
        </div>

        <button
          v-if="hasMore"
          class="flex h-10 w-full items-center justify-center gap-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
          :disabled="loadingMore"
          @click="loadMore"
        >
          <LoaderCircle v-if="loadingMore" class="size-3.5 animate-spin" />
          {{ loadingMore ? '加载中' : '加载更多' }}
        </button>
      </template>
    </div>
  </Popover>
</template>
