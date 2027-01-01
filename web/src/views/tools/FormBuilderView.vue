<script setup lang="ts">
defineOptions({ name: 'FormBuilderView' })
import { computed, ref } from 'vue'
import {
  CalendarDays,
  CheckSquare,
  CircleDot,
  Clipboard,
  Clock3,
  Code2,
  Copy,
  Download,
  Eraser,
  FileUp,
  FormInput,
  GripVertical,
  Hash,
  KeyRound,
  List,
  Mail,
  Palette,
  Plus,
  SlidersHorizontal,
  Star,
  TextCursorInput,
  Trash2,
} from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import { Button, Checkbox, Dialog, Input, Switch, Textarea } from '@/components/ui'
import { useToastStore } from '@/stores/toast'

import { buildForm, validateFields, type BuilderField, type FieldType } from '@/lib/form-code'

const toast = useToastStore()
const fields = ref<BuilderField[]>([])
const selectedId = ref<number>()
const clearOpen = ref(false)
const codeOpen = ref(false)
const formName = ref('业务表单')
const labelPosition = ref<'top' | 'left'>('top')
const columns = ref(2)
const draggingIndex = ref<number>()
let sequence = 0

const inputPalette = [
  { type: 'text' as const, label: '单行文本', icon: TextCursorInput },
  { type: 'textarea' as const, label: '多行文本', icon: FormInput },
  { type: 'password' as const, label: '密码', icon: KeyRound },
  { type: 'number' as const, label: '计数器', icon: Hash },
  { type: 'email' as const, label: '邮箱', icon: Mail },
]
const choicePalette = [
  { type: 'select' as const, label: '下拉选择', icon: List },
  { type: 'radio' as const, label: '单选框组', icon: CircleDot },
  { type: 'checkbox' as const, label: '多选框组', icon: CheckSquare },
  { type: 'switch' as const, label: '开关', icon: SlidersHorizontal },
  { type: 'slider' as const, label: '滑块', icon: SlidersHorizontal },
  { type: 'rating' as const, label: '评分', icon: Star },
]
const advancedPalette = [
  { type: 'time' as const, label: '时间选择', icon: Clock3 },
  { type: 'date' as const, label: '日期选择', icon: CalendarDays },
  { type: 'color' as const, label: '颜色选择', icon: Palette },
  { type: 'file' as const, label: '文件上传', icon: FileUp },
]

const selected = computed(() => fields.value.find((field) => field.id === selectedId.value))
const previewColumns = computed(() => columns.value === 1 ? 'grid-cols-1' : columns.value === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')
const issue = computed(() => validateFields(fields.value))
const code = computed(() => !fields.value.length || issue.value ? '' : buildForm(fields.value, columns.value, labelPosition.value).source)
const checking = ref(false)

function add(type: FieldType, label: string) {
  const id = ++sequence
  const hasOptions = ['select', 'radio', 'checkbox'].includes(type)
  const field: BuilderField = {
    id,
    key: `field${id}`,
    type,
    label,
    placeholder: ['switch', 'slider', 'rating', 'color', 'file'].includes(type) ? '' : `请输入${label}`,
    required: false,
    disabled: false,
    options: hasOptions ? ['选项一', '选项二'] : [],
    span: 1,
  }
  fields.value.push(field)
  selectedId.value = field.id
}

function remove(id: number) {
  fields.value = fields.value.filter((field) => field.id !== id)
  if (selectedId.value === id) selectedId.value = fields.value[0]?.id
}

function duplicate(field: BuilderField) {
  const id = ++sequence
  const clone = { ...field, id, key: `field${id}`, options: [...field.options], label: `${field.label}副本` }
  const index = fields.value.findIndex((item) => item.id === field.id)
  fields.value.splice(index + 1, 0, clone)
  selectedId.value = id
}

function move(index: number, offset: number) {
  const target = index + offset
  if (target < 0 || target >= fields.value.length) return
  const list = [...fields.value]
  ;[list[index], list[target]] = [list[target]!, list[index]!]
  fields.value = list
}

function drop(index: number) {
  if (draggingIndex.value === undefined || draggingIndex.value === index) return
  const list = [...fields.value]
  const [field] = list.splice(draggingIndex.value, 1)
  if (field) list.splice(index, 0, field)
  fields.value = list
  draggingIndex.value = undefined
}

function clearFields() {
  fields.value = []
  selectedId.value = undefined
  sequence = 0
  clearOpen.value = false
}

async function verifiedCode() {
  if (checking.value) return
  checking.value = true
  try {
    const { compile } = await import('@vue/compiler-dom')
    const { source, template } = buildForm(fields.value, columns.value, labelPosition.value)
    compile(template)
    return source
  } catch (reason) {
    toast.show('无法导出表单', 'error', reason instanceof Error ? reason.message : undefined)
  } finally { checking.value = false }
}

async function copyCode() {
  const source = await verifiedCode()
  if (!source) return
  try {
    await navigator.clipboard.writeText(source)
    toast.show('Vue 代码已复制', 'success')
  } catch {
    toast.show('复制失败', 'error', '浏览器未授予剪贴板权限。')
  }
}

async function downloadCode() {
  const source = await verifiedCode()
  if (!source) return
  const blob = new Blob([source], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${formName.value.trim() || 'GeneratedForm'}.vue`
  anchor.click()
  URL.revokeObjectURL(url)
  toast.show('Vue 文件已生成', 'success')
}
</script>

<template>
  <div class="mx-auto max-w-[1700px] space-y-5">
    <PageHeader eyebrow="TOOLS / FORM STUDIO" title="表单构建" description="组合字段、调整属性并生成 Vue 3 TypeScript 表单代码。">
      <template #actions>
        <Button variant="outline" :disabled="!fields.length" @click="clearOpen = true"><Eraser />清空</Button>
        <Button variant="outline" :disabled="!code || checking" @click="codeOpen = true"><Code2 />查看代码</Button>
        <Button variant="outline" :disabled="!code || checking" @click="downloadCode"><Download />导出 Vue</Button>
        <Button :disabled="!code || checking" @click="copyCode"><Clipboard />复制代码</Button>
      </template>
    </PageHeader>

    <p v-if="issue" role="alert" class="text-sm text-destructive">{{ issue }}</p>
    <p v-else-if="fields.length" class="text-xs text-muted-foreground">导出前会检查模板。父组件通过 submit 接收表单值，请接入实际保存和文件上传接口。</p>
    <section class="grid min-h-[650px] border border-border bg-card xl:grid-cols-[240px_minmax(420px,1fr)_310px]">
      <aside class="border-b border-border p-3 xl:border-b-0 xl:border-r">
        <template v-for="group in [{ label: '输入型组件', items: inputPalette }, { label: '选择型组件', items: choicePalette }, { label: '高级组件', items: advancedPalette }]" :key="group.label">
          <p class="mb-2 mt-3 px-2 text-xs font-semibold first:mt-0">{{ group.label }}</p>
          <div class="mb-4 grid grid-cols-2 gap-2 xl:grid-cols-1">
            <button v-for="item in group.items" :key="item.type" type="button" class="flex h-10 items-center gap-3 rounded-md border border-border bg-background px-3 text-left text-xs hover:border-foreground/30 hover:bg-muted" @click="add(item.type, item.label)"><component :is="item.icon" class="size-4 text-muted-foreground" />{{ item.label }}<Plus class="ml-auto size-3" /></button>
          </div>
        </template>
      </aside>

      <div class="paper-grid min-h-[480px] p-4 sm:p-7">
        <div v-if="!fields.length" class="grid h-full min-h-[430px] place-items-center"><div class="text-center"><FormInput class="mx-auto size-9 text-foreground/20" /><p class="mt-3 text-sm font-medium">表单画布为空</p></div></div>
        <form v-else class="mx-auto max-w-3xl rounded-md border border-border bg-card p-5 shadow-sm" @submit.prevent>
          <div class="grid gap-3" :class="previewColumns">
            <article
              v-for="(field, index) in fields"
              :key="field.id"
              draggable="true"
              class="group relative rounded-md border p-3"
              :class="[selectedId === field.id ? 'border-primary bg-primary/8' : 'border-transparent hover:border-border', labelPosition === 'left' && 'sm:grid sm:grid-cols-[110px_minmax(0,1fr)] sm:items-center sm:gap-x-3']"
              :style="field.span > 1 ? { gridColumn: `span ${Math.min(field.span, columns)} / span ${Math.min(field.span, columns)}` } : undefined"
              @click="selectedId = field.id"
              @dragstart="draggingIndex = index"
              @dragover.prevent
              @drop.prevent="drop(index)"
            >
              <div class="mb-2 flex items-center" :class="labelPosition === 'left' && 'sm:mb-0'"><GripVertical class="mr-2 size-4 cursor-grab text-muted-foreground" /><label class="text-xs font-semibold">{{ field.label }}<span v-if="field.required" class="text-primary"> *</span></label><div class="ml-auto flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"><button type="button" class="focus-ring rounded p-1 hover:bg-muted" aria-label="上移字段" @click.stop="move(index, -1)">↑</button><button type="button" class="focus-ring rounded p-1 hover:bg-muted" aria-label="下移字段" @click.stop="move(index, 1)">↓</button><button type="button" class="focus-ring rounded p-1 hover:bg-muted" aria-label="复制字段" @click.stop="duplicate(field)"><Copy class="size-3.5" /></button><button type="button" class="focus-ring rounded p-1 text-destructive hover:bg-muted" aria-label="删除字段" @click.stop="remove(field.id)"><Trash2 class="size-3.5" /></button></div></div>
              <Textarea v-if="field.type === 'textarea'" :placeholder="field.placeholder" :disabled="field.disabled" />
              <select v-else-if="field.type === 'select'" class="h-9 w-full rounded-md border border-input bg-card px-3 text-sm" :disabled="field.disabled"><option v-for="option in field.options" :key="option">{{ option }}</option></select>
              <div v-else-if="field.type === 'radio'" class="flex flex-wrap gap-4"><label v-for="option in field.options" :key="option" class="flex items-center gap-2 text-sm"><input type="radio" :name="field.key" :disabled="field.disabled" />{{ option }}</label></div>
              <div v-else-if="field.type === 'checkbox'" class="flex flex-wrap gap-4"><Checkbox v-for="option in field.options" :key="option" :label="option" :disabled="field.disabled" /></div>
              <Switch v-else-if="field.type === 'switch'" :label="field.placeholder || '启用'" :disabled="field.disabled" />
              <input v-else-if="field.type === 'slider' || field.type === 'rating'" type="range" class="w-full accent-[var(--primary)]" :min="0" :max="field.type === 'rating' ? 5 : 100" :disabled="field.disabled" />
              <Input v-else-if="field.type === 'color'" type="color" class="h-11 p-1" :disabled="field.disabled" />
              <Input v-else :type="field.type" :placeholder="field.placeholder" :disabled="field.disabled" />
            </article>
          </div>
        </form>
      </div>

      <aside class="border-t border-border p-4 xl:border-l xl:border-t-0">
        <p class="mb-4 text-xs font-semibold">表单属性</p>
        <div class="grid grid-cols-2 gap-3 border-b border-border pb-5"><label class="col-span-2"><span class="mb-1 block text-xs text-muted-foreground">表单名称</span><Input v-model="formName" /></label><label><span class="mb-1 block text-xs text-muted-foreground">列数</span><select v-model.number="columns" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option :value="1">1 列</option><option :value="2">2 列</option><option :value="3">3 列</option></select></label><label><span class="mb-1 block text-xs text-muted-foreground">标签位置</span><select v-model="labelPosition" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="top">顶部</option><option value="left">左侧</option></select></label></div>
        <div v-if="selected" class="mt-5 space-y-4"><p class="text-xs font-semibold">字段属性</p><label class="block"><span class="mb-1.5 block text-xs text-muted-foreground">字段标识</span><Input v-model="selected.key" /></label><label class="block"><span class="mb-1.5 block text-xs text-muted-foreground">字段标题</span><Input v-model="selected.label" /></label><label v-if="!['switch','slider','rating','color','file'].includes(selected.type)" class="block"><span class="mb-1.5 block text-xs text-muted-foreground">占位提示</span><Input v-model="selected.placeholder" /></label><label v-if="['select','radio','checkbox'].includes(selected.type)" class="block"><span class="mb-1.5 block text-xs text-muted-foreground">选项（每行一项）</span><Textarea :model-value="selected.options.join('\n')" @update:model-value="selected.options = ($event || '').split('\n').map(item => item.trim()).filter(Boolean)" /></label><label><span class="mb-1.5 block text-xs text-muted-foreground">占用列数</span><select v-model.number="selected.span" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option v-for="value in columns" :key="value" :value="value">{{ value }} 列</option></select></label><Switch v-model="selected.required" label="必填字段" /><Switch v-model="selected.disabled" label="禁用字段" /></div>
        <p v-else class="py-12 text-center text-xs text-muted-foreground">未选中字段</p>
      </aside>
    </section>

    <Dialog v-model:open="clearOpen" title="清空表单" description="当前画布中的所有字段都会被移除。" width="28rem"><p class="text-sm">确认清空 {{ fields.length }} 个字段？</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="clearOpen = false">取消</Button><Button variant="destructive" @click="clearFields"><Trash2 />确认清空</Button></div></Dialog>
    <Dialog v-model:open="codeOpen" title="Vue 3 TypeScript 代码" :description="formName" width="64rem"><pre class="scrollbar-thin max-h-[62vh] overflow-auto rounded-md bg-[#171918] p-4 text-xs leading-6 text-[#e8e9e5]"><code>{{ code }}</code></pre><div class="mt-4 flex justify-end gap-2"><Button variant="outline" @click="downloadCode"><Download />导出 Vue</Button><Button @click="copyCode"><Clipboard />复制代码</Button></div></Dialog>
  </div>
</template>
