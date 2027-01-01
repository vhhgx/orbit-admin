<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { Download, RefreshCw } from 'lucide-vue-next'
import { Button, Dialog, Input } from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { apiData } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { saveJson } from '@/lib/save'
import { problem } from '@/lib/work'

interface Package { name: string; plan: string; revision: number; expiresAt: number; modules: string[]; seats: number; storageMb: number }
interface Quote { period: string; seats: number; due: number; plan: Package; unitCents: number; fingerprint: string }
interface Bill {
  id: string; period: string; status: string; plan: Package; unitCents: number; fingerprint: string
  measurement: { id: string; at: number; seats: number; bytes: number }
  subtotal: number; due: number; paid: number; difference: number; adjusted: number; settledAt?: number; renewedUntil?: number
  events: { at: number; kind: string; cents: number; actor?: string; reference?: string; memo?: string }[]
}
const tenant = defineModel<string>({ default: '' })
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const auth = useAuthStore()
const base = computed(() => auth.platform ? '/platform/tenants/' + tenant.value : '/company')
const bills = shallowRef<Bill[]>([])
const draft = shallowRef<Quote>()
const selected = ref('')
const bill = computed(() => bills.value.find(item => item.id === selected.value))
const unit = ref('')
const mode = ref('receipt')
const reference = ref('')
const amount = ref('')
const reason = ref('')
const settle = ref('')
const busy = ref(false)
const error = ref('')
const message = ref('')
const money = (n: number) => (n / 100).toFixed(2) + ' 元'
const states: Record<string, string> = { open: '待核销', settled: '已核销', void: '已作废' }
const operations: Record<string, string> = { receipt: '登记收款', adjust: '人工调整', void: '作废', settle: '核销' }
const plans: Record<string, string> = { trial: '试用', team: '团队', enterprise: '企业' }

function toCents(value: string) {
  if (!/^-?\d{1,11}(?:\.\d{1,2})?$/.test(String(value))) throw new Error('金额以元为单位，最多两位小数')
  return Math.round(Number(value) * 100)
}
async function run(action: () => Promise<void>) {
  busy.value = true
  message.value = error.value = ''
  try { await action() } catch (e) { error.value = problem(e) }
  finally { busy.value = false }
}
async function load() {
  bills.value = await apiData({ url: base.value + '/bills' })
  if (!bill.value) selected.value = bills.value[0]?.id || ''
}
function reset() {
  reference.value = amount.value = reason.value = settle.value = ''
  mode.value = 'receipt'
}
watch(tenant, id => {
  reset()
  unit.value = selected.value = ''
  draft.value = undefined
  bills.value = []
  if (id) void run(load)
})
watch(unit, () => { draft.value = undefined })
watch(selected, reset)
async function quote() {
  draft.value = await apiData({ url: base.value + '/quote', method: 'POST', data: { unitCents: toCents(unit.value) } })
}
async function issue() {
  const { id } = await apiData<{ id: string }>({ url: base.value + '/bills', method: 'POST', data: {
    fingerprint: draft.value!.fingerprint, unitCents: draft.value!.unitCents,
  } })
  draft.value = undefined
  selected.value = id
  await load()
  message.value = '账单已生成，可录入收款流水。'
}
async function event() {
  const current = bill.value!
  const data = settle.value ? { kind: 'settle', renew: settle.value === 'renew', fingerprint: current.fingerprint }
    : mode.value === 'void' ? { kind: 'void', memo: reason.value }
    : { kind: mode.value, reference: reference.value, cents: toCents(amount.value), ...(mode.value === 'adjust' ? { memo: reason.value } : {}) }
  const reply = await apiData<{ replay: boolean }>({ url: '/platform/billing/' + current.id + '/events', method: 'POST', data })
  message.value = reply.replay ? '流水已处理，本次未重复记账。' : '账单已更新。'
  reset()
  await load()
  emit('changed')
}
</script>

<template>
  <Dialog :open="!!tenant" :title="(auth.platform ? '账单与对账' : '企业账单') + ' · ' + tenant" width="54rem" @update:open="!$event && !busy && (tenant = '')">
    <div class="space-y-4 text-sm">
      <form v-if="auth.platform && props.active" class="space-y-3 border-b border-border pb-4" @submit.prevent="run(quote)">
        <p class="rh-hint">每月一张账单，按开账时启用的成员数计量，含企业管理员。以 UTC 月份归档，试算和登记收款不会发起扣款。</p>
        <div class="flex flex-wrap items-end gap-2">
          <label class="rh-field">每席每月单价（元）<Input v-model="unit" inputmode="decimal" placeholder="按合同填写" required :disabled="busy" /></label>
          <Button type="submit" variant="outline" :disabled="busy">试算本月</Button>
          <template v-if="draft">
            <span class="py-2">{{ draft.period }} · {{ draft.seats }} 席 · {{ money(draft.due) }}</span>
            <Button :disabled="busy" @click="run(issue)">确认开账</Button>
          </template>
        </div>
      </form>
      <p v-if="message" class="text-accent" role="status">{{ message }}</p>
      <p v-if="error" class="rh-error" role="alert">{{ error }}</p>
      <div class="flex flex-wrap items-center gap-2">
        <select v-if="bills.length" v-model="selected" aria-label="选择账单" class="rh-select mr-auto" :disabled="busy">
          <option v-for="item in bills" :key="item.id" :value="item.id">{{ item.period }} · {{ states[item.status] }} · {{ item.id.slice(0, 8) }}</option>
        </select>
        <span v-else class="rh-hint mr-auto">{{ busy ? '正在读取…' : '尚未开账' }}</span>
        <Button variant="outline" size="sm" :disabled="busy" @click="run(load)"><RefreshCw />刷新账单</Button>
        <Button v-if="bill" variant="outline" size="sm" @click="saveJson(bill, 'bill-' + bill.id)"><Download />导出明细</Button>
      </div>
      <template v-if="bill">
        <dl class="grid grid-cols-2 gap-3 rounded bg-muted p-4 sm:grid-cols-4">
          <div v-for="[k, v] in [['原价', bill.subtotal], ['调整后应收', bill.due], ['累计实收', bill.paid], ['差额', bill.difference]]" :key="k">
            <dt class="text-xs text-muted-foreground">{{ k }}</dt><dd class="mt-1 text-base font-semibold" :class="k === '差额' && !!v && 'text-destructive'">{{ money(Number(v)) }}</dd>
          </div>
        </dl>
        <details>
          <summary class="cursor-pointer">{{ plans[bill.plan.plan] }}版 · {{ bill.measurement.seats }} 席 × {{ money(bill.unitCents) }} · 套餐与计量明细</summary>
          <div class="rh-hint mt-2 space-y-1 break-words">
            <p>账单 {{ bill.id }}</p><p>计量 {{ bill.measurement.id }} · {{ formatDate(bill.measurement.at) }}</p>
            <p>开账时的套餐版本 {{ bill.plan.revision }} · {{ bill.plan.seats }} 席 · {{ bill.plan.storageMb }} MB · {{ bill.plan.modules.join('、') }}</p>
            <p>已用存储 {{ (bill.measurement.bytes / 1048576).toFixed(2) }} MB，存储不参与计费</p>
          </div>
        </details>
        <p v-if="bill.settledAt" class="text-accent">{{ formatDate(bill.settledAt) }} 核销{{ bill.renewedUntil ? '，已续期至 ' + formatDate(bill.renewedUntil) : '' }}</p>
        <ol class="divide-y divide-border">
          <li v-for="(item, i) in bill.events" :key="i" class="flex flex-wrap items-baseline gap-2 py-2">
            <time class="rh-hint">{{ formatDate(item.at) }}</time><strong>{{ operations[item.kind] }}</strong>
            <span v-if="item.cents">{{ money(item.cents) }}</span>
            <span v-if="item.reference" class="break-all text-muted-foreground">{{ item.reference }} · {{ item.actor }}　{{ item.memo }}</span>
          </li>
        </ol>
        <template v-if="auth.platform && bill.status === 'open'">
          <form class="space-y-3 border-t border-border pt-4" @submit.prevent="run(event)">
            <div class="flex flex-wrap items-end gap-2">
              <select v-model="mode" class="rh-select" aria-label="业务类型" :disabled="busy || !!settle" @change="reason = ''; amount = ''; reference = ''">
                <option value="receipt">登记收款</option><option value="adjust">人工调整</option><option v-if="!bill.paid" value="void">作废账单</option>
              </select>
              <template v-if="mode !== 'void'">
                <label class="rh-field">流水号<Input v-model.trim="reference" placeholder="唯一凭证编号" required minlength="3" maxlength="100" /></label>
                <label class="rh-field">{{ mode === 'adjust' ? '调整金额（负数为减免）' : '到账金额（元）' }}<Input v-model="amount" required inputmode="decimal" /></label>
              </template>
              <label v-if="mode !== 'receipt'" class="rh-field">处理原因<Input v-model.trim="reason" required minlength="2" maxlength="300" /></label>
              <Button :disabled="busy || !!settle" type="submit" variant="outline">{{ operations[mode] }}</Button>
            </div>
          </form>
          <p v-if="bill.difference" class="rh-hint">请核对流水和差额，差额为零时可以核销。</p>
          <div v-else class="flex flex-wrap items-center justify-end gap-2">
            <select v-model="settle" class="rh-select" aria-label="核销处理"><option value="">确认账实一致后选择</option><option value="only">仅核销</option><option value="renew">核销并续期一个月</option></select>
            <Button :disabled="busy || !settle" @click="run(event)">确认核销</Button>
          </div>
        </template>
      </template>
    </div>
  </Dialog>
</template>
