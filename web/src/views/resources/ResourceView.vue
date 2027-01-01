<script setup lang="ts">
defineOptions({ name: 'ResourceView' })
import { computed, onMounted, onActivated, onDeactivated, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BookOpenText, Download, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import CustomerTasks from '@/components/business/CustomerTasks.vue'
import CustomerDetail from '@/components/business/CustomerDetail.vue'
import CustomerBatch from '@/components/business/CustomerBatch.vue'
import DraftReview from '@/components/app/DraftReview.vue'
import { useDraft } from '@/lib/draft'
import GridHeaders from '@/components/app/GridHeaders.vue'
import GridTools from '@/components/app/GridTools.vue'
import { useGrid } from '@/lib/grid'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Badge, Button, Checkbox, DataTableShell, Dialog, DropdownMenu, DropdownMenuItem, Input, Textarea } from '@/components/ui'
import { resourceConfigs, type ResourceField, type ResourceConfig, type ResourceOption } from '@/config/resources'
import { apiData, apiBody, ApiError, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ resource: string; definition?: ResourceConfig }>()
const router = useRouter()
const route = useRoute()
const dictionaries = ref<Record<string, ResourceOption[]>>({})
function withOptions(field: ResourceField) {
  return field.dict ? { ...field, options: dictionaries.value[field.dict] || [] } : field
}
const baseConfig = computed<ResourceConfig>(() => props.definition ? {
  ...props.definition,
  filters: props.definition.filters.map(withOptions),
  fields: props.definition.fields?.map(withOptions),
} : resourceConfigs[props.resource])
const auth = useAuthStore()
const customer = computed(() => props.resource === 'customer')
const config = computed<ResourceConfig>(() => {
  const base = baseConfig.value
  if (!customer.value) return base
  const raw = auth.can('business:customer:phoneRead')
  const masked = auth.can('business:customer:phoneMask')
  return {
    ...base,
    filters: base.filters.filter(f => f.key !== 'phone' || raw),
    columns: base.columns.filter(f => f.key !== 'phone' || raw || masked),
    fields: base.fields?.filter(f => f.key !== 'phone' || raw && auth.can('business:customer:phoneEdit')),
  }
})
const toast = useToastStore()
const rows = ref<Record<string, unknown>[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const loadError = ref('')
const editorOpen = ref(false)
const detailOpen = ref(false)
const detail = ref<Record<string, unknown>>({})
const canRemove = computed(() => auth.can(`${config.value.permission}:${config.value.key === 'online' ? 'forceLogout' : 'remove'}`))
const canQuery = computed(() => !!config.value.fields && auth.can(`${config.value.permission}:query`))
const canEdit = computed(() => !!config.value.fields && auth.can(`${config.value.permission}:edit`))
const selectionMode = ref<'page' | 'selected' | 'matching'>('page')
const applied = ref<Record<string, string>>({})
const customerBatch = ref<InstanceType<typeof CustomerBatch>>()
const showSelect = computed(() => selectionMode.value !== 'matching' && (canRemove.value || customer.value && (canEdit.value || auth.can('business:customer:export'))))
const hasActions = computed(() => canEdit.value || canRemove.value || config.value.key === 'dict')
const deleteOpen = ref(false)
const pendingDelete = ref<Record<string, unknown>[]>([])
const selected = ref<string[]>([])
const saving = ref(false)
const removing = ref(false)
const formError = ref('')
const filters = reactive<Record<string, string>>({})
const form = reactive<Record<string, unknown>>({})
const editableFields = computed(() => (config.value.fields || []).filter(f => {
  if (customer.value && f.key === 'phone' && form.phoneEditable === false) return false
  return form[config.value.idKey] ? !f.createOnly : !f.editOnly
}))
function snapshot(data: Record<string, unknown>) {
  return {
    revision: data.revision,
    ...Object.fromEntries(editableFields.value.filter(f => !(customer.value && f.key === 'phone' && data.phoneEditable === false)).map(f => [f.key, data[f.key] ?? null])),
  }
}
const draft = useDraft(() => snapshot(form), data => Object.assign(form, data), key => config.value.fields?.find(f => f.key === key)?.label || key)
function closeEditor() {
  if (!draft.leave()) return
  editorOpen.value = false
}
watch(selectionMode, () => { selected.value = [] })
function batchDone() { selected.value = []; void load() }
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.value.includes(rowId(row))))

const grid = useGrid({
  key: props.resource,
  columns: () => config.value.columns.map(column => ({
    ...column, sortKey: props.definition || props.resource === 'customer' && ['customerId', 'customerName', 'contactName', 'status', 'createTime'].includes(column.key)
      ? column.key : undefined,
  })),
  fields: () => config.value.filters,
  read: () => filters,
  write: values => Object.assign(filters, values),
  reload: () => changePage(1),
})
const pageSize = computed(() => grid.layout.size)
const visibleColumns = computed(() => config.value.columns.filter(column => !grid.layout.hidden.includes(column.key)))

function rowId(row: Record<string, unknown>) {
  return String(row[config.value.idKey] ?? '')
}

function toggleSelected(id: string, checked: boolean) {
  if (checked && !selected.value.includes(id)) selected.value.push(id)
  if (!checked) selected.value = selected.value.filter((value) => value !== id)
}

function togglePage(checked: boolean) {
  const ids = rows.value.map(rowId).filter(Boolean)
  selected.value = checked
    ? [...new Set([...selected.value, ...ids])]
    : selected.value.filter((id) => !ids.includes(id))
}

function value(row: Record<string, unknown>, key: string) {
  return key.split('.').reduce<unknown>((current, part) => current && typeof current === 'object' ? (current as Record<string, unknown>)[part] : undefined, row)
}

function display(row: Record<string, unknown>, key: string) {
  const result = value(row, key)
  const dict = config.value.columns.find(c => c.key === key)?.dict
  if (dict) return dictionaries.value[dict]?.find(item => item.value === String(result))?.label ?? String(result ?? '—')
  return result === undefined || result === null || result === '' ? '—' : String(result)
}

function inputType(field: ResourceField) { return field.type === 'datetime' ? 'datetime-local' : field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text' }

let request = 0
async function load() {
  const seq = ++request
  loading.value = true
  loadError.value = ''
  try {
    const params = Object.fromEntries(config.value.filters.filter(f => filters[f.key]).map(f => [f.key, filters[f.key]]))
    const latest = { ...params }
    if (config.value.paginated !== false) Object.assign(params, { pageNum: page.value, pageSize: pageSize.value, ...grid.sortParams })
    const body = await apiBody<{ rows?: Record<string, unknown>[]; data?: Record<string, unknown>[]; total?: number }>({ url: config.value.listPath || `${config.value.endpoint}/list`, method: 'GET', params })
    if (seq !== request) return
    if (selectionMode.value === 'selected' && JSON.stringify(latest) !== JSON.stringify(applied.value)) {
      if (selected.value.length) toast.show('筛选已改变，跨页选择已清空')
      selected.value = []
    }
    applied.value = latest
    rows.value = body.rows || body.data || []
    total.value = Number(body.total ?? rows.value.length)
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > lastPage) {
      page.value = lastPage
      if (!rows.value.length && total.value) { await load(); return }
    }
    if (selectionMode.value !== 'selected') selected.value = selected.value.filter((id) => rows.value.some((row) => rowId(row) === id))
  } catch (reason) {
    if (seq !== request) return
    loadError.value = reason instanceof Error ? reason.message : '请求未成功'
    rows.value = []
    total.value = 0
    selected.value = []
    toast.show(`${config.value.title}加载失败`, 'error', loadError.value)
  }
  finally { if (seq === request) loading.value = false }
}

function changePage(next: number) {
  if (selectionMode.value !== 'selected' && selected.value.length) {
    toast.show(`切换列表范围，已清除本页 ${selected.value.length} 项选择`)
    selected.value = []
  }
  page.value = next
  void load()
}

function rowTitle(row: Record<string, unknown>) {
  const field = config.value.fields?.[0]?.key || 'userName'
  return `${display(row, field)}（${rowId(row)}）`
}

let visible = true
onDeactivated(() => {
  visible = false
  editorOpen.value = false
  detailOpen.value = false
  deleteOpen.value = false
})
onActivated(() => { visible = true })

async function openDetail(row: Record<string, unknown>) {
  try {
    const body = await apiBody<{ data?: Record<string, unknown> }>({ url: `${config.value.endpoint}/${rowId(row)}` })
    if (!body.data) throw new Error('记录不存在或已移除')
    if (!visible) return
    detail.value = body.data
    detailOpen.value = true
  } catch (reason) {
    toast.show('记录详情加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

function reset() {
  for (const field of config.value.filters) filters[field.key] = ''
  changePage(1)
}

async function openEditor(row?: Record<string, unknown>) {
  if (!config.value.fields) return
  formError.value = ''
  Object.keys(form).forEach((key) => delete form[key])
  Object.assign(form, config.value.defaults || {})
  try {
    if (row) {
      const id = row[config.value.idKey]
      const body = await apiBody<{ data?: Record<string, unknown> }>({ url: `${config.value.endpoint}/${id}`, method: 'GET' })
      Object.assign(form, body.data || row)
    }
    if (!visible) return
    if (customer.value || props.definition) draft.begin(props.resource + '.' + (form[config.value.idKey] || 'new'))
    editorOpen.value = true
  } catch (reason) {
    toast.show('记录详情加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

async function save() {
  if (draft.conflicts.length) { formError.value = '请先选择冲突字段的内容'; return }
  const fields = editableFields.value
  const missing = fields.find((field) => field.required && (form[field.key] === undefined || form[field.key] === null || String(form[field.key]).trim() === ''))
  if (missing) { formError.value = `${missing.label}不能为空`; return }
  saving.value = true
  formError.value = ''
  try {
    const editing = Boolean(form[config.value.idKey])
    const data = customer.value || props.definition ? {
      ...Object.fromEntries(fields.map(f => [f.key, form[f.key]])),
      ...(editing ? { [config.value.idKey]: form[config.value.idKey], revision: form.revision } : {}),
    } : form
    await apiBody({ url: config.value.endpoint, method: editing ? 'PUT' : 'POST', data })
    draft.clear()
    editorOpen.value = false
    toast.show(editing ? '记录已更新' : '记录已创建', 'success')
    await load()
  } catch (reason) {
    formError.value = reason instanceof ApiError ? reason.message : '保存失败'
    if (reason instanceof ApiError && reason.code === 409 && form[config.value.idKey]) {
      try {
        const latest = await apiData<Record<string, unknown>>({ url: config.value.endpoint + '/' + form[config.value.idKey] })
        if (customer.value && latest.phoneEditable === false) { delete form.phone; form.phoneEditable = false }
        draft.merge(snapshot(latest))
        formError.value = ''
      } catch { formError.value = '无法获取最新版本，输入已保留。' }
    }
  }
  finally { saving.value = false }
}

function requestDelete(value: Record<string, unknown> | string[]) {
  if (customer.value) { void customerBatch.value?.preview('remove', Array.isArray(value) ? undefined : rowId(value)); return }
  const ids = Array.isArray(value) ? value : [rowId(value)]
  pendingDelete.value = ids.map((id) => rows.value.find((row) => rowId(row) === id) || { [config.value.idKey]: id })
  deleteOpen.value = pendingDelete.value.length > 0
}

async function remove() {
  if (!pendingDelete.value.length) return
  removing.value = true
  try {
    const ids = pendingDelete.value.map(rowId)
    if (config.value.key === 'online') {
      await Promise.all(ids.map((id) => apiBody({ url: `${config.value.endpoint}/${encodeURIComponent(id)}`, method: 'DELETE' })))
    } else {
      await apiBody({ url: `${config.value.endpoint}/${ids.join(',')}`, method: 'DELETE' })
    }
    deleteOpen.value = false
    selected.value = []
    toast.show(config.value.deleteLabel === '强制退出' ? `已强制退出 ${ids.length} 个会话` : `已删除 ${ids.length} 条记录`, 'success')
    await load()
  } catch (reason) { toast.show('操作失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { removing.value = false }
}

async function exportData() {
  try { await downloadFile(`${config.value.endpoint}/export`, filters, `${config.value.title}_${Date.now()}.xlsx`); toast.show('导出文件已生成', 'success') }
  catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function maintenance(path: string, success: string) {
  try { await apiBody({ url: path, method: 'DELETE' }); toast.show(success, 'success'); await load() }
  catch (reason) { toast.show('操作失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

watch(() => props.resource, () => { rows.value = []; total.value = 0; page.value = 1; void load() })
onMounted(async () => {
  for (const field of config.value.filters) filters[field.key] = ''
  if (props.definition && [...config.value.filters, ...(config.value.fields ?? [])].some(f => f.dict)) {
    try { dictionaries.value = await apiData({ url: config.value.endpoint + '/options' }) }
    catch (err) { toast.show('字典加载失败', 'error', err instanceof Error ? err.message : '请刷新后重试') }
  }
  void load()
  const record = String(route.query.record || '')
  if ((customer.value || props.definition) && /^[1-9]\d*$/.test(record)) {
    if (auth.can(config.value.permission + ':query')) void openDetail({ [config.value.idKey]: Number(record) })
    else toast.show('无权读取该记录', 'error')
  }
})
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader :eyebrow="config.eyebrow" :title="config.title" :description="config.description">
      <template #actions>
        <Button v-if="!customer && auth.can(`${config.permission}:${config.key === 'online' ? 'forceLogout' : 'remove'}`)" variant="outline" class="text-destructive" :disabled="!selected.length" @click="requestDelete(selected)"><Trash2 />{{ config.key === 'online' ? '批量强退' : '批量删除' }}</Button>
        <Button v-if="config.refreshPath && auth.can(`${config.permission}:remove`)" variant="outline" @click="maintenance(config.refreshPath, '缓存已刷新')"><RefreshCw />刷新缓存</Button>
        <CustomerTasks v-if="customer" :filters="applied" :selected="selected" :total="total" />
        <Button v-else-if="config.exportable && auth.can(`${config.permission}:export`)" variant="outline" @click="exportData"><Download />导出</Button>
        <Button v-if="config.fields && auth.can(`${config.permission}:add`)" @click="openEditor()"><Plus />新增</Button>
      </template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-2 xl:grid-cols-[repeat(3,minmax(150px,1fr))_auto]" @submit.prevent="changePage(1)">
      <template v-for="field in config.filters" :key="field.key">
        <select v-if="field.type === 'select'" v-model="filters[field.key]" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部{{ field.label }}</option><option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option></select>
        <Input v-else v-model="filters[field.key]" :placeholder="field.label" />
      </template>
      <div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button type="button" variant="outline" @click="reset"><RefreshCw />重置</Button></div>
    </form>

    <CustomerBatch v-if="customer" ref="customerBatch" v-model:mode="selectionMode" :selected="selected" :total="total" :filters="applied" @done="batchDone" />
    <GridTools :grid="grid" :unpaged="config.paginated === false">
      {{ selectionMode === 'selected' ? '跨页已选 ' + selected.length + ' 项' : selected.length ? `本页已选择 ${selected.length} 项，翻页会清除选择` : `当前显示 ${rows.length} 项` }}
    </GridTools>
    <DataTableShell :class="grid.layout.compact ? 'grid-compact' : ''">
      <thead class="border-b border-border bg-muted/60 text-[11px] uppercase text-muted-foreground"><tr><th v-if="showSelect" class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><GridHeaders :grid="grid" /><th v-if="hasActions || canQuery" class="w-14 px-3 py-3 text-right">操作</th></tr></thead>
      <tbody class="divide-y divide-border">
        <tr v-for="(row, rowIndex) in rows" :key="String(row[config.idKey] ?? `${config.key}-${rowIndex}`)" class="hover:bg-muted/35">
          <td v-if="showSelect" class="px-3 py-3"><Checkbox :model-value="selected.includes(rowId(row))" :aria-label="`选择${rowId(row)}`" @update:model-value="toggleSelected(rowId(row), $event)" /></td>
          <td v-for="column in visibleColumns" :style="grid.style(column.key)" :key="column.key" class="max-w-64 truncate px-3 py-3 text-sm" :title="display(row, column.key)">
            <Badge v-if="column.kind === 'status'" :variant="display(row, column.key) === '0' ? 'success' : 'destructive'">{{ display(row, column.key) === '0' ? '正常' : '停用' }}</Badge>
            <Badge v-else-if="column.kind === 'boolean'" :variant="display(row, column.key) === 'Y' ? 'neutral' : 'outline'">{{ display(row, column.key) === 'Y' ? '是' : '否' }}</Badge>
            <span v-else-if="column.kind === 'date'" class="whitespace-nowrap text-xs text-muted-foreground">{{ formatDate(value(row, column.key) as string) }}</span>
            <span v-else-if="column.kind === 'duration'">{{ display(row, column.key) }} ms</span>
            <span v-else>{{ display(row, column.key) }}</span>
          </td>
          <td v-if="hasActions || canQuery" class="whitespace-nowrap px-3 py-3 text-right">
            <Button v-if="canQuery" variant="ghost" size="sm" @click="openDetail(row)">详情</Button>
            <DropdownMenu v-if="hasActions">
              <template #trigger><Button variant="ghost" size="icon" class="size-8" aria-label="记录操作"><MoreHorizontal /></Button></template>
              <DropdownMenuItem v-if="config.key === 'dict'" @click="router.push(`/system/dict-data/index/${row[config.idKey]}`)"><BookOpenText />数据管理</DropdownMenuItem>
              <DropdownMenuItem v-if="config.fields && auth.can(`${config.permission}:edit`)" @click="openEditor(row)"><Pencil />编辑</DropdownMenuItem>
              <DropdownMenuItem v-if="auth.can(`${config.permission}:${config.key === 'online' ? 'forceLogout' : 'remove'}`)" destructive @click="requestDelete(row)"><Trash2 />{{ config.deleteLabel || '删除' }}</DropdownMenuItem>
            </DropdownMenu>
          </td>
        </tr>
      </tbody>
      <template #status>
        <div v-if="loading" role="status" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取数据…</div>
        <div v-else-if="loadError" role="alert" class="break-words px-4 py-12 text-center"><p class="text-sm text-destructive">数据加载失败，{{ loadError }}</p><Button class="mt-3" size="sm" variant="outline" @click="load"><RefreshCw />重新加载</Button></div>
        <div v-else-if="!rows.length" role="status" class="px-4 py-14 text-center text-sm text-muted-foreground">没有符合条件的数据</div>
      </template>
    </DataTableShell>
    <PaginationControls v-if="config.paginated !== false" :page="page" :page-size="pageSize" :total="total" @change="changePage" />

    <Dialog v-model:open="detailOpen" :title="rowTitle(detail)" :width="customer ? '48rem' : '40rem'">
      <CustomerDetail v-if="customer && detailOpen" :key="rowId(detail)" :id="Number(rowId(detail))" />
      <dl v-else class="grid gap-4 sm:grid-cols-2">
        <div v-for="field in config.fields" :key="field.key" class="min-w-0 border-b border-border pb-2">
          <dt class="text-xs text-muted-foreground">{{ field.label }}</dt>
          <dd class="mt-1 break-words text-sm">{{ field.options?.find(option => option.value === detail[field.key])?.label || display(detail, field.key) }}</dd>
        </div>
      </dl>
      <slot v-if="detailOpen" name="record" :row="detail" />
    </Dialog>

    <Dialog :open="editorOpen" @update:open="!$event && closeEditor()" :title="form[config.idKey] ? `编辑${config.title}` : `新增${config.title}`" width="42rem">
      <form class="space-y-5" @submit.prevent="save">
        <DraftReview :draft="draft" />
        <div class="grid gap-4 sm:grid-cols-2">
          <label v-for="field in editableFields" :key="field.key" class="block" :class="field.type === 'textarea' && 'sm:col-span-2'">
            <span class="mb-1.5 block text-xs font-semibold">{{ field.label }}{{ field.required ? ' *' : '' }}</span>
            <select v-if="field.type === 'select'" v-model="form[field.key]" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option></select>
            <Textarea v-else-if="field.type === 'textarea'" v-model="form[field.key] as string" :placeholder="field.placeholder" />
            <Input v-else v-model="form[field.key] as string | number" :type="inputType(field)" :placeholder="field.placeholder" />
          </label>
        </div>
        <p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p>
        <div class="flex justify-end gap-2 border-t border-border pt-4"><Button type="button" variant="outline" @click="closeEditor">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</Button></div>
      </form>
    </Dialog>

    <Dialog v-model:open="deleteOpen" :title="pendingDelete.length > 1 ? (config.key === 'online' ? '批量强制退出' : '批量删除记录') : (config.deleteLabel || '删除记录')" width="30rem">
      <p class="text-sm leading-6">确认{{ config.deleteLabel || '删除' }} <strong>{{ pendingDelete.length }}</strong> 条记录？</p>
      <p class="mt-2 max-h-24 overflow-y-auto rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5 text-muted-foreground">{{ pendingDelete.map(rowTitle).join('、') }}</p>
      <p class="mt-3 text-xs text-muted-foreground">{{ config.key === 'online' ? '对应账号需重新登录。' : '确认后记录将从当前列表移除，请核对以上名称和编号。' }}</p>
      <div class="mt-6 flex justify-end gap-2"><Button variant="outline" :disabled="removing" @click="deleteOpen = false">取消</Button><Button variant="destructive" :disabled="removing" @click="remove"><Trash2 />{{ removing ? '处理中…' : '确认操作' }}</Button></div>
    </Dialog>
  </div>
</template>
