import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

type Fields = Record<string, unknown>
interface Saved { time: number; original: Fields; values: Fields }
interface Conflict { field: string; label: string; server: unknown; mine: unknown }
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const copy = (data: Fields): Fields => JSON.parse(JSON.stringify(data))
const clean = (data: Fields) => Object.fromEntries(Object.entries(data).filter(([key]) => !/phone|password|secret|token|credential/i.test(key)))

export function clearDrafts() {
  for (const name of Object.keys(sessionStorage)) if (name.startsWith('atelier.draft.')) sessionStorage.removeItem(name)
}

export function useDraft(read: () => Fields, write: (data: Fields) => void, label: (key: string) => string) {
  const auth = useAuthStore()
  let key = ''
  const active = ref(false)
  const original = ref<Fields>({})
  const candidate = ref<Saved>()
  const conflicts = ref<Conflict[]>([])
  const message = ref('')
  const dirty = computed(() => active.value && !equal(read(), original.value))
  function persist() {
    if (!active.value || !auth.token || !key || !dirty.value) return
    try {
      sessionStorage.setItem(key, JSON.stringify({ time: Date.now(), original: clean(original.value), values: clean(read()) }))
    } catch { message.value = '浏览器无法保存草稿，离开前请先提交。' }
  }
  watch(read, persist, { deep: true })
  function begin(id: string) {
    active.value = false
    key = ['atelier.draft', auth.enterprise?.id || 'single', auth.user?.userId, id].join('.')
    original.value = copy(read())
    conflicts.value = []
    candidate.value = undefined
    message.value = ''
    try {
      const saved = sessionStorage.getItem(key)
      if (saved) {
        const parsed = JSON.parse(saved) as Saved
        if (Date.now() - parsed.time < 86400000 && !equal(parsed.values, clean(original.value))) candidate.value = parsed
        else sessionStorage.removeItem(key)
      }
    } catch { /* A damaged draft cannot replace server data. */ }
    active.value = true
  }
  function clear() {
    active.value = false
    if (key) sessionStorage.removeItem(key)
    conflicts.value = []
    candidate.value = undefined
    message.value = ''
  }
  function discard() {
    candidate.value = undefined
    sessionStorage.removeItem(key)
  }
  function merge(server: Fields, mine = copy(read()), base = original.value) {
    const result: Fields = { ...server }
    const differences: Conflict[] = []
    for (const field of Object.keys(server)) {
      if (field === 'revision' || !Object.hasOwn(mine, field) || equal(mine[field], base[field])) continue
      if (!equal(server[field], base[field]) && !equal(server[field], mine[field])) {
        differences.push({ field, label: label(field), server: server[field], mine: mine[field] })
      }
      result[field] = mine[field]
    }
    conflicts.value = differences
    original.value = copy(server)
    write(result)
    candidate.value = undefined
    message.value = '已合并未冲突的修改，请复核后再次保存。'
    persist()
  }
  function restore() {
    if (!candidate.value) return
    merge(copy(read()), candidate.value.values, candidate.value.original)
  }
  function resolve(field: string, useServer: boolean) {
    const item = conflicts.value.find(c => c.field === field)
    if (item && useServer) write({ ...read(), [field]: item.server })
    conflicts.value = conflicts.value.filter(row => row.field !== field)
  }
  function leave() {
    if (dirty.value && auth.token && !window.confirm('有未保存的输入。保留本页草稿并离开？手机号和密码不会保存在草稿里。')) return false
    persist()
    active.value = false
    return true
  }
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (dirty.value && auth.token) { persist(); event.preventDefault(); event.returnValue = true }
  }
  onBeforeRouteLeave(() => leave())
  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
  return reactive({ dirty, candidate, conflicts, message, begin, clear, discard, leave, merge, resolve, restore })
}
export type EditorDraft = ReturnType<typeof useDraft>
