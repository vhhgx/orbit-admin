<script setup lang="ts">
import { computed, ref } from 'vue'
import { ListChecks, Trash2, Undo2 } from 'lucide-vue-next'
import { Button, Dialog, Input } from '@/components/ui'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { apiData, apiPage } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

type Mode = 'page' | 'selected' | 'matching'
type Action = 'remove' | 'disable' | 'enable' | 'restore'
interface Preview { id: string; label: string; eligible: number; rows: { id: number; name: string; reason: string }[] }
interface Result { id: string; success: number; failed: number; skipped: number; rows: { id: number; status: string; reason: string }[] }
interface Deleted { customerId: number; customerName: string; updateTime: string }
const mode = defineModel<Mode>('mode', { required: true })
const props = defineProps<{ selected: string[]; filters: Record<string, string>; total: number }>()
const emit = defineEmits<{ done: [] }>()
const auth = useAuthStore()
const toast = useToastStore()
const plan = ref<Preview>()
const result = ref<Result>()
const dialog = ref(false)
const report = ref(false)
const recycle = ref(false)
const busy = ref(false)
const failure = ref('')
const deleted = ref<Deleted[]>([])
const page = ref(1)
const count = ref(0)
const newName = ref('')
const target = ref<number>()
const selected = computed(() => mode.value === 'matching' ? props.total : props.selected.length)
const labels = { page: '仅本页勾选', selected: '保留跨页勾选', matching: '全部匹配结果' }
const states: Record<string, string> = { success: '成功', skipped: '已跳过', failed: '失败' }
const base = '/business/customer'
async function run(action: () => Promise<void>) {
  busy.value = true
  failure.value = ''
  try { await action() }
  catch (e) {
    failure.value = e instanceof Error ? e.message : '操作失败'
    if (!dialog.value && !recycle.value) toast.show('预览失败', 'error', failure.value)
  } finally { busy.value = false }
}
async function preview(action: Action, singleId?: string) {
  await run(async () => {
    target.value = action === 'restore' ? Number(singleId) : undefined
    newName.value = ''
    const scope = singleId ? 'page' : mode.value
    plan.value = await apiData<Preview>({ url: base + '/batch/preview', method: 'POST',
      data: { action, mode: scope, ids: singleId ? [singleId] : scope === 'matching' ? [] : props.selected, filters: scope === 'matching' ? props.filters : {} } })
    dialog.value = true
  })
}
async function loadRecycle(n = 1) {
  const data = await apiPage<Deleted>(base + '/recycle', { pageNum: n, pageSize: 10 })
  deleted.value = data.rows
  count.value = data.total
  page.value = n
  recycle.value = true
}
async function execute() {
  if (!plan.value || busy.value) return
  await run(async () => {
    const rename = target.value && newName.value.trim() ? { [target.value]: newName.value.trim() } : {}
    result.value = await apiData<Result>({ url: base + '/batch/commit', method: 'POST', data: { id: plan.value!.id, rename }, timeout: 60000 })
    const { success, skipped, failed } = result.value
    toast.show('成功 ' + success + ' 条，跳过 ' + skipped + ' 条，失败 ' + failed + ' 条', skipped || failed ? 'warning' : 'success')
    dialog.value = false
    emit('done')
    if (recycle.value) await loadRecycle(deleted.value.length === 1 && page.value > 1 ? page.value - 1 : page.value)
    if (skipped || failed) report.value = true
  })
}
defineExpose({ preview })
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <template v-if="auth.can('business:customer:remove') || auth.can('business:customer:edit')">
      <select v-model="mode" class="rh-select !h-8 !text-xs" aria-label="批量操作范围">
        <option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option>
      </select>
      <span class="text-xs text-muted-foreground">{{ selected }} 条</span>
      <template v-if="auth.can('business:customer:edit')">
        <Button size="sm" variant="outline" :disabled="busy || !selected" @click="preview('enable')">批量启用</Button>
        <Button size="sm" variant="outline" :disabled="busy || !selected" @click="preview('disable')">批量停用</Button>
      </template>
      <Button v-if="auth.can('business:customer:remove')" size="sm" variant="outline" class="text-destructive" :disabled="busy || !selected" @click="preview('remove')"><Trash2 />批量删除</Button>
    </template>
    <Button v-if="auth.can('business:customer:restore')" variant="ghost" size="sm" @click="run(() => loadRecycle())"><Undo2 />回收站</Button>
    <Button v-if="result" variant="ghost" size="sm" @click="report = true"><ListChecks />上次结果</Button>
  </div>
  <Dialog v-model:open="recycle" title="客户回收站">
    <p v-if="failure && !dialog" class="rh-error">{{ failure }}</p>
    <div v-if="!deleted.length" class="rh-hint py-6 text-center">回收站为空</div>
    <div v-for="row in deleted" :key="row.customerId" class="flex items-center gap-3 border-b border-border py-3 text-sm">
      <div class="min-w-0 flex-1"><p class="truncate">{{ row.customerName }}</p><p class="rh-hint">{{ row.updateTime }}</p></div>
      <Button size="sm" variant="outline" :disabled="busy" @click="preview('restore', String(row.customerId))">恢复</Button>
    </div>
    <PaginationControls v-if="count" :page="page" :total="count" :page-size="10" @change="n => run(() => loadRecycle(n))" />
  </Dialog>
  <Dialog v-model:open="dialog" :title="(plan?.label || '') + ' · 操作预览'">
    <div v-if="plan" class="space-y-4">
      <p class="text-sm">共 {{ plan.rows.length }} 条，可处理 {{ plan.eligible }} 条。确认时会跳过已变更的记录。</p>
      <div class="max-h-64 divide-y divide-border overflow-auto rounded-md border border-border px-3">
        <p v-for="row in plan.rows" :key="row.id" class="flex items-center gap-3 py-2 text-sm">
          <span class="min-w-0 flex-1 truncate">{{ row.name || '不可见记录' }}（{{ row.id }}）</span>
          <span v-if="row.reason" class="text-xs text-destructive">{{ row.reason }}</span>
        </p>
      </div>
      <label v-if="target" class="rh-field">恢复后的名称<Input v-model="newName" placeholder="留空沿用原名，同名时请重新命名" maxlength="100" /></label>
      <p class="rh-hint">预览 10 分钟内有效。删除的客户可以从回收站恢复。</p>
      <p v-if="failure" class="rh-error">{{ failure }}</p>
      <div class="flex justify-end gap-2"><Button variant="outline" :disabled="busy" @click="dialog = false">取消</Button><Button :disabled="busy || !plan.eligible" @click="execute">确认操作</Button></div>
    </div>
  </Dialog>
  <Dialog v-model:open="report" title="处理结果">
    <div v-if="result" class="space-y-3">
      <p class="text-sm">成功 {{ result.success }} 条，跳过 {{ result.skipped }} 条，失败 {{ result.failed }} 条</p>
      <p class="rh-hint break-all">批次 {{ result.id }}</p>
      <p v-for="row in result.rows" :key="row.id" class="border-t border-border pt-2 text-sm">#{{ row.id }} · {{ states[row.status] }} {{ row.reason }}</p>
    </div>
  </Dialog>
</template>
