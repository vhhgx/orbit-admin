<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { Download, FileUp, RefreshCw, Undo2 } from 'lucide-vue-next'
import { Button, Dialog } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { apiData } from '@/lib/http'
import { saveJson, readJson } from '@/lib/save'
import { formatDate } from '@/lib/utils'
import { useBrandStore } from '@/stores/brand'
import { useAuthStore } from '@/stores/auth'
import { problem } from '@/lib/work'

type Result = 'conflict' | 'create' | 'update' | 'skip'
interface Entry { kind: string; [field: string]: unknown }
interface Exported { bundle: { entries: Entry[] }; skipped: string[]; rollback: { at: number; available: boolean } | null }
interface Plan {
  fingerprint: string
  stats: Record<Result, number>
  rows: { key: string; kind: string; status: Result; detail: string; fields: string[]; before: Entry | null; after: Entry }[]
}
const url = '/atelier/settings'
const names: Record<string, string> = { module: '模块', brand: '品牌', dictionary: '字典', option: '字典值', parameter: '参数', menu: '菜单', role: '角色' }
const labels: Record<Result, string> = { conflict: '冲突', create: '新增', update: '更新', skip: '跳过' }
const brand = useBrandStore()
const auth = useAuthStore()
const data = shallowRef<Exported>()
const preview = shallowRef<Plan>()
const source = shallowRef<unknown>()
const file = ref('')
const filter = ref<Result | ''>('')
const error = ref('')
const message = ref('')
const busy = ref(false)
const verify = ref(false)
const rollback = ref(false)
const input = ref<HTMLInputElement>()
const stats = computed(() => Object.keys(names).map(key => ({ title: names[key], count: data.value?.bundle.entries.filter(row => row.kind === key).length })))
const changes = computed(() => preview.value?.rows.filter(row => !filter.value || row.status === filter.value))
function describe(data: Entry | null) {
  return data ? JSON.stringify(data, (k, v) => k === 'logo' && v ? '已设置标识图片' : v, 2) : '尚未配置'
}
async function run(fn: () => Promise<void>) {
  error.value = message.value = ''
  busy.value = true
  try { await fn() } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
async function load() {
  data.value = await apiData({ url })
}
async function compare() {
  preview.value = undefined
  filter.value = ''
  preview.value = await apiData<Plan>({ url: url + '/preview', method: 'POST', data: source.value })
}
async function choose() {
  const selected = input.value?.files?.[0]
  if (!selected || !input.value) return
  input.value.value = ''
  preview.value = source.value = undefined
  file.value = selected.name
  source.value = await readJson(selected)
  await compare()
}
async function apply() {
  const undo = rollback.value
  verify.value = false
  const payload = undo ? { at: data.value?.rollback?.at } : { bundle: source.value, fingerprint: preview.value?.fingerprint }
  const result = await apiData<{ changed: number; warning: string }>({ url: url + (undo ? '/undo' : '/apply'), method: 'POST', data: payload })
  message.value = (undo ? '已恢复上一次发布前的配置。' : '已发布 ' + result.changed + ' 项配置。') + result.warning
  source.value = preview.value = undefined
  file.value = ''
  await Promise.all([load(), brand.load(), auth.hydrate()])
}
onMounted(() => run(load))
</script>

<template>
  <div class="mx-auto max-w-[1320px] space-y-6">
    <PageHeader title="配置迁移" eyebrow="DELIVERY / CONFIGURATION" description="在验收环境与交付环境之间迁移配置。角色按编码匹配，人员、部门绑定和业务记录留在本地。">
      <template #actions>
        <Button variant="outline" :disabled="busy || !data" @click="data && saveJson(data.bundle, 'orbit-admin-config')"><Download />导出配置</Button>
        <Button :disabled="busy || !!auth.enterprise?.readonly" @click="input?.click()"><FileUp />导入并比对</Button>
        <input ref="input" type="file" hidden accept=".json" @change="run(choose)" />
      </template>
    </PageHeader>
    <p v-if="error" class="rh-error" role="alert">{{ error }} <button class="underline" @click="run(load)">刷新环境</button></p>
    <p v-if="message" role="status" class="rounded border border-accent/30 bg-card p-3 text-sm">{{ message }}</p>
    <section v-if="data" class="rh-panel space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="rh-heading">{{ brand.value.name }} · 当前可迁移配置</h2>
        <Button variant="ghost" size="sm" :disabled="busy" @click="run(load)"><RefreshCw />刷新</Button>
      </div>
      <dl class="grid grid-cols-4 gap-4 sm:grid-cols-7">
        <div v-for="item in stats" :key="item.title"><dt class="rh-hint">{{ item.title }}</dt><dd class="text-xl font-semibold">{{ item.count }}</dd></div>
      </dl>
      <p class="rh-hint">仅迁移皮肤与侧栏主题参数。请确认品牌文案、字典和菜单名称中没有填入敏感内容。外部链接菜单、含查询串的菜单和安全参数不会导出。</p>
      <details v-if="data.skipped.length" class="text-sm">
        <summary class="cursor-pointer">有 {{ data.skipped.length }} 项配置未纳入</summary>
        <p v-for="(note, i) in data.skipped" :key="i" class="rh-hint">{{ note }}</p>
      </details>
      <div v-if="data.rollback" class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <span class="rh-hint">上次发布于 {{ formatDate(data.rollback.at) }}{{ !data.rollback.available ? '，后续已有变更，已锁定撤销' : '' }}</span>
        <Button size="sm" variant="outline" :disabled="!data.rollback.available || busy || auth.enterprise?.readonly" @click="rollback = true; verify = true"><Undo2 />撤销上次发布</Button>
      </div>
    </section>
    <section v-if="file" class="rh-panel space-y-4">
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="rh-heading mr-auto break-all">{{ file }}</h2>
        <Button size="sm" variant="outline" :disabled="busy || !source" @click="run(compare)">重新比对</Button>
        <Button size="sm" :disabled="busy || !preview || !!preview.stats.conflict || !(preview.stats.create + preview.stats.update)" @click="rollback = false; verify = true">发布到当前环境</Button>
      </div>
      <p v-if="busy" class="rh-hint">正在处理配置…</p>
      <template v-if="preview">
        <div class="flex flex-wrap gap-2">
          <Button size="sm" :variant="!filter ? 'default' : 'outline'" @click="filter = ''">全部</Button>
          <Button v-for="(title, key) in labels" :key="key" size="sm" :variant="filter === key ? 'default' : 'outline'" @click="filter = key">{{ title }} {{ preview.stats[key] }}</Button>
        </div>
        <div class="max-h-[54vh] divide-y divide-border overflow-auto">
          <details v-for="item in changes" :key="item.key" class="p-2 text-sm">
            <summary class="cursor-pointer break-all">
              <span :class="item.status === 'conflict' ? 'text-destructive' : 'text-accent'">{{ labels[item.status] }}</span>
              {{ names[item.kind] }} · {{ item.key }} <span class="rh-hint">{{ item.detail || item.fields.join('、') }}</span>
            </summary>
            <div class="mt-3 grid gap-4 md:grid-cols-2">
              <div v-for="(value, i) in [item.before, item.after]" :key="i" class="min-w-0 bg-muted p-3"><p class="mb-2">{{ i === 0 ? '本地' : '导入值' }}</p><pre class="whitespace-pre-wrap break-all text-xs">{{ describe(value) }}</pre></div>
            </div>
          </details>
        </div>
      </template>
    </section>
    <Dialog v-model:open="verify" :title="rollback ? '恢复上次配置' : '确认发布配置'" width="28rem">
      <p class="text-sm leading-6">{{ rollback ? '将恢复发布前的配置。为避免数据丢失，新增的业务表和业务数据会保留。' : '同编码角色的可迁移授权会按导入内容更新，影响当前成员。自定义部门须在本地分配。发布后保留一次撤销机会。' }}</p>
      <div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="verify = false">取消</Button><Button :disabled="busy" @click="run(apply)">{{ rollback ? '确认恢复' : '确认发布' }}</Button></div>
    </Dialog>
  </div>
</template>
