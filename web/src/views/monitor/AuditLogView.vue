<script setup lang="ts">
defineOptions({ name: 'AuditLogView' })
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { Clipboard, Download, Eraser, Eye, LockOpen, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import DictTag from '@/components/app/DictTag.vue'
import { Button, Checkbox, DataTableShell, Dialog, Input } from '@/components/ui'
import { dictLabel, useDict } from '@/composables/useDict'
import { apiBody, apiPage, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

type Kind = 'operation' | 'login'
interface AuditLog {
  operId?: number
  infoId?: number
  title?: string
  businessType?: string | number
  method?: string
  requestMethod?: string
  operatorType?: string
  operName?: string
  deptName?: string
  operUrl?: string
  operIp?: string
  operLocation?: string
  operParam?: string
  jsonResult?: string
  errorMsg?: string
  operTime?: string
  costTime?: number
  userName?: string
  ipaddr?: string
  loginLocation?: string
  browser?: string
  os?: string
  msg?: string
  loginTime?: string
  status: string | number
}

const props = defineProps<{ kind: Kind }>()
const auth = useAuthStore()
const toast = useToastStore()
const dicts = useDict('sys_oper_type', 'sys_common_status')
const rows = ref<AuditLog[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const selected = reactive(new Set<number>())
const detailOpen = ref(false)
const detail = ref<AuditLog | null>(null)
const confirmOpen = ref(false)
const action = ref<'delete' | 'clean' | 'unlock'>('delete')
const pendingIds = ref<number[]>([])
const unlockName = ref('')
const filters = reactive({ title: '', operName: '', operIp: '', businessType: '', userName: '', ipaddr: '', status: '', beginTime: '', endTime: '' })
const definition = computed(() => props.kind === 'operation'
  ? { title: '操作日志', eyebrow: 'AUDIT / OPERATIONS', description: '追踪写操作、请求参数、执行结果和服务耗时。', endpoint: '/monitor/operlog', permission: 'monitor:operlog', idKey: 'operId' as const }
  : { title: '登录日志', eyebrow: 'AUDIT / SESSIONS', description: '查看登录来源、终端环境、认证结果并解除账户锁定。', endpoint: '/monitor/logininfor', permission: 'monitor:logininfor', idKey: 'infoId' as const })
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.has(rowId(row))))

function rowId(row: AuditLog) { return Number(row[definition.value.idKey]) }
function statusOk(row: AuditLog) { return String(row.status) === '0' }

async function load() {
  loading.value = true
  try {
    const params: Record<string, unknown> = { pageNum: page.value, pageSize, status: filters.status || undefined, 'params[beginTime]': filters.beginTime || undefined, 'params[endTime]': filters.endTime || undefined }
    if (props.kind === 'operation') Object.assign(params, { title: filters.title || undefined, operName: filters.operName || undefined, operIp: filters.operIp || undefined, businessType: filters.businessType || undefined })
    else Object.assign(params, { userName: filters.userName || undefined, ipaddr: filters.ipaddr || undefined })
    const result = await apiPage<AuditLog>(`${definition.value.endpoint}/list`, params)
    rows.value = result.rows
    total.value = result.total
    selected.clear()
  } catch (reason) { toast.show(`${definition.value.title}加载失败`, 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

function reset() { Object.keys(filters).forEach((key) => { filters[key as keyof typeof filters] = '' }); page.value = 1; void load() }
function toggle(id: number, checked: boolean) { if (checked) selected.add(id); else selected.delete(id) }
function togglePage(checked: boolean) { rows.value.forEach((row) => checked ? selected.add(rowId(row)) : selected.delete(rowId(row))) }
function showDetail(row: AuditLog) { detail.value = row; detailOpen.value = true }

function requestDelete(ids: number[]) { pendingIds.value = ids; action.value = 'delete'; confirmOpen.value = true }
function requestClean() { pendingIds.value = []; action.value = 'clean'; confirmOpen.value = true }
function requestUnlock(row: AuditLog) { unlockName.value = row.userName || ''; action.value = 'unlock'; confirmOpen.value = true }

async function executeAction() {
  try {
    if (action.value === 'unlock') await apiBody({ url: `${definition.value.endpoint}/unlock/${encodeURIComponent(unlockName.value)}`, method: 'GET' })
    else await apiBody({ url: action.value === 'clean' ? `${definition.value.endpoint}/clean` : `${definition.value.endpoint}/${pendingIds.value.join(',')}`, method: 'DELETE' })
    confirmOpen.value = false
    toast.show(action.value === 'unlock' ? `用户 ${unlockName.value} 已解锁` : action.value === 'clean' ? '日志已清空' : '日志已删除', 'success')
    if (action.value !== 'unlock') await load()
  } catch (reason) { toast.show('操作失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function exportLogs() {
  const data: Record<string, unknown> = { status: filters.status, 'params[beginTime]': filters.beginTime, 'params[endTime]': filters.endTime }
  if (props.kind === 'operation') Object.assign(data, { title: filters.title, operName: filters.operName, operIp: filters.operIp, businessType: filters.businessType })
  else Object.assign(data, { userName: filters.userName, ipaddr: filters.ipaddr })
  try { await downloadFile(`${definition.value.endpoint}/export`, data, `${definition.value.title}_${Date.now()}.xlsx`); toast.show('导出文件已生成', 'success') }
  catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function businessType(value: unknown) { return dictLabel(dicts.sys_oper_type, value) }
function prettyJson(value?: string) { if (!value) return '无数据'; try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value } }
async function copy(value?: string) { try { await navigator.clipboard.writeText(prettyJson(value)); toast.show('已复制到剪贴板', 'success') } catch { toast.show('复制失败', 'error') } }

watch(() => props.kind, () => { page.value = 1; reset() })
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1700px] space-y-6">
    <PageHeader :eyebrow="definition.eyebrow" :title="definition.title" :description="definition.description"><template #actions><Button v-if="auth.can(`${definition.permission}:export`)" variant="outline" @click="exportLogs"><Download />导出</Button><Button v-if="auth.can(`${definition.permission}:remove`)" variant="outline" class="text-destructive" :disabled="!selected.size" @click="requestDelete([...selected])"><Trash2 />批量删除</Button><Button v-if="auth.can(`${definition.permission}:remove`)" variant="destructive" @click="requestClean"><Eraser />清空日志</Button></template></PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-2 xl:grid-cols-[repeat(5,minmax(130px,1fr))_auto]" @submit.prevent="page = 1; load()">
      <template v-if="kind === 'operation'"><Input v-model="filters.title" placeholder="系统模块" /><Input v-model="filters.operName" placeholder="操作人员" /><Input v-model="filters.operIp" placeholder="操作地址" /></template><template v-else><Input v-model="filters.userName" placeholder="用户名称" /><Input v-model="filters.ipaddr" placeholder="登录地址" /></template>
      <select v-if="kind === 'operation'" v-model="filters.businessType" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部操作类型</option><option v-for="(label, value) in { 1: '新增', 2: '修改', 3: '删除', 4: '授权', 5: '导出', 6: '导入', 7: '强退', 8: '生成代码', 9: '清空数据' }" :key="value" :value="value">{{ label }}</option></select>
      <select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部结果</option><option value="0">正常</option><option value="1">{{ kind === 'operation' ? '异常' : '失败' }}</option></select><Input v-model="filters.beginTime" type="date" aria-label="开始日期" /><Input v-model="filters.endTime" type="date" aria-label="结束日期" /><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="reset"><RefreshCw />重置</Button></div>
    </form>

    <DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><template v-if="kind === 'operation'"><th class="px-3 py-3">编号</th><th class="px-3 py-3">系统模块</th><th class="px-3 py-3">操作类型</th><th class="px-3 py-3">操作人员</th><th class="px-3 py-3">操作地址</th><th class="px-3 py-3">结果</th><th class="px-3 py-3">操作时间</th><th class="px-3 py-3">耗时</th><th class="px-3 py-3 text-right">操作</th></template><template v-else><th class="px-3 py-3">编号</th><th class="px-3 py-3">用户名称</th><th class="px-3 py-3">地址</th><th class="px-3 py-3">登录地点</th><th class="px-3 py-3">操作系统</th><th class="px-3 py-3">浏览器</th><th class="px-3 py-3">结果</th><th class="px-3 py-3">描述</th><th class="px-3 py-3">访问时间</th><th class="px-3 py-3 text-right">操作</th></template></tr></thead><tbody class="divide-y divide-border"><tr v-for="row in rows" :key="rowId(row)" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(rowId(row))" :aria-label="`选择日志${rowId(row)}`" @update:model-value="toggle(rowId(row), $event)" /></td><template v-if="kind === 'operation'"><td class="px-3 py-3 font-mono text-xs">#{{ row.operId }}</td><td class="px-3 py-3 font-medium">{{ row.title }}</td><td class="px-3 py-3"><DictTag :options="dicts.sys_oper_type" :value="row.businessType" /></td><td class="px-3 py-3">{{ row.operName || '—' }}</td><td class="px-3 py-3">{{ row.operIp || '—' }}</td><td class="px-3 py-3"><DictTag :options="dicts.sys_common_status" :value="row.status" /></td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.operTime) }}</td><td class="px-3 py-3">{{ row.costTime || 0 }} ms</td><td class="px-3 py-2 text-right"><Button size="icon" variant="ghost" aria-label="查看日志详情" @click="showDetail(row)"><Eye /></Button></td></template><template v-else><td class="px-3 py-3 font-mono text-xs">#{{ row.infoId }}</td><td class="px-3 py-3 font-medium">{{ row.userName }}</td><td class="px-3 py-3">{{ row.ipaddr }}</td><td class="px-3 py-3">{{ row.loginLocation || '—' }}</td><td class="px-3 py-3">{{ row.os || '—' }}</td><td class="px-3 py-3">{{ row.browser || '—' }}</td><td class="px-3 py-3"><DictTag :options="dicts.sys_common_status" :value="row.status" /></td><td class="max-w-60 truncate px-3 py-3 text-muted-foreground">{{ row.msg || '—' }}</td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.loginTime) }}</td><td class="px-3 py-2 text-right"><Button v-if="auth.can('monitor:logininfor:unlock')" size="sm" variant="ghost" @click="requestUnlock(row)"><LockOpen />解锁</Button></td></template></tr><tr v-if="loading"><td colspan="11" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取审计日志…</td></tr><tr v-else-if="!rows.length"><td colspan="11" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无日志数据</td></tr></tbody></DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="detailOpen" title="操作日志详情" :description="detail ? `${detail.title} · #${detail.operId}` : undefined" width="56rem"><div v-if="detail" class="space-y-5"><div class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2"><div v-for="item in [{ label: '操作模块', value: detail.title }, { label: '业务类型', value: businessType(detail.businessType) }, { label: '操作人员', value: detail.operName }, { label: '所属部门', value: detail.deptName || '—' }, { label: '操作地址', value: `${detail.operIp || '—'} ${detail.operLocation || ''}` }, { label: '操作时间', value: formatDate(detail.operTime) }, { label: '请求方式', value: detail.requestMethod }, { label: '消耗时间', value: `${detail.costTime || 0} ms` }]" :key="item.label" class="bg-card p-4"><p class="text-[10px] font-semibold text-muted-foreground">{{ item.label }}</p><p class="mt-1 text-sm font-medium">{{ item.value }}</p></div></div><section><p class="mb-2 text-xs font-semibold">请求地址</p><code class="block rounded-md border border-border bg-muted p-3 text-xs">{{ detail.requestMethod }} {{ detail.operUrl }}</code><p class="mt-2 font-mono text-xs text-muted-foreground">{{ detail.method }}</p></section><section v-for="block in [{ label: '请求参数', value: detail.operParam }, { label: '返回参数', value: detail.jsonResult }]" :key="block.label"><div class="mb-2 flex items-center justify-between"><p class="text-xs font-semibold">{{ block.label }}</p><Button size="sm" variant="ghost" @click="copy(block.value)"><Clipboard />复制</Button></div><pre class="scrollbar-thin max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[#171918] p-4 text-xs leading-6 text-[#d9ddd7]">{{ prettyJson(block.value) }}</pre></section><section v-if="!statusOk(detail)"><p class="mb-2 text-xs font-semibold text-destructive">异常信息</p><pre class="whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">{{ detail.errorMsg || '未返回异常信息' }}</pre></section></div></Dialog>

    <Dialog v-model:open="confirmOpen" :title="action === 'unlock' ? '解锁账户' : action === 'clean' ? '清空日志' : '删除日志'" width="28rem"><p class="text-sm leading-6">{{ action === 'unlock' ? `确认解除用户“${unlockName}”的登录锁定？` : action === 'clean' ? `确认清空全部${definition.title}？此操作不可撤销。` : `确认删除选中的 ${pendingIds.length} 条日志？` }}</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="confirmOpen = false">取消</Button><Button :variant="action === 'unlock' ? 'default' : 'destructive'" @click="executeAction"><LockOpen v-if="action === 'unlock'" /><Trash2 v-else />确认操作</Button></div></Dialog>
  </div>
</template>
