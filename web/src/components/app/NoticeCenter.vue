<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DOMPurify from 'dompurify'
import { Bell, CheckCheck, ChevronRight, LoaderCircle } from 'lucide-vue-next'
import { Badge, Button, Dialog, Popover } from '@/components/ui'
import { storeToRefs } from 'pinia'
import { useInboxStore, type NoticeSummary } from '@/stores/inbox'
import { formatDate } from '@/lib/utils'
const router = useRouter()
const inbox = useInboxStore()
const { notices, unreadCount, loading, marking, current, detailOpen } = storeToRefs(inbox)
const open = ref(false)
let timer: number | undefined

const safeContent = computed(() => DOMPurify.sanitize(current.value?.noticeContent || '<p>暂无正文</p>'))
const visibleUnreadIds = computed(() => notices.value.filter((item) => !item.isRead).map((item) => item.noticeId))

function showDetail(notice: NoticeSummary) {
  open.value = false
  void inbox.showDetail(notice)
}

function openNoticePage() {
  open.value = false
  void router.push('/inbox')
}

watch(open, (value) => { if (value) void inbox.load() })
onMounted(() => {
  void inbox.load()
  timer = window.setInterval(() => void inbox.load(true), 60_000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  inbox.requestId++
  inbox.current = null
  inbox.notices = []
  inbox.detailOpen = false
  inbox.unreadCount = 0
})
</script>

<template>
  <Popover v-model:open="open" content-class="w-[min(390px,calc(100vw-1rem))] overflow-hidden p-0">
    <template #trigger>
      <Button variant="ghost" size="icon" class="relative" aria-label="通知中心">
        <Bell />
        <span
          v-if="unreadCount"
          class="absolute right-0 top-0 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-bold leading-4 text-primary-foreground ring-2 ring-background"
          aria-live="polite"
        >{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
      </Button>
    </template>

    <header class="flex items-center justify-between border-b border-border px-4 py-3">
      <div>
        <p class="font-display text-base font-semibold">通知中心</p>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ unreadCount ? `${unreadCount} 条未读消息` : '暂无未读消息' }}</p>
      </div>
      <Button v-if="visibleUnreadIds.length" variant="ghost" size="sm" :disabled="marking" @click="inbox.markRead(notices)">
        <CheckCheck />{{ marking ? '处理中' : '当前已读' }}
      </Button>
    </header>

    <div class="max-h-[min(420px,65vh)] overflow-y-auto">
      <div v-if="loading" class="grid place-items-center py-14 text-muted-foreground"><LoaderCircle class="size-5 animate-spin" /></div>
      <Button v-else-if="inbox.error" variant="ghost" @click="inbox.load()">加载失败，点击重试</Button>
      <button
        v-for="notice in notices"
        v-else
        :key="notice.noticeId"
        class="group flex w-full gap-3 border-b border-border/70 px-4 py-3.5 text-left transition-colors last:border-0 hover:bg-muted/65"
        @click="showDetail(notice)"
      >
        <span class="mt-1.5 size-2 shrink-0 rounded-full" :class="notice.isRead ? 'bg-border' : 'bg-primary'" />
        <span class="min-w-0 flex-1">
          <span class="line-clamp-2 text-sm font-medium leading-5">{{ notice.noticeTitle }}</span>
          <span class="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            <Badge variant="outline" class="px-1.5 py-0 text-[10px]">{{ notice.noticeType === '1' ? '通知' : '公告' }}</Badge>
            {{ formatDate(notice.createTime) }}
          </span>
        </span>
        <ChevronRight class="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </button>
      <p v-if="!loading && !notices.length" class="px-4 py-14 text-center text-sm text-muted-foreground">当前没有通知</p>
    </div>

    <button class="flex h-11 w-full items-center justify-center gap-2 border-t border-border text-xs font-semibold hover:bg-muted" @click="openNoticePage">
      进入个人收件箱 <ChevronRight class="size-3.5" />
    </button>
  </Popover>

  <Dialog
    v-model:open="detailOpen"
    :title="current?.noticeTitle || '公告详情'"
    :description="current ? `${current.createBy || '系统'} · ${formatDate(current.createTime)}` : undefined"
    width="50rem"
  >
    <article class="notice-detail max-w-none text-sm leading-7" v-html="safeContent" />
  </Dialog>
</template>

<style scoped lang="scss">
.notice-detail :deep(h1),
.notice-detail :deep(h2),
.notice-detail :deep(h3) {
  font-family: var(--font-display, serif);
  font-weight: 600;
  margin: 1.2em 0 .5em;
}
.notice-detail :deep(ul) { list-style: disc; padding-left: 1.4rem; }
.notice-detail :deep(ol) { list-style: decimal; padding-left: 1.4rem; }
.notice-detail :deep(blockquote) { border-left: 3px solid var(--primary); color: var(--muted-foreground); padding-left: 1rem; }
</style>
