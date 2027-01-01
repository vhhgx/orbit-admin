export const fieldTypes = ['text', 'textarea', 'password', 'number', 'email', 'select', 'radio', 'checkbox', 'switch', 'slider', 'time', 'date', 'rating', 'color', 'file'] as const
export type FieldType = typeof fieldTypes[number]
export interface BuilderField {
  id: number
  key: string
  type: FieldType
  label: string
  placeholder: string
  required: boolean
  disabled: boolean
  options: string[]
  span: number
}

export function validateFields(fields: BuilderField[]) {
  const keys = new Set<string>()
  for (const [i, field] of fields.entries()) {
    const prefix = `第 ${i + 1} 个字段`
    if (!fieldTypes.includes(field.type)) return prefix + '类型不支持'
    if (!field.label.trim()) return prefix + '需要填写标题'
    if (!/^[A-Za-z]\w{0,63}$/.test(field.key) || field.key in Object.prototype || field.key === 'prototype') {
      return prefix + '的标识需以字母开头，仅包含字母、数字、下划线，且不能是保留名'
    }
    if (keys.has(field.key)) return `字段标识 ${field.key} 重复，请修改`
    keys.add(field.key)
    if (['select', 'radio', 'checkbox'].includes(field.type)) {
      if (!field.options.length || field.options.some(item => !item.trim())) return prefix + '缺少有效选项'
      if (new Set(field.options).size !== field.options.length) return prefix + '有重复选项'
    }
  }
  return ''
}

// Treat labels as plain data, including markup and Vue interpolation delimiters.
function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll('{', '&#123;').replaceAll('}', '&#125;')
}

function defaultValue(type: FieldType) {
  if (type === 'switch') return 'false'
  if (type === 'checkbox') return '[] as string[]'
  if (type === 'file') return 'null as File | null'
  if (['number', 'slider', 'rating'].includes(type)) return '0'
  if (type === 'color') return "'#000000'"
  return "''"
}

function control(field: BuilderField) {
  const binding = `v-model="form.${field.key}"`
  const disabled = field.disabled ? ' disabled' : ''
  const flags = (field.required ? ' required' : '') + disabled
  const placeholder = field.placeholder ? ` placeholder="${escapeHtml(field.placeholder)}"` : ''
  const options = field.options.map(escapeHtml)
  if (field.type === 'textarea') return `<textarea ${binding}${flags}${placeholder}></textarea>`
  if (field.type === 'select') {
    return `<select ${binding}${flags}><option disabled value="">请选择</option>${options.map(value => `<option value="${value}">${value}</option>`).join('')}</select>`
  }
  if (field.type === 'radio' || field.type === 'checkbox') {
    const attrs = field.type === 'checkbox' && field.required ? ` :required="!form.${field.key}.length"${disabled}` : flags
    return options.map(value => `<label><input type="${field.type}" name="${field.key}" ${binding} value="${value}"${attrs}> ${value}</label>`).join('\n      ')
  }
  if (field.type === 'file') return `<input type="file" @change="form.${field.key} = readFile($event)"${flags}>`
  if (field.type === 'switch') return `<input type="checkbox" role="switch" ${binding}${flags}>`
  if (field.type === 'slider' || field.type === 'rating') return `<input type="range" min="0" max="${field.type === 'rating' ? 5 : 100}" v-model.number="form.${field.key}"${flags}>`
  return `<input type="${field.type}" ${binding}${flags}${placeholder}>`
}

export function buildForm(fields: BuilderField[], columns: number, labelPosition: 'left' | 'top') {
  const problem = validateFields(fields)
  if (problem || !fields.length) throw new Error(problem || '表单画布为空')
  const model = fields.map(field => `  ${field.key}: ${defaultValue(field.type)},`).join('\n')
  const controls = fields.map(field => {
    const group = ['radio', 'checkbox'].includes(field.type)
    const tag = group ? 'fieldset' : 'label'
    const text = group ? 'legend' : 'span'
    return `    <${tag} class="field span-${Math.min(columns, field.span)}">
      <${text}>${escapeHtml(field.label)}${field.required ? ' *' : ''}</${text}>
      ${control(field)}
    </${tag}>`
  }).join('\n')
  const cols = labelPosition === 'left' ? 'grid-template-columns: 110px minmax(0, 1fr); align-items: center;' : ''
  const template = `  <form class="generated-form" @submit.prevent="emit('submit', { ...form })">
${controls}
    <button type="submit">提交</button>
  </form>`
  const source = `<script setup lang="ts">
import { reactive } from 'vue'

const form = reactive({
${model}
})

${fields.some(f => f.type === 'file') ? `function readFile(event: Event) {
  return (event.target as HTMLInputElement).files?.[0] ?? null
}
` : ''}
// 父组件监听 submit 事件并接入保存接口。文件值为 File，按需转为 FormData 上传。
const emit = defineEmits<{ submit: [payload: typeof form] }>()
</script>

<template>
${template}
</template>

<style scoped>
.generated-form { display: grid; grid-template-columns: repeat(${columns}, minmax(0, 1fr)); gap: 16px; }
.field { min-width: 0; display: grid; gap: 6px; ${cols} }
.span-2 { grid-column: span 2; }
.span-3 { grid-column: span 3; }
@media (max-width: 640px) {
  .generated-form { grid-template-columns: 1fr; }
  .field { grid-column: span 1; }
}
</style>
`
  return { source, template }
}
