<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { Download, FileUp, RefreshCw } from 'lucide-vue-next'
import { Button, Dialog, Input } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { apiData } from '@/lib/http'
import { readJson, saveJson } from '@/lib/save'
import { problem } from '@/lib/work'
import { formatDate } from '@/lib/utils'

interface Member { id: number; account: string; name: string; active: boolean; external: boolean; departed: boolean }
interface Info {
  enabled: boolean; issuer: string; roles: { code: string; name: string }[]; members: Member[]; departments: string[]
  issues: { id: string; account: string; reason: string; createdAt: number }[]
}
interface Plan {
  fingerprint: string
  rows: { line: number; account: string; action: string; reason: string; department?: string; roles?: string[]; prior?: string; creates?: string[] }[]
}
interface Exit { account: string; successor: string; issues: string[]; customers: number; pending: number; fingerprint: string }
const url = '/atelier/identity'
const info = shallowRef<Info>()
const preview = shallowRef<Plan>()
const input = ref<HTMLInputElement>()
const attachment = shallowRef<unknown>()
const selection = ref('')
const exit = ref(false)
const person = ref<Member>()
const target = ref('')
const result = ref<Exit>()
const busy = ref(false)
const error = ref('')
const message = ref('')
const confirm = ref(false)
const tab = ref('members')
const labels: Record<string, string> = { create: '新增', update: '更新', bind: '绑定', issue: '异常', skip: '无变化' }
const tabs = computed(() => [{ id: 'members', name: '成员与交接' }, { id: 'preview', name: '同步预览' }, { id: 'issues', name: '异常队列 · ' + (info.value?.issues.length ?? 0) }])
const filtered = computed(() => (info.value?.members || []).filter(m => (m.account + m.name).includes(selection.value.trim())))
const problems = computed(() => preview.value?.rows.filter(row => row.action === 'issue').length || 0)
async function run(fn: () => Promise<void>) {
  busy.value = true
  error.value = message.value = ''
  try { await fn() } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
async function refresh() { info.value = await apiData<Info>({ url }) }
function sample() {
  const data = info.value!
  saveJson({ format: 'orbit-admin-directory/1', issuer: data.issuer, members: [{
    account: 'sample-member', name: '示例成员', department: [data.departments[0]?.split('/')[0], '运营组'],
    roles: [data.roles[0]?.code || 'common'], ...(data.enabled ? { subject: '请替换为身份源中的唯一标识' } : {}),
    bind: false, active: true,
  }] }, 'orbit-admin-directory')
}
async function compare() {
  const selected = input.value?.files?.[0]
  if (!selected || !input.value) return
  input.value.value = ''
  attachment.value = preview.value = undefined
  attachment.value = await readJson(selected)
  preview.value = await apiData<Plan>({ url: url + '/preview', method: 'POST', data: attachment.value })
  tab.value = 'preview'
}
async function publish() {
  confirm.value = false
  const out = await apiData<{ changed: number; issues: number }>({ url: url + '/sync', method: 'POST', timeout: 60000,
    data: { source: attachment.value, fingerprint: preview.value!.fingerprint } })
  message.value = '已变更 ' + out.changed + ' 名成员，' + out.issues + ' 项异常'
  tab.value = out.issues ? 'issues' : 'members'
  attachment.value = preview.value = undefined
  await refresh()
}
async function resolve(id: string) {
  await apiData({ url: url + '/issues/' + id, method: 'PUT' })
  await refresh()
}
function begin(member: Member) {
  person.value = member
  result.value = undefined
  target.value = error.value = ''
  exit.value = true
}
async function check() {
  result.value = undefined
  result.value = await apiData<Exit>({ url: url + '/exit/preview', method: 'POST',
    data: { account: person.value?.account, successor: target.value } })
}
async function finish() {
  const plan = result.value!
  await apiData({ url: url + '/exit', method: 'POST', timeout: 60000, data: { account: plan.account, successor: plan.successor, fingerprint: plan.fingerprint } })
  exit.value = false
  message.value = plan.account + ' 已停用。客户和在途事项已交给 ' + plan.successor
  await refresh()
}
onMounted(() => run(refresh))
</script>

<template>
  <div class="mx-auto max-w-[1280px] space-y-6">
    <PageHeader title="组织与身份" eyebrow="DELIVERY / IDENTITY" description="预览企业目录变更，绑定登录身份。离职时先完成客户和在途工作交接。">
      <template #actions>
        <Button variant="outline" :disabled="busy" @click="run(refresh)"><RefreshCw />刷新</Button>
        <Button variant="outline" :disabled="!info" @click="sample"><Download />下载模板</Button>
        <Button :disabled="busy" @click="input?.click()"><FileUp />导入目录</Button>
        <input ref="input" type="file" hidden accept=".json" @change="run(compare)" />
      </template>
    </PageHeader>
    <p v-if="error && !exit" role="alert" class="rh-error">{{ error }}</p>
    <p v-if="message" role="status" class="text-sm text-accent">{{ message }}</p>
    <template v-if="info">
      <section class="rh-panel space-y-2">
        <h2 class="rh-heading">企业单点登录 · {{ info.enabled ? '已配置' : '未启用' }}</h2>
        <p class="rh-hint break-all">{{ info.enabled ? 'OpenID Connect　' + info.issuer : '目前可更新已有成员的部门和角色。新增企业身份需在独立部署中配置 OpenID Connect。' }}</p>
        <details class="text-sm">
          <summary class="cursor-pointer">目录格式与本地映射</summary>
          <div class="rh-hint mt-2 space-y-1">
            <p>department 按根部门到下级的名称排列，缺少的下级会自动创建。roles 填本地角色编码，将覆盖原有角色。</p>
            <p>使用身份源分配的 subject。已有账号首次绑定须将 bind 改为 true。绑定后只能用企业身份登录。复职须明确设置 reactivate 为 true。</p>
            <p>部门　{{ info.departments.join('、') }}</p>
            <p>角色　{{ info.roles.map(r => r.name + '（' + r.code + '）').join('、') }}</p>
          </div>
        </details>
      </section>
      <div class="flex flex-wrap items-center gap-2">
        <Button v-for="item in tabs" :key="item.id" :variant="tab === item.id ? 'default' : 'outline'" @click="tab = item.id">{{ item.name }}</Button>
      </div>
      <section v-if="tab === 'members'" class="rh-panel space-y-3">
        <Input v-model="selection" placeholder="查找姓名或账号" class="max-w-xs" />
        <div class="max-h-[55vh] divide-y divide-border overflow-auto">
          <div v-for="m in filtered" :key="m.id" class="flex flex-wrap items-center gap-2 py-3 text-sm">
            <strong>{{ m.name }}</strong><span class="rh-hint">{{ m.account }} · {{ m.external ? '企业登录' : '本地账号' }} · {{ m.departed ? '已交接' : m.active ? '在职' : '已停用' }}</span>
            <Button v-if="m.id !== 1 && !m.departed" class="ml-auto" variant="outline" size="sm" @click="begin(m)">离职交接</Button>
          </div>
          <p v-if="!filtered.length" class="rh-hint">没有找到成员</p>
        </div>
      </section>
      <section v-else-if="tab === 'preview'" class="rh-panel space-y-4">
        <p v-if="!preview" class="rh-hint">请先导入目录，核对变更后再同步。</p>
        <template v-else>
          <div class="flex flex-wrap items-center justify-between gap-2"><h2 class="rh-heading">{{ preview.rows.length }} 名成员 · {{ problems }} 项异常</h2>
            <Button :disabled="busy" @click="confirm = true">同步有效行</Button></div>
          <div class="max-h-[55vh] divide-y divide-border overflow-auto">
            <div v-for="row in preview.rows" :key="row.line" class="space-y-1 py-3 text-sm">
              <strong :class="row.action === 'issue' ? 'text-destructive' : 'text-accent'">{{ labels[row.action] }}</strong>　{{ row.account }} · {{ row.reason }}
              <p v-if="row.prior" class="rh-hint">当前　{{ row.prior }}</p>
              <p v-if="row.department" class="rh-hint">目标　{{ row.department }} · {{ row.roles?.join('、') }}</p>
              <p v-if="row.creates?.length" class="rh-hint">新建部门　{{ row.creates.join('、') }}</p>
            </div>
          </div>
        </template>
      </section>
      <section v-else class="rh-panel divide-y divide-border">
        <p v-if="!info.issues.length" class="rh-hint">暂无待处理的异常</p>
        <div v-for="issue in info.issues" :key="issue.id" class="flex flex-wrap items-center gap-3 py-3 text-sm">
          <div><strong>{{ issue.account }}</strong> · {{ issue.reason }}<p class="rh-hint">{{ formatDate(issue.createdAt) }} · 修正后重新导入对应账号即可。</p></div>
          <Button class="ml-auto" variant="outline" size="sm" :disabled="busy" @click="run(() => resolve(issue.id))">已人工处理</Button>
        </div>
      </section>
    </template>
    <Dialog v-model:open="confirm" title="确认同步组织" width="28rem">
      <p class="text-sm leading-6">仅更新有效行中的成员、部门和授权。企业身份绑定会关闭该账号的密码登录。{{ problems }} 项异常将加入待处理队列。</p>
      <div class="mt-4 flex justify-end"><Button :disabled="busy" @click="run(publish)">确认同步</Button></div>
    </Dialog>
    <Dialog v-model:open="exit" title="离职交接" width="30rem">
      <div v-if="person" class="space-y-4">
        <p>{{ person.name }}（{{ person.account }}）</p>
        <label class="rh-field">承接人<select v-model="target" class="rh-select" :disabled="busy" @change="result = undefined">
          <option value="">选择在职成员</option><option v-for="m in info?.members.filter(u => u.active && u.id !== person?.id)" :key="m.id" :value="m.account">{{ m.name }}（{{ m.account }}）</option>
        </select></label>
        <p v-if="result" class="text-sm">将移交 {{ result.customers }} 位客户和 {{ result.pending }} 项在途工作，停用后原有会话将失效。</p>
        <p v-for="issue in result?.issues" :key="issue" class="rh-error">{{ issue }}</p>
        <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button variant="outline" :disabled="busy || !target" @click="run(check)">预览交接</Button>
          <Button variant="destructive" :disabled="busy || !result || !!result.issues.length" @click="run(finish)">交接并停用</Button>
        </div>
      </div>
    </Dialog>
  </div>
</template>
