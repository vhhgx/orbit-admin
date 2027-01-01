<script setup lang="ts">
defineOptions({ name: 'RolesView' })
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronRight,
  Download,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Badge, Button, Checkbox, DataTableShell, Dialog, DropdownMenu, DropdownMenuItem, Input, Switch, Textarea } from '@/components/ui'
import { apiBody, apiData, apiPage, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface Role {
  roleId: number
  roleName: string
  roleKey: string
  roleSort: number
  dataScope: string
  status: string
  menuCheckStrictly: boolean
  deptCheckStrictly: boolean
  remark?: string
  createTime?: string | number
}

interface TreeNode {
  id: number
  label: string
  disabled?: boolean
  children?: TreeNode[]
}

interface FlatNode extends TreeNode {
  depth: number
  parentId?: number
  hasChildren: boolean
}

const auth = useAuthStore()
const toast = useToastStore()
const rows = ref<Role[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const selected = ref<number[]>([])
const filters = reactive({ roleName: '', roleKey: '', status: '', beginTime: '', endTime: '' })

const editorOpen = ref(false)
const scopeOpen = ref(false)
const deleteOpen = ref(false)
const saving = ref(false)
const savingScope = ref(false)
const removing = ref(false)
const formError = ref('')
const scopeError = ref('')
const pendingDeleteIds = ref<number[]>([])

const menuTree = ref<TreeNode[]>([])
const deptTree = ref<TreeNode[]>([])
const expandedMenus = ref(new Set<number>())
const expandedDepts = ref(new Set<number>())

const form = reactive({
  roleId: undefined as number | undefined,
  roleName: '',
  roleKey: '',
  roleSort: 1,
  status: '0',
  menuCheckStrictly: true,
  deptCheckStrictly: true,
  menuIds: [] as number[],
  remark: '',
})

const scope = reactive({ roleId: 0, roleName: '', dataScope: '1', deptIds: [] as number[] })

const flatMenus = computed(() => flatten(menuTree.value))
const flatDepts = computed(() => flatten(deptTree.value))
const visibleMenus = computed(() => visibleTree(menuTree.value, expandedMenus.value))
const visibleDepts = computed(() => visibleTree(deptTree.value, expandedDepts.value))
const selectableRows = computed(() => rows.value.filter((role) => role.roleId !== 1))
const allSelected = computed(() => selectableRows.value.length > 0 && selectableRows.value.every((role) => selected.value.includes(role.roleId)))
const allMenusSelected = computed(() => flatMenus.value.length > 0 && flatMenus.value.every((node) => form.menuIds.includes(node.id)))
const allDeptsSelected = computed(() => flatDepts.value.length > 0 && flatDepts.value.filter((node) => !node.disabled).every((node) => scope.deptIds.includes(node.id)))
const pendingDeleteRoles = computed(() => rows.value.filter((role) => pendingDeleteIds.value.includes(role.roleId)))

function flatten(nodes: TreeNode[], depth = 0, parentId?: number): FlatNode[] {
  return nodes.flatMap((node) => [
    { ...node, depth, parentId, hasChildren: Boolean(node.children?.length) },
    ...flatten(node.children || [], depth + 1, node.id),
  ])
}

function visibleTree(nodes: TreeNode[], expanded: Set<number>, depth = 0, parentId?: number): FlatNode[] {
  return nodes.flatMap((node) => {
    const current: FlatNode = { ...node, depth, parentId, hasChildren: Boolean(node.children?.length) }
    if (!node.children?.length || !expanded.has(node.id)) return [current]
    return [current, ...visibleTree(node.children, expanded, depth + 1, node.id)]
  })
}

function expandAll(kind: 'menu' | 'dept', checked: boolean) {
  const nodes = kind === 'menu' ? flatMenus.value : flatDepts.value
  const target = kind === 'menu' ? expandedMenus : expandedDepts
  target.value = checked ? new Set(nodes.filter((node) => node.hasChildren).map((node) => node.id)) : new Set()
}

function toggleExpanded(kind: 'menu' | 'dept', id: number) {
  const target = kind === 'menu' ? expandedMenus : expandedDepts
  const next = new Set(target.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  target.value = next
}

function descendantIds(tree: TreeNode[], id: number): number[] {
  const node = findNode(tree, id)
  if (!node) return []
  return (node.children || []).flatMap((child) => [child.id, ...descendantIds(tree, child.id)])
}

function findNode(nodes: TreeNode[], id: number): TreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findNode(node.children || [], id)
    if (found) return found
  }
  return undefined
}

function parentIdOf(nodes: FlatNode[], id: number) {
  return nodes.find((node) => node.id === id)?.parentId
}

function setSelection(values: number[], id: number, checked: boolean) {
  const index = values.indexOf(id)
  if (checked && index === -1) values.push(id)
  if (!checked && index !== -1) values.splice(index, 1)
}

function toggleMenu(id: number, checked: boolean) {
  setSelection(form.menuIds, id, checked)
  if (!form.menuCheckStrictly) return

  for (const descendant of descendantIds(menuTree.value, id)) setSelection(form.menuIds, descendant, checked)
  let parentId = parentIdOf(flatMenus.value, id)
  while (parentId !== undefined) {
    if (checked) setSelection(form.menuIds, parentId, true)
    else {
      const hasSelectedChild = descendantIds(menuTree.value, parentId).some((childId) => form.menuIds.includes(childId))
      if (!hasSelectedChild) setSelection(form.menuIds, parentId, false)
    }
    parentId = parentIdOf(flatMenus.value, parentId)
  }
}

function menuIndeterminate(id: number) {
  const descendants = descendantIds(menuTree.value, id)
  if (!descendants.length) return false
  const selectedCount = descendants.filter((childId) => form.menuIds.includes(childId)).length
  return selectedCount > 0 && selectedCount < descendants.length
}

function toggleAllMenus(checked: boolean) {
  form.menuIds = checked ? flatMenus.value.map((node) => node.id) : []
}

function toggleDept(id: number, checked: boolean) {
  setSelection(scope.deptIds, id, checked)
}

function toggleAllDepts(checked: boolean) {
  scope.deptIds = checked ? flatDepts.value.filter((node) => !node.disabled).map((node) => node.id) : []
}

function toggleSelected(id: number, checked: boolean) {
  setSelection(selected.value, id, checked)
}

function togglePage(checked: boolean) {
  const ids = selectableRows.value.map((role) => role.roleId)
  selected.value = checked
    ? [...new Set([...selected.value, ...ids])]
    : selected.value.filter((id) => !ids.includes(id))
}

async function load() {
  loading.value = true
  try {
    const result = await apiPage<Role>('/system/role/list', {
      pageNum: page.value,
      pageSize,
      roleName: filters.roleName,
      roleKey: filters.roleKey,
      status: filters.status,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    })
    rows.value = result.rows
    total.value = result.total
    selected.value = selected.value.filter((id) => rows.value.some((role) => role.roleId === id))
  } catch (reason) {
    toast.show('角色列表加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    loading.value = false
  }
}

function resetFilters() {
  Object.assign(filters, { roleName: '', roleKey: '', status: '', beginTime: '', endTime: '' })
  page.value = 1
  void load()
}

async function openEditor(role?: Role) {
  formError.value = ''
  Object.assign(form, {
    roleId: undefined,
    roleName: '',
    roleKey: '',
    roleSort: 1,
    status: '0',
    menuCheckStrictly: true,
    deptCheckStrictly: true,
    menuIds: [],
    remark: '',
  })
  try {
    if (role) {
      const [detail, tree] = await Promise.all([
        apiData<Role>({ url: `/system/role/${role.roleId}`, method: 'GET' }),
        apiBody<{ menus: TreeNode[]; checkedKeys: number[] }>({ url: `/system/menu/roleMenuTreeselect/${role.roleId}`, method: 'GET' }),
      ])
      Object.assign(form, detail, { menuIds: tree.checkedKeys || [] })
      menuTree.value = tree.menus || []
    } else {
      menuTree.value = await apiData<TreeNode[]>({ url: '/system/menu/treeselect', method: 'GET' })
    }
    expandAll('menu', true)
    editorOpen.value = true
  } catch (reason) {
    toast.show('角色配置加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

interface Preview { members: number; affected: number; added: string[]; removed: string[] }
const preview = ref<Preview>()
watch([form, editorOpen], () => { preview.value = undefined }, { deep: true })

async function save() {
  formError.value = ''
  if (!form.roleName.trim()) { formError.value = '角色名称不能为空'; return }
  if (!form.roleKey.trim()) { formError.value = '权限字符不能为空'; return }
  if (!Number.isFinite(Number(form.roleSort))) { formError.value = '显示顺序必须是数字'; return }
  saving.value = true
  try {
    if (auth.isOwner && !preview.value) {
      preview.value = await apiData<Preview>({ url: '/atelier/role-preview', method: 'POST', data: form })
      return
    }
    await apiBody({ url: '/system/role', method: form.roleId ? 'PUT' : 'POST', data: { ...form, roleSort: Number(form.roleSort) } })
    editorOpen.value = false
    toast.show(form.roleId ? '角色已更新' : '角色已创建', 'success')
    await load()
  } catch (reason) {
    formError.value = reason instanceof Error ? reason.message : '保存失败'
  } finally {
    saving.value = false
  }
}

async function openScope(role: Role) {
  scopeError.value = ''
  try {
    const body = await apiBody<{ depts: TreeNode[]; checkedKeys: number[] }>({ url: `/system/role/deptTree/${role.roleId}`, method: 'GET' })
    deptTree.value = body.depts || []
    Object.assign(scope, { roleId: role.roleId, roleName: role.roleName, dataScope: role.dataScope, deptIds: body.checkedKeys || [] })
    expandAll('dept', true)
    scopeOpen.value = true
  } catch (reason) {
    toast.show('数据权限加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

async function saveScope() {
  scopeError.value = ''
  savingScope.value = true
  try {
    await apiBody({ url: '/system/role/dataScope', method: 'PUT', data: scope })
    scopeOpen.value = false
    toast.show('数据权限已更新', 'success')
    await load()
  } catch (reason) {
    scopeError.value = reason instanceof Error ? reason.message : '保存失败'
  } finally {
    savingScope.value = false
  }
}

async function changeStatus(role: Role, enabled: boolean) {
  const previous = role.status
  role.status = enabled ? '0' : '1'
  try {
    await apiBody({ url: '/system/role/changeStatus', method: 'PUT', data: { roleId: role.roleId, status: role.status } })
    toast.show('角色状态已更新', 'success')
  } catch (reason) {
    role.status = previous
    toast.show('状态更新失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

function requestDelete(value: Role | number[]) {
  const ids = Array.isArray(value) ? value : [value.roleId]
  pendingDeleteIds.value = ids.filter((id) => id !== 1)
  if (pendingDeleteIds.value.length) deleteOpen.value = true
}

async function remove() {
  if (!pendingDeleteIds.value.length) return
  removing.value = true
  try {
    await apiBody({ url: `/system/role/${pendingDeleteIds.value.join(',')}`, method: 'DELETE' })
    deleteOpen.value = false
    selected.value = []
    toast.show(`已删除 ${pendingDeleteIds.value.length} 个角色`, 'success')
    await load()
  } catch (reason) {
    toast.show('角色删除失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    removing.value = false
  }
}

async function exportRoles() {
  try {
    await downloadFile('/system/role/export', {
      roleName: filters.roleName,
      roleKey: filters.roleKey,
      status: filters.status,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    }, `角色数据_${Date.now()}.xlsx`)
    toast.show('导出文件已生成', 'success')
  } catch (reason) {
    toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1500px] space-y-6">
    <PageHeader eyebrow="SYSTEM / AUTHORIZATION" title="角色管理" description="配置角色菜单权限、数据范围和账号分配。">
      <template #actions>
        <Button v-if="auth.can('system:role:remove')" variant="outline" class="text-destructive" :disabled="!selected.length" @click="requestDelete(selected)"><Trash2 />批量删除</Button>
        <Button v-if="auth.can('system:role:export')" variant="outline" @click="exportRoles"><Download />导出</Button>
        <Button v-if="auth.can('system:role:add')" @click="openEditor()"><Plus />新增角色</Button>
      </template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_160px_160px_160px_auto]" @submit.prevent="page = 1; load()">
      <Input v-model="filters.roleName" placeholder="角色名称" />
      <Input v-model="filters.roleKey" placeholder="权限字符" />
      <select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部状态</option><option value="0">正常</option><option value="1">停用</option></select>
      <Input v-model="filters.beginTime" type="date" aria-label="创建开始日期" />
      <Input v-model="filters.endTime" type="date" aria-label="创建结束日期" />
      <div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div>
    </form>

    <div class="flex min-h-8 items-center justify-between"><p class="text-xs text-muted-foreground">{{ selected.length ? `已选择 ${selected.length} 项` : `当前显示 ${rows.length} 项` }}</p></div>

    <DataTableShell>
      <thead class="border-b border-border bg-muted/60 text-[11px] uppercase text-muted-foreground">
        <tr><th class="w-10 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页角色" @update:model-value="togglePage" /></th><th class="px-3 py-3">编号</th><th class="px-3 py-3">角色名称</th><th class="px-3 py-3">权限字符</th><th class="px-3 py-3">数据范围</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th></tr>
      </thead>
      <tbody class="divide-y divide-border">
        <tr v-for="role in rows" :key="role.roleId" class="hover:bg-muted/35">
          <td class="px-3 py-3"><Checkbox :model-value="selected.includes(role.roleId)" :disabled="role.roleId === 1" :aria-label="`选择角色${role.roleName}`" @update:model-value="toggleSelected(role.roleId, $event)" /></td>
          <td class="px-3 py-3 font-mono text-xs">#{{ role.roleId }}</td>
          <td class="px-3 py-3 font-medium">{{ role.roleName }}</td>
          <td class="px-3 py-3 font-mono text-xs">{{ role.roleKey }}</td>
          <td class="px-3 py-3"><Badge variant="outline">{{ ({ '1': '全部数据', '2': '自定数据', '3': '本部门', '4': '本部门及以下', '5': '仅本人' } as Record<string,string>)[role.dataScope] || '未设置' }}</Badge></td>
          <td class="px-3 py-3"><Switch :model-value="role.status === '0'" :disabled="role.roleId === 1 || !auth.can('system:role:edit')" @update:model-value="changeStatus(role, $event)" /></td>
          <td class="px-3 py-3 text-xs text-muted-foreground">{{ formatDate(role.createTime) }}</td>
          <td class="px-3 py-3 text-right">
            <DropdownMenu>
              <template #trigger><Button variant="ghost" size="icon" :aria-label="`操作角色${role.roleName}`"><MoreHorizontal /></Button></template>
              <DropdownMenuItem v-if="role.roleId !== 1 && auth.can('system:role:edit')" @click="openEditor(role)"><Pencil />编辑菜单权限</DropdownMenuItem>
              <DropdownMenuItem v-if="role.roleId !== 1 && auth.can('system:role:edit')" @click="openScope(role)"><ShieldCheck />数据权限</DropdownMenuItem>
              <DropdownMenuItem v-if="auth.can('system:role:edit')" @click="$router.push(`/system/role-auth/user/${role.roleId}`)"><Users />分配用户</DropdownMenuItem>
              <DropdownMenuItem v-if="role.roleId !== 1 && auth.can('system:role:remove')" destructive @click="requestDelete(role)"><Trash2 />删除角色</DropdownMenuItem>
            </DropdownMenu>
          </td>
        </tr>
        <tr v-if="loading"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground"><LoaderCircle class="mx-auto mb-2 size-5 animate-spin" />正在读取角色数据…</td></tr>
        <tr v-else-if="!rows.length"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground"><ShieldCheck class="mx-auto mb-2 size-6 opacity-40" />没有符合条件的角色</td></tr>
      </tbody>
    </DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="editorOpen" :title="form.roleId ? '编辑角色' : '新增角色'" description="勾选该角色可访问的菜单和操作权限。" width="58rem">
      <form class="space-y-5" @submit.prevent="save">
        <div class="grid gap-4 sm:grid-cols-3">
          <label><span class="mb-1 block text-xs font-semibold">角色名称 *</span><Input v-model="form.roleName" /></label>
          <label><span class="mb-1 block text-xs font-semibold">权限字符 *</span><Input v-model="form.roleKey" /></label>
          <label><span class="mb-1 block text-xs font-semibold">显示顺序</span><Input v-model="form.roleSort" type="number" min="0" /></label>
          <label><span class="mb-1 block text-xs font-semibold">角色状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">停用</option></select></label>
        </div>

        <div class="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-border py-3">
          <Checkbox v-model="form.menuCheckStrictly" label="菜单父子联动" />
          <Checkbox v-model="form.deptCheckStrictly" label="部门父子联动" />
          <Checkbox :model-value="expandedMenus.size > 0" label="展开菜单树" @update:model-value="expandAll('menu', $event)" />
          <Checkbox :model-value="allMenusSelected" label="全选菜单" @update:model-value="toggleAllMenus" />
        </div>

        <fieldset class="max-h-80 overflow-y-auto rounded-md border border-border p-3">
          <legend class="px-1 text-xs font-semibold">菜单权限</legend>
          <div class="grid gap-1.5 pt-1 sm:grid-cols-2">
            <div v-for="node in visibleMenus" :key="node.id" class="flex min-h-7 items-center" :style="{ paddingLeft: `${node.depth * 18}px` }">
              <button v-if="node.hasChildren" type="button" class="focus-ring mr-1 grid size-6 place-items-center rounded hover:bg-muted" :aria-label="expandedMenus.has(node.id) ? `折叠${node.label}` : `展开${node.label}`" @click="toggleExpanded('menu', node.id)"><ChevronDown v-if="expandedMenus.has(node.id)" class="size-3.5" /><ChevronRight v-else class="size-3.5" /></button>
              <span v-else class="mr-1 size-6" />
              <Checkbox :model-value="form.menuIds.includes(node.id) && !menuIndeterminate(node.id)" :indeterminate="menuIndeterminate(node.id)" :label="node.label" @update:model-value="toggleMenu(node.id, $event)" />
            </div>
          </div>
        </fieldset>

        <label><span class="mb-1 block text-xs font-semibold">备注</span><Textarea v-model="form.remark" /></label>
        <section v-if="preview" class="space-y-2 rounded border border-border bg-muted p-4 text-sm" aria-live="polite">
          <strong>关联 {{ preview.members }} 名有效成员，预计 {{ preview.affected }} 人的操作权限变化</strong>
          <p class="break-all text-xs text-accent">新增　{{ preview.added.join('、') || '无' }}</p>
          <p class="break-all text-xs text-destructive">移除　{{ preview.removed.join('、') || '无' }}</p>
          <p class="rh-hint">按操作权限计算，已排除其他角色重复授予的权限。数据范围和应用开通状态请在权限解释中核对。</p>
        </section>
        <p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '处理中…' : !auth.isOwner ? '保存角色' : preview ? '确认保存角色' : '预览授权变更' }}</Button></div>
      </form>
    </Dialog>

    <Dialog v-model:open="scopeOpen" title="数据权限" :description="scope.roleName" width="44rem">
      <div class="space-y-5">
        <label><span class="mb-1 block text-xs font-semibold">权限范围</span><select v-model="scope.dataScope" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="1">全部数据权限</option><option value="2">自定义数据权限</option><option value="3">本部门数据权限</option><option value="4">本部门及以下数据权限</option><option value="5">仅本人数据权限</option></select></label>
        <template v-if="scope.dataScope === '2'">
          <div class="flex gap-6 border-y border-border py-3"><Checkbox :model-value="expandedDepts.size > 0" label="展开部门树" @update:model-value="expandAll('dept', $event)" /><Checkbox :model-value="allDeptsSelected" label="全选部门" @update:model-value="toggleAllDepts" /></div>
          <fieldset class="max-h-72 overflow-y-auto rounded-md border border-border p-3">
            <legend class="px-1 text-xs font-semibold">部门范围</legend>
            <div class="grid gap-1.5 pt-1 sm:grid-cols-2">
              <div v-for="node in visibleDepts" :key="node.id" class="flex min-h-7 items-center" :style="{ paddingLeft: `${node.depth * 18}px` }">
                <button v-if="node.hasChildren" type="button" class="focus-ring mr-1 grid size-6 place-items-center rounded hover:bg-muted" @click="toggleExpanded('dept', node.id)"><ChevronDown v-if="expandedDepts.has(node.id)" class="size-3.5" /><ChevronRight v-else class="size-3.5" /></button><span v-else class="mr-1 size-6" />
                <Checkbox :model-value="scope.deptIds.includes(node.id)" :disabled="node.disabled" :label="node.label" @update:model-value="toggleDept(node.id, $event)" />
              </div>
            </div>
          </fieldset>
        </template>
        <p v-if="scopeError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ scopeError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="scopeOpen = false">取消</Button><Button :disabled="savingScope" @click="saveScope">{{ savingScope ? '保存中…' : '保存范围' }}</Button></div>
      </div>
    </Dialog>

    <Dialog v-model:open="deleteOpen" :title="pendingDeleteIds.length > 1 ? '批量删除角色' : '删除角色'" description="已分配用户的角色无法删除。" width="30rem">
      <p class="text-sm">确认删除 <strong>{{ pendingDeleteIds.length }}</strong> 个角色？</p>
      <p v-if="pendingDeleteRoles.length" class="mt-2 max-h-24 overflow-y-auto rounded-md bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground">{{ pendingDeleteRoles.map((role) => `${role.roleName}（${role.roleKey}）`).join('、') }}</p>
      <div class="mt-6 flex justify-end gap-2"><Button variant="outline" :disabled="removing" @click="deleteOpen = false">取消</Button><Button variant="destructive" :disabled="removing" @click="remove"><Trash2 />{{ removing ? '删除中…' : '确认删除' }}</Button></div>
    </Dialog>
  </div>
</template>
