import { reactive } from 'vue'
import { apiBody } from '@/lib/http'
import type { DictDataItem } from '@/types/api'

interface DictDataRaw {
  dictLabel?: string
  dictValue?: string
  listClass?: string | null
  cssClass?: string | null
}

// 模块级缓存与并发去重：同一字典类型只请求一次（后端仅返回 status 正常的数据）
const cache = new Map<string, DictDataItem[]>()
const pending = new Map<string, Promise<DictDataItem[]>>()

function fetchDict(dictType: string): Promise<DictDataItem[]> {
  const cached = cache.get(dictType)
  if (cached) return Promise.resolve(cached)
  const inflight = pending.get(dictType)
  if (inflight) return inflight
  const request = apiBody<{ data?: DictDataRaw[] }>({ url: `/system/dict/data/type/${dictType}`, method: 'GET' })
    .then((body) => {
      const items = (body.data || []).map((item) => ({
        label: item.dictLabel ?? '',
        value: item.dictValue ?? '',
        listClass: item.listClass ?? '',
        cssClass: item.cssClass ?? '',
      }))
      cache.set(dictType, items)
      return items
    })
    .catch(() => [])
    .finally(() => { pending.delete(dictType) })
  pending.set(dictType, request)
  return request
}

export function useDict(...dictTypes: string[]) {
  const dicts = reactive<Record<string, DictDataItem[]>>({})
  for (const dictType of new Set(dictTypes)) {
    dicts[dictType] = cache.get(dictType) ?? []
    void fetchDict(dictType).then((items) => { dicts[dictType] = items })
  }
  return dicts
}

export function dictLabel(options: DictDataItem[] | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  return options?.find((item) => item.value === String(value))?.label || String(value)
}
