import { computed, onActivated, onMounted, reactive, ref, watch, type CSSProperties } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { apiData } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

export interface GridColumn { key: string; label: string; sortKey?: string }
export interface FilterLabel { key: string; label: string; options?: Array<{ value: string; label: string }> }
interface Layout {
  hidden: string[]
  widths: Record<string, number>
  sort: string
  direction: 'asc' | 'desc'
  compact: boolean
  pin: string
  size: number
}
interface Snapshot { name: string; layout: Layout; filters: Record<string, string> }
interface Collection { revision: number; value: Snapshot[] }

function defaults(): Layout {
  return { hidden: [], widths: {}, pin: '', sort: '', direction: 'asc', compact: false, size: 10 }
}

export function useGrid(options: {
  key: string
  columns: () => GridColumn[]
  fields: () => FilterLabel[]
  read: () => Record<string, string>
  write: (filters: Record<string, string>) => void
  reload: () => void
}) {
  const auth = useAuthStore()
  const toast = useToastStore()
  const key = ['atelier.layout', auth.enterprise?.id || 'single', auth.user?.userId, options.key].join(':')
  const url = '/atelier/views/' + options.key
  const layout = reactive<Layout>(defaults())
  const columns = computed(options.columns)
  const shown = computed(() => columns.value.filter(column => !layout.hidden.includes(column.key)))
  const views = ref<Collection>({ revision: 0, value: [] })
  const busy = ref(false)
  const error = ref('')
  const chips = computed(() => options.fields().flatMap(field => {
    const raw = options.read()[field.key]
    const title = field.options?.find(item => item.value === raw)?.label || raw
    return title ? [{ key: field.key, text: field.label + ' · ' + title }] : []
  }))
  const sortParams = computed(() => layout.sort ? { orderByColumn: layout.sort, isAsc: layout.direction } : {})
  const cleanLayout = (input: Layout): Layout => {
    const keys = columns.value.map(item => item.key)
    const hidden = keys.filter(k => input.hidden.includes(k))
    return {
      hidden: hidden.length === keys.length ? [] : hidden,
      widths: Object.fromEntries(Object.entries(input.widths).filter(([k, width]) => keys.includes(k) && Number.isInteger(width) && width >= 80 && width <= 480)),
      pin: keys.includes(input.pin) && !hidden.includes(input.pin) ? input.pin : '',
      sort: columns.value.some(c => c.sortKey === input.sort) ? input.sort : '',
      direction: input.direction === 'desc' ? 'desc' : 'asc',
      compact: input.compact === true,
      size: [10, 20, 50, 100].includes(input.size) ? input.size : 10,
    }
  }

  function selectView(view?: Snapshot) {
    const filters: Record<string, string> = {}
    for (const field of options.fields()) filters[field.key] = view?.filters[field.key] || ''
    options.write(filters)
    Object.assign(layout, view ? cleanLayout(view.layout) : defaults())
    options.reload()
  }
  function clearFilter(filter: string) {
    options.write({ ...options.read(), [filter]: '' })
    options.reload()
  }
  function toggle(column: string, checked: boolean) {
    if (!checked && shown.value.length === 1) { toast.show('至少保留一列可见', 'warning'); return }
    if (layout.pin === column && !checked) layout.pin = ''
    layout.hidden = checked ? layout.hidden.filter(key => key !== column) : [...layout.hidden, column]
  }
  function width(column: string, value: string) {
    if (!value) delete layout.widths[column]
    else layout.widths[column] = Math.max(80, Math.min(480, Math.round(Number(value) || 100)))
  }
  function style(column: string): CSSProperties {
    const value = layout.widths[column]
    const size = value ? value + 'px' : undefined
    return { width: size, minWidth: size, maxWidth: size,
      ...(column === layout.pin ? { position: 'sticky', left: '0px', zIndex: 2, backgroundColor: 'var(--card)', boxShadow: '1px 0 var(--border)' } as CSSProperties : {}) }
  }
  function sort(column: string) {
    if (column === layout.sort && layout.direction === 'desc') Object.assign(layout, { sort: '', direction: 'asc' })
    else Object.assign(layout, { sort: column, direction: column === layout.sort ? 'desc' : 'asc' })
    options.reload()
  }
  async function sync(next?: Snapshot[]) {
    busy.value = true
    error.value = ''
    try {
      views.value = await apiData<Collection>(next ? { url, method: 'PUT', data: { value: next, revision: views.value.revision } } : { url })
      return true
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '个人视图加载失败'
      return false
    } finally { busy.value = false }
  }
  async function save(name: string) {
    name = name.trim()
    if (!name || name.length > 30) return false
    if (views.value.value.some(v => v.name === name)) {
      error.value = '名称已存在，请另取名称'
      return false
    }
    const filters = Object.fromEntries(options.fields().map(field => [field.key, options.read()[field.key] || '']))
    const next = { name, layout: cleanLayout(layout), filters }
    if (await sync([...views.value.value, next])) {
      toast.show('个人视图已保存', 'success')
      return true
    }
    return false
  }
  try {
    const saved = localStorage.getItem(key)
    if (saved) Object.assign(layout, cleanLayout(JSON.parse(saved)))
  } catch { /* Ignore a broken or unsupported local preference. */ }
  watch(layout, () => {
    try { localStorage.setItem(key, JSON.stringify(cleanLayout(layout))) } catch { /* Storage is optional. */ }
  })
  watch(columns, () => Object.assign(layout, cleanLayout(layout)))
  onMounted(() => void sync())
  let scroll = 0
  onBeforeRouteLeave(() => { scroll = window.scrollY })
  onActivated(() => {
    if (scroll) window.requestAnimationFrame(() => window.scrollTo({ top: scroll, behavior: 'instant' }))
  })

  return reactive({
    layout, columns, shown, views, busy, error, chips, sortParams,
    toggle, width, style, sort, sync, selectView, save, clearFilter, reload: options.reload,
  })
}
export type Grid = ReturnType<typeof useGrid>
