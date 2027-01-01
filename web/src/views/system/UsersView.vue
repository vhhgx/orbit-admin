<script setup lang="ts">
defineOptions({ name: 'UsersView' })
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { CalendarDays, ChevronDown, ChevronRight, Download, Eye, FileSpreadsheet, KeyRound, MoreHorizontal, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2, Upload, UserRound } from 'lucide-vue-next'
import GridHeaders from '@/components/app/GridHeaders.vue'
import GridTools from '@/components/app/GridTools.vue'
import { useGrid } from '@/lib/grid'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Button, Checkbox, DataTableShell, Dialog, DropdownMenu, DropdownMenuItem, Input, Switch } from '@/components/ui'
import { apiBody, apiData, apiPage, ApiError, downloadFile, http } from '@/lib/http'
import { formatDate, initials } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import type { UserSummary } from '@/types/api'

interface TreeNode { id: number; label: string; children?: TreeNode[] }
interface Option { roleId?: number; roleName?: string; postId?: number; postName?: string }
interface UserDetailResponse { data?: UserSummary; roles: Option[]; posts: Option[]; roleIds?: number[]; postIds?: number[] }
interface UserForm {
  userId?: number; deptId?: number; userName: string; nickName: string; password: string; email: string;
  phonenumber: string; sex: string; status: string; roleIds: number[]; postIds: number[]; remark: string
}
interface DataTask { taskId: string; status: string; progress: number; totalCount: number; processedCount: number; successCount: number; failureCount: number; errorMessage?: string; hasErrorFile?: boolean }

const auth = useAuthStore()
const toast = useToastStore()
const loading = ref(false)
const rows = ref<UserSummary[]>([])
const total = ref(0)
const page = ref(1)
const selected = ref<number[]>([])
const deptTree = ref<TreeNode[]>([])
const activeDept = ref<number>()
const editorOpen = ref(false)
const importOpen = ref(false)
const deleteOpen = ref(false)
const detailOpen = ref(false)
const passwordOpen = ref(false)
const detailUser = ref<UserSummary | null>(null)
const pendingDeleteIds = ref<number[]>([])
const passwordTarget = ref<UserSummary | null>(null)
const passwordForm = reactive({ password: '', confirmPassword: '' })
const passwordError = ref('')
const resettingPassword = ref(false)
const saving = ref(false)
const roles = ref<Option[]>([])
const posts = ref<Option[]>([])
const formError = ref('')
const importFile = ref<File | null>(null)
const importInput = ref<HTMLInputElement | null>(null)
const importMode = ref<'sync' | 'async'>('sync')
const updateSupport = ref(false)
const importing = ref(false)
const importMessage = ref('')
const importTask = ref<DataTask | null>(null)
let importPoll: number | undefined
const filters = reactive({ userName: '', phonenumber: '', status: '', beginTime: '', endTime: '' })
const emptyForm = (): UserForm => ({ userName: '', nickName: '', password: '', email: '', phonenumber: '', sex: '0', status: '0', roleIds: [], postIds: [], remark: '' })
const form = reactive<UserForm>(emptyForm())

const flatDepartments = computed(() => {
  const result: Array<TreeNode & { depth: number }> = []
  const walk = (nodes: TreeNode[], depth: number) => nodes.forEach((node) => { result.push({ ...node, depth }); if (node.children) walk(node.children, depth + 1) })
  walk(deptTree.value, 0)
  return result
})

const deptSearch = ref('')
const collapsedDeptIds = ref<number[]>([])
const deptSearching = computed(() => deptSearch.value.trim() !== '')

function filterDeptNodes(nodes: TreeNode[]): TreeNode[] {
  const keyword = deptSearch.value.trim().toLowerCase()
  return nodes.reduce<TreeNode[]>((acc, node) => {
    const children = node.children ? filterDeptNodes(node.children) : undefined
    if (node.label.toLowerCase().includes(keyword) || (children && children.length)) acc.push({ ...node, children })
    return acc
  }, [])
}

interface FlatDeptItem { node: TreeNode; depth: number; hasChildren: boolean; collapsed: boolean }
const visibleDepartments = computed<FlatDeptItem[]>(() => {
  const result: FlatDeptItem[] = []
  const walk = (nodes: TreeNode[], depth: number) => nodes.forEach((node) => {
    const children = node.children ?? []
    const collapsed = !deptSearching.value && collapsedDeptIds.value.includes(node.id)
    result.push({ node, depth, hasChildren: children.length > 0, collapsed })
    if (children.length && !collapsed) walk(children, depth + 1)
  })
  walk(deptSearching.value ? filterDeptNodes(deptTree.value) : deptTree.value, 0)
  return result
})

function toggleDeptExpand(id: number) {
  collapsedDeptIds.value = collapsedDeptIds.value.includes(id)
    ? collapsedDeptIds.value.filter((value) => value !== id)
    : [...collapsedDeptIds.value, id]
}

const grid = useGrid({
  key: 'user',
  columns: () => [
    { key: 'user', label: '用户', sortKey: 'userName' },
    { key: 'dept', label: '部门', sortKey: 'deptName' },
    { key: 'phone', label: '手机' },
    { key: 'status', label: '状态' },
    { key: 'createTime', label: '创建时间', sortKey: 'createTime' },
  ],
  fields: () => [
    { key: 'userName', label: '用户' }, { key: 'phonenumber', label: '手机号' },
    { key: 'status', label: '状态', options: [{ value: '0', label: '正常' }, { value: '1', label: '停用' }] },
    { key: 'beginTime', label: '起始' }, { key: 'endTime', label: '截止' },
    { key: 'dept', label: '部门', options: visibleDepartments.value.map(item => ({ value: String(item.node.id), label: item.node.label })) },
  ],
  read: () => ({ ...filters, dept: String(activeDept.value || '') }),
  write: ({ dept, ...values }) => { Object.assign(filters, values); activeDept.value = Number(dept) || undefined },
  reload: () => { page.value = 1; selected.value = []; void load() },
})
const visibleUserColumns = computed(() => grid.shown)
const userColumnVisible = (key: string) => !grid.layout.hidden.includes(key)
const selectableRows = computed(() => rows.value.filter((row) => row.userId !== 1 && row.userId !== auth.user?.userId))
const allSelected = computed(() => selectableRows.value.length > 0 && selectableRows.value.every((row) => selected.value.includes(row.userId)))
const pendingDeleteUsers = computed(() => rows.value.filter((row) => pendingDeleteIds.value.includes(row.userId)))

async function load() {
  loading.value = true
  try {
    const result = await apiPage<UserSummary>('/system/user/list', {
      pageNum: page.value,
      pageSize: grid.layout.size,
      ...grid.sortParams,
      deptId: activeDept.value,
      userName: filters.userName,
      phonenumber: filters.phonenumber,
      status: filters.status,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    })
    rows.value = result.rows
    total.value = result.total
    page.value = Math.min(page.value, Math.max(1, Math.ceil(result.total / grid.layout.size)))
    selected.value = selected.value.filter((id) => rows.value.some((row) => row.userId === id))
  } catch (reason) { toast.show('用户列表加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

async function loadDepartments() {
  deptTree.value = await apiData<TreeNode[]>({ url: '/system/user/deptTree', method: 'GET' })
}

function resetFilters() {
  Object.assign(filters, { userName: '', phonenumber: '', status: '', beginTime: '', endTime: '' }); activeDept.value = undefined; page.value = 1; void load()
}

async function openEditor(user?: UserSummary) {
  formError.value = ''
  const body = await apiBody<UserDetailResponse>({ url: user ? `/system/user/${user.userId}` : '/system/user/', method: 'GET' })
  roles.value = body.roles || []
  posts.value = body.posts || []
  Object.assign(form, emptyForm(), user ? body.data : {}, { password: '', roleIds: body.roleIds || [], postIds: body.postIds || [] })
  editorOpen.value = true
}

function toggleArray(values: number[], value: number, checked: boolean) {
  const index = values.indexOf(value)
  if (checked && index === -1) values.push(value)
  if (!checked && index !== -1) values.splice(index, 1)
}

async function save() {
  formError.value = ''
  if (!form.deptId) { formError.value = '请选择归属部门'; return }
  if (!form.userName.trim() || !form.nickName.trim()) { formError.value = '用户名称和昵称不能为空'; return }
  if (!form.userId && form.password.length < 5) { formError.value = '新用户密码至少 5 位'; return }
  saving.value = true
  try {
    const payload = { ...form, password: form.password || undefined }
    await apiBody({ url: '/system/user', method: form.userId ? 'PUT' : 'POST', data: payload })
    editorOpen.value = false
    toast.show(form.userId ? '用户资料已更新' : '用户已创建', 'success')
    await load()
  } catch (reason) { formError.value = reason instanceof ApiError ? reason.message : '保存失败' }
  finally { saving.value = false }
}

async function changeStatus(user: UserSummary, enabled: boolean) {
  const previous = user.status
  user.status = enabled ? '0' : '1'
  try { await apiBody({ url: '/system/user/changeStatus', method: 'PUT', data: { userId: user.userId, status: user.status } }); toast.show('用户状态已更新', 'success') }
  catch (reason) { user.status = previous; toast.show('状态更新失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function requestDelete(value: UserSummary | number[]) {
  const ids = Array.isArray(value) ? value : [value.userId]
  pendingDeleteIds.value = ids.filter((id) => id !== 1 && id !== auth.user?.userId)
  if (pendingDeleteIds.value.length) deleteOpen.value = true
}

async function removeUsers() {
  if (!pendingDeleteIds.value.length) return
  try {
    await apiBody({ url: `/system/user/${pendingDeleteIds.value.join(',')}`, method: 'DELETE' })
    deleteOpen.value = false
    selected.value = []
    toast.show(`已删除 ${pendingDeleteIds.value.length} 个用户`, 'success')
    await load()
  }
  catch (reason) { toast.show('删除失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function openResetPassword(user: UserSummary) {
  passwordTarget.value = user
  Object.assign(passwordForm, { password: '', confirmPassword: '' })
  passwordError.value = ''
  passwordOpen.value = true
}

async function submitResetPassword() {
  passwordError.value = ''
  if (!passwordTarget.value) return
  if (passwordForm.password.length < 5 || passwordForm.password.length > 20) { passwordError.value = '密码长度必须为 5 至 20 位'; return }
  if (passwordForm.password !== passwordForm.confirmPassword) { passwordError.value = '两次输入的密码不一致'; return }
  resettingPassword.value = true
  try {
    await apiBody({ url: '/system/user/resetPwd', method: 'PUT', data: { userId: passwordTarget.value.userId, password: passwordForm.password } })
    passwordOpen.value = false
    toast.show('密码已重置', 'success')
  } catch (reason) {
    passwordError.value = reason instanceof Error ? reason.message : '密码重置失败'
  } finally {
    resettingPassword.value = false
  }
}

async function openDetail(user: UserSummary) {
  try {
    const body = await apiBody<UserDetailResponse>({ url: `/system/user/${user.userId}`, method: 'GET' })
    detailUser.value = body.data || user
    detailOpen.value = true
  } catch (reason) {
    toast.show('用户详情加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

const exporting = ref(false)
async function enqueueExport() {
  if (exporting.value) return
  exporting.value = true
  try {
    await apiData({
      url: '/system/dataTask/user/export', method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: { ...filters, deptId: activeDept.value || undefined, ...grid.sortParams },
    })
    toast.show('用户导出已加入任务中心', 'success')
    window.dispatchEvent(new Event('open-data-tasks'))
  } catch (e) { toast.show('创建导出任务失败', 'error', e instanceof Error ? e.message : '') }
  finally { exporting.value = false }
}

async function exportUsers() {
  try {
    await downloadFile('/system/user/export', {
      userName: filters.userName,
      phonenumber: filters.phonenumber,
      status: filters.status,
      deptId: activeDept.value,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    }, `用户数据_${Date.now()}.xlsx`)
    toast.show('导出文件已生成', 'success')
  }
  catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function downloadImportTemplate() {
  try { await downloadFile('/system/user/importTemplate', {}, '用户导入模板.xlsx') }
  catch (reason) { toast.show('模板下载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function openImport() {
  if (importing.value) { importOpen.value = true; return }
  importFile.value = null
  importMessage.value = ''
  importTask.value = null
  updateSupport.value = false
  importOpen.value = true
}

function chooseImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  importTask.value = null
  importFile.value = file && /\.xlsx$/i.test(file.name) ? file : null
  importMessage.value = file && !importFile.value ? '请选择 .xlsx 格式的文件' : ''
  input.value = ''
}

function stopImportPoll() { if (importPoll !== undefined) window.clearInterval(importPoll); importPoll = undefined }

async function refreshImportTask() {
  if (!importTask.value) return
  try {
    importTask.value = await apiData<DataTask>({ url: `/system/dataTask/${importTask.value.taskId}`, method: 'GET' })
    if (['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(importTask.value.status)) {
      stopImportPoll()
      importing.value = false
      importMessage.value = importTask.value.status === 'SUCCEEDED'
        ? `导入完成：成功 ${importTask.value.successCount} 条`
        : importTask.value.status === 'PARTIAL'
          ? `部分完成：成功 ${importTask.value.successCount} 条，失败 ${importTask.value.failureCount} 条`
          : importTask.value.errorMessage || '后台导入未完成'
      await load()
    }
  } catch (reason) { stopImportPoll(); importing.value = false; importMessage.value = reason instanceof Error ? reason.message : '任务状态读取失败' }
}

async function submitImport() {
  if (importing.value) return
  if (!importFile.value) { importMessage.value = '请选择 Excel 文件'; return }
  importing.value = true
  importMessage.value = ''
  const data = new FormData()
  data.append('file', importFile.value)
  data.append('updateSupport', String(updateSupport.value))
  try {
    if (importMode.value === 'sync') {
      const response = await http.post('/system/user/importData', data)
      importMessage.value = response.data.msg || '导入完成'
      importing.value = false
      await load()
    } else {
      const response = await http.post('/system/dataTask/user/import', data, { headers: { 'Idempotency-Key': crypto.randomUUID() } })
      importTask.value = response.data.data as DataTask
      await refreshImportTask()
      if (importing.value) importPoll = window.setInterval(() => void refreshImportTask(), 1000)
    }
  } catch (reason) { importing.value = false; importMessage.value = reason instanceof Error ? reason.message : '导入失败' }
}

async function downloadTaskErrors() {
  if (!importTask.value?.taskId) return
  try {
    const response = await http.get(`/system/dataTask/${importTask.value.taskId}/download`, { params: { kind: 'error' }, responseType: 'blob' })
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(response.data)
    anchor.download = '用户导入失败明细.xlsx'
    anchor.click()
    URL.revokeObjectURL(anchor.href)
  } catch (reason) { toast.show('错误文件下载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function toggleSelected(id: number, checked: boolean) {
  if (checked && !selected.value.includes(id)) selected.value.push(id)
  if (!checked) selected.value = selected.value.filter((value) => value !== id)
}

function togglePage(checked: boolean) {
  const pageIds = selectableRows.value.map((row) => row.userId)
  selected.value = checked
    ? [...new Set([...selected.value, ...pageIds])]
    : selected.value.filter((id) => !pageIds.includes(id))
}

onMounted(async () => { await Promise.all([loadDepartments(), load()]) })
onBeforeUnmount(stopImportPoll)
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader eyebrow="SYSTEM / IDENTITY" title="用户管理" description="维护账号、组织归属、岗位角色与访问状态。">
      <template #actions>
        <Button v-if="auth.can('system:user:remove')" variant="outline" class="text-destructive" :disabled="!selected.length" @click="requestDelete(selected)"><Trash2 />批量删除</Button>
        <Button v-if="auth.can('system:user:import')" variant="outline" @click="openImport"><Upload />导入</Button>
        <Button v-if="auth.can('system:user:export')" variant="outline" @click="exportUsers"><Download />导出</Button>
        <Button v-if="auth.can('system:user:export')" variant="outline" :disabled="exporting" @click="enqueueExport">后台导出</Button>
        <Button v-if="auth.can('system:user:add')" @click="openEditor()"><Plus />新增用户</Button>
      </template>
    </PageHeader>

    <section class="grid gap-5 xl:grid-cols-[220px_minmax(0,1fr)]">
      <aside class="border-y border-border bg-card py-3">
        <div class="flex items-center justify-between px-3 pb-3"><p class="text-xs font-semibold">组织筛选</p><button class="text-xs text-primary" @click="activeDept = undefined; load()">全部</button></div>
        <div class="px-3 pb-2">
          <span class="relative block"><Search class="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input v-model="deptSearch" placeholder="请输入部门名称" aria-label="搜索部门" class="h-8 pl-8 text-xs" /></span>
        </div>
        <div class="max-h-[640px] overflow-y-auto px-2">
          <div v-for="item in visibleDepartments" :key="item.node.id" class="flex h-8 w-full items-center rounded pr-2 text-xs hover:bg-muted" :class="activeDept === item.node.id && 'bg-foreground text-background hover:bg-foreground'" :style="{ paddingLeft: `${4 + item.depth * 14}px` }">
            <button v-if="item.hasChildren" type="button" class="grid size-5 shrink-0 place-items-center" :aria-label="item.collapsed ? `展开${item.node.label}` : `折叠${item.node.label}`" @click="toggleDeptExpand(item.node.id)"><ChevronDown v-if="!item.collapsed" class="size-3.5" /><ChevronRight v-else class="size-3.5" /></button>
            <span v-else class="size-5 shrink-0" />
            <button type="button" class="min-w-0 flex-1 truncate text-left" @click="activeDept = item.node.id; page = 1; load()">{{ item.node.label }}</button>
          </div>
          <p v-if="!visibleDepartments.length" class="px-2 py-3 text-xs text-muted-foreground">没有匹配的部门</p>
        </div>
      </aside>

      <div class="min-w-0 space-y-4">
        <form class="grid gap-3 border-y border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_150px_160px_160px_auto]" @submit.prevent="page = 1; load()">
          <Input v-model="filters.userName" placeholder="用户名称" />
          <Input v-model="filters.phonenumber" placeholder="手机号码" />
          <select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部状态</option><option value="0">正常</option><option value="1">停用</option></select>
          <label class="relative"><CalendarDays class="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input v-model="filters.beginTime" type="date" aria-label="创建开始日期" class="pl-9" /></label>
          <label class="relative"><CalendarDays class="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input v-model="filters.endTime" type="date" aria-label="创建结束日期" class="pl-9" /></label>
          <div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button type="button" variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div>
        </form>

        <GridTools :grid="grid">{{ selected.length ? `本页已选择 ${selected.length} 项，翻页会清除选择` : `当前显示 ${rows.length} 项` }}</GridTools>
        <DataTableShell :class="grid.layout.compact ? 'grid-compact' : ''">
          <thead class="border-b border-border bg-muted/60 text-[11px] uppercase text-muted-foreground"><tr><th class="w-10 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页用户" @update:model-value="togglePage" /></th><GridHeaders :grid="grid" /><th class="w-14 px-3 py-3 text-right">操作</th></tr></thead>
          <tbody class="divide-y divide-border">
            <tr v-for="row in rows" :key="row.userId" class="hover:bg-muted/35">
              <td class="px-3 py-3"><Checkbox :model-value="selected.includes(row.userId)" :disabled="row.userId === 1 || row.userId === auth.user?.userId" :aria-label="`选择用户${row.userName}`" @update:model-value="toggleSelected(row.userId, $event)" /></td>
              <td v-if="userColumnVisible('user')" :style="grid.style('user')" class="px-3 py-3"><div class="flex items-center gap-3"><span class="grid size-8 place-items-center rounded bg-foreground text-[10px] font-bold text-white">{{ initials(row.nickName) }}</span><div><button v-if="auth.can('system:user:query')" class="font-medium hover:text-primary hover:underline" @click="openDetail(row)">{{ row.nickName }}</button><p v-else class="font-medium">{{ row.nickName }}</p><p class="mt-0.5 text-xs text-muted-foreground">{{ row.userName }} · #{{ row.userId }}</p></div></div></td>
              <td v-if="userColumnVisible('dept')" :style="grid.style('dept')" class="px-3 py-3 text-sm">{{ row.dept?.deptName || '—' }}</td>
              <td v-if="userColumnVisible('phone')" :style="grid.style('phone')" class="px-3 py-3 text-sm text-muted-foreground">{{ row.phonenumber || '—' }}</td>
              <td v-if="userColumnVisible('status')" :style="grid.style('status')" class="px-3 py-3"><Switch :model-value="row.status === '0'" :disabled="row.userId === 1 || !auth.can('system:user:edit')" @update:model-value="changeStatus(row, $event)" /></td>
              <td v-if="userColumnVisible('createTime')" :style="grid.style('createTime')" class="px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.createTime) }}</td>
              <td class="px-3 py-3 text-right">
                <DropdownMenu>
                  <template #trigger><Button variant="ghost" size="icon" class="size-8" :aria-label="`操作 ${row.userName}`"><MoreHorizontal /></Button></template>
                  <DropdownMenuItem v-if="auth.isOwner" @click="$router.push({ path: '/delivery/access', query: { account: row.userName } })"><ShieldCheck />权限解释</DropdownMenuItem>
                  <DropdownMenuItem v-if="auth.can('system:user:query')" @click="openDetail(row)"><Eye />查看详情</DropdownMenuItem>
                  <DropdownMenuItem v-if="auth.can('system:user:edit') && row.userId !== 1" @click="openEditor(row)"><Pencil />编辑资料</DropdownMenuItem>
                  <DropdownMenuItem v-if="auth.can('system:user:resetPwd') && row.userId !== 1 && row.userId !== auth.user?.userId" @click="openResetPassword(row)"><KeyRound />重置密码</DropdownMenuItem>
                  <DropdownMenuItem v-if="auth.can('system:user:edit') && row.userId !== 1" @click="$router.push(`/system/user-auth/role/${row.userId}`)"><ShieldCheck />分配角色</DropdownMenuItem>
                  <DropdownMenuItem v-if="auth.can('system:user:remove') && row.userId !== 1 && row.userId !== auth.user?.userId" destructive @click="requestDelete(row)"><Trash2 />删除用户</DropdownMenuItem>
                </DropdownMenu>
              </td>
            </tr>
            <tr v-if="!loading && !rows.length"><td :colspan="visibleUserColumns.length + 2" class="px-4 py-14 text-center text-sm text-muted-foreground"><UserRound class="mx-auto mb-2 size-6 opacity-40" />没有符合条件的用户</td></tr>
            <tr v-if="loading"><td :colspan="visibleUserColumns.length + 2" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取用户数据…</td></tr>
          </tbody>
        </DataTableShell>
        <PaginationControls :page="page" :page-size="grid.layout.size" :total="total" @change="page = $event; load()" />
      </div>
    </section>

    <Dialog v-model:open="editorOpen" :title="form.userId ? '编辑用户' : '新增用户'" description="账号权限由角色和岗位共同决定。" width="52rem">
      <form class="space-y-5" @submit.prevent="save">
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">用户昵称 *</span><Input v-model="form.nickName" placeholder="用于界面显示" /></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">归属部门 *</span><select v-model="form.deptId" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option :value="undefined" disabled>请选择部门</option><option v-for="dept in flatDepartments" :key="dept.id" :value="dept.id">{{ '　'.repeat(dept.depth) }}{{ dept.label }}</option></select></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">用户名称 *</span><Input v-model="form.userName" :disabled="Boolean(form.userId)" placeholder="登录账号" /></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">登录密码 {{ form.userId ? '' : '*' }}</span><Input v-model="form.password" type="password" :placeholder="form.userId ? '留空表示不修改' : '至少 5 位'" /></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">手机号码</span><Input v-model="form.phonenumber" placeholder="11 位手机号码" /></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">邮箱</span><Input v-model="form.email" type="email" placeholder="name@example.com" /></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">性别</span><select v-model="form.sex" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">男</option><option value="1">女</option><option value="2">未知</option></select></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">账号状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">停用</option></select></label>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <fieldset class="rounded-md border border-border p-3"><legend class="px-1 text-xs font-semibold">岗位</legend><div class="grid gap-2 pt-1"><Checkbox v-for="post in posts" :key="post.postId" :model-value="form.postIds.includes(post.postId!)" :label="post.postName" @update:model-value="toggleArray(form.postIds, post.postId!, $event)" /></div></fieldset>
          <fieldset class="rounded-md border border-border p-3"><legend class="px-1 text-xs font-semibold">角色</legend><div class="grid gap-2 pt-1"><Checkbox v-for="role in roles" :key="role.roleId" :model-value="form.roleIds.includes(role.roleId!)" :label="role.roleName" @update:model-value="toggleArray(form.roleIds, role.roleId!, $event)" /></div></fieldset>
        </div>
        <label class="block"><span class="mb-1.5 block text-xs font-semibold">备注</span><Input v-model="form.remark" placeholder="可选说明" /></label>
        <p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button type="button" variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存用户' }}</Button></div>
      </form>
    </Dialog>

    <Dialog v-model:open="detailOpen" title="用户详情" :description="detailUser ? `${detailUser.userName} · #${detailUser.userId}` : undefined" width="44rem">
      <div v-if="detailUser" class="space-y-5">
        <div class="flex items-center gap-4 border-b border-border pb-5"><span class="grid size-12 place-items-center rounded-md bg-foreground text-sm font-bold text-white">{{ initials(detailUser.nickName) }}</span><div><p class="font-display text-lg font-semibold">{{ detailUser.nickName }}</p><p class="mt-1 text-xs text-muted-foreground">{{ detailUser.status === '0' ? '账号正常' : '账号已停用' }}</p></div></div>
        <dl class="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <div><dt class="text-xs text-muted-foreground">归属部门</dt><dd class="mt-1 font-medium">{{ detailUser.dept?.deptName || '—' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">角色</dt><dd class="mt-1 font-medium">{{ detailUser.roles?.map((role) => role.roleName).join('、') || '未分配' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">手机号码</dt><dd class="mt-1">{{ detailUser.phonenumber || '—' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">电子邮箱</dt><dd class="mt-1 break-all">{{ detailUser.email || '—' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">最后登录 IP</dt><dd class="mt-1 font-mono text-xs">{{ detailUser.loginIp || '—' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">最后登录时间</dt><dd class="mt-1">{{ formatDate(detailUser.loginDate) }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">创建人</dt><dd class="mt-1">{{ detailUser.createBy || '—' }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">创建时间</dt><dd class="mt-1">{{ formatDate(detailUser.createTime) }}</dd></div>
          <div class="sm:col-span-2"><dt class="text-xs text-muted-foreground">备注</dt><dd class="mt-1 whitespace-pre-wrap">{{ detailUser.remark || '—' }}</dd></div>
        </dl>
      </div>
    </Dialog>

    <Dialog v-model:open="passwordOpen" title="重置密码" :description="passwordTarget ? `为 ${passwordTarget.userName} 设置新的登录密码` : undefined" width="30rem">
      <form class="space-y-4" @submit.prevent="submitResetPassword">
        <label class="block"><span class="mb-1.5 block text-xs font-semibold">新密码</span><Input v-model="passwordForm.password" type="password" autocomplete="new-password" placeholder="5 至 20 位" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-semibold">确认新密码</span><Input v-model="passwordForm.confirmPassword" type="password" autocomplete="new-password" placeholder="再次输入新密码" /></label>
        <p v-if="passwordError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ passwordError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="passwordOpen = false">取消</Button><Button type="submit" :disabled="resettingPassword"><KeyRound />{{ resettingPassword ? '提交中…' : '确认重置' }}</Button></div>
      </form>
    </Dialog>

    <Dialog v-model:open="deleteOpen" :title="pendingDeleteIds.length > 1 ? '批量删除用户' : '删除用户'" description="此操作会移除账号及其授权关系。" width="30rem">
      <p class="text-sm leading-6">确认删除 <strong>{{ pendingDeleteIds.length }}</strong> 个用户？</p>
      <p v-if="pendingDeleteUsers.length" class="mt-2 max-h-24 overflow-y-auto rounded-md bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground">{{ pendingDeleteUsers.map((user) => `${user.nickName}（${user.userName}）`).join('、') }}</p>
      <div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="deleteOpen = false">取消</Button><Button variant="destructive" @click="removeUsers"><Trash2 />确认删除</Button></div>
    </Dialog>

    <Dialog v-model:open="importOpen" title="导入用户" description="使用标准模板批量创建或更新系统账号。" width="40rem">
      <div class="space-y-5">
        <div class="grid grid-cols-2 gap-2"><button type="button" :disabled="importing" class="focus-ring rounded-md border p-3 text-left" :class="importMode === 'sync' ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'" @click="importMode = 'sync'"><strong class="block text-sm">同步导入</strong><span class="mt-1 block text-xs text-muted-foreground">适合少量数据，等待结果后返回</span></button><button type="button" :disabled="importing" class="focus-ring rounded-md border p-3 text-left" :class="importMode === 'async' ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'" @click="importMode = 'async'"><strong class="block text-sm">后台导入</strong><span class="mt-1 block text-xs text-muted-foreground">适合大文件，实时显示任务进度</span></button></div>
        <input ref="importInput" :disabled="importing" type="file" accept=".xlsx" class="hidden" @change="chooseImportFile" />
        <button type="button" :disabled="importing" class="focus-ring flex min-h-28 w-full items-center justify-center rounded-md border border-dashed border-input bg-muted/30 p-5 text-center hover:border-primary hover:bg-muted" @click="importInput?.click()"><span><FileSpreadsheet class="mx-auto size-6 text-primary" /><strong class="mt-2 block text-sm">{{ importFile?.name || '选择 Excel 文件' }}</strong><span class="mt-1 block text-xs text-muted-foreground">仅支持 .xlsx</span></span></button>
        <div class="flex flex-wrap items-center justify-between gap-3"><Checkbox v-model="updateSupport" :disabled="importing" label="更新已经存在的用户数据" /><Button variant="ghost" size="sm" @click="downloadImportTemplate"><Download />下载标准模板</Button></div>
        <div v-if="importTask" class="rounded-md border border-border bg-muted/35 p-4"><div class="flex items-center justify-between text-xs"><span>任务 {{ importTask.taskId.slice(0, 8) }}</span><span>{{ importTask.progress || 0 }}%</span></div><div class="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary"><div class="h-full bg-accent transition-[width]" :style="{ width: `${importTask.progress || 0}%` }" /></div><p class="mt-2 text-xs text-muted-foreground">已处理 {{ importTask.processedCount || 0 }} / {{ importTask.totalCount || 0 }}，成功 {{ importTask.successCount || 0 }}，失败 {{ importTask.failureCount || 0 }}</p></div>
        <pre v-if="importMessage" class="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border p-3 text-xs leading-5" :class="importTask?.status === 'FAILED' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-border bg-muted/35'">{{ importMessage }}</pre>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button v-if="importTask?.hasErrorFile" variant="outline" @click="downloadTaskErrors"><Download />失败明细</Button><Button variant="outline" :disabled="importing" @click="importOpen = false">关闭</Button><Button :disabled="importing || !importFile" @click="submitImport"><Upload />{{ importing ? '处理中…' : '开始导入' }}</Button></div>
      </div>
    </Dialog>
  </div>
</template>
