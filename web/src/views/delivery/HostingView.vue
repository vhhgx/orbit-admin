<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Plus, RefreshCw } from 'lucide-vue-next'
import { Badge, Button, Checkbox, Dialog, Input } from '@/components/ui'
import BillingPanel from '@/components/business/BillingPanel.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { apiData } from '@/lib/http'
import { useToastStore } from '@/stores/toast'
import { useAuthStore } from '@/stores/auth'

interface Usage { seats: number; bytes: number; overSeats: boolean; overStorage: boolean }
interface Tenant {
  id: string; name: string; status: string; revision: number; plan: string; modules: string[]
  seats: number; storageMb: number; expiresAt: number; usage?: Usage; supportUntil: number; readonly: boolean
}
interface Option { id: number; name: string }
interface Company extends Tenant {
  support: { revision: number; value: { until: number } }
  history: { id: number; action: string; created_at: string }[]
  departments: Option[]; roles: Option[]
}

const auth = useAuthStore()
const toast = useToastStore()
const bills = ref('')
const platform = computed(() => auth.platform)
const title = computed(() => platform.value ? '企业运营台' : '企业与套餐')
const items = ref<Tenant[]>([])
const company = ref<Company>()
const busy = ref(false)
const error = ref('')
const modal = ref(false)
const reveal = ref(false)
const credential = ref('')
const summary = ref('')
const selected = ref('')
const plans: Record<string, string> = { trial: '试用', team: '团队', enterprise: '企业' }
const states: Record<string, string> = { active: '已开通', pending: '待激活', handover: '只读交接', closed: '已停用' }
const features = [{ id: 'customer', name: '客户管理' }, { id: 'equipment', name: '设备台账' }]
const actions = reactive({ userName: '', nickName: '', roleId: 0, deptId: 0 })
const form = reactive({ id: '', name: '', status: 'active', revision: 0, plan: 'trial', modules: ['customer'], seats: 10, storageMb: 1024, date: '' })
const localDate = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const at = (time: number) => new Date(time).toLocaleString('zh-CN')
const current = computed(() => items.value.find(row => row.id === form.id))
const confirmation = ref('')

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() }
  catch (e) { error.value = e instanceof Error ? e.message : '操作失败' }
  finally { busy.value = false }
}
async function load() {
  if (platform.value) items.value = await apiData({ url: '/platform/tenants' })
  else {
    company.value = await apiData<Company>({ url: '/company' })
    items.value = [company.value]
    actions.deptId ||= company.value.departments[0]?.id || 0
    actions.roleId ||= company.value.roles[0]?.id || 0
  }
}
function edit(item?: Tenant) {
  error.value = ''
  confirmation.value = ''
  Object.assign(form, {
    id: item?.id || '', name: item?.name || '', status: item?.status || 'active', revision: item?.revision || 0,
    plan: item?.plan || 'trial', modules: item ? [...item.modules] : ['customer'], seats: item?.seats ?? 10,
    storageMb: item?.storageMb || 1024, date: localDate(item?.expiresAt || Date.now() + 14 * 86400000),
  })
  modal.value = true
}
function display(id: string, value: string) {
  credential.value = value
  selected.value = id
  summary.value = ''
  reveal.value = true
}
async function save() {
  const url = '/platform/tenants'
  const data = { ...form, expiresAt: new Date(form.date + 'T23:59:59').getTime() }
  if (form.revision) {
    if (form.status === 'closed' && confirmation.value !== form.id) throw new Error('请先核对并填写企业代码')
    await apiData({ url: url + '/' + form.id, method: 'PUT', data })
    toast.show('已更新企业套餐', 'success')
  } else {
    const result = await apiData<{ activation: string }>({ url, method: 'POST', data })
    display(form.id, result.activation)
  }
  modal.value = false
  await load()
}
async function reissue(row: Tenant) {
  const response = await apiData<{ activation: string }>({ url: '/platform/tenants/' + row.id + '/reissue', method: 'POST' })
  display(row.id, response.activation)
}
async function invite() {
  const data = await apiData<{ id: string; token: string }>({ url: '/company/invites', method: 'POST', data: actions })
  display(data.id, data.token)
}
async function grant(minutes: number) {
  await apiData({ url: '/company/support', method: 'PUT', data: { minutes, revision: company.value?.support.revision } })
  await load()
}
async function diagnose(row: Tenant) {
  const data = await apiData({ url: '/platform/tenants/' + row.id + '/diagnostics' })
  display(row.id, '')
  summary.value = JSON.stringify(data, null, 2)
}
onMounted(() => run(load))
</script>

<template>
  <div class="space-y-5">
    <PageHeader eyebrow="企业服务" :title="title" :description="platform ? '开通独立企业，安排试用、续期与退出。业务数据由各企业自行管理。' : '查看当前用量、邀请成员和管理平台诊断授权。'">
      <template #actions>
        <Button variant="outline" :disabled="busy" @click="run(load)"><RefreshCw />刷新</Button>
        <Button v-if="platform" @click="edit()"><Plus />开通企业</Button>
      </template>
    </PageHeader>
    <p v-if="error && !modal" class="rh-error" role="alert">{{ error }}</p>
    <section class="rh-panel divide-y divide-border !p-0">
      <div v-if="!items.length" class="rh-hint p-6">{{ busy ? '正在读取企业…' : '暂无开通记录' }}</div>
      <article v-for="row in items" :key="row.id" class="grid gap-5 p-5 lg:grid-cols-[1fr_1fr_1fr_auto]">
        <div>
          <div class="mb-1 flex flex-wrap items-center gap-2"><strong>{{ row.name }}</strong><Badge :variant="row.readonly ? 'outline' : 'success'">{{ row.status === 'active' && row.readonly ? '到期只读' : states[row.status] }}</Badge></div>
          <p class="rh-hint">{{ row.id }} · {{ plans[row.plan] }}版</p>
        </div>
        <div class="text-sm"><p>{{ features.filter(item => row.modules.includes(item.id)).map(item => item.name).join('、') || '基础服务' }}</p><p class="rh-hint mt-1">有效至 {{ localDate(row.expiresAt) }}</p></div>
        <div class="text-sm">
          <p :class="row.usage?.overSeats && 'text-destructive'">席位 {{ row.usage?.seats ?? '—' }} / {{ row.seats }}</p>
          <p class="rh-hint" :class="row.usage?.overStorage && '!text-destructive'">存储 {{ row.usage ? (row.usage.bytes / 1048576).toFixed(2) : '—' }} / {{ row.storageMb }} MB</p>
          <p v-if="row.usage?.overSeats || row.usage?.overStorage" class="rh-hint text-destructive">用量超额，保留存量，暂停超额项目新增。</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button v-if="row.status !== 'pending'" variant="outline" @click="bills = row.id">{{ platform ? '账单与对账' : '企业账单' }}</Button>
          <template v-if="platform">
          <Button v-if="row.status === 'pending'" variant="outline" @click="run(() => reissue(row))">重发并作废旧凭据</Button>
          <template v-else-if="row.status !== 'closed'">
            <Button v-if="row.supportUntil > Date.now()" variant="outline" @click="run(() => diagnose(row))">授权诊断</Button>
            <Button variant="outline" @click="edit(row)">套餐与续期</Button>
          </template>
          </template>
        </div>
      </article>
    </section>
    <BillingPanel v-model="bills" :active="items.find(row => row.id === bills)?.status === 'active'" @changed="run(load)" />
    <div v-if="company" class="grid gap-5 xl:grid-cols-2">
      <form class="rh-panel space-y-4" @submit.prevent="run(invite)">
        <h2 class="rh-heading">邀请成员</h2>
        <label class="rh-field">登录账号<Input v-model="actions.userName" required /></label>
        <label class="rh-field">成员姓名<Input v-model="actions.nickName" required /></label>
        <label class="rh-field">部门<select v-model.number="actions.deptId" class="rh-select"><option v-for="d in company.departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></label>
        <label class="rh-field">角色<select v-model.number="actions.roleId" class="rh-select"><option v-for="r in company.roles" :key="r.id" :value="r.id">{{ r.name }}</option></select></label>
        <p class="rh-hint">为同一账号重新生成邀请时，旧邀请立即失效。</p>
        <Button :disabled="busy || company.readonly || !actions.roleId || !actions.deptId" type="submit">生成邀请</Button>
      </form>
      <section class="rh-panel space-y-4">
        <h2 class="rh-heading">平台协助</h2>
        <p class="rh-hint">授权后平台可临时查看已安装模块、迁移版本、用量与失败任务数量，不含成员名单和业务记录。</p>
        <div v-if="company.support.value.until > Date.now()" class="space-y-2">
          <p class="text-sm">授权至 {{ at(company.support.value.until) }}</p>
          <Button variant="outline" :disabled="busy" @click="run(() => grant(0))">立即撤销</Button>
        </div>
        <Button v-else variant="outline" :disabled="busy || company.readonly" @click="run(() => grant(30))">授权 30 分钟</Button>
        <p v-for="entry in company.history" :key="entry.id" class="rh-hint border-t border-border pt-2">{{ entry.created_at }} · {{ entry.action }}</p>
      </section>
    </div>

    <Dialog v-model:open="modal" :title="form.revision ? '调整套餐与续期' : '开通企业'" width="35rem">
      <form class="space-y-4" @submit.prevent="run(save)">
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="rh-field">企业名称<Input v-model="form.name" required :disabled="!!form.revision" maxlength="32" /></label>
          <label class="rh-field">企业代码<Input v-model="form.id" required placeholder="小写字母开头，3 至 32 位" :disabled="!!form.revision" /></label>
          <label class="rh-field">套餐<select v-model="form.plan" class="rh-select"><option v-for="(label, key) in plans" :key="key" :value="key">{{ label }}</option></select></label>
          <label class="rh-field">到期日期<input v-model="form.date" type="date" class="rh-select" required /></label>
          <label class="rh-field">席位<input v-model.number="form.seats" type="number" min="1" class="rh-select" required /></label>
          <label class="rh-field">存储上限（MB）<input v-model.number="form.storageMb" type="number" min="1" class="rh-select" required /></label>
        </div>
        <div class="flex gap-4">
          <Checkbox v-for="feature in features" :key="feature.id" :label="feature.name" :model-value="form.modules.includes(feature.id)" @update:model-value="form.modules = $event ? [...form.modules, feature.id] : form.modules.filter(m => m !== feature.id)" />
        </div>
        <label v-if="form.revision" class="rh-field">服务状态<select v-model="form.status" class="rh-select"><option value="active">开通</option><option value="handover">只读交接</option><option v-if="current?.status === 'handover'" value="closed">停用企业</option></select></label>
        <label v-if="form.status === 'closed'" class="rh-field text-destructive">停用会关闭全部访问。完成数据交接后输入企业代码确认<Input v-model="confirmation" /></label>
        <p class="rh-hint">到期后自动只读。调整套餐保留现有记录，新增应用需由企业管理员安装启用。</p>
        <p v-if="error" class="rh-error" role="alert">{{ error }}</p>
        <div class="flex justify-end gap-2"><Button type="button" variant="outline" @click="modal = false">取消</Button><Button type="submit" :disabled="busy">确认{{ form.revision ? '更新' : '开通' }}</Button></div>
      </form>
    </Dialog>
    <Dialog v-model:open="reveal" :title="selected + (summary ? ' · 运行摘要' : ' · 一次性凭据')" width="32rem">
      <pre v-if="summary" class="overflow-auto whitespace-pre-wrap break-words text-xs">{{ summary }}</pre>
      <div v-else class="space-y-3">
        <p class="rh-hint">请通过可信渠道将企业代码与凭据交给本人。登录页选择“切换 / 加入企业”，再选择“{{ platform ? '首次激活企业' : '接受成员邀请' }}”。凭据仅展示一次，24 小时内有效。</p>
        <code class="block select-all break-all rounded-md bg-muted p-3 text-sm">{{ credential }}</code>
      </div>
    </Dialog>
  </div>
</template>
