<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Download, Upload } from 'lucide-vue-next'
import { Button, Dialog } from '@/components/ui'
import { apiData, downloadGetFile } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface Preview {
  id?: string; version: string; message?: string; headers: string[]; mapping: Record<string, string>
  counts?: Record<string, number>; rows?: { row: number; name: string; kind: string; reason: string }[]
}
const props = defineProps<{ selected: string[]; filters: Record<string, string>; total: number }>()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()
const open = ref(false)
const exporting = ref(false)
const exportSelection = ref(false)
const busy = ref(false)
const error = ref('')
const file = ref<File>()
const preview = ref<Preview>()
const strategy = ref('reject')
const mapping = ref<Record<string, string>>({})
const retry = ref('')
const approved = ref('')
const names: Record<string, string> = { customerName: '客户名称', contactName: '联系人', phone: '手机号', email: '邮箱', status: '状态', remark: '备注' }
const kinds: Record<string, string> = { add: '新增', update: '更新', skip: '跳过', error: '错误' }
const base = '/business/customer'
const ready = computed(() => Boolean(approved.value && !busy.value))
const filterTip = computed(() => Object.entries(props.filters).map(([key, value]) => (names[key] || key) + ' · ' + value).join('，') || '无筛选条件')

function reset() {
  approved.value = ''
  file.value = undefined
  preview.value = undefined
  mapping.value = {}
  strategy.value = 'reject'
  error.value = ''
}
function beginImport(key = '') {
  reset()
  retry.value = key
  open.value = true
}
function beginExport() {
  error.value = ''
  exportSelection.value = !!props.selected.length
  exporting.value = true
}
async function run(action: () => Promise<void>) {
  busy.value = true
  error.value = ''
  try { await action() }
  catch (e) { error.value = e instanceof Error ? e.message : '处理失败，请重试' }
  finally { busy.value = false }
}
async function inspect() {
  if (!file.value) return
  approved.value = ''
  const body = new FormData()
  body.append('file', file.value)
  body.append('version', 'customer-v1')
  body.append('mapping', JSON.stringify(mapping.value))
  body.append('strategy', strategy.value)
  if (retry.value) body.append('retryOf', retry.value)
  const response = await apiData<Preview>({ url: base + '/import/preview', method: 'POST', data: body, timeout: 90000 })
  preview.value = response
  mapping.value = response.mapping
  approved.value = response.id || ''
}
function picked(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0]
  mapping.value = {}
  preview.value = undefined
  approved.value = ''
  if (file.value) void run(inspect)
}
async function submit(isExport: boolean) {
  const data = isExport ? exportSelection.value ? { ids: props.selected } : props.filters : { id: approved.value }
  await apiData({
    url: base + (isExport ? '/export/task' : '/import/confirm'), method: 'POST', data, timeout: 60000,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  })
  open.value = false
  exporting.value = false
  toast.show('已加入任务中心，可离开当前页面', 'success')
  if (retry.value) await router.replace({ path: '/business/customer' })
  // Wait until the modal returns focus to its trigger before opening the task popover.
  requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new Event('open-data-tasks'))))
}
onMounted(() => {
  if (typeof route.query.retry === 'string' && auth.can('business:customer:import')) beginImport(route.query.retry)
})
</script>

<template>
  <Button v-if="auth.can('business:customer:import')" variant="outline" @click="beginImport()"><Upload />导入</Button>
  <Button v-if="auth.can('business:customer:export')" variant="outline" @click="beginExport()"><Download />导出</Button>
  <Dialog v-model:open="open" :title="retry ? '重试导入失败的行' : '客户导入 · v1'" width="44rem">
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="rh-hint">支持 .xlsx，最多 5 MB、5000 行。确认前不会写入客户。</p>
        <Button v-if="retry" size="sm" variant="outline" @click="run(() => downloadGetFile('/system/dataTask/' + retry + '/download', { kind: 'error' }, '客户错误行.xlsx'))">下载待修正文件</Button>
        <Button v-else size="sm" variant="outline" @click="run(() => downloadGetFile(base + '/import/template', {}, '客户模板-v1.xlsx'))">下载模板</Button>
      </div>
      <p v-if="retry" class="rh-hint">请在错误文件中修正内容，保留原行号，仅补交失败记录。</p>
      <fieldset class="space-y-4" :disabled="busy">
        <label class="rh-field">同名客户处理方式
          <select v-model="strategy" class="rh-select" @change="approved = ''">
            <option value="reject">标记为错误</option><option value="skip">跳过同名记录</option>
            <option v-if="auth.can('business:customer:edit')" value="update">更新已有客户的非空字段</option>
          </select>
        </label>
        <input type="file" accept=".xlsx" aria-label="客户工作簿" class="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:py-2" @change="picked" />
        <div v-if="preview" class="space-y-3">
          <h3 class="text-sm font-semibold">字段映射</h3>
          <p v-if="preview.message" class="rh-hint">{{ preview.message }}</p>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label v-for="(label, key) in names" :key="key" class="rh-field">{{ label }}
              <select v-model="mapping[key]" class="rh-select w-full" @change="approved = ''">
                <option value="">{{ key === 'customerName' ? '请选择' : '忽略此列' }}</option>
                <option v-for="header in preview.headers" :key="header" :value="header">{{ header }}</option>
              </select>
            </label>
          </div>
          <template v-if="approved">
            <div class="flex flex-wrap gap-3 text-sm">
              <span v-for="(label, kind) in kinds" :key="kind" :class="kind === 'error' && 'text-destructive'">{{ label }} {{ preview.counts?.[kind] || 0 }}</span>
            </div>
            <div class="max-h-44 divide-y divide-border overflow-auto rounded-md border border-border px-3">
              <div v-for="row in preview.rows" :key="row.row" class="grid grid-cols-[3rem_1fr_auto] gap-2 py-2 text-xs">
                <span>#{{ row.row }}</span><span class="truncate">{{ row.name || '空' }}</span><span :class="row.kind === 'error' && 'text-destructive'">{{ kinds[row.kind] }} {{ row.reason }}</span>
              </div>
            </div>
            <p class="rh-hint">仅展示前 500 行。试算结果 15 分钟内有效，确认后可在任务中心下载完整错误文件。</p>
          </template>
        </div>
      </fieldset>
      <p v-if="error" class="rh-error" role="alert">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <Button variant="outline" :disabled="busy || !file" @click="run(inspect)">重新试算</Button>
        <Button :disabled="!ready" @click="run(() => submit(false))">{{ busy ? '正在处理…' : '确认导入' }}</Button>
      </div>
    </div>
  </Dialog>
  <Dialog v-model:open="exporting" title="后台导出客户" width="30rem">
    <div class="space-y-4 text-sm">
      <label class="flex gap-2"><input v-model="exportSelection" type="radio" :value="false" />匹配当前查询的 {{ total }} 条记录</label>
      <p class="rh-hint ml-5">{{ filterTip }}</p>
      <label class="flex gap-2"><input v-model="exportSelection" type="radio" :value="true" :disabled="!selected.length" />仅导出勾选的 {{ selected.length }} 条记录</label>
      <p class="rh-hint">按实际导出权限生成 Excel。请在任务中心下载，数据或权限变化后需重新生成。</p>
      <p v-if="error" class="rh-error">{{ error }}</p>
      <div class="text-right"><Button :disabled="busy || !(exportSelection ? selected.length : total)" @click="run(() => submit(true))">确认导出</Button></div>
    </div>
  </Dialog>
</template>
