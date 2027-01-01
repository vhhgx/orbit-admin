<script setup lang="ts">
defineOptions({ name: 'JobsView' })
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Clock3, Download, Eye, History, MoreHorizontal, Pencil, Play, Plus, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import CrontabDialog from '@/components/app/CrontabDialog.vue'
import DictTag from '@/components/app/DictTag.vue'
import { Button, DataTableShell, Dialog, DropdownMenu, DropdownMenuItem, Input, Switch, Textarea } from '@/components/ui'
import { dictLabel, useDict } from '@/composables/useDict'
import { apiBody, apiData, apiPage, ApiError, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface Job {
  jobId: number
  jobName: string
  jobGroup: string
  invokeTarget: string
  cronExpression: string
  misfirePolicy: string
  concurrent: string
  status: string
  nextValidTime?: string
  remark?: string
  createBy?: string
  createTime?: string
  updateBy?: string
  updateTime?: string
}

const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()
const rows = ref<Job[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const saving = ref(false)
const editorOpen = ref(false)
const detailOpen = ref(false)
const confirmOpen = ref(false)
const cronOpen = ref(false)
const crontabOpen = ref(false)
const dicts = useDict('sys_job_group', 'sys_job_status')
const confirmAction = ref<'run' | 'delete'>('run')
const current = ref<Job | null>(null)
const formError = ref('')
const filters = reactive({ jobName: '', jobGroup: '', status: '' })
const form = reactive({ jobId: undefined as number | undefined, jobName: '', jobGroup: 'DEFAULT', invokeTarget: '', cronExpression: '0/10 * * * * ?', misfirePolicy: '3', concurrent: '1', status: '1', remark: '' })
const cronPresets = [
  { label: '每 10 秒', description: '用于短周期状态同步', expression: '0/10 * * * * ?' },
  { label: '每 5 分钟', description: '适合轮询和轻量汇总', expression: '0 */5 * * * ?' },
  { label: '每小时整点', description: '小时级周期任务', expression: '0 0 * * * ?' },
  { label: '每天 09:00', description: '每日固定时间运行', expression: '0 0 9 * * ?' },
  { label: '工作日 09:00', description: '周一至周五运行', expression: '0 0 9 ? * MON-FRI' },
  { label: '每月 1 日 00:00', description: '月度结算与归档', expression: '0 0 0 1 * ?' },
]
const editing = computed(() => Boolean(form.jobId))

async function load() {
  loading.value = true
  try { const result = await apiPage<Job>('/monitor/job/list', { pageNum: page.value, pageSize, ...filters }); rows.value = result.rows; total.value = result.total }
  catch (reason) { toast.show('定时任务加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

function resetFilters() { Object.assign(filters, { jobName: '', jobGroup: '', status: '' }); page.value = 1; void load() }
function resetForm() { Object.assign(form, { jobId: undefined, jobName: '', jobGroup: 'DEFAULT', invokeTarget: '', cronExpression: '0/10 * * * * ?', misfirePolicy: '3', concurrent: '1', status: '1', remark: '' }); formError.value = '' }

async function openEditor(row?: Job) {
  resetForm()
  try { if (row) Object.assign(form, await apiData<Job>({ url: `/monitor/job/${row.jobId}`, method: 'GET' })); editorOpen.value = true }
  catch (reason) { toast.show('任务信息加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function save() {
  if (!form.jobName.trim()) { formError.value = '任务名称不能为空'; return }
  if (!form.invokeTarget.trim()) { formError.value = '调用目标不能为空'; return }
  if (!form.cronExpression.trim()) { formError.value = 'Cron 表达式不能为空'; return }
  saving.value = true
  formError.value = ''
  try {
    await apiBody({ url: '/monitor/job', method: editing.value ? 'PUT' : 'POST', data: form })
    editorOpen.value = false
    toast.show(editing.value ? '任务配置已更新' : '任务已创建并加入调度', 'success')
    await load()
  } catch (reason) { formError.value = reason instanceof ApiError ? reason.message : '保存失败' }
  finally { saving.value = false }
}

async function changeStatus(job: Job, enabled: boolean) {
  const previous = job.status
  job.status = enabled ? '0' : '1'
  try { await apiBody({ url: '/monitor/job/changeStatus', method: 'PUT', data: { jobId: job.jobId, status: job.status } }); toast.show(enabled ? '任务已启用' : '任务已暂停', 'success') }
  catch (reason) { job.status = previous; toast.show('状态修改失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function showDetail(job: Job) {
  try { current.value = await apiData<Job>({ url: `/monitor/job/${job.jobId}`, method: 'GET' }); detailOpen.value = true }
  catch (reason) { toast.show('任务详情加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function request(job: Job, action: 'run' | 'delete') { current.value = job; confirmAction.value = action; confirmOpen.value = true }

async function executeConfirm() {
  if (!current.value) return
  try {
    if (confirmAction.value === 'run') await apiBody({ url: '/monitor/job/run', method: 'PUT', data: { jobId: current.value.jobId, jobGroup: current.value.jobGroup } })
    else await apiBody({ url: `/monitor/job/${current.value.jobId}`, method: 'DELETE' })
    confirmOpen.value = false
    toast.show(confirmAction.value === 'run' ? '任务已触发执行' : '任务已删除', 'success')
    if (confirmAction.value === 'delete') await load()
  } catch (reason) { toast.show(confirmAction.value === 'run' ? '任务执行失败' : '任务删除失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function exportJobs() {
  try { await downloadFile('/monitor/job/export', filters, `定时任务_${Date.now()}.xlsx`); toast.show('导出文件已生成', 'success') }
  catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function policy(value: string) { return ({ '0': '默认策略', '1': '立即执行', '2': '执行一次', '3': '放弃执行' } as Record<string, string>)[value] || value }
function chooseCron(expression: string) { form.cronExpression = expression; cronOpen.value = false }

onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader eyebrow="MONITOR / SCHEDULER" title="定时任务" description="管理调度表达式、执行策略和实时运行状态。"><template #actions><Button v-if="auth.can('monitor:job:export')" variant="outline" @click="exportJobs"><Download />导出</Button><Button v-if="auth.can('monitor:job:query')" variant="outline" @click="router.push('/monitor/job-log/index/0')"><History />全部日志</Button><Button v-if="auth.can('monitor:job:add')" @click="openEditor()"><Plus />新增任务</Button></template></PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-[1fr_200px_180px_auto]" @submit.prevent="page = 1; load()"><Input v-model="filters.jobName" placeholder="任务名称" /><Input v-model="filters.jobGroup" placeholder="任务组名" /><select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部状态</option><option value="0">正常</option><option value="1">暂停</option></select><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div></form>

    <DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="px-3 py-3">编号</th><th class="px-3 py-3">任务名称</th><th class="px-3 py-3">任务组</th><th class="min-w-64 px-3 py-3">调用目标</th><th class="px-3 py-3">Cron 表达式</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="row in rows" :key="row.jobId" class="hover:bg-muted/35"><td class="px-3 py-3 font-mono text-xs">#{{ row.jobId }}</td><td class="px-3 py-3"><button class="font-medium hover:text-primary hover:underline" @click="showDetail(row)">{{ row.jobName }}</button></td><td class="px-3 py-3"><DictTag :options="dicts.sys_job_group" :value="row.jobGroup" /></td><td class="max-w-80 truncate px-3 py-3 font-mono text-xs">{{ row.invokeTarget }}</td><td class="whitespace-nowrap px-3 py-3 font-mono text-xs">{{ row.cronExpression }}</td><td class="px-3 py-3"><Switch :model-value="row.status === '0'" :disabled="!auth.can('monitor:job:changeStatus')" @update:model-value="changeStatus(row, $event)" /></td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.createTime) }}</td><td class="px-3 py-2 text-right"><DropdownMenu><template #trigger><Button size="icon" variant="ghost" aria-label="任务操作"><MoreHorizontal /></Button></template><DropdownMenuItem v-if="auth.can('monitor:job:query')" @click="showDetail(row)"><Eye />查看详情</DropdownMenuItem><DropdownMenuItem v-if="auth.can('monitor:job:edit')" @click="openEditor(row)"><Pencil />编辑任务</DropdownMenuItem><DropdownMenuItem v-if="auth.can('monitor:job:changeStatus')" @click="request(row, 'run')"><Play />立即执行</DropdownMenuItem><DropdownMenuItem v-if="auth.can('monitor:job:query')" @click="router.push(`/monitor/job-log/index/${row.jobId}`)"><History />调度日志</DropdownMenuItem><DropdownMenuItem v-if="auth.can('monitor:job:remove')" destructive @click="request(row, 'delete')"><Trash2 />删除任务</DropdownMenuItem></DropdownMenu></td></tr><tr v-if="loading"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取任务列表…</td></tr><tr v-else-if="!rows.length"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无定时任务</td></tr></tbody></DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="editorOpen" :title="editing ? '编辑定时任务' : '新增定时任务'" description="保存前会由服务端校验 Cron 表达式和调用目标白名单。" width="52rem"><form class="space-y-5" @submit.prevent="save"><div class="grid gap-4 sm:grid-cols-2"><label><span class="mb-1.5 block text-xs font-semibold">任务名称 *</span><Input v-model="form.jobName" /></label><label><span class="mb-1.5 block text-xs font-semibold">任务分组 *</span><Input v-model="form.jobGroup" /></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">调用目标 *</span><Input v-model="form.invokeTarget" placeholder="例如 systemTask.cleanup('daily')" /></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">Cron 表达式 *</span><span class="flex gap-2"><Input v-model="form.cronExpression" class="font-mono" /><Button variant="outline" @click="crontabOpen = true"><Clock3 />表达式生成</Button><Button variant="outline" @click="cronOpen = true">常用方案</Button></span></label><label><span class="mb-1.5 block text-xs font-semibold">执行策略</span><select v-model="form.misfirePolicy" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="1">立即执行</option><option value="2">执行一次</option><option value="3">放弃执行</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">并发执行</span><select v-model="form.concurrent" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">允许</option><option value="1">禁止</option></select></label><label v-if="editing"><span class="mb-1.5 block text-xs font-semibold">任务状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">暂停</option></select></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">备注</span><Textarea v-model="form.remark" /></label></div><p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p><div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存任务' }}</Button></div></form></Dialog>

    <Dialog v-model:open="cronOpen" title="Cron 常用方案" description="选择后仍可在任务表单中直接调整表达式。" width="42rem"><div class="grid gap-2 sm:grid-cols-2"><button v-for="preset in cronPresets" :key="preset.expression" class="focus-ring rounded-md border border-border bg-card p-4 text-left hover:border-primary hover:bg-muted" @click="chooseCron(preset.expression)"><span class="font-medium">{{ preset.label }}</span><span class="mt-1 block text-xs text-muted-foreground">{{ preset.description }}</span><code class="mt-3 block text-xs text-primary">{{ preset.expression }}</code></button></div></Dialog>

    <CrontabDialog v-model:open="crontabOpen" :expression="form.cronExpression" @confirm="form.cronExpression = $event" />

    <Dialog v-model:open="detailOpen" title="任务详情" :description="current?.jobName" width="48rem"><div v-if="current" class="space-y-5"><div class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2"><div v-for="item in [{ label: '任务编号', value: `#${current.jobId}` }, { label: '任务分组', value: dictLabel(dicts.sys_job_group, current.jobGroup) }, { label: '运行状态', value: dictLabel(dicts.sys_job_status, current.status) }, { label: '下次执行', value: formatDate(current.nextValidTime) }, { label: '执行策略', value: policy(current.misfirePolicy) }, { label: '并发执行', value: current.concurrent === '0' ? '允许' : '禁止' }, { label: '创建人', value: current.createBy || '—' }, { label: '创建时间', value: formatDate(current.createTime) }]" :key="item.label" class="bg-card p-4"><p class="text-[10px] font-semibold text-muted-foreground">{{ item.label }}</p><p class="mt-1 text-sm font-medium">{{ item.value }}</p></div></div><section><p class="mb-2 text-xs font-semibold">Cron 表达式</p><code class="block rounded-md border border-border bg-muted p-3 text-sm text-primary">{{ current.cronExpression }}</code></section><section><p class="mb-2 text-xs font-semibold">调用目标</p><pre class="scrollbar-thin overflow-x-auto rounded-md bg-[#171918] p-4 text-xs leading-6 text-[#d9ddd7]">{{ current.invokeTarget }}</pre></section><p v-if="current.remark" class="text-sm leading-6 text-muted-foreground">{{ current.remark }}</p></div></Dialog>

    <Dialog v-model:open="confirmOpen" :title="confirmAction === 'run' ? '立即执行任务' : '删除定时任务'" width="28rem"><p class="text-sm leading-6">{{ confirmAction === 'run' ? `确认立即执行一次“${current?.jobName}”？` : `确认删除任务“${current?.jobName}”？相关调度会同步移除。` }}</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="confirmOpen = false">取消</Button><Button :variant="confirmAction === 'delete' ? 'destructive' : 'default'" @click="executeConfirm"><Play v-if="confirmAction === 'run'" /><Trash2 v-else />确认操作</Button></div></Dialog>
  </div>
</template>
