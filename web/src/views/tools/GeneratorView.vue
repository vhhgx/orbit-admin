<script setup lang="ts">
defineOptions({ name: 'GeneratorView' })
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Code2, Copy, Database, Download, Eye, Import, LoaderCircle, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Button, Checkbox, DataTableShell, Dialog, Input, Textarea } from '@/components/ui'
import { apiBody, apiData, apiPage, downloadGetFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface GenTable {
  tableId: number
  tableName: string
  tableComment: string
  className: string
  genType?: string
  genPath?: string
  createTime?: string
  updateTime?: string
}
interface DbTable { tableName: string; tableComment: string }

const toast = useToastStore()
const auth = useAuthStore()
const router = useRouter()
const rows = ref<GenTable[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const loadError = ref('')
const selected = ref<number[]>([])
const filters = reactive({ tableName: '', tableComment: '', beginTime: '', endTime: '' })

const importOpen = ref(false)
const importing = ref(false)
const dbLoading = ref(false)
const dbRows = ref<DbTable[]>([])
const dbSelected = ref<string[]>([])
const dbSearch = reactive({ tableName: '', tableComment: '' })
const importTemplate = ref('element-plus-typescript')

const createOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const createForm = reactive({ sql: '', tplWebType: 'element-plus-typescript' })

const previewOpen = ref(false)
const previewLoading = ref(false)
const preview = ref<Record<string, string>>({})
const activeFile = ref('')
const previewFiles = computed(() => Object.keys(preview.value).map(path => {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return { path, filename: path.slice(index + 1), folder: path.slice(0, index + 1) }
}))

const confirmOpen = ref(false)
const confirming = ref(false)
const confirmMode = ref<'delete' | 'sync'>('delete')
const pendingRows = ref<GenTable[]>([])

const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.value.includes(row.tableId)))
const allDbSelected = computed(() => dbRows.value.length > 0 && dbRows.value.every((row) => dbSelected.value.includes(row.tableName)))

function toggleSelected(id: number, checked: boolean) {
  if (checked && !selected.value.includes(id)) selected.value.push(id)
  if (!checked) selected.value = selected.value.filter((value) => value !== id)
}

function togglePage(checked: boolean) {
  const ids = rows.value.map((row) => row.tableId)
  selected.value = checked ? [...new Set([...selected.value, ...ids])] : selected.value.filter((id) => !ids.includes(id))
}

function toggleTable(name: string, checked: boolean) {
  if (checked && !dbSelected.value.includes(name)) dbSelected.value.push(name)
  if (!checked) dbSelected.value = dbSelected.value.filter((item) => item !== name)
}

function toggleDbPage(checked: boolean) {
  const names = dbRows.value.map((row) => row.tableName)
  dbSelected.value = checked ? [...new Set([...dbSelected.value, ...names])] : dbSelected.value.filter((name) => !names.includes(name))
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const result = await apiPage<GenTable>('/tool/gen/list', {
      pageNum: page.value,
      pageSize,
      tableName: filters.tableName,
      tableComment: filters.tableComment,
      'params[beginTime]': filters.beginTime,
      'params[endTime]': filters.endTime,
    })
    rows.value = result.rows
    total.value = result.total
    selected.value = selected.value.filter((id) => rows.value.some((row) => row.tableId === id))
  } catch (reason) {
    rows.value = []
    total.value = 0
    loadError.value = reason instanceof Error ? reason.message : '请求未成功'
  } finally {
    loading.value = false
  }
}

function resetFilters() {
  Object.assign(filters, { tableName: '', tableComment: '', beginTime: '', endTime: '' })
  page.value = 1
  void load()
}

async function openImport() {
  dbLoading.value = true
  try {
    const result = await apiPage<DbTable>('/tool/gen/db/list', { pageNum: 1, pageSize: 100, ...dbSearch })
    dbRows.value = result.rows
    importOpen.value = true
  } catch (reason) {
    toast.show('可导入数据表加载失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    dbLoading.value = false
  }
}

async function importTables() {
  if (!dbSelected.value.length) return
  importing.value = true
  try {
    await apiBody({ url: '/tool/gen/importTable', method: 'POST', params: { tables: dbSelected.value.join(','), tplWebType: importTemplate.value } })
    importOpen.value = false
    dbSelected.value = []
    toast.show('数据表已导入', 'success')
    await load()
  } catch (reason) {
    toast.show('数据表导入失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    importing.value = false
  }
}

async function createTable() {
  createError.value = ''
  if (!createForm.sql.trim()) { createError.value = '请输入 CREATE TABLE 语句'; return }
  creating.value = true
  try {
    await apiBody({ url: '/tool/gen/createTable', method: 'POST', data: createForm })
    createOpen.value = false
    createForm.sql = ''
    toast.show('数据表已创建并导入', 'success')
    await load()
  } catch (reason) {
    createError.value = reason instanceof Error ? reason.message : '建表失败'
  } finally {
    creating.value = false
  }
}

async function openPreview(row: GenTable) {
  previewLoading.value = true
  previewOpen.value = true
  preview.value = {}
  activeFile.value = ''
  try {
    preview.value = await apiData<Record<string, string>>({ url: `/tool/gen/preview/${row.tableId}`, method: 'GET' })
    activeFile.value = Object.keys(preview.value)[0] || ''
  } catch (reason) {
    toast.show('代码预览加载失败', 'error', reason instanceof Error ? reason.message : undefined)
    previewOpen.value = false
  } finally {
    previewLoading.value = false
  }
}

async function copyPreview() {
  try {
    await navigator.clipboard.writeText(preview.value[activeFile.value] || '')
    toast.show('当前文件代码已复制', 'success')
  } catch {
    toast.show('复制失败', 'error', '浏览器未授予剪贴板权限。')
  }
}

function requestDelete(value: GenTable | GenTable[]) {
  pendingRows.value = Array.isArray(value) ? value : [value]
  confirmMode.value = 'delete'
  confirmOpen.value = pendingRows.value.length > 0
}

function requestSync(row: GenTable) {
  pendingRows.value = [row]
  confirmMode.value = 'sync'
  confirmOpen.value = true
}

async function confirmAction() {
  if (!pendingRows.value.length) return
  confirming.value = true
  try {
    if (confirmMode.value === 'sync') {
      const row = pendingRows.value[0]!
      await apiBody({ url: `/tool/gen/synchDb/${encodeURIComponent(row.tableName)}`, method: 'GET' })
      toast.show('表结构已同步', 'success')
    } else {
      await apiBody({ url: `/tool/gen/${pendingRows.value.map((row) => row.tableId).join(',')}`, method: 'DELETE' })
      selected.value = []
      toast.show(`已删除 ${pendingRows.value.length} 条生成配置`, 'success')
    }
    confirmOpen.value = false
    await load()
  } catch (reason) {
    toast.show(confirmMode.value === 'sync' ? '同步失败' : '删除失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    confirming.value = false
  }
}

async function generate(items: GenTable[]) {
  if (!items.length) return
  try {
    const custom = items.filter((row) => row.genType === '1')
    const archives = items.filter((row) => row.genType !== '1')
    for (const row of custom) {
      await apiBody({ url: `/tool/gen/genCode/${encodeURIComponent(row.tableName)}`, method: 'GET' })
      toast.show(`已生成到 ${row.genPath || '自定义路径'}`, 'success', row.tableName)
    }
    if (archives.length) {
      await downloadGetFile('/tool/gen/batchGenCode', { tables: archives.map((row) => row.tableName).join(',') }, archives.length === 1 ? `${archives[0]!.tableName}.zip` : 'ruoyi.zip')
      toast.show('代码压缩包已生成', 'success')
    }
  } catch (reason) {
    toast.show('代码生成失败', 'error', reason instanceof Error ? reason.message : undefined)
  }
}

onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1600px] space-y-6">
    <PageHeader eyebrow="TOOLS / TYPESCRIPT GENERATOR" title="代码生成" description="从数据库元数据生成 Koa TypeScript 模块。">
      <template #actions>
        <Button v-if="auth.can('tool:gen:code')" variant="outline" :disabled="!selected.length" @click="generate(rows.filter(row => selected.includes(row.tableId)))"><Download />批量生成</Button>
        <Button v-if="auth.can('tool:gen:remove')" variant="outline" class="text-destructive" :disabled="!selected.length" @click="requestDelete(rows.filter(row => selected.includes(row.tableId)))"><Trash2 />批量删除</Button>
        <Button v-if="auth.isAdmin" variant="outline" @click="createOpen = true"><Plus />创建数据表</Button>
        <Button v-if="auth.can('tool:gen:import')" variant="outline" :disabled="dbLoading" @click="openImport"><Import />导入数据表</Button>
      </template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_160px_160px_auto]" @submit.prevent="page = 1; load()"><Input v-model="filters.tableName" placeholder="表名称" /><Input v-model="filters.tableComment" placeholder="表描述" /><Input v-model="filters.beginTime" type="date" aria-label="创建开始日期" /><Input v-model="filters.endTime" type="date" aria-label="创建结束日期" /><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div></form>
    <div class="flex min-h-8 items-center"><p class="text-xs text-muted-foreground">{{ selected.length ? `已选择 ${selected.length} 项` : `当前显示 ${rows.length} 项` }}</p></div>

    <DataTableShell>
      <thead class="border-b border-border bg-muted/60 text-[11px] uppercase text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><th class="px-3 py-3">表名称</th><th class="px-3 py-3">表描述</th><th class="px-3 py-3">实体类</th><th class="px-3 py-3">生成方式</th><th class="px-3 py-3">更新时间</th><th class="px-3 py-3 text-right">操作</th></tr></thead>
      <tbody class="divide-y divide-border"><tr v-for="row in rows" :key="row.tableId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.includes(row.tableId)" :aria-label="`选择${row.tableName}`" @update:model-value="toggleSelected(row.tableId, $event)" /></td><td class="px-3 py-3 font-mono text-xs">{{ row.tableName }}</td><td class="px-3 py-3">{{ row.tableComment }}</td><td class="px-3 py-3 font-mono text-xs text-muted-foreground">{{ row.className }}</td><td class="px-3 py-3 text-xs">{{ row.genType === '1' ? '自定义路径' : 'ZIP 压缩包' }}</td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.updateTime || row.createTime) }}</td><td class="px-3 py-3"><div class="flex justify-end gap-1"><Button v-if="auth.can('tool:gen:edit')" variant="ghost" size="icon" title="编辑配置" aria-label="编辑配置" @click="router.push(`/tool/gen-edit/index/${row.tableId}`)"><Pencil /></Button><Button v-if="auth.can('tool:gen:preview')" variant="ghost" size="icon" title="预览" aria-label="预览代码" @click="openPreview(row)"><Eye /></Button><Button v-if="auth.can('tool:gen:edit')" variant="ghost" size="icon" title="同步" aria-label="同步表结构" @click="requestSync(row)"><RefreshCw /></Button><Button v-if="auth.can('tool:gen:code')" variant="ghost" size="icon" title="生成代码" aria-label="生成代码" @click="generate([row])"><Download /></Button><Button v-if="auth.can('tool:gen:remove')" variant="ghost" size="icon" title="删除" aria-label="删除生成配置" class="text-destructive" @click="requestDelete(row)"><Trash2 /></Button></div></td></tr><tr v-if="loading"><td colspan="7" class="py-14 text-center text-sm text-muted-foreground"><LoaderCircle class="mx-auto mb-2 size-5 animate-spin" />正在读取生成配置…</td></tr><tr v-else-if="loadError"><td colspan="7" class="py-12 text-center"><p class="text-sm text-destructive">{{ loadError }}</p><Button class="mt-3" size="sm" variant="outline" @click="load"><RefreshCw />重新加载</Button></td></tr><tr v-else-if="!rows.length"><td colspan="7" class="py-14 text-center text-sm text-muted-foreground">尚未导入生成表</td></tr></tbody>
    </DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="importOpen" title="导入数据表" description="选择尚未进入生成器的数据库表。" width="58rem"><div class="mb-3 grid gap-2 sm:grid-cols-[1fr_1fr_230px_auto]"><Input v-model="dbSearch.tableName" placeholder="搜索表名" /><Input v-model="dbSearch.tableComment" placeholder="搜索表描述" /><select v-model="importTemplate" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="web">揽星全栈模块 · 单表 ZIP</option><option value="element-plus-typescript">Vue 3 TypeScript</option><option value="element-plus">Vue 3 JavaScript</option><option value="element-ui">Vue 2</option></select><Button variant="outline" :disabled="dbLoading" @click="openImport"><Search />查询</Button></div><DataTableShell><thead class="border-b border-border bg-muted/60 text-xs"><tr><th class="w-10 px-3 py-2"><Checkbox :model-value="allDbSelected" aria-label="选择全部可导入表" @update:model-value="toggleDbPage" /></th><th class="px-3 py-2">表名称</th><th class="px-3 py-2">表描述</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="row in dbRows" :key="row.tableName"><td class="px-3 py-2"><Checkbox :model-value="dbSelected.includes(row.tableName)" :aria-label="`选择${row.tableName}`" @update:model-value="toggleTable(row.tableName, $event)" /></td><td class="px-3 py-2 font-mono text-xs">{{ row.tableName }}</td><td class="px-3 py-2 text-sm">{{ row.tableComment }}</td></tr><tr v-if="!dbRows.length"><td colspan="3" class="py-10 text-center text-sm text-muted-foreground">没有可导入的数据表</td></tr></tbody></DataTableShell><div class="mt-5 flex justify-end gap-2"><Button variant="outline" :disabled="importing" @click="importOpen = false">取消</Button><Button :disabled="!dbSelected.length || importing" @click="importTables"><Database />{{ importing ? '导入中…' : `导入 ${dbSelected.length} 张表` }}</Button></div></Dialog>

    <Dialog v-model:open="createOpen" title="创建数据表" description="仅允许单条 CREATE TABLE 语句，成功后自动导入生成器。" width="48rem"><form class="space-y-4" @submit.prevent="createTable"><label><span class="mb-1.5 block text-xs font-semibold">前端模板</span><select v-model="createForm.tplWebType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="web">揽星全栈模块 · 单表 ZIP</option><option value="element-plus-typescript">Vue 3 TypeScript</option><option value="element-plus">Vue 3 JavaScript</option><option value="element-ui">Vue 2</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">建表 SQL *</span><Textarea v-model="createForm.sql" class="min-h-64 font-mono text-xs" placeholder="CREATE TABLE example (...)" /></label><p v-if="createError" role="alert" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ createError }}</p><div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" :disabled="creating" @click="createOpen = false">取消</Button><Button type="submit" :disabled="creating"><Database />{{ creating ? '创建中…' : '创建并导入' }}</Button></div></form></Dialog>

    <Dialog v-model:open="previewOpen" title="生成代码预览" description="选择文件查看源码，复制前请核对完整路径。" width="70rem">
      <div v-if="previewLoading" class="grid min-h-80 place-items-center text-sm text-muted-foreground"><LoaderCircle class="size-6 animate-spin" /></div>
      <div v-else-if="previewFiles.length" class="grid min-w-0 overflow-hidden rounded-md border border-border lg:grid-cols-[272px_minmax(0,1fr)]">
        <aside class="scrollbar-thin min-w-0 max-h-44 overflow-auto border-b border-border bg-muted/45 p-2 lg:max-h-[520px] lg:border-b-0 lg:border-r" aria-label="生成的文件">
          <button
            v-for="file in previewFiles" :key="file.path"
            type="button" :aria-label="file.path" :aria-pressed="activeFile === file.path" :title="file.path"
            class="focus-ring mb-1 flex w-full items-start gap-2 rounded px-2 py-2 text-left font-mono text-xs last:mb-0"
            :class="activeFile === file.path ? 'bg-foreground text-background' : 'hover:bg-muted'"
            @click="activeFile = file.path"
          >
            <Code2 class="mt-0.5 size-3.5 shrink-0" />
            <span class="min-w-0">
              <span class="block break-all font-semibold">{{ file.filename }}</span>
              <span v-if="file.folder" class="mt-0.5 block truncate text-[11px] opacity-75">{{ file.folder }}</span>
            </span>
          </button>
        </aside>
        <section class="min-w-0 bg-[#202321] text-[#d8dbd5]">
          <p class="break-all border-b border-white/15 px-4 py-3 font-mono text-xs" aria-live="polite">{{ activeFile }}</p>
          <pre class="scrollbar-thin h-80 overflow-auto p-4 font-mono text-xs leading-6 lg:h-[468px]" tabindex="0" aria-label="文件内容">{{ preview[activeFile] }}</pre>
        </section>
      </div>
      <p v-else role="status" class="py-12 text-center text-sm text-muted-foreground">没有可预览的文件，请核对生成设置。</p>
      <div v-if="activeFile && !previewLoading" class="mt-4 flex justify-end">
        <Button variant="outline" @click="copyPreview"><Copy />复制当前文件</Button>
      </div>
    </Dialog>

    <Dialog v-model:open="confirmOpen" :title="confirmMode === 'sync' ? '同步表结构' : (pendingRows.length > 1 ? '批量删除生成配置' : '删除生成配置')" :description="confirmMode === 'sync' ? '数据库字段将覆盖生成器中的字段定义。' : '删除只影响生成配置，不会删除数据库表。'" width="32rem"><p class="text-sm">确认{{ confirmMode === 'sync' ? '同步' : '删除' }}以下 {{ pendingRows.length }} 张表？</p><p class="mt-2 max-h-28 overflow-y-auto rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5 text-muted-foreground">{{ pendingRows.map(row => row.tableName).join('、') }}</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" :disabled="confirming" @click="confirmOpen = false">取消</Button><Button :variant="confirmMode === 'delete' ? 'destructive' : 'default'" :disabled="confirming" @click="confirmAction"><component :is="confirmMode === 'delete' ? Trash2 : RefreshCw" />{{ confirming ? '处理中…' : '确认操作' }}</Button></div></Dialog>
  </div>
</template>
