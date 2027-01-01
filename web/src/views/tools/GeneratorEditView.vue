<script setup lang="ts">
defineOptions({ name: 'GeneratorEditView' })
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowDown, ArrowLeft, ArrowUp, Columns3, Database, Save, Settings2 } from 'lucide-vue-next'
import DraftReview from '@/components/app/DraftReview.vue'
import { useDraft } from '@/lib/draft'
import PageHeader from '@/components/app/PageHeader.vue'
import { Button, Checkbox, DataTableShell, Input, Textarea } from '@/components/ui'
import { apiBody, apiData, ApiError } from '@/lib/http'
import { useToastStore } from '@/stores/toast'

type Tab = 'basic' | 'columns' | 'generation'
interface GenColumn {
  columnId: number
  columnName: string
  columnComment: string
  columnType: string
  javaType: string
  javaField: string
  isInsert: '0' | '1' | null
  isEdit: '0' | '1' | null
  isList: '0' | '1' | null
  isQuery: '0' | '1' | null
  isRequired: '0' | '1'
  queryType: string
  htmlType: string
  dictType: string
  sort: number
}
interface GenTableOption { tableId: number; tableName: string; tableComment: string; columns?: GenColumn[] }
interface Menu { menuId: number; parentId: number; menuName: string }
interface DictType { dictId: number; dictName: string; dictType: string }
interface GeneratorDetail { info: Record<string, unknown>; rows: GenColumn[]; tables: GenTableOption[] }

const route = useRoute()
const router = useRouter()
const toast = useToastStore()
const activeTab = ref<Tab>('columns')
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const columns = ref<GenColumn[]>([])
const tables = ref<GenTableOption[]>([])
const dictionaries = ref<DictType[]>([])
const menus = ref<Menu[]>([])
const info = reactive<Record<string, unknown>>({})

const tableId = computed(() => Number(route.params.tableId))
const selectedSubTable = computed(() => tables.value.find((table) => table.tableName === info.subTableName))
const selectedSubColumns = computed(() => selectedSubTable.value?.columns || [])

function normalized(source: Record<string, unknown>) {
  return {
    revision: source.revision,
    tableId: source.tableId,
    tableName: source.tableName || '',
    tableComment: source.tableComment || '',
    className: source.className || '',
    functionAuthor: source.functionAuthor || 'ruoyi',
    remark: source.remark || '',
    tplCategory: source.tplCategory || 'crud',
    tplWebType: source.tplWebType || 'element-plus-typescript',
    packageName: source.packageName || 'com.ruoyi.system',
    moduleName: source.moduleName || 'system',
    businessName: source.businessName || '',
    functionName: source.functionName || '',
    formColNum: Number(source.formColNum || 1),
    view: Boolean(source.view),
    genType: source.genType || '0',
    genPath: source.genPath || '/',
    parentMenuId: source.parentMenuId || '',
    treeCode: source.treeCode || '',
    treeParentCode: source.treeParentCode || '',
    treeName: source.treeName || '',
    subTableName: source.subTableName || '',
    subTableFkName: source.subTableFkName || '',
  }
}
const readForm = (data = info, items = columns.value) => ({
  ...data, ...Object.fromEntries(items.map(c => ['column-' + c.columnId, c])),
})
function writeForm(data: Record<string, unknown>) {
  const next: GenColumn[] = []
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('column-')) next.push(value as GenColumn)
    else info[key] = value
  }
  columns.value = next.sort((a, b) => a.sort - b.sort)
}
const draft = useDraft(() => readForm(), writeForm, key => {
  if (!key.startsWith('column-')) return key
  return '字段 ' + columns.value.find(c => 'column-' + c.columnId === key)?.columnName
})
function snapshot(detail: GeneratorDetail) {
  return readForm(normalized(detail.info), detail.rows.map((column, index) => ({ ...column, dictType: column.dictType || '', sort: index + 1 })))
}
function fetchDetails() {
  return apiData<GeneratorDetail>({ url: '/tool/gen/' + tableId.value, params: { client: 'atelier' } })
}

async function load() {
  loading.value = true
  try {
    const [detail, dicts, menuRows] = await Promise.all([
      fetchDetails(),
      apiData<DictType[]>({ url: '/system/dict/type/optionselect', method: 'GET' }),
      apiData<Menu[]>({ url: '/system/menu/list', method: 'GET' }),
    ])
    writeForm(snapshot(detail))
    draft.begin('generator.' + tableId.value)
    tables.value = detail.tables.filter((table) => table.tableId !== tableId.value)
    dictionaries.value = dicts
    menus.value = menuRows
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '生成配置加载失败' }
  finally { loading.value = false }
}

function flag(column: GenColumn, key: 'isInsert' | 'isEdit' | 'isList' | 'isQuery' | 'isRequired') { return column[key] === '1' }
function setFlag(column: GenColumn, key: 'isInsert' | 'isEdit' | 'isList' | 'isQuery' | 'isRequired', value: boolean) { column[key] = value ? '1' : '0' }
function moveColumn(index: number, direction: -1 | 1) {
  const target = index + direction
  if (target < 0 || target >= columns.value.length) return
  const [column] = columns.value.splice(index, 1)
  columns.value.splice(target, 0, column)
  columns.value.forEach((item, position) => { item.sort = position + 1 })
}

function validate(): string {
  for (const [key, label] of [['tableName', '表名称'], ['tableComment', '表描述'], ['className', '实体类名称'], ['functionAuthor', '作者'], ['packageName', '生成包路径'], ['moduleName', '生成模块名'], ['businessName', '生成业务名'], ['functionName', '生成功能名']] as const) {
    if (!String(info[key] || '').trim()) return `${label}不能为空`
  }
  if (info.tplCategory === 'tree' && (!info.treeCode || !info.treeParentCode || !info.treeName)) return '树表模板必须选择树编码、父编码和显示名称字段'
  if (info.tplCategory === 'sub' && (!info.subTableName || !info.subTableFkName)) return '主子表模板必须选择子表和关联外键'
  const invalid = columns.value.find((column) => !column.javaType || !column.javaField || !column.htmlType || !column.queryType)
  return invalid ? `字段 ${invalid.columnName} 的映射信息不完整` : ''
}

async function save() {
  if (draft.conflicts.length) { error.value = '请先选择冲突字段的内容'; return }
  error.value = validate()
  if (error.value) return
  saving.value = true
  try {
    await apiBody({
      url: '/tool/gen',
      method: 'PUT',
      data: {
        ...info,
        columns: columns.value,
        params: {
          genView: info.view ? '1' : '0',
          treeCode: info.treeCode,
          treeName: info.treeName,
          treeParentCode: info.treeParentCode,
          parentMenuId: info.parentMenuId,
        },
      },
    })
    draft.clear()
    toast.show('代码生成配置已保存', 'success')
    await router.push('/tool/gen')
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : '保存失败'
    if (reason instanceof ApiError && reason.code === 409) {
      try { draft.merge(snapshot(await fetchDetails())) }
      catch { error.value = '无法读取最新版本，请稍后再试。当前输入已保留。' }
    }
  }
  finally { saving.value = false }
}

function selectCategory(value: string) {
  info.tplCategory = value
  if (value !== 'sub') { info.subTableName = ''; info.subTableFkName = '' }
  if (value !== 'tree') { info.treeCode = ''; info.treeParentCode = ''; info.treeName = '' }
}

function onSubTableChange() { info.subTableFkName = '' }
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1700px] space-y-6">
    <PageHeader eyebrow="TOOLS / CODE GENERATOR" title="修改生成配置" :description="loading ? '正在读取数据库元数据…' : `${info.tableName || ''} · ${info.tableComment || ''}`"><template #actions><Button variant="outline" @click="router.push('/tool/gen')"><ArrowLeft />返回</Button><Button :disabled="saving || loading" @click="save"><Save />{{ saving ? '保存中…' : '保存配置' }}</Button></template></PageHeader>

    <DraftReview :draft="draft" />
    <div class="flex overflow-x-auto border-b border-border"><button v-for="tab in [{ key: 'basic', label: '基本信息', icon: Database }, { key: 'columns', label: '字段信息', icon: Columns3 }, { key: 'generation', label: '生成设置', icon: Settings2 }]" :key="tab.key" class="focus-ring flex h-11 items-center gap-2 border-b-2 px-5 text-sm font-medium" :class="activeTab === tab.key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'" @click="activeTab = tab.key as Tab"><component :is="tab.icon" class="size-4" />{{ tab.label }}</button></div>

    <p v-if="error" class="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{{ error }}</p>
    <div v-if="loading" class="rounded-md border border-border bg-card py-24 text-center text-sm text-muted-foreground">正在读取生成配置…</div>

    <form v-else-if="activeTab === 'basic'" class="grid gap-5 rounded-md border border-border bg-card p-5 sm:grid-cols-2" @submit.prevent="save"><label><span class="mb-1.5 block text-xs font-semibold">表名称 *</span><Input v-model="info.tableName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">表描述 *</span><Input v-model="info.tableComment as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">实体类名称 *</span><Input v-model="info.className as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">作者 *</span><Input v-model="info.functionAuthor as string" /></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">备注</span><Textarea v-model="info.remark as string" /></label></form>

    <div v-else-if="activeTab === 'columns'" class="space-y-3"><p class="text-xs leading-5 text-muted-foreground">通过上下移动调整生成字段顺序；开关决定字段在哪些操作中出现。</p><DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="sticky left-0 min-w-36 bg-muted px-3 py-3">字段列名</th><th class="min-w-44 px-3 py-3">字段描述</th><th class="min-w-32 px-3 py-3">物理类型</th><th class="min-w-32 px-3 py-3">{{ info.tplWebType === 'web' ? '映射类型' : 'Java 类型' }}</th><th class="min-w-40 px-3 py-3">{{ info.tplWebType === 'web' ? '字段属性' : 'Java 属性' }}</th><th class="px-3 py-3">插入</th><th class="px-3 py-3">编辑</th><th class="px-3 py-3">列表</th><th class="px-3 py-3">查询</th><th class="min-w-28 px-3 py-3">查询方式</th><th class="px-3 py-3">必填</th><th class="min-w-36 px-3 py-3">显示类型</th><th class="min-w-44 px-3 py-3">字典类型</th><th class="px-3 py-3">顺序</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="(column, index) in columns" :key="column.columnId" class="hover:bg-muted/25"><td class="sticky left-0 bg-card px-3 py-2 font-mono text-xs">{{ column.columnName }}</td><td class="px-3 py-2"><Input v-model="column.columnComment" /></td><td class="px-3 py-2 font-mono text-xs text-muted-foreground">{{ column.columnType }}</td><td class="px-3 py-2"><select v-model="column.javaType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-2 text-sm"><option v-for="value in ['Long','String','Integer','Double','BigDecimal','Date','Boolean']" :key="value" :value="value">{{ value }}</option></select></td><td class="px-3 py-2"><Input v-model="column.javaField" /></td><td v-for="key in ['isInsert','isEdit','isList','isQuery'] as const" :key="key" class="px-3 py-2 text-center"><Checkbox :model-value="flag(column, key)" @update:model-value="setFlag(column, key, $event)" /></td><td class="px-3 py-2"><select v-model="column.queryType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-2 text-sm"><option v-for="value in ['EQ','NE','GT','GTE','LT','LTE','LIKE','BETWEEN']" :key="value" :value="value">{{ value }}</option></select></td><td class="px-3 py-2 text-center"><Checkbox :model-value="flag(column, 'isRequired')" @update:model-value="setFlag(column, 'isRequired', $event)" /></td><td class="px-3 py-2"><select v-model="column.htmlType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-2 text-sm"><option value="input">文本框</option><option value="textarea">文本域</option><option value="select">下拉框</option><option value="radio">单选框</option><option value="checkbox">复选框</option><option value="datetime">日期控件</option><option value="imageUpload">图片上传</option><option value="fileUpload">文件上传</option><option value="editor">富文本</option></select></td><td class="px-3 py-2"><select v-model="column.dictType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-2 text-sm"><option value="">无字典</option><option v-for="dict in dictionaries" :key="dict.dictId" :value="dict.dictType">{{ dict.dictName }}</option></select></td><td class="px-3 py-2"><div class="flex gap-1"><Button size="icon" variant="ghost" :disabled="index === 0" aria-label="上移字段" @click="moveColumn(index, -1)"><ArrowUp /></Button><Button size="icon" variant="ghost" :disabled="index === columns.length - 1" aria-label="下移字段" @click="moveColumn(index, 1)"><ArrowDown /></Button></div></td></tr></tbody></DataTableShell></div>

    <form v-else class="space-y-6" @submit.prevent="save"><section class="grid gap-5 rounded-md border border-border bg-card p-5 sm:grid-cols-2"><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">生成模板</span><span class="grid gap-2 sm:grid-cols-3"><button v-for="option in [{ value: 'crud', label: '单表', text: '标准增删改查' }, { value: 'tree', label: '树表', text: '父子层级结构' }, { value: 'sub', label: '主子表', text: '关联明细数据' }]" :key="option.value" type="button" class="focus-ring rounded-md border p-4 text-left" :class="info.tplCategory === option.value ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'" @click="selectCategory(option.value)"><strong class="block text-sm">{{ option.label }}</strong><span class="mt-1 block text-xs text-muted-foreground">{{ option.text }}</span></button></span></label><label><span class="mb-1.5 block text-xs font-semibold">前端模板</span><select v-model="info.tplWebType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="element-ui">Vue 2 Element UI</option><option value="element-plus">Vue 3 Element Plus</option><option value="web">揽星全栈模块 · 单表 ZIP</option><option value="element-plus-typescript">Vue 3 Element Plus TypeScript</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">表单布局</span><select v-model.number="info.formColNum" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option :value="1">单列</option><option :value="2">双列</option><option :value="3">三列</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">生成包路径 *</span><Input v-model="info.packageName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">生成模块名 *</span><Input v-model="info.moduleName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">生成业务名 *</span><Input v-model="info.businessName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">生成功能名 *</span><Input v-model="info.functionName as string" /></label><label><span class="mb-1.5 block text-xs font-semibold">上级菜单</span><select v-model="info.parentMenuId" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="">不指定</option><option v-for="menu in menus.filter((item) => item.parentId === 0)" :key="menu.menuId" :value="menu.menuId">{{ menu.menuName }}</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">生成代码方式</span><select v-model="info.genType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">ZIP 压缩包</option><option value="1">自定义路径</option></select></label><label v-if="info.genType === '1'" class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">自定义路径</span><Input v-model="info.genPath as string" /></label><div class="sm:col-span-2"><Checkbox v-model="info.view as boolean" label="生成详情页" /></div></section>

      <section v-if="info.tplCategory === 'tree'" class="grid gap-5 rounded-md border border-border bg-card p-5 sm:grid-cols-3"><div class="sm:col-span-3"><p class="font-medium">树结构字段</p><p class="mt-1 text-xs text-muted-foreground">指定节点主键、父级关联和显示名称。</p></div><label v-for="field in [{ key: 'treeCode', label: '树编码字段' }, { key: 'treeParentCode', label: '树父编码字段' }, { key: 'treeName', label: '树名称字段' }]" :key="field.key"><span class="mb-1.5 block text-xs font-semibold">{{ field.label }}</span><select v-model="info[field.key]" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="">请选择</option><option v-for="column in columns" :key="column.columnId" :value="column.columnName">{{ column.columnName }} · {{ column.columnComment }}</option></select></label></section>

      <section v-if="info.tplCategory === 'sub'" class="grid gap-5 rounded-md border border-border bg-card p-5 sm:grid-cols-2"><div class="sm:col-span-2"><p class="font-medium">主子表关联</p><p class="mt-1 text-xs text-muted-foreground">选择明细表及其指向当前主表的外键。</p></div><label><span class="mb-1.5 block text-xs font-semibold">关联子表</span><select v-model="info.subTableName" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm" @change="onSubTableChange"><option value="">请选择</option><option v-for="table in tables" :key="table.tableId" :value="table.tableName">{{ table.tableName }} · {{ table.tableComment }}</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">子表外键</span><select v-model="info.subTableFkName" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="">请选择</option><option v-for="column in selectedSubColumns" :key="column.columnId" :value="column.columnName">{{ column.columnName }} · {{ column.columnComment }}</option></select></label></section>
    </form>
  </div>
</template>
