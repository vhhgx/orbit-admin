import { defineStore } from 'pinia'
import { apiBody, apiData } from '@/lib/http'
import { useToastStore } from '@/stores/toast'

export interface NoticeSummary {
  noticeId: number
  noticeTitle: string
  noticeType: string
  noticeContent?: string | null
  status: string
  createBy?: string | null
  createTime?: string | number | null
  isRead: boolean
}

export const useInboxStore = defineStore('inbox', {
  state: () => ({
    notices: [] as NoticeSummary[],
    unreadCount: 0,
    current: null as NoticeSummary | null,
    detailOpen: false,
    loading: false,
    marking: false,
    error: '',
    revision: 0,
    requestId: 0,
  }),
  actions: {
    async load(silent = false) {
      const seq = ++this.requestId
      if (!silent) this.loading = true
      try {
        const result = await apiBody<{ data: NoticeSummary[]; unreadCount: number }>({ url: '/system/notice/listTop' })
        if (seq !== this.requestId) return
        this.notices = result.data || []
        this.unreadCount = Number(result.unreadCount || 0)
        this.error = ''
      } catch (reason) {
        if (seq === this.requestId) this.error = reason instanceof Error ? reason.message : '通知加载失败'
      } finally {
        if (seq === this.requestId) this.loading = false
      }
    },
    async markRead(items: NoticeSummary[], notify = true) {
      const ids = items.filter((item) => !item.isRead).map((item) => item.noticeId)
      if (!ids.length || this.marking) return
      this.marking = true
      try {
        await apiBody({ url: '/system/notice/markReadAll', method: 'POST', data: { ids: ids.join(',') } })
        await this.load(true)
        this.revision++
        if (notify) useToastStore().show('当前通知已标记为已读', 'success')
      } catch (reason) {
        useToastStore().show('标记失败', 'error', reason instanceof Error ? reason.message : undefined)
      } finally {
        this.marking = false
      }
    },
    async showDetail(notice: NoticeSummary) {
      try {
        const result = await apiData<NoticeSummary>({ url: `/system/notice/${notice.noticeId}` })
        if (!result || result.status !== '0') throw new Error('这条公告已下线')
        this.current = result
        this.detailOpen = true
        await this.markRead([notice], false)
      } catch (reason) {
        useToastStore().show('公告详情加载失败', 'error', reason instanceof Error ? reason.message : undefined)
        await this.load(true)
      }
    },
  },
})
