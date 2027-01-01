<script setup lang="ts">
defineOptions({ name: 'TreeResourceView' })
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import IconSelect from '@/components/app/IconSelect.vue'
import { Badge, Button, DataTableShell, Dialog, Input } from '@/components/ui'
import { menuPath, pageCatalog, publicationIssue } from '../../../../src/shared/page-catalog'
import { resolveIconOrDefault } from '@/config/icons'
import { apiBody, apiData, ApiError } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

type ResourceKind = 'menu' | 'dept'
type Row = Record<string, unknown> & { children?: Row[] }
interface FlatRow { row: Row; depth: number; hasChildren: boolean }
interface ResourceDefinition {
  title: string
  eyebrow: string
  description: string
  endpoint: string
  idKey: 'menuId' | 'deptId'
  nameKey: 'menuName' | 'deptName'
  permission: 'system:menu' | 'system:dept'
}

const props = defineProps<{ resource: ResourceKind }>()
const definitions: Record<ResourceKind, ResourceDefinition> = {
  menu: {
    title: '菜单管理',
    eyebrow: 'SYSTEM / NAVIGATION',
    description: '维护页面入口、路由层级和按钮权限标识。',
    endpoint: '/system/menu',
    idKey: 'menuId',
    nameKey: 'menuName',
    permission: 'system:menu',
  },
  dept: {
    title: '部门管理',
    eyebrow: 'SYSTEM / ORGANIZATION',
    description: '维护组织层级、负责人和部门可用状态。',
    endpoint: '/system/dept',
    idKey: 'deptId',
    nameKey: 'deptName',
    permission: 'system:dept',
  },
}

const definition = computed(() => definitions[props.resource])
const auth = useAuthStore()
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const rows = ref<Row[]>([])
const parentRows = ref<Row[]>([])
const expanded = reactive(new Set<number>())
const filters = reactive({ name: '', status: '' })
const editorOpen = ref(false)
const deleteOpen = ref(false)
const pendingDelete = ref<Row | null>(null)
const formError = ref('')
const form = reactive<Record<string, unknown>>({})
const previewPath = computed(() => menuPath({ ...form, path: form.path }, parentRows.value))
const isInternalPage = computed(() => props.resource === 'menu' && form.menuType === 'C' && String(form.isFrame) !== '0')
const pageIssue = computed(() => {
  if (!isInternalPage.value || form.publishTarget === 'official') return ''
  const conflict = parentRows.value.some(row => row.menuType === 'C' && row.menuId !== form.menuId &&
    menuPath({ ...row, path: row.path }, parentRows.value).toLowerCase() === previewPath.value.toLowerCase())
  return conflict ? '页面路径已被其他菜单使用' : publicationIssue(String(form.component || ''), previewPath.value)
})

function diagnose(row: Row) {
  if (row.menuType !== 'C' || String(row.isFrame) === '0') return ''
  if (row.publishTarget === 'official') return '仅官方前端'
  const path = menuPath({ ...row, path: row.path }, rows.value)
  return path && publicationIssue(String(row.component || ''), path) ? '揽星未接入，请检查路径或组件' : ''
}

function rowId(row: Row): number { return Number(row[definition.value.idKey]) }
function rowName(row: Row): string { return String(row[definition.value.nameKey] || '') }

function buildTree(items: Row[]): Row[] {
  const map = new Map<number, Row>()
  for (const source of items) map.set(rowId(source), { ...source, children: [] })
  const roots: Row[] = []
  for (const item of map.values()) {
    const parent = map.get(Number(item.parentId || 0))
    if (parent && parent !== item) parent.children?.push(item)
    else roots.push(item)
  }
  const sort = (nodes: Row[]) => {
    nodes.sort((a, b) => Number(a.orderNum || 0) - Number(b.orderNum || 0))
    nodes.forEach((node) => sort(node.children || []))
  }
  sort(roots)
  return roots
}

function flatten(nodes: Row[], depth = 0, onlyVisible = true): FlatRow[] {
  const result: FlatRow[] = []
  for (const row of nodes) {
    const children = row.children || []
    result.push({ row, depth, hasChildren: children.length > 0 })
    if (children.length && (!onlyVisible || expanded.has(rowId(row)))) result.push(...flatten(children, depth + 1, onlyVisible))
  }
  return result
}

const tree = computed(() => buildTree(rows.value))
const visibleRows = computed(() => flatten(tree.value))
const parentOptions = computed(() => flatten(buildTree(parentRows.value), 0, false))
const allExpanded = computed(() => {
  const branchIds = flatten(tree.value, 0, false).filter((item) => item.hasChildren).map((item) => rowId(item.row))
  return branchIds.length > 0 && branchIds.every((id) => expanded.has(id))
})

function defaultForm(parentId = 0) {
  if (props.resource === 'menu') {
    return {
      menuId: undefined,
      publishTarget: 'atelier',
      parentId,
      menuName: '',
      icon: '#',
      menuType: 'M',
      orderNum: 0,
      isFrame: '1',
      isCache: '0',
      visible: '0',
      status: '0',
      path: '',
      component: '',
      routeName: '',
      perms: '',
      query: '',
      remark: '',
    }
  }
  return { deptId: undefined, parentId, deptName: '', orderNum: 0, leader: '', phone: '', email: '', status: '0' }
}

async function load() {
  loading.value = true
  try {
    rows.value = await apiData<Row[]>({
      url: `${definition.value.endpoint}/list`,
      method: 'GET',
      params: { [definition.value.nameKey]: filters.name || undefined, status: filters.status || undefined },
    })
    if (!expanded.size) flatten(buildTree(rows.value), 0, false).filter((item) => item.depth === 0).forEach((item) => expanded.add(rowId(item.row)))
  } catch (reason) {
    toast.show(`${definition.value.title}加载失败`, 'error', reason instanceof Error ? reason.message : undefined)
  } finally { loading.value = false }
}

function resetFilters() { filters.name = ''; filters.status = ''; void load() }

function toggleExpanded(id: number) {
  if (expanded.has(id)) expanded.delete(id)
  else expanded.add(id)
}

function toggleAll() {
  if (allExpanded.value) expanded.clear()
  else flatten(tree.value, 0, false).filter((item) => item.hasChildren).forEach((item) => expanded.add(rowId(item.row)))
}

async function loadParentOptions(editingId?: number) {
  const url = props.resource === 'dept' && editingId
    ? `${definition.value.endpoint}/list/exclude/${editingId}`
    : `${definition.value.endpoint}/list`
  parentRows.value = await apiData<Row[]>({ url, method: 'GET' })
}

async function openEditor(row?: Row, asChild = false) {
  formError.value = ''
  try {
    const editingId = row && !asChild ? rowId(row) : undefined
    await loadParentOptions(editingId)
    Object.keys(form).forEach((key) => delete form[key])
    Object.assign(form, defaultForm(asChild && row ? rowId(row) : 0))
    if (editingId) {
      const detail = await apiData<Row>({ url: `${definition.value.endpoint}/${editingId}`, method: 'GET' })
      Object.assign(form, detail || row)
      if (props.resource === 'menu') form.publishTarget = detail?.publishTarget || 'shared'
    }
    editorOpen.value = true
  } catch (reason) {
    toast.show('无法打开编辑器', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

function validateForm(): string {
  if (!String(form[definition.value.nameKey] || '').trim()) return `${props.resource === 'menu' ? '菜单' : '部门'}名称不能为空`
  if (form.orderNum === '' || form.orderNum === undefined) return '显示顺序不能为空'
  if (props.resource === 'menu' && form.menuType !== 'F' && !String(form.path || '').trim()) return '路由地址不能为空'
  if (props.resource === 'menu' && form.isFrame === '0' && !/^https?:\/\//i.test(String(form.path || ''))) return '外链地址必须以 http:// 或 https:// 开头'
  return ''
}

async function save() {
  formError.value = validateForm() || pageIssue.value
  if (formError.value) return
  saving.value = true
  try {
    const editing = Boolean(form[definition.value.idKey])
    await apiBody({ url: definition.value.endpoint, method: editing ? 'PUT' : 'POST', data: form })
    editorOpen.value = false
    toast.show(editing ? '信息已更新' : '节点已创建', 'success')
    await load()
    if (props.resource === 'menu') await auth.hydrate()
  } catch (reason) {
    formError.value = reason instanceof ApiError ? reason.message : '保存失败'
  } finally { saving.value = false }
}

function requestDelete(row: Row) { pendingDelete.value = row; deleteOpen.value = true }

async function remove() {
  if (!pendingDelete.value) return
  try {
    await apiBody({ url: `${definition.value.endpoint}/${rowId(pendingDelete.value)}`, method: 'DELETE' })
    deleteOpen.value = false
    if (props.resource === 'menu') await auth.hydrate()
    toast.show('节点已删除', 'success')
    await load()
  } catch (reason) { toast.show('删除失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function saveSort() {
  const flat = flatten(tree.value, 0, false).map((item) => item.row)
  try {
    await apiBody({
      url: `${definition.value.endpoint}/updateSort`,
      method: 'PUT',
      data: {
        [`${props.resource === 'menu' ? 'menu' : 'dept'}Ids`]: flat.map(rowId).join(','),
        orderNums: flat.map((row) => Number(row.orderNum || 0)).join(','),
      },
    })
    toast.show('显示顺序已保存', 'success')
    await load()
  } catch (reason) { toast.show('排序保存失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function menuTypeLabel(value: unknown) {
  return ({ M: '目录', C: '菜单', F: '按钮' } as Record<string, string>)[String(value)] || '未知'
}

watch(() => props.resource, () => {
  filters.name = ''
  filters.status = ''
  expanded.clear()
  rows.value = []
  void load()
})
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader :eyebrow="definition.eyebrow" :title="definition.title" :description="definition.description">
      <template #actions>
        <Button variant="outline" @click="toggleAll"><ChevronsUpDown />{{ allExpanded ? '全部折叠' : '全部展开' }}</Button>
        <Button v-if="auth.can(`${definition.permission}:edit`)" variant="outline" @click="saveSort"><Save />保存排序</Button>
        <Button v-if="auth.can(`${definition.permission}:add`)" @click="openEditor()"><Plus />新增{{ resource === 'menu' ? '菜单' : '部门' }}</Button>
      </template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-[minmax(180px,1fr)_180px_auto]" @submit.prevent="load">
      <Input v-model="filters.name" :placeholder="`${resource === 'menu' ? '菜单' : '部门'}名称`" />
      <select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm">
        <option value="">全部状态</option><option value="0">正常</option><option value="1">停用</option>
      </select>
      <div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button type="button" variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div>
    </form>

    <DataTableShell>
      <thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground">
        <tr>
          <th class="min-w-[250px] px-3 py-3">{{ resource === 'menu' ? '菜单名称' : '部门名称' }}</th>
          <template v-if="resource === 'menu'"><th class="px-3 py-3">类型</th><th class="min-w-44 px-3 py-3">权限标识</th><th class="min-w-40 px-3 py-3">组件路径</th></template>
          <template v-else><th class="px-3 py-3">负责人</th><th class="px-3 py-3">联系电话</th><th class="px-3 py-3">邮箱</th></template>
          <th class="w-28 px-3 py-3">排序</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border">
        <tr v-for="item in visibleRows" :key="rowId(item.row)" class="hover:bg-muted/35">
          <td class="px-3 py-3 font-medium">
            <div class="flex items-center gap-1.5" :style="{ paddingLeft: `${item.depth * 22}px` }">
              <button v-if="item.hasChildren" type="button" class="focus-ring grid size-6 shrink-0 place-items-center rounded hover:bg-muted" :aria-label="expanded.has(rowId(item.row)) ? '折叠' : '展开'" @click="toggleExpanded(rowId(item.row))">
                <ChevronDown v-if="expanded.has(rowId(item.row))" class="size-3.5" /><ChevronRight v-else class="size-3.5" />
              </button>
              <span v-else class="block size-6 shrink-0" />
              <component :is="resolveIconOrDefault(String(item.row.icon || ''))" v-if="resource === 'menu' && item.row.menuType !== 'F'" class="size-4 shrink-0 text-muted-foreground" />
              <span class="truncate">{{ rowName(item.row) }}</span>
              <Badge v-if="resource === 'menu' && String(item.row.isFrame ?? '1') === '0'" variant="outline" class="ml-1 shrink-0">外链</Badge>
            </div>
          </td>
          <template v-if="resource === 'menu'"><td class="px-3 py-3"><Badge variant="outline">{{ menuTypeLabel(item.row.menuType) }}</Badge></td><td class="px-3 py-3 font-mono text-xs">{{ item.row.perms || '—' }}</td><td class="px-3 py-3 font-mono text-xs text-muted-foreground">{{ item.row.component || item.row.path || '—' }}<span v-if="diagnose(item.row)" class="block text-xs text-primary">{{ diagnose(item.row) }}</span></td></template>
          <template v-else><td class="px-3 py-3">{{ item.row.leader || '—' }}</td><td class="px-3 py-3">{{ item.row.phone || '—' }}</td><td class="px-3 py-3">{{ item.row.email || '—' }}</td></template>
          <td class="px-3 py-2"><Input v-model="item.row.orderNum as number" type="number" class="w-20" :disabled="!auth.can(`${definition.permission}:edit`)" /></td>
          <td class="px-3 py-3"><Badge :variant="item.row.status === '0' ? 'success' : 'neutral'">{{ item.row.status === '0' ? '正常' : '停用' }}</Badge></td>
          <td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(item.row.createTime as string) }}</td>
          <td class="px-3 py-2"><div class="flex justify-end gap-1"><Button v-if="auth.can(`${definition.permission}:edit`)" size="icon" variant="ghost" :aria-label="`编辑${rowName(item.row)}`" @click="openEditor(item.row)"><Pencil /></Button><Button v-if="auth.can(`${definition.permission}:add`)" size="icon" variant="ghost" :aria-label="`在${rowName(item.row)}下新增`" @click="openEditor(item.row, true)"><Plus /></Button><Button v-if="auth.can(`${definition.permission}:remove`)" size="icon" variant="ghost" class="text-destructive" :aria-label="`删除${rowName(item.row)}`" @click="requestDelete(item.row)"><Trash2 /></Button></div></td>
        </tr>
      </tbody>
      <template #status>
        <div v-if="loading" role="status" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取组织结构…</div>
        <div v-else-if="!visibleRows.length" role="status" class="px-4 py-14 text-center text-sm text-muted-foreground">没有符合条件的数据</div>
      </template>
    </DataTableShell>

    <Dialog v-model:open="editorOpen" :title="`${form[definition.idKey] ? '编辑' : '新增'}${resource === 'menu' ? '菜单' : '部门'}`" width="46rem">
      <form class="space-y-5" @submit.prevent="save">
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">上级{{ resource === 'menu' ? '菜单' : '部门' }}</span><select v-model.number="form.parentId" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option :value="0">{{ resource === 'menu' ? '主类目' : '顶级部门' }}</option><option v-for="item in parentOptions" :key="rowId(item.row)" :value="rowId(item.row)">{{ '　'.repeat(item.depth) }}{{ rowName(item.row) }}</option></select></label>
          <template v-if="resource === 'menu'">
            <label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">菜单类型</span><span class="grid grid-cols-3 gap-2"><button v-for="option in [{ label: '目录', value: 'M' }, { label: '菜单', value: 'C' }, { label: '按钮', value: 'F' }]" :key="option.value" type="button" class="focus-ring h-9 rounded-md border text-sm" :class="form.menuType === option.value ? 'border-primary bg-primary text-white' : 'border-input bg-card hover:bg-muted'" @click="form.menuType = option.value">{{ option.label }}</button></span></label>
            <label><span class="mb-1.5 block text-xs font-semibold">菜单名称 *</span><Input v-model="form.menuName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">显示顺序 *</span><Input v-model="form.orderNum as number" type="number" /></label>
            <label v-if="form.menuType !== 'F'"><span class="mb-1.5 block text-xs font-semibold">路由地址 *</span><Input v-model="form.path as string" placeholder="例如 system" /></label><label v-if="form.menuType === 'C'"><span class="mb-1.5 block text-xs font-semibold">路由名称</span><Input v-model="form.routeName as string" /></label>
            <label v-if="form.menuType === 'C'"><span class="mb-1.5 block text-xs font-semibold">组件路径</span><Input v-model="form.component as string" placeholder="例如 system/user/index" list="known-pages" /><datalist id="known-pages"><option v-for="(path, component) in pageCatalog" :key="component" :value="component">{{ path }}</option></datalist></label><label v-if="form.menuType !== 'M'"><span class="mb-1.5 block text-xs font-semibold">权限字符</span><Input v-model="form.perms as string" placeholder="例如 system:user:list" /></label>
            <label v-if="isInternalPage" class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">发布目标</span>
              <select v-model="form.publishTarget" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm">
                <option value="atelier">仅揽星控制台</option><option value="shared">两端共用</option><option value="official">仅官方前端</option>
              </select>
              <span class="mt-2 block text-xs text-muted-foreground">页面地址 {{ previewPath }} · {{ form.publishTarget === 'official' ? '官方组件请在对应项目中确认' : '揽星按已注册组件加载' }}</span>
              <span v-if="pageIssue" role="alert" class="mt-2 block text-xs text-destructive">{{ pageIssue }}</span>
            </label>
            <label v-if="form.menuType === 'C'"><span class="mb-1.5 block text-xs font-semibold">路由参数</span><Input v-model="form.query as string" /></label><label v-if="form.menuType !== 'F'"><span class="mb-1.5 block text-xs font-semibold">菜单图标</span><IconSelect v-model="form.icon as string" /></label>
            <label v-if="form.menuType !== 'F'"><span class="mb-1.5 block text-xs font-semibold">链接方式</span><select v-model="form.isFrame" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="1">内部路由</option><option value="0">外部链接</option></select></label><label v-if="form.menuType === 'C'"><span class="mb-1.5 block text-xs font-semibold">页面缓存</span><select v-model="form.isCache" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">缓存</option><option value="1">不缓存</option></select></label>
            <label v-if="form.menuType !== 'F'"><span class="mb-1.5 block text-xs font-semibold">显示状态</span><select v-model="form.visible" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">显示</option><option value="1">隐藏</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">菜单状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">停用</option></select></label>
          </template>
          <template v-else>
            <label><span class="mb-1.5 block text-xs font-semibold">部门名称 *</span><Input v-model="form.deptName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">显示顺序 *</span><Input v-model="form.orderNum as number" type="number" /></label><label><span class="mb-1.5 block text-xs font-semibold">负责人</span><Input v-model="form.leader as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">联系电话</span><Input v-model="form.phone as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">邮箱</span><Input v-model="form.email as string" type="email" /></label><label><span class="mb-1.5 block text-xs font-semibold">部门状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">停用</option></select></label>
          </template>
        </div>
        <p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</Button></div>
      </form>
    </Dialog>

    <Dialog v-model:open="deleteOpen" :title="`删除${resource === 'menu' ? '菜单' : '部门'}`" width="28rem">
      <p class="text-sm leading-6">确认删除 <strong>{{ pendingDelete ? rowName(pendingDelete) : '' }}</strong>？存在下级节点或已绑定业务数据时无法删除。</p>
      <div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="deleteOpen = false">取消</Button><Button variant="destructive" @click="remove"><Trash2 />确认删除</Button></div>
    </Dialog>
  </div>
</template>
