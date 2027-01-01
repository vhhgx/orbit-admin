<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { Archive, CheckCircle2, Download, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import { Button, Dialog } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { useAuthStore } from '@/stores/auth'
import { apiData, http } from '@/lib/http'
import { problem } from '@/lib/work'
import { saveBlob, saveJson } from '@/lib/save'
import { formatDate } from '@/lib/utils'

interface ArchiveInfo {
  id: string; scope: string; version: string; createdAt: number; files: number; custom: number; bytes: number
  attachments: number; records: Record<string, number>; users: number; grants: string
}
interface Overview {
  version: string; compatibility: { node: string; client: string; legacy: string; archive: string }; ready: boolean
  checks: { name: string; detail: string; ok: boolean }[]; schema: { applied: string[]; pending: string[]; unknown: string[] }
  archives: ArchiveInfo[]; rejected: string[]; installed: { id: string; version: string; enabled: boolean }[]
  compiled: { id: string; version: string; title: string }[]; history: { version: string; title: string; detail: string }[]
  operations: { id: number; action: string; ref: string; actor: string; at: string }[]
}
interface Drill {
  archive: string; from: string; target: string; applied: string[]; pending: string[]; customChanges: string[]
  menuChange: boolean; permissions: string; attachments: number; records: Record<string, number>
}
const url = '/atelier/release'
const auth = useAuthStore()
const info = shallowRef<Overview>()
const report = shallowRef<Drill>()
const selection = ref<ArchiveInfo>()
const action = ref('')
const confirmation = ref(false)
const error = ref('')
const pending = ref('')
const message = ref('')
const options = { timeout: 600000 }
async function load() { info.value = await apiData({ url }) }
async function run(label: string, fn: () => Promise<void>) {
  pending.value = label
  error.value = message.value = ''
  try { await fn() } catch (e) { error.value = problem(e) }
  finally { pending.value = '' }
}
function ask(item?: ArchiveInfo) {
  selection.value = item
  action.value = item ? '下载备份' : '创建备份'
  confirmation.value = true
}
async function confirm() {
  confirmation.value = false
  if (selection.value) {
    const data = await http.get<Blob>(url + '/' + selection.value.id + '/download', { responseType: 'blob', ...options })
    saveBlob(data.data, 'orbit-admin-' + selection.value.id + '.tar.gz')
    message.value = '已导出选定备份。请将文件放在受控位置。'
  } else {
    const result = await apiData<ArchiveInfo>({ url: url + '/backup', method: 'POST', ...options })
    message.value = '备份已完成，编号 ' + result.id
  }
  await load()
}
async function rehearse(item: ArchiveInfo) {
  report.value = undefined
  report.value = await apiData({ url: url + '/' + item.id + '/rehearse', method: 'POST', ...options })
  await load()
}
onMounted(() => run('环境自检', load))
</script>

<template>
  <div class="mx-auto max-w-[1440px] space-y-6">
    <PageHeader title="升级与恢复" eyebrow="DELIVERY / RELEASE" description="先检查运行环境。用备份在隔离目录执行迁移，核对数据和定制代码，再决定是否切换。">
      <template #actions>
        <Button variant="outline" :disabled="!!pending" @click="run('环境自检', load)"><RefreshCw />环境自检</Button>
        <Button :disabled="!!pending || !info?.ready" @click="ask()"><Archive />创建备份</Button>
      </template>
    </PageHeader>
    <p v-if="pending" role="status" class="rh-hint">正在{{ pending }}，请稍候…</p>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
    <p v-if="message" role="status" class="text-sm text-accent">{{ message }}</p>
    <template v-if="info">
      <div class="grid gap-5 xl:grid-cols-2">
        <section class="rh-panel space-y-4">
          <h2 class="rh-heading">当前版本　{{ info.version }}</h2>
          <p class="rh-hint">{{ info.compatibility.client }} · {{ info.compatibility.legacy }} · Node {{ info.compatibility.node }}</p>
          <div class="divide-y divide-border">
            <div v-for="item in info.compiled" :key="item.id" class="flex flex-wrap items-center gap-2 py-2 text-sm">
              <strong>{{ item.title }}</strong><span>{{ item.version }}</span>
              <span class="rh-hint ml-auto">{{ info.installed.find(row => row.id === item.id)?.enabled ? '已启用' : '未启用' }} · 已安装版本 {{ info.installed.find(row => row.id === item.id)?.version || '—' }}</span>
            </div>
          </div>
          <details class="text-sm"><summary class="cursor-pointer">五个开发阶段的功能说明</summary>
            <p v-for="row in info.history" :key="row.version" class="rh-hint mt-2"><strong>{{ row.version }} · {{ row.title }}</strong>　{{ row.detail }}</p>
          </details>
          <details class="text-sm"><summary class="cursor-pointer">已迁移 {{ info.schema.applied.length }} 项，待迁移 {{ info.schema.pending.length }} 项</summary>
            <p v-for="id in info.schema.applied" :key="id" class="rh-hint">{{ id }}</p>
            <p v-for="id in info.schema.pending" :key="id">待应用　{{ id }}</p>
            <p v-for="id in info.schema.unknown" :key="id" class="rh-error">未知版本　{{ id }}</p>
          </details>
        </section>
        <section class="rh-panel space-y-3">
          <h2 class="rh-heading">运行环境</h2>
          <div v-for="item in info.checks" :key="item.name" class="flex items-start gap-2 text-sm">
            <component :is="item.ok ? CheckCircle2 : TriangleAlert" :class="item.ok ? 'text-accent' : 'text-destructive'" class="mt-0.5 size-4 shrink-0" />
            <span class="min-w-24">{{ item.name }}</span><span class="rh-hint">{{ item.detail }}</span>
          </div>
        </section>
      </div>
      <section v-if="report" class="rh-panel space-y-3 border-accent">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="rh-heading">恢复演练通过　{{ report.from }} → {{ report.target }}</h2>
          <Button variant="outline" size="sm" @click="saveJson(report, 'verification-' + report.archive)"><Download />演练报告</Button>
        </div>
        <p class="text-sm">新增迁移 {{ report.applied.length }} 项 · 附件 {{ report.attachments }} 个 · 权限核对一致</p>
        <p class="rh-hint break-all">备份 {{ report.archive }}　临时副本已清理，运行中的数据库未切换。</p>
        <p v-if="report.menuChange" class="rh-hint">菜单随迁移发生变化，请核对新入口。</p>
        <p v-if="report.customChanges.length" class="rh-error">需人工合并定制文件　{{ report.customChanges.join('、') }}</p>
      </section>
      <section class="rh-panel space-y-4">
        <h2 class="rh-heading">{{ auth.enterprise ? '本企业备份与交接' : '备份与恢复演练' }}</h2>
        <p class="rh-hint">归档含数据库、文件{{ auth.enterprise ? '' : '和可识别的模块定制代码' }}。请先暂停业务写入，等待导入导出和大文件上传结束。切换前在停写窗口重新备份。</p>
        <p v-if="info.rejected?.length" class="rh-error break-all" role="alert">有 {{ info.rejected.length }} 份归档无法读取，请核对目录权限、清单及所属环境。已跳过 {{ info.rejected.join('、') }}</p>
        <p v-if="!info.archives.length && !info.rejected?.length" class="rh-hint border-t border-border pt-5">尚未创建备份。</p>
        <article v-for="item in info.archives" :key="item.id" class="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
          <div class="min-w-0 space-y-1 text-sm">
            <strong>{{ formatDate(item.createdAt) }} · {{ item.version }} · {{ (item.bytes / 1048576).toFixed(2) }} MB</strong>
            <p class="rh-hint break-all">{{ item.scope }} · {{ item.id }}</p>
            <p class="rh-hint">成员 {{ item.users }} · 文件 {{ item.files }} · 附件 {{ item.attachments }} · 扩展 {{ item.custom }}
              <span v-for="(count, key) in item.records" :key="key"> · {{ info.compiled.find(app => app.id === key)?.title || key }} {{ count }}</span>
            </p>
          </div>
          <div class="flex gap-2">
            <Button size="sm" variant="outline" :disabled="!!pending" @click="ask(item)"><Download />下载备份</Button>
            <Button size="sm" :disabled="!!pending" @click="run('恢复与迁移演练', () => rehearse(item))">恢复演练</Button>
          </div>
        </article>
        <details class="text-sm">
          <summary class="cursor-pointer">如何切换到新版本或退回原版本</summary>
          <p class="rh-hint mt-3">先在离线工具中核验并解包。upgrade 生成已迁移副本，restore 保留原数据库版本。将对应服务的 DB_FILENAME 和 PROFILE_PATH 指向副本中的 workspace.sqlite 和 files。定制文件位于 project，须核对后再构建。保留旧部署便于回退。</p>
        </details>
      </section>
      <details class="rh-panel text-sm">
        <summary class="cursor-pointer">最近操作记录</summary>
        <div v-for="row in info.operations" :key="row.id" class="rh-hint mt-2 break-all">{{ formatDate(row.at) }} · {{ row.actor }} · {{ row.action }} · {{ row.ref }}</div>
      </details>
    </template>
    <Dialog v-model:open="confirmation" :title="action" width="30rem">
      <p class="text-sm leading-6">{{ selection ? '备份包含账号凭据摘要、业务记录和附件。下载的是未加密的压缩包，请只在受控设备保存。' : '确认已暂停业务写入，并在服务器预留足够空间。将创建单独的备份目录。' }}</p>
      <div class="mt-5 flex justify-end gap-2"><Button variant="outline" @click="confirmation = false">取消</Button><Button :disabled="!!pending" @click="run(action, confirm)">确认{{ action }}</Button></div>
    </Dialog>
  </div>
</template>
