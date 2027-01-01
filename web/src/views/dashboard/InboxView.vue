<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { CheckCheck, ChevronRight, RefreshCw } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Badge, Button } from '@/components/ui'
import { apiPage } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useInboxStore, type NoticeSummary } from '@/stores/inbox'
import { useAuthStore } from '@/stores/auth'

const inbox = useInboxStore()
const auth = useAuthStore()
const rows = ref<NoticeSummary[]>([])
const page = ref(1)
const total = ref(0)
const size = 10
const unreadOnly = ref(false)
const loading = ref(false)
const error = ref('')
let request = 0

async function load(nextPage = page.value) {
  const seq = ++request
  loading.value = true
  error.value = ''
  try {
    const result = await apiPage<NoticeSummary>('/system/notice/inbox', { pageNum: nextPage, pageSize: size, unread: unreadOnly.value })
    if (seq !== request) return
    rows.value = result.rows
    total.value = result.total
    page.value = Math.min(nextPage, Math.max(1, Math.ceil(total.value / size)))
  } catch (reason) {
    if (seq === request) error.value = reason instanceof Error ? reason.message : '收件箱加载失败'
  } finally {
    if (seq === request) loading.value = false
  }
}

function refresh() {
  void inbox.load(true)
  void load()
}
watch(() => inbox.revision, () => void load())
onMounted(refresh)
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6">
    <PageHeader eyebrow="WORKSPACE / INBOX" title="个人收件箱" :description="inbox.error || `${inbox.unreadCount} 条未读公告，点击标题阅读正文。`">
      <template #actions>
        <Button v-if="auth.can('system:notice:list')" variant="outline" @click="$router.push('/system/notice')">公告管理</Button>
        <Button variant="outline" :disabled="loading" @click="refresh"><RefreshCw />刷新</Button>
      </template>
    </PageHeader>
    <section class="border border-border bg-card">
      <div class="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Button v-for="opt in [false, true]" :key="String(opt)" size="sm" :variant="unreadOnly === opt ? 'default' : 'ghost'" @click="unreadOnly = opt; load(1)">{{ opt ? '仅未读' : '全部' }}</Button>
        <Button size="sm" variant="outline" class="ml-auto" :disabled="inbox.marking || loading || !!error || !rows.some(item => !item.isRead)" @click="inbox.markRead(rows)"><CheckCheck />本页已读</Button>
      </div>
      <p v-if="error || loading || !rows.length" class="p-12 text-center text-sm text-muted-foreground">{{ error || (loading ? '读取中…' : unreadOnly ? '没有未读公告' : '暂无公告') }}</p>
      <div v-else class="divide-y divide-border">
        <button v-for="item in rows" :key="item.noticeId" class="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-muted/60" :disabled="inbox.marking" @click="inbox.showDetail(item)">
          <span :class="['size-2 shrink-0 rounded-full', item.isRead ? 'bg-border' : 'bg-primary']" />
          <span class="min-w-0 flex-1"><span class="block truncate text-sm" :class="{ 'font-semibold': !item.isRead }">{{ item.noticeTitle }}</span>
            <span class="text-xs text-muted-foreground">{{ item.createBy }} · {{ formatDate(item.createTime) }}</span>
          </span>
          <Badge :variant="item.isRead ? 'outline' : 'success'">{{ item.isRead ? '已读' : '未读' }}</Badge>
          <ChevronRight class="size-4" />
        </button>
      </div>
      <PaginationControls :total="total" :page-size="size" :page="page" @change="load" />
    </section>
  </div>
</template>
