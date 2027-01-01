<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Button, Dialog, Input } from '@/components/ui'

// 存储层为若依 6/7 段 Quartz 风格：秒 分 时 日 月 周 [年]，日/周支持 ?
// 后端调度库为 cron（src/modules/monitor/job-scheduler.ts normalizeCron），
// 其周字段数字语义（1=周一）与 Quartz（1=周日）不同，因此周字段统一生成
// SUN-SAT 名称（两个实现中语义一致，与现有预设 MON-FRI 相同）
type TabKey = 'second' | 'minute' | 'hour' | 'day' | 'month' | 'week' | 'year'
type Mode = 'every' | 'none' | 'range' | 'interval' | 'specific'

interface FieldState {
  mode: Mode
  from: number
  to: number
  start: number
  step: number
  selected: number[]
}

const WEEK_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const
const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'second', label: '秒' },
  { key: 'minute', label: '分' },
  { key: 'hour', label: '时' },
  { key: 'day', label: '日' },
  { key: 'month', label: '月' },
  { key: 'week', label: '周' },
  { key: 'year', label: '年' },
]
const TAB_KEYS = TABS.map((tab) => tab.key)
const TIME_META: Record<string, { unit: string; max: number }> = {
  second: { unit: '秒', max: 59 },
  minute: { unit: '分', max: 59 },
  hour: { unit: '小时', max: 23 },
}
const YEAR_MIN = 1970
const YEAR_MAX = 2099

const open = defineModel<boolean>('open', { default: false })
const props = withDefaults(defineProps<{ expression?: string }>(), { expression: '' })
const emit = defineEmits<{ confirm: [expression: string] }>()

function makeField(mode: Mode = 'every'): FieldState {
  return { mode, from: 1, to: 2, start: 0, step: 1, selected: [] }
}

const fields = reactive<Record<TabKey, FieldState>>({
  second: makeField(),
  minute: makeField(),
  hour: makeField(),
  day: makeField(),
  month: makeField(),
  week: makeField('none'),
  year: makeField('none'),
})
const activeTab = ref<TabKey>('second')
const expressionText = ref('')
const manualInvalid = ref(false)
// 手工输入合法时回写各 tab，跳过一次 fields → 文本 的同步，避免覆盖用户正在编辑的文本
let skipSync = false

const isTimeTab = computed(() => activeTab.value === 'second' || activeTab.value === 'minute' || activeTab.value === 'hour')
const activeField = computed(() => fields[activeTab.value])
const timeMeta = computed(() => TIME_META[activeTab.value] ?? TIME_META.second!)

function seq(min: number, max: number): number[] {
  return Array.from({ length: max - min + 1 }, (_, index) => min + index)
}
function toggle(field: FieldState, value: number) {
  const index = field.selected.indexOf(value)
  if (index >= 0) field.selected.splice(index, 1)
  else field.selected.push(value)
}
function clamp(value: number, min: number, max: number): number {
  const num = Number.isFinite(value) ? Math.trunc(value) : min
  return Math.min(max, Math.max(min, num))
}

function buildNumeric(field: FieldState, min: number, max: number, noneToken = '?'): string {
  switch (field.mode) {
    case 'none':
      return noneToken
    case 'range':
      return `${clamp(field.from, min, max)}-${clamp(field.to, min, max)}`
    case 'interval':
      return `${clamp(field.start, min, max)}/${clamp(field.step, 1, max - min + 1)}`
    case 'specific': {
      const values = field.selected.filter((item) => item >= min && item <= max).sort((a, b) => a - b)
      return values.length ? values.join(',') : '*'
    }
    default:
      return '*'
  }
}
function buildWeek(): string {
  const field = fields.week
  if (field.mode === 'none') return '?'
  if (field.mode === 'specific') {
    const values = field.selected.filter((item) => item >= 0 && item <= 6).sort((a, b) => a - b)
    if (!values.length) return '*'
    // 连续区间压缩为 MON-FRI 形式,与 JobsView 预设风格保持一致
    const parts: string[] = []
    let start = 0
    for (let index = 1; index <= values.length; index += 1) {
      if (index < values.length && values[index] === values[index - 1] + 1) continue
      const end = index - 1
      parts.push(start === end ? WEEK_NAMES[values[start]] : `${WEEK_NAMES[values[start]]}-${WEEK_NAMES[values[end]]}`)
      start = index
    }
    return parts.join(',')
  }
  return '*'
}
function buildExpression(): string {
  const parts = [
    buildNumeric(fields.second, 0, 59),
    buildNumeric(fields.minute, 0, 59),
    buildNumeric(fields.hour, 0, 23),
    buildNumeric(fields.day, 1, 31),
    buildNumeric(fields.month, 1, 12),
    buildWeek(),
  ]
  if (fields.year.mode !== 'none') parts.push(buildNumeric(fields.year, YEAR_MIN, YEAR_MAX))
  return parts.join(' ')
}

function parseNumericField(token: string, min: number, max: number, allowNone: boolean, allowInterval = true): FieldState | null {
  if (token === '*') return makeField('every')
  if (token === '?') return allowNone ? makeField('none') : null
  const inRange = (value: number) => Number.isInteger(value) && value >= min && value <= max
  const range = token.match(/^(\d+)-(\d+)$/)
  if (range && inRange(Number(range[1])) && inRange(Number(range[2]))) {
    const field = makeField('range')
    field.from = Number(range[1])
    field.to = Number(range[2])
    return field
  }
  const interval = token.match(/^(\d+|\*)\/(\d+)$/)
  if (allowInterval && interval && (interval[1] === '*' || inRange(Number(interval[1]))) && Number(interval[2]) >= 1) {
    const field = makeField('interval')
    field.start = interval[1] === '*' ? min : Number(interval[1])
    field.step = Number(interval[2])
    return field
  }
  const values = token.split(',')
  if (values.length && values.every((item) => inRange(Number(item)))) {
    const field = makeField('specific')
    field.selected = values.map(Number)
    return field
  }
  return null
}
function parseWeekField(token: string): FieldState | null {
  if (token === '*') return makeField('every')
  if (token === '?') return makeField('none')
  // Quartz 数字约定 1-7 = 周日..周六（0 兼容视为周日），名称 SUN-SAT 原样
  const toIndex = (value: string): number => {
    const upper = value.toUpperCase()
    const named = WEEK_NAMES.indexOf(upper as (typeof WEEK_NAMES)[number])
    if (named >= 0) return named
    const num = Number(value)
    if (num === 0) return 0
    return Number.isInteger(num) && num >= 1 && num <= 7 ? num - 1 : -1
  }
  const selected: number[] = []
  for (const part of token.split(',')) {
    const range = part.match(/^([A-Za-z0-9]+)-([A-Za-z0-9]+)$/)
    if (range) {
      const from = toIndex(range[1]!)
      const to = toIndex(range[2]!)
      if (from < 0 || to < 0 || from > to) return null
      for (let index = from; index <= to; index += 1) selected.push(index)
    } else {
      const index = toIndex(part)
      if (index < 0) return null
      selected.push(index)
    }
  }
  const field = makeField('specific')
  field.selected = [...new Set(selected)]
  return field
}
function parseExpression(source: string): Record<TabKey, FieldState> | null {
  const tokens = source.trim().split(/\s+/).filter(Boolean)
  if (tokens.length !== 6 && tokens.length !== 7) return null
  const second = parseNumericField(tokens[0]!, 0, 59, false)
  const minute = parseNumericField(tokens[1]!, 0, 59, false)
  const hour = parseNumericField(tokens[2]!, 0, 23, false)
  const day = parseNumericField(tokens[3]!, 1, 31, true)
  const month = parseNumericField(tokens[4]!, 1, 12, true)
  const week = parseWeekField(tokens[5]!)
  const year = tokens[6] === undefined ? makeField('none') : parseNumericField(tokens[6], YEAR_MIN, YEAR_MAX, false, false)
  if (!second || !minute || !hour || !day || !month || !week || !year) return null
  return { second, minute, hour, day, month, week, year }
}

function resetFields() {
  for (const key of TAB_KEYS) Object.assign(fields[key], makeField())
  fields.week.mode = 'none'
  fields.year.mode = 'none'
}
function applyParsed(parsed: Record<TabKey, FieldState>) {
  skipSync = true
  for (const key of TAB_KEYS) Object.assign(fields[key], parsed[key])
}
function initialize() {
  manualInvalid.value = false
  const parsed = parseExpression(props.expression)
  if (parsed) {
    applyParsed(parsed)
    expressionText.value = buildExpression()
  } else {
    // 解析失败：各 tab 回退「每/任意」，原表达式保留在输入框供手工微调
    skipSync = true
    resetFields()
    expressionText.value = props.expression.trim()
    manualInvalid.value = Boolean(expressionText.value)
  }
}
function onManualInput() {
  const parsed = parseExpression(expressionText.value)
  manualInvalid.value = !parsed && expressionText.value.trim() !== ''
  if (parsed) applyParsed(parsed)
}
function confirm() {
  emit('confirm', expressionText.value.trim())
  open.value = false
}

watch(open, (value) => { if (value) initialize() })
watch(fields, () => {
  if (skipSync) { skipSync = false; return }
  expressionText.value = buildExpression()
  manualInvalid.value = false
}, { deep: true })
// Quartz 规则：日与周互斥，一个指定后另一个自动变为不指定（?）
watch(() => fields.day.mode, (mode) => {
  if (mode !== 'none' && fields.week.mode !== 'none') fields.week.mode = 'none'
})
watch(() => fields.week.mode, (mode) => {
  if (mode !== 'none' && fields.day.mode !== 'none') fields.day.mode = 'none'
})
</script>

<template>
  <Dialog v-model:open="open" title="Cron 表达式生成器" description="按 秒 分 时 日 月 周 [年] 可视化编辑，也可在底部直接修改表达式文本。" width="56rem">
    <div class="flex flex-wrap gap-1 border-b border-border pb-3">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        class="focus-ring rounded-md px-3 py-1.5 text-sm"
        :class="activeTab === tab.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'"
        @click="activeTab = tab.key"
      >{{ tab.label }}</button>
    </div>

    <div class="pt-4">
      <div v-if="isTimeTab" class="space-y-3">
        <label class="flex items-center gap-2 text-sm"><input v-model="activeField.mode" type="radio" value="every" class="accent-primary" />每{{ timeMeta.unit }}（*）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="activeField.mode" type="radio" value="range" class="accent-primary" />周期
          <input v-model.number="activeField.from" type="number" :min="0" :max="timeMeta.max" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" /> -
          <input v-model.number="activeField.to" type="number" :min="0" :max="timeMeta.max" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" />
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="activeField.mode" type="radio" value="interval" class="accent-primary" />从
          <input v-model.number="activeField.start" type="number" :min="0" :max="timeMeta.max" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" />
          {{ timeMeta.unit }}开始，每
          <input v-model.number="activeField.step" type="number" :min="1" :max="timeMeta.max" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" />
          {{ timeMeta.unit }}执行一次
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="activeField.mode" type="radio" value="specific" class="accent-primary" />指定</label>
        <div v-if="activeField.mode === 'specific'" class="grid max-h-48 grid-cols-10 gap-x-2 gap-y-1.5 overflow-y-auto rounded-md border border-border p-3">
          <label v-for="n in seq(0, timeMeta.max)" :key="n" class="flex items-center gap-1 text-xs">
            <input type="checkbox" class="accent-primary" :checked="activeField.selected.includes(n)" @change="toggle(activeField, n)" />{{ n }}
          </label>
        </div>
      </div>

      <div v-else-if="activeTab === 'day'" class="space-y-3">
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.day.mode" type="radio" value="every" class="accent-primary" />每日（*）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.day.mode" type="radio" value="none" class="accent-primary" />不指定（?）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.day.mode" type="radio" value="range" class="accent-primary" />周期
          <input v-model.number="fields.day.from" type="number" min="1" max="31" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" /> -
          <input v-model.number="fields.day.to" type="number" min="1" max="31" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" /> 日
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.day.mode" type="radio" value="interval" class="accent-primary" />从
          <input v-model.number="fields.day.start" type="number" min="1" max="31" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" />
          日开始，每
          <input v-model.number="fields.day.step" type="number" min="1" max="31" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" />
          天执行一次
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.day.mode" type="radio" value="specific" class="accent-primary" />指定</label>
        <div v-if="fields.day.mode === 'specific'" class="grid grid-cols-8 gap-x-2 gap-y-1.5 rounded-md border border-border p-3">
          <label v-for="n in seq(1, 31)" :key="n" class="flex items-center gap-1 text-xs">
            <input type="checkbox" class="accent-primary" :checked="fields.day.selected.includes(n)" @change="toggle(fields.day, n)" />{{ n }} 日
          </label>
        </div>
        <p class="text-xs text-muted-foreground">提示：日与周互斥（Quartz 规则），指定其中一个后另一个会自动变为不指定（?）。</p>
      </div>

      <div v-else-if="activeTab === 'month'" class="space-y-3">
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.month.mode" type="radio" value="every" class="accent-primary" />每月（*）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.month.mode" type="radio" value="none" class="accent-primary" />不指定（?）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.month.mode" type="radio" value="range" class="accent-primary" />周期
          <input v-model.number="fields.month.from" type="number" min="1" max="12" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" /> -
          <input v-model.number="fields.month.to" type="number" min="1" max="12" class="focus-ring h-8 w-20 rounded-md border border-input bg-card px-2 text-sm" /> 月
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.month.mode" type="radio" value="specific" class="accent-primary" />指定</label>
        <div v-if="fields.month.mode === 'specific'" class="grid grid-cols-6 gap-x-2 gap-y-1.5 rounded-md border border-border p-3">
          <label v-for="n in seq(1, 12)" :key="n" class="flex items-center gap-1 text-xs">
            <input type="checkbox" class="accent-primary" :checked="fields.month.selected.includes(n)" @change="toggle(fields.month, n)" />{{ n }} 月
          </label>
        </div>
      </div>

      <div v-else-if="activeTab === 'week'" class="space-y-3">
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.week.mode" type="radio" value="every" class="accent-primary" />每周（*）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.week.mode" type="radio" value="none" class="accent-primary" />不指定（?）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.week.mode" type="radio" value="specific" class="accent-primary" />指定星期</label>
        <div v-if="fields.week.mode === 'specific'" class="grid grid-cols-7 gap-x-2 gap-y-1.5 rounded-md border border-border p-3">
          <label v-for="(label, index) in WEEK_LABELS" :key="label" class="flex items-center gap-1 text-xs">
            <input type="checkbox" class="accent-primary" :checked="fields.week.selected.includes(index)" @change="toggle(fields.week, index)" />周{{ label }}
          </label>
        </div>
        <p class="text-xs text-muted-foreground">提示：日与周互斥（Quartz 规则），指定星期后「日」会自动变为不指定（?）。周字段生成 SUN-SAT 名称以匹配后端调度库。</p>
      </div>

      <div v-else class="space-y-3">
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.year.mode" type="radio" value="none" class="accent-primary" />不指定（省略年字段）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.year.mode" type="radio" value="every" class="accent-primary" />每年（*）</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="fields.year.mode" type="radio" value="range" class="accent-primary" />周期
          <input v-model.number="fields.year.from" type="number" :min="YEAR_MIN" :max="YEAR_MAX" class="focus-ring h-8 w-24 rounded-md border border-input bg-card px-2 text-sm" /> -
          <input v-model.number="fields.year.to" type="number" :min="YEAR_MIN" :max="YEAR_MAX" class="focus-ring h-8 w-24 rounded-md border border-input bg-card px-2 text-sm" /> 年
        </label>
      </div>
    </div>

    <div class="mt-5 border-t border-border pt-4">
      <p class="mb-1.5 text-xs font-semibold">Cron 表达式</p>
      <Input v-model="expressionText" class="font-mono" @input="onManualInput" />
      <p v-if="manualInvalid" class="mt-1.5 text-xs text-destructive">表达式暂无法按 秒 分 时 日 月 周 [年] 解析，已保留原文本，可手工微调。</p>
      <p v-else class="mt-1.5 text-xs text-muted-foreground">格式：秒 分 时 日 月 周 [年]（年可选）。手工输入合法时会同步到上方各标签页。</p>
    </div>

    <div class="mt-4 flex justify-end gap-2">
      <Button variant="outline" @click="open = false">取消</Button>
      <Button @click="confirm">确认</Button>
    </div>
  </Dialog>
</template>
