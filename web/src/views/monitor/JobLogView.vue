<script setup lang="ts">
defineOptions({ name: 'JobLogView' })
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Download, Eraser, Eye, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import DictTag from '@/components/app/DictTag.vue'
import { Button, Checkbox, DataTableShell, Dialog, Input } from '@/components/ui'
import { dictLabel, useDict } from '@/composables/useDict'
import { apiBody, apiData, apiPage, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface Job { jobId: number; jobName: string; jobGroup: string }
interface JobLog {
  jobLogId: number
  jobName: string
  jobGroup: string
  invokeTarget: string
  jobMessage?: string
  status: string
  exceptionInfo?: string
  startTime?: string
  endTime?: string
  createTime?: string
}

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()
const dicts = useDict('sys_job_group', 'sys_common_status')
const rows = ref<JobLog[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const selected = reactive(new Set<number>())
const detailOpen = ref(false)
const detail = ref<JobLog | null>(null)
const confirmOpen = ref(false)
const confirmAction = ref<'delete' | 'clean'>('delete')
const pendingIds = ref<number[]>([])
const filters = reactive({ jobName: '', jobGroup: '', status: '', beginTime: '', endTime: '' })
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.has(row.jobLogId)))

async function hydrateJob() {
  const jobId = Number(route.params.jobId)
  if (!jobId) return
  const job = await apiData<Job>({ url: `/monitor/job/${jobId}`, method: 'GET' })
  if (job) { filters.jobName = job.jobName; filters.jobGroup = job.jobGroup }
}

async function load() {
  loading.value = true
  try {
    const result = await apiPage<JobLog>('/monitor/jobLog/list', {
      pageNum: page.value,
      pageSize,
      jobName: filters.jobName || undefined,
      jobGroup: filters.jobGroup || undefined,
      status: filters.status || undefined,
      'params[beginTime]': filters.beginTime || undefined,
      'params[endTime]': filters.endTime || undefined,
    })
    rows.value = result.rows
    total.value = result.total
    selected.clear()
  } catch (reason) { toast.show('调度日志加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

function reset() { Object.assign(filters, { jobName: '', jobGroup: '', status: '', beginTime: '', endTime: '' }); page.value = 1; void hydrateJob().then(load) }
function toggle(id: number, checked: boolean) { if (checked) selected.add(id); else selected.delete(id) }
function togglePage(checked: boolean) { rows.value.forEach((row) => checked ? selected.add(row.jobLogId) : selected.delete(row.jobLogId)) }

async function showDetail(row: JobLog) {
  try { detail.value = await apiData<JobLog>({ url: `/monitor/jobLog/${row.jobLogId}`, method: 'GET' }); detailOpen.value = true }
  catch (reason) { toast.show('日志详情加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function requestDelete(ids: number[]) { pendingIds.value = ids; confirmAction.value = 'delete'; confirmOpen.value = true }
function requestClean() { pendingIds.value = []; confirmAction.value = 'clean'; confirmOpen.value = true }

async function executeConfirm() {
  try {
    const path = confirmAction.value === 'clean' ? '/monitor/jobLog/clean' : `/monitor/jobLog/${pendingIds.value.join(',')}`
    await apiBody({ url: path, method: 'DELETE' })
    confirmOpen.value = false
    toast.show(confirmAction.value === 'clean' ? '调度日志已清空' : '调度日志已删除', 'success')
    await load()
  } catch (reason) { toast.show('操作失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function exportLogs() {
  try {
    await downloadFile('/monitor/jobLog/export', {
      jobName: filters.jobName,
      jobGroup: filters.jobGroup,
      status: filters.status,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    }, `调度日志_${Date.now()}.xlsx`)
    toast.show('导出文件已生成', 'success')
  } catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function duration(log: JobLog) {
  if (!log.startTime || !log.endTime) return '—'
  const value = new Date(log.endTime).getTime() - new Date(log.startTime).getTime()
  return Number.isFinite(value) ? `${Math.max(0, value)} ms` : '—'
}

onMounted(async () => { try { await hydrateJob() } catch (reason) { toast.show('任务信息加载失败', 'error', reason instanceof Error ? reason.message : undefined) } await load() })
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader eyebrow="MONITOR / SCHEDULER" title="调度日志" :description="filters.jobName ? `${filters.jobName} · ${filters.jobGroup}` : '查看定时任务执行结果、耗时与异常信息。'">
      <template #actions><Button variant="outline" @click="router.push('/monitor/job')"><ArrowLeft />返回任务</Button><Button v-if="auth.can('monitor:job:export')" variant="outline" @click="exportLogs"><Download />导出</Button><Button v-if="auth.can('monitor:job:remove')" variant="outline" class="text-destructive" :disabled="!selected.size" @click="requestDelete([...selected])"><Trash2 />批量删除</Button><Button v-if="auth.can('monitor:job:remove')" variant="destructive" @click="requestClean"><Eraser />清空日志</Button></template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-2 xl:grid-cols-[1fr_180px_160px_160px_160px_auto]" @submit.prevent="page = 1; load()"><Input v-model="filters.jobName" placeholder="任务名称" /><Input v-model="filters.jobGroup" placeholder="任务组名" /><select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部结果</option><option value="0">正常</option><option value="1">失败</option></select><Input v-model="filters.beginTime" type="date" aria-label="开始日期" /><Input v-model="filters.endTime" type="date" aria-label="结束日期" /><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="reset"><RefreshCw />重置</Button></div></form>

    <DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><th class="px-3 py-3">编号</th><th class="px-3 py-3">任务名称</th><th class="px-3 py-3">任务组</th><th class="min-w-52 px-3 py-3">调用目标</th><th class="min-w-56 px-3 py-3">日志信息</th><th class="px-3 py-3">结果</th><th class="px-3 py-3">执行时间</th><th class="px-3 py-3 text-right">操作</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="row in rows" :key="row.jobLogId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(row.jobLogId)" :aria-label="`选择日志${row.jobLogId}`" @update:model-value="toggle(row.jobLogId, $event)" /></td><td class="px-3 py-3 font-mono text-xs">#{{ row.jobLogId }}</td><td class="px-3 py-3 font-medium">{{ row.jobName }}</td><td class="px-3 py-3"><DictTag :options="dicts.sys_job_group" :value="row.jobGroup" /></td><td class="max-w-64 truncate px-3 py-3 font-mono text-xs">{{ row.invokeTarget }}</td><td class="max-w-72 truncate px-3 py-3 text-muted-foreground">{{ row.jobMessage || '—' }}</td><td class="px-3 py-3"><DictTag :options="dicts.sys_common_status" :value="row.status" /></td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.createTime) }}</td><td class="px-3 py-2"><div class="flex justify-end gap-1"><Button v-if="auth.can('monitor:job:query')" size="icon" variant="ghost" aria-label="查看详情" @click="showDetail(row)"><Eye /></Button><Button v-if="auth.can('monitor:job:remove')" size="icon" variant="ghost" class="text-destructive" aria-label="删除日志" @click="requestDelete([row.jobLogId])"><Trash2 /></Button></div></td></tr><tr v-if="loading"><td colspan="9" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取调度日志…</td></tr><tr v-else-if="!rows.length"><td colspan="9" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无调度日志</td></tr></tbody></DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="detailOpen" title="调度日志详情" :description="detail ? `${detail.jobName} · #${detail.jobLogId}` : undefined" width="52rem"><div v-if="detail" class="space-y-5"><div class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2"><div v-for="item in [{ label: '执行状态', value: dictLabel(dicts.sys_common_status, detail.status) }, { label: '执行耗时', value: duration(detail) }, { label: '开始时间', value: formatDate(detail.startTime) }, { label: '结束时间', value: formatDate(detail.endTime) }, { label: '记录时间', value: formatDate(detail.createTime) }, { label: '任务分组', value: dictLabel(dicts.sys_job_group, detail.jobGroup) }]" :key="item.label" class="bg-card p-4"><p class="text-[10px] font-semibold text-muted-foreground">{{ item.label }}</p><p class="mt-1 text-sm font-medium">{{ item.value }}</p></div></div><section><p class="mb-2 text-xs font-semibold">调用目标</p><pre class="scrollbar-thin overflow-x-auto rounded-md border border-border bg-[#171918] p-4 text-xs leading-6 text-[#d9ddd7]">{{ detail.invokeTarget || '—' }}</pre></section><section><p class="mb-2 text-xs font-semibold">日志信息</p><p class="rounded-md border border-border bg-muted/45 p-4 text-sm leading-6">{{ detail.jobMessage || '无日志信息' }}</p></section><section v-if="detail.status === '1'"><p class="mb-2 text-xs font-semibold text-destructive">异常信息</p><pre class="scrollbar-thin max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 p-4 text-xs leading-6 text-destructive">{{ detail.exceptionInfo || '未返回异常堆栈' }}</pre></section></div></Dialog>

    <Dialog v-model:open="confirmOpen" :title="confirmAction === 'clean' ? '清空调度日志' : '删除调度日志'" width="28rem"><p class="text-sm leading-6">{{ confirmAction === 'clean' ? '确认清空全部调度日志？此操作不可撤销。' : `确认删除选中的 ${pendingIds.length} 条调度日志？` }}</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="confirmOpen = false">取消</Button><Button variant="destructive" @click="executeConfirm"><Trash2 />确认操作</Button></div></Dialog>
  </div>
</template>
