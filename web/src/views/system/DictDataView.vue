<script setup lang="ts">
defineOptions({ name: 'DictDataView' })
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Download, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Badge, Button, Checkbox, DataTableShell, Dialog, Input, Textarea } from '@/components/ui'
import { apiBody, apiData, apiPage, ApiError, downloadFile } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface DictType { dictId: number; dictName: string; dictType: string; status: string }
interface DictData {
  dictCode: number
  dictSort: number
  dictLabel: string
  dictValue: string
  dictType: string
  cssClass?: string
  listClass?: string
  isDefault: string
  status: string
  remark?: string
  createTime?: string
}

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()
const rows = ref<DictData[]>([])
const types = ref<DictType[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const editorOpen = ref(false)
const deleteOpen = ref(false)
const saving = ref(false)
const selected = reactive(new Set<number>())
const pendingCodes = ref<number[]>([])
const formError = ref('')
const filters = reactive({ dictType: '', dictLabel: '', status: '' })
const form = reactive({ dictCode: undefined as number | undefined, dictType: '', dictLabel: '', dictValue: '', cssClass: '', listClass: 'default', dictSort: 0, isDefault: 'N', status: '0', remark: '' })

const activeType = computed(() => types.value.find((item) => item.dictType === filters.dictType))
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.has(row.dictCode)))

async function loadTypes() {
  types.value = await apiData<DictType[]>({ url: '/system/dict/type/optionselect', method: 'GET' })
  const dictId = Number(route.params.dictId)
  if (dictId) {
    const detail = await apiData<DictType>({ url: `/system/dict/type/${dictId}`, method: 'GET' })
    filters.dictType = detail?.dictType || types.value.find((item) => item.dictId === dictId)?.dictType || ''
  }
  if (!filters.dictType && types.value.length) filters.dictType = types.value[0].dictType
}

async function load() {
  loading.value = true
  try {
    const result = await apiPage<DictData>('/system/dict/data/list', { pageNum: page.value, pageSize, ...filters })
    rows.value = result.rows
    total.value = result.total
    selected.clear()
  } catch (reason) { toast.show('字典数据加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

function resetFilters() { filters.dictLabel = ''; filters.status = ''; page.value = 1; void load() }
function toggleRow(code: number, checked: boolean) { if (checked) selected.add(code); else selected.delete(code) }
function togglePage(checked: boolean) { rows.value.forEach((row) => checked ? selected.add(row.dictCode) : selected.delete(row.dictCode)) }

function resetForm() {
  Object.assign(form, { dictCode: undefined, dictType: filters.dictType, dictLabel: '', dictValue: '', cssClass: '', listClass: 'default', dictSort: 0, isDefault: 'N', status: '0', remark: '' })
  formError.value = ''
}

async function openEditor(row?: DictData) {
  resetForm()
  try {
    if (row) Object.assign(form, await apiData<DictData>({ url: `/system/dict/data/${row.dictCode}`, method: 'GET' }))
    editorOpen.value = true
  } catch (reason) { toast.show('无法读取字典数据', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function save() {
  if (!form.dictLabel.trim()) { formError.value = '数据标签不能为空'; return }
  if (!form.dictValue.trim()) { formError.value = '数据键值不能为空'; return }
  if (!form.dictType) { formError.value = '字典类型不能为空'; return }
  saving.value = true
  formError.value = ''
  try {
    await apiBody({ url: '/system/dict/data', method: form.dictCode ? 'PUT' : 'POST', data: form })
    editorOpen.value = false
    toast.show(form.dictCode ? '字典数据已更新' : '字典数据已创建', 'success')
    await load()
  } catch (reason) { formError.value = reason instanceof ApiError ? reason.message : '保存失败' }
  finally { saving.value = false }
}

function requestDelete(codes: number[]) { pendingCodes.value = codes; deleteOpen.value = true }

async function remove() {
  if (!pendingCodes.value.length) return
  try {
    await apiBody({ url: `/system/dict/data/${pendingCodes.value.join(',')}`, method: 'DELETE' })
    deleteOpen.value = false
    toast.show(`已删除 ${pendingCodes.value.length} 条字典数据`, 'success')
    await load()
  } catch (reason) { toast.show('删除失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function exportData() {
  try { await downloadFile('/system/dict/data/export', filters, `字典数据_${Date.now()}.xlsx`); toast.show('导出文件已生成', 'success') }
  catch (reason) { toast.show('导出失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function labelVariant(listClass?: string) {
  if (listClass === 'success') return 'success' as const
  if (listClass === 'warning') return 'warning' as const
  if (listClass === 'danger') return 'destructive' as const
  if (listClass === 'info') return 'neutral' as const
  return 'outline' as const
}

watch(() => filters.dictType, () => { page.value = 1; void load() })
onMounted(async () => { try { await loadTypes(); await load() } catch (reason) { toast.show('字典类型加载失败', 'error', reason instanceof Error ? reason.message : undefined) } })
</script>

<template>
  <div class="mx-auto max-w-[1500px] space-y-6">
    <PageHeader eyebrow="SYSTEM / TAXONOMY" title="字典数据" :description="activeType ? `${activeType.dictName} · ${activeType.dictType}` : '维护字典类型下的业务枚举值。'">
      <template #actions>
        <Button variant="outline" @click="router.push('/system/dict')"><ArrowLeft />返回字典类型</Button>
        <Button v-if="auth.can('system:dict:export')" variant="outline" @click="exportData"><Download />导出</Button>
        <Button v-if="auth.can('system:dict:remove')" variant="outline" class="text-destructive" :disabled="!selected.size" @click="requestDelete([...selected])"><Trash2 />批量删除</Button>
        <Button v-if="auth.can('system:dict:add')" @click="openEditor()"><Plus />新增数据</Button>
      </template>
    </PageHeader>

    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-[1fr_1fr_180px_auto]" @submit.prevent="page = 1; load()">
      <select v-model="filters.dictType" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option v-for="item in types" :key="item.dictId" :value="item.dictType">{{ item.dictName }} · {{ item.dictType }}</option></select>
      <Input v-model="filters.dictLabel" placeholder="字典标签" />
      <select v-model="filters.status" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部状态</option><option value="0">正常</option><option value="1">停用</option></select>
      <div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button type="button" variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div>
    </form>

    <DataTableShell>
      <thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><th class="px-3 py-3">编码</th><th class="px-3 py-3">标签</th><th class="px-3 py-3">键值</th><th class="px-3 py-3">排序</th><th class="px-3 py-3">默认</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">备注</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th></tr></thead>
      <tbody class="divide-y divide-border">
        <tr v-for="row in rows" :key="row.dictCode" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(row.dictCode)" :aria-label="`选择${row.dictLabel}`" @update:model-value="toggleRow(row.dictCode, $event)" /></td><td class="px-3 py-3 font-mono text-xs">#{{ row.dictCode }}</td><td class="px-3 py-3"><Badge :variant="labelVariant(row.listClass)" :class="row.cssClass">{{ row.dictLabel }}</Badge></td><td class="px-3 py-3 font-mono text-xs">{{ row.dictValue }}</td><td class="px-3 py-3">{{ row.dictSort }}</td><td class="px-3 py-3">{{ row.isDefault === 'Y' ? '是' : '否' }}</td><td class="px-3 py-3"><Badge :variant="row.status === '0' ? 'success' : 'neutral'">{{ row.status === '0' ? '正常' : '停用' }}</Badge></td><td class="max-w-56 truncate px-3 py-3 text-muted-foreground">{{ row.remark || '—' }}</td><td class="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.createTime) }}</td><td class="px-3 py-2"><div class="flex justify-end gap-1"><Button v-if="auth.can('system:dict:edit')" size="icon" variant="ghost" :aria-label="`编辑${row.dictLabel}`" @click="openEditor(row)"><Pencil /></Button><Button v-if="auth.can('system:dict:remove')" size="icon" variant="ghost" class="text-destructive" :aria-label="`删除${row.dictLabel}`" @click="requestDelete([row.dictCode])"><Trash2 /></Button></div></td></tr>
        <tr v-if="loading"><td colspan="10" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取字典数据…</td></tr><tr v-else-if="!rows.length"><td colspan="10" class="px-4 py-14 text-center text-sm text-muted-foreground">当前字典类型暂无数据</td></tr>
      </tbody>
    </DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="editorOpen" :title="form.dictCode ? '编辑字典数据' : '新增字典数据'" width="40rem">
      <form class="space-y-5" @submit.prevent="save"><div class="grid gap-4 sm:grid-cols-2"><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">字典类型</span><Input v-model="form.dictType" disabled /></label><label><span class="mb-1.5 block text-xs font-semibold">数据标签 *</span><Input v-model="form.dictLabel" /></label><label><span class="mb-1.5 block text-xs font-semibold">数据键值 *</span><Input v-model="form.dictValue" /></label><label><span class="mb-1.5 block text-xs font-semibold">显示排序 *</span><Input v-model="form.dictSort" type="number" /></label><label><span class="mb-1.5 block text-xs font-semibold">回显样式</span><select v-model="form.listClass" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="default">默认</option><option value="primary">主要</option><option value="success">成功</option><option value="info">信息</option><option value="warning">警告</option><option value="danger">危险</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">样式属性</span><Input v-model="form.cssClass" /></label><label><span class="mb-1.5 block text-xs font-semibold">默认值</span><select v-model="form.isDefault" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="N">否</option><option value="Y">是</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">停用</option></select></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">备注</span><Textarea v-model="form.remark" /></label></div><p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p><div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</Button></div></form>
    </Dialog>

    <Dialog v-model:open="deleteOpen" title="删除字典数据" width="28rem"><p class="text-sm leading-6">确认删除选中的 {{ pendingCodes.length }} 条字典数据？此操作会同步刷新该类型缓存。</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="deleteOpen = false">取消</Button><Button variant="destructive" @click="remove"><Trash2 />确认删除</Button></div></Dialog>
  </div>
</template>
