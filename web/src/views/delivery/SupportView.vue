<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import { Download, FileCheck, FileUp, RefreshCw, Search } from 'lucide-vue-next'
import { Button, Input, Textarea } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { useAuthStore } from '@/stores/auth'
import { apiData } from '@/lib/http'
import { problem } from '@/lib/work'
import { readJson, saveJson } from '@/lib/save'
import { formatDate } from '@/lib/utils'

const panels = ['故障诊断', '支持记录', '交付验收', '离线授权']
const statuses = { open: '待响应', responded: '处理中', resolved: '待验收', closed: '已关闭' }
const next = { open: 'responded', responded: 'resolved', resolved: 'closed', closed: '' }
const verbs = { open: '登记响应', responded: '提交解决方案', resolved: '验收并关闭', closed: '' }
type State = keyof typeof statuses
interface Ticket {
  id: string; summary: string; status: State; createdAt: number; version: string; priority: string; requestId: string | null
  due: number | null; responded: number | null; revision: number
  events: { message: string; actor: string; status: State; at: number; source: string }[]
}
interface Report { id: string; at: number; project: string; owner: string; version: string }
interface Info {
  version: string; tickets: Ticket[]; page: number; total: number; records: Report[]
  plan: {
    deployment: string; configured: boolean; active: boolean; message: string; revision: number; available: boolean
    updates: boolean; support: boolean
    terms: null | { contract: string; holder: string; supportUntil: number; updatesUntil: number; responseHours: Record<string, number> }
    component: null | { version: string; changes: string; core: string[] }
  }
}
interface Diagnostic {
  version: string; createdAt: number; ready: boolean; checks: { name: string; ok: boolean }[]
  failure?: { id: string; version: string; area: string; method: string; code: number; durationMs: number; at: number }
}
interface Analysis {
  groups: { priority: string; total: number; awaiting: number; open: number; late: number; covered: number; onTimePercent: number | null; p95Minutes: number | null }[]
  top: { area: string; code: number; count: number }[]
}
const url = '/atelier/support'
const auth = useAuthStore()
const panel = ref(0)
const locked = computed(() => busy.value || !!auth.enterprise?.readonly)
const info = shallowRef<Info>()
const plan = computed(() => info.value?.plan)
const diagnostic = shallowRef<Diagnostic>()
const analysis = shallowRef<Analysis>()
const requestId = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
const page = ref(1)
const status = ref('')
const findId = ref('')
const selected = ref('')
const comment = ref('')
const ticket = computed(() => info.value?.tickets.find(row => row.id === selected.value))
const issue = reactive({ summary: '', message: '', priority: 'P2', requestId: '' })
const checks = { login: '登录与退出正常', permissions: '管理员与员工权限已核对', workflow: '关键业务流程已走通', backup: '已确认恢复结果及资料交接' }
const project = reactive({ project: '', owner: '', login: false, permissions: false, workflow: false, backup: false })
const file = ref<HTMLInputElement>()
const importTarget = ref('')
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  error.value = notice.value = ''
  busy.value = true
  try { await fn() } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
async function load() {
  info.value = await apiData({ url, params: { page: page.value, status: status.value || undefined, id: findId.value.trim() || undefined } })
  analysis.value = undefined
  if (!ticket.value) select(info.value?.tickets[0]?.id || '')
}
async function preview() {
  diagnostic.value = undefined
  diagnostic.value = await apiData({ url: url + '/diagnostics', params: { id: requestId.value.trim() || undefined } })
}
function select(id: string) { selected.value = id; comment.value = '' }
function change(i: number) {
  panel.value = i
  error.value = notice.value = ''
  if (!i && !diagnostic.value) run(preview)
}
function search(n = 1) { page.value = n; run(load) }
function post<T>(path: string, data?: unknown) { return apiData<T>({ url: url + path, method: 'POST', data }) }
async function register() {
  const { id } = await post<{ id: string }>('/tickets', { ...issue, requestId: issue.requestId.trim() || undefined })
  issue.summary = issue.message = issue.requestId = findId.value = status.value = ''
  page.value = 1
  select(id)
  panel.value = 1
  await load()
  notice.value = '记录已保存到本地。未向外部发送内容。'
}
async function progress(row: Ticket, state: string) {
  await post('/tickets/' + row.id + '/progress', { revision: row.revision, status: state, message: comment.value })
  comment.value = status.value = ''
  await load()
  notice.value = '进度已更新'
}
function choose(id = '') { importTarget.value = id; file.value?.click() }
async function applyFile() {
  const selectedFile = file.value?.files?.[0]
  if (!selectedFile) return
  file.value!.value = ''
  const data = await readJson(selectedFile, 32000)
  if (importTarget.value) await post('/tickets/' + importTarget.value + '/receipt', data)
  else await post('/license', { revision: plan.value?.revision, file: data })
  await load()
  notice.value = '签名已核验，文件已导入'
}
async function accept() {
  const report = await post<Report>('/acceptance', project)
  saveJson(report, 'acceptance-' + report.id)
  Object.assign(project, { login: false, permissions: false, workflow: false, backup: false })
  await load()
  notice.value = '验收报告已归档'
}
async function enroll() { await post('/enroll'); await load() }
async function analyse() { analysis.value = await apiData({ url: url + '/analysis' }) }
function exportRef(item: Ticket) {
  saveJson({ deployment: plan.value?.deployment, ticket: item.id, revision: item.revision, version: item.version,
    priority: item.priority, status: item.status, createdAt: item.createdAt, requestId: item.requestId }, 'reference-' + item.id)
}
onMounted(() => run(async () => { await load(); await preview() }))
</script>

<template>
  <div class="mx-auto max-w-[1320px] space-y-5">
    <PageHeader title="现场支持" eyebrow="DELIVERY / SUPPORT" description="现场定位问题，保留处理过程，核对交付结果。所有记录保存在当前环境。">
      <template #actions>
        <Button variant="outline" :disabled="busy" @click="run(load)"><RefreshCw />刷新记录</Button>
      </template>
    </PageHeader>
    <div class="flex flex-wrap items-center gap-2">
      <Button v-for="(label, i) in panels" :key="label" :aria-pressed="panel === i" :disabled="busy" :variant="panel === i ? 'default' : 'outline'" @click="change(i)">{{ label }}</Button>
      <span v-if="info" class="rh-hint ml-auto">主程序 {{ info.version }}</span>
      <input ref="file" type="file" hidden accept=".json" @change="run(applyFile)" />
    </div>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
    <p v-if="notice" role="status" class="text-sm text-accent">{{ notice }}</p>
    <p v-if="busy" role="status" class="rh-hint">正在处理…</p>
    <template v-if="info && plan">
      <div v-if="panel === 0" class="grid gap-5 xl:grid-cols-[1.1fr_1fr]">
        <section class="rh-panel space-y-4">
          <h2 class="rh-heading">诊断包预览</h2>
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="run(preview)">
            <label class="rh-field min-w-0 flex-1">请求编号<Input v-model="requestId" placeholder="留空检查当前环境" maxlength="36" @input="diagnostic = undefined" /></label>
            <Button variant="outline" type="submit" :disabled="busy"><Search />检查</Button>
          </form>
          <p class="rh-hint">可查询最近 30 天内保留的故障。登录前失败仅保存在当前进程内。下载文件与下方预览一致，不含请求正文、账号或原始日志。</p>
          <template v-if="diagnostic">
            <div v-if="diagnostic.failure" class="space-y-1 bg-muted p-3 text-sm">
              <strong>{{ diagnostic.failure.method }} · {{ diagnostic.failure.area }} · 错误码 {{ diagnostic.failure.code }}</strong>
              <p class="rh-hint">{{ formatDate(diagnostic.failure.at) }} · {{ diagnostic.failure.durationMs }} ms · v{{ diagnostic.failure.version }}</p>
              <Button size="sm" variant="outline" @click="issue.requestId = diagnostic.failure.id">关联到新工单</Button>
            </div>
            <div class="grid grid-cols-2 gap-2 text-sm">
              <div v-for="row in diagnostic.checks" :key="row.name"><span :class="row.ok ? 'text-accent' : 'text-destructive'">{{ row.ok ? '通过' : '检查' }}</span>　{{ row.name }}</div>
            </div>
            <details class="text-sm"><summary class="cursor-pointer">查看完整 JSON</summary>
              <pre class="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all bg-muted p-3 text-xs">{{ JSON.stringify(diagnostic, null, 2) }}</pre>
            </details>
            <Button :disabled="busy" variant="outline" @click="saveJson(diagnostic, 'diagnostics-' + diagnostic.createdAt)"><Download />下载诊断包</Button>
          </template>
        </section>
        <form class="rh-panel space-y-4" @submit.prevent="run(register)">
          <h2 class="rh-heading">登记现场问题</h2>
          <label class="rh-field">问题摘要<Input v-model="issue.summary" required minlength="2" maxlength="150" placeholder="例如，导入时日期列格式不匹配" /></label>
          <label class="rh-field">影响程度<select v-model="issue.priority" class="rh-select"><option value="P1">P1 · 业务中断</option><option value="P2">P2 · 部分受影响</option><option value="P3">P3 · 使用咨询</option></select></label>
          <label class="rh-field">关联请求编号<Input v-model="issue.requestId" maxlength="36" placeholder="选填，可从诊断结果关联" /></label>
          <label class="rh-field">现象与复现步骤<Textarea v-model="issue.message" required maxlength="600" placeholder="请勿填写密码、访问令牌或原始客户数据" /></label>
          <p class="rh-hint">{{ plan.support ? '首响期限为登记后 ' + plan.terms?.responseHours[issue.priority] + ' 小时' : '本地记录不约定首响期限' }}</p>
          <Button type="submit" :disabled="locked">保存工单</Button>
        </form>
      </div>
<template v-else-if="panel === 1">
        <form class="flex flex-wrap gap-2" @submit.prevent="search()">
          <select v-model="status" aria-label="处理进度" class="rh-select" @change="search()">
            <option value="">全部进度</option><option v-for="(label, key) in statuses" :key="key" :value="key">{{ label }}</option>
          </select>
          <Input v-model="findId" class="max-w-sm" aria-label="工单编号" placeholder="完整工单编号" />
          <Button type="submit" variant="outline" :disabled="busy"><Search />查询</Button>
          <Button v-if="plan.active" class="ml-auto" variant="outline" :disabled="busy" @click="run(analyse)">服务分析</Button>
        </form>
        <section v-if="analysis" class="rh-panel space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="rh-heading">全部工单首响与处理情况</h2>
            <Button size="sm" variant="outline" @click="saveJson(analysis, 'service-analysis')"><Download />下载分析报告</Button>
          </div>
          <div class="grid gap-3 md:grid-cols-3">
            <div v-for="row in analysis.groups" :key="row.priority" class="space-y-2 bg-muted p-4 text-sm">
              <strong>{{ row.priority }} · {{ row.total }} 单</strong>
              <p>首响达标率 {{ row.onTimePercent === null ? '—' : row.onTimePercent + '%' }}</p>
              <p class="rh-hint">约定时效 {{ row.covered }} · 逾期 {{ row.late }} · 待响应 {{ row.awaiting }} · 未结 {{ row.open }}</p>
              <p class="rh-hint">首响耗时 P95　{{ row.p95Minutes === null ? '—' : row.p95Minutes + ' 分钟' }}</p>
            </div>
          </div>
          <p class="rh-hint">达标率按有约定且已响应或已逾期的工单计算。以下为近 30 天保留的故障，最多展示十组。</p>
          <p v-for="row in analysis.top" :key="row.area + row.code" class="text-sm">{{ row.area }} · 错误码 {{ row.code }}　{{ row.count }} 次</p>
        </section>
        <div class="grid gap-5 lg:grid-cols-[minmax(17rem,1fr)_2fr]">
          <section class="rh-panel space-y-3">
            <h2 class="rh-heading">{{ info.total }} 条支持记录</h2>
            <p v-if="!info.total" class="rh-hint">暂无符合条件的记录，可在故障诊断中登记问题。</p>
            <button v-for="row in info.tickets" :key="row.id" :aria-pressed="selected === row.id" class="focus-ring block w-full space-y-1 break-all border border-border p-3 text-left text-sm hover:bg-muted" :class="{ 'border-accent bg-muted': selected === row.id }" @click="select(row.id)">
              <strong>{{ row.summary }}</strong>
              <p class="rh-hint">{{ row.priority }} · {{ statuses[row.status] }} · {{ formatDate(row.createdAt) }}</p>
            </button>
            <div v-if="info.total > 15" class="flex justify-between gap-2">
              <Button size="sm" variant="outline" :disabled="busy || page === 1" @click="search(page - 1)">上一页</Button>
              <Button size="sm" variant="outline" :disabled="busy || page * 15 >= info.total" @click="search(page + 1)">下一页</Button>
            </div>
          </section>
          <section v-if="ticket" class="rh-panel space-y-4 break-all">
            <h2 class="rh-heading">{{ ticket.summary }}</h2>
            <p class="rh-hint">工单 {{ ticket.id }} · v{{ ticket.version }} · {{ statuses[ticket.status] }}</p>
            <p v-if="ticket.requestId" class="rh-hint">请求编号 {{ ticket.requestId }}</p>
            <p v-if="ticket.due" class="text-sm" :class="{ 'text-destructive': (ticket.responded || Date.now()) > ticket.due }">首响期限 {{ formatDate(ticket.due) }}　实际响应 {{ formatDate(ticket.responded) }}</p>
            <ol class="space-y-4 border-l border-border pl-4">
              <li v-for="(log, i) in ticket.events" :key="i" class="space-y-1 text-sm">
                <strong>{{ statuses[log.status] }}</strong> · {{ log.actor }} <span class="rh-hint">{{ log.source === 'signed' ? '签名回执' : '本地登记' }}　{{ formatDate(log.at) }}</span>
                <p class="whitespace-pre-wrap">{{ log.message }}</p>
              </li>
            </ol>
            <form v-if="ticket.status !== 'closed'" class="space-y-3 border-t border-border pt-4" @submit.prevent="run(() => progress(ticket!, next[ticket!.status]))">
              <label class="rh-field">处理意见<Textarea v-model="comment" required maxlength="600" /></label>
              <div class="flex flex-wrap gap-2">
                <Button type="submit" :disabled="locked">{{ verbs[ticket.status] }}</Button>
                <Button v-if="ticket.status === 'resolved'" variant="outline" :disabled="locked || !comment.trim()" @click="run(() => progress(ticket!, 'responded'))">退回处理</Button>
                <Button v-if="plan.terms" variant="outline" :disabled="locked" @click="choose(ticket.id)"><FileUp />导入回执</Button>
              </div>
            </form>
            <details class="text-sm">
              <summary class="cursor-pointer">离线传递工单编号</summary>
              <p class="rh-hint py-2">仅导出部署编号、工单与请求编号、版本、优先级、时间和处理状态。问题正文与进度说明留在本地。</p>
              <Button size="sm" variant="outline" @click="exportRef(ticket)"><Download />导出编号</Button>
            </details>
          </section>
        </div>
      </template>
      <div v-else-if="panel === 2" class="grid gap-5 lg:grid-cols-2">
        <form class="rh-panel space-y-4" @submit.prevent="run(accept)">
          <h2 class="rh-heading">确认交付结果</h2>
          <p class="rh-hint">先在<RouterLink to="/delivery/release" class="underline">升级与恢复</RouterLink>完成一次备份恢复演练。报告将保留最近的演练编号、当前环境检查、确认项和验收人。</p>
          <label class="rh-field">项目名称<Input v-model="project.project" required maxlength="100" /></label>
          <label class="rh-field">验收人<Input v-model="project.owner" required maxlength="64" /></label>
          <label v-for="(label, key) in checks" :key="key" class="flex items-center gap-2 text-sm"><input v-model="project[key]" type="checkbox" required />{{ label }}</label>
          <Button type="submit" :disabled="locked"><FileCheck />归档并下载报告</Button>
        </form>
        <section class="rh-panel space-y-4">
          <h2 class="rh-heading">最近的验收报告</h2>
          <p v-if="!info.records.length" class="rh-hint">尚未生成验收报告。</p>
          <div v-for="report in info.records" :key="report.id" class="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div class="break-all text-sm"><strong>{{ report.project }}</strong><p class="rh-hint">{{ report.owner }} · v{{ report.version }} · {{ formatDate(report.at) }}</p></div>
            <Button size="sm" variant="outline" @click="saveJson(report, 'acceptance-' + report.id)"><Download />下载</Button>
          </div>
        </section>
      </div>
      <section v-else class="rh-panel max-w-3xl space-y-5 break-words">
        <h2 class="rh-heading">服务分析组件</h2>
        <p class="text-sm">{{ plan.message }}</p>
        <p v-if="!plan.available" class="rh-hint">当前为托管企业，离线组件适用于独立部署。</p>
        <template v-else>
          <p class="rh-hint">授权绑定单个部署。已购版本可在维护期结束后继续使用，更新和新工单时效按约定期限执行。</p>
          <p v-if="plan.deployment" class="break-all text-sm">部署编号　{{ plan.deployment }}</p>
          <Button v-else :disabled="busy" variant="outline" @click="run(enroll)">生成部署编号</Button>
          <dl v-if="plan.terms" class="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 text-sm">
            <dt>购买主体</dt><dd>{{ plan.terms.holder }}</dd><dt>订单或合同</dt><dd>{{ plan.terms.contract }}</dd>
            <dt>更新期限</dt><dd>{{ formatDate(plan.terms.updatesUntil) }} · {{ plan.updates ? '有效' : '已到期' }}</dd>
            <dt>支持期限</dt><dd>{{ formatDate(plan.terms.supportUntil) }} · {{ plan.support ? '有效' : '已到期' }}</dd>
            <dt>首响时效</dt><dd><span v-for="(hours, key) in plan.terms.responseHours" :key="key">{{ key }} {{ hours }} 小时　</span></dd>
          </dl>
          <div v-if="plan.component" class="space-y-2 bg-muted p-4 text-sm">
            <strong>分析组件 {{ plan.component.version }} · 兼容主程序 {{ plan.component.core.join('、') }}</strong><p>{{ plan.component.changes }}</p>
          </div>
          <Button v-if="plan.configured && plan.deployment" :disabled="busy" @click="choose()"><FileUp />导入授权</Button>
          <p v-if="!plan.configured" class="rh-hint">服务器尚未配置信任的签发方公钥，仍可使用基础支持与验收功能。</p>
        </template>
      </section>
    </template>
  </div>
</template>
