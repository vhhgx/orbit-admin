import { apiData } from './http'

export interface WorkItem {
  id: string; module: string; ref: number; version: number
  name: string; title: string; stage: string; state: string
  requester: string; reviewer: string; assignee: string; recipient: string
  assigneeId?: number; reviewerId: number; recipientId?: number
  created: number; due: number; closed: number | null; overdue: boolean
  description: string; comment: string; returned: boolean; path: string | null
  actions: { key: string; label: string }[]
}

export interface WorkInfo extends WorkItem {
  history: { actor: string; label: string; comment: string; at: number; version: number }[]
}
export interface WorkPage {
  total: number; open: number; overdue: number; completed: number; avgMinutes: number | null
  rows: WorkItem[]; workload: { id: number; name: string; total: number; overdue: number }[]
}

export const listWork = (params: Record<string, unknown>) => apiData<WorkPage>({ url: '/atelier/work/list', params })
export const itemPath = (id: string) => '/workspace/todo?work=' + id
export const problem = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试'
