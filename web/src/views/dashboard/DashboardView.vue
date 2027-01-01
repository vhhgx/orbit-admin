<script setup lang="ts">
defineOptions({ name: 'DashboardView' })
import { computed, onActivated, onMounted, ref } from 'vue'
import { Activity, ArrowUpRight, Bell, ChevronRight, Cpu, Database, ListTodo, RefreshCw, ShieldCheck } from 'lucide-vue-next'
import WorkBoard from '@/views/work/WorkBoard.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { Badge, Button } from '@/components/ui'
import { apiData, apiPage } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useInboxStore } from '@/stores/inbox'
import { useWorkspaceStore } from '@/stores/workspace'
import { buildNavigation } from '@/config/navigation'

interface ServerInfo { cpu?: { cpuNum?: number; used?: number }; mem?: { total?: number; used?: number; usage?: number } }
interface Task { taskId: string; taskType: string; progress: number; status: string; createTime?: string }

const auth = useAuthStore()
const inbox = useInboxStore()
const workspace = useWorkspaceStore()
const work = ref<InstanceType<typeof WorkBoard>>()
const server = ref<ServerInfo | null>(null)
const monitoring = computed(() => !auth.enterprise && auth.can('monitor:server:list'))
const loading = ref(false)
const serverError = ref('')
const taskError = ref('')
const tasks = ref<Task[]>([])
const taskNames: Record<string, string> = { USER_IMPORT: '用户导入', USER_EXPORT: '用户导出', CUSTOMER_IMPORT: '客户导入', CUSTOMER_EXPORT: '客户导出' }
const states: Record<string, string> = { SUCCEEDED: '已完成', PARTIAL: '部分成功', FAILED: '失败', PENDING: '排队中', CANCELLED: '已取消' }
const links = computed(() => {
  const options = buildNavigation(auth.routers).flatMap(group => group.items)
    .filter(item => !item.external && !['/index', '/inbox'].includes(item.path) && auth.can(item.permission))
  const paths = workspace.tabs.map(tab => tab.path).reverse()
  return options.sort((a, b) => {
    const rank = (path: string) => paths.includes(path) ? paths.indexOf(path) : paths.length
    return rank(a.path) - rank(b.path)
  }).slice(0, 6)
})
const title = ref('你好')
const metrics = computed(() => [
  { label: '当前身份', value: auth.isAdmin ? '超级管理员' : auth.user?.dept?.deptName || '业务用户', detail: auth.permissions.includes('*:*:*') ? '全部权限' : `${auth.permissions.length} 项权限`, icon: ShieldCheck },
  { label: '未读公告', value: inbox.error ? '暂不可用' : String(inbox.unreadCount), detail: '查看个人收件箱', icon: Bell },
  ...(monitoring.value ? [
    { label: '处理器', value: server.value?.cpu?.cpuNum ? `${server.value.cpu.cpuNum} 核` : loading.value ? '读取中' : '—', detail: server.value?.cpu?.used !== undefined ? `使用 ${server.value.cpu.used}%` : '暂无数据', icon: Cpu },
    { label: '内存占用', value: server.value?.mem?.usage !== undefined ? `${server.value.mem.usage}%` : loading.value ? '读取中' : '—', detail: server.value?.mem?.total ? `${server.value.mem.used ?? 0} / ${server.value.mem.total} GB` : '暂无数据', icon: Database },
  ] : []),
])

async function refresh() {
  if (loading.value) return
  const hour = new Date().getHours()
  title.value = hour < 6 ? '你好' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'
  loading.value = true
  serverError.value = taskError.value = ''
  const tasksPromise = apiPage<Task>('/system/dataTask/list', { pageNum: 1, pageSize: 4 })
    .then(data => { tasks.value = data.rows }).catch(() => { taskError.value = '数据任务暂时无法读取' })
  if (monitoring.value) {
    try { server.value = await apiData<ServerInfo>({ url: '/monitor/server' }) }
    catch { server.value = null; serverError.value = '运行指标暂时无法读取' }
  } else server.value = null
  await tasksPromise
  loading.value = false
}

function openTasks() { window.dispatchEvent(new Event('open-data-tasks')) }
onMounted(refresh)
onActivated(refresh)
</script>

<template>
  <div class="mx-auto max-w-[1500px] space-y-7">
    <PageHeader eyebrow="WORKSPACE / TODAY" :title="`${title}，${auth.displayName}`" description="查看近期公告、常用功能和个人任务。">
      <template #actions>
        <Button v-if="monitoring" variant="outline" @click="$router.push('/monitor/server')"><Activity />查看运行详情</Button>
        <Button variant="outline" :disabled="loading" @click="refresh(); inbox.load(); work?.load()"><RefreshCw />刷新</Button>
      </template>
    </PageHeader>
    <section class="grid grid-cols-2 border-l border-t border-border bg-card" :class="monitoring && 'xl:grid-cols-4'">
      <article v-for="metric in metrics" :key="metric.label" class="min-w-0 border-b border-r border-border p-4 md:p-5">
        <div class="flex items-center justify-between"><p class="text-xs font-semibold text-muted-foreground">{{ metric.label }}</p><component :is="metric.icon" class="size-4 text-accent" /></div>
        <p class="mt-4 truncate font-display text-xl font-semibold md:text-2xl">{{ metric.value }}</p>
        <RouterLink v-if="metric.label === '未读公告'" to="/inbox" class="mt-1 block text-xs text-accent hover:underline">{{ metric.detail }}</RouterLink>
        <p v-else class="mt-1 text-xs text-muted-foreground">{{ metric.detail }}</p>
      </article>
    </section>
    <div v-if="serverError || taskError || inbox.error" role="alert" class="flex flex-wrap items-center justify-between gap-3 border border-destructive/35 p-3 text-sm text-destructive">
      {{ [serverError, taskError, inbox.error].filter(Boolean).join('，') }}
      <Button variant="outline" size="sm" @click="refresh(); inbox.load(); work?.load()">重试</Button>
    </div>
    <WorkBoard v-if="auth.modules.length" ref="work" compact />
    <section class="grid gap-7 xl:grid-cols-[1.45fr_1fr]">
      <div class="min-w-0">
        <div class="mb-3 flex items-center justify-between"><h2 class="font-display text-lg font-semibold">近期公告</h2><Button variant="ghost" size="sm" @click="$router.push('/inbox')">全部公告<ArrowUpRight /></Button></div>
        <div class="divide-y divide-border border-y border-border bg-card">
          <button v-for="notice in inbox.notices" :key="notice.noticeId" class="flex w-full items-center gap-4 px-4 py-3.5 text-left hover:bg-muted/45" @click="inbox.showDetail(notice)">
            <span class="size-2 shrink-0 rounded-full" :class="notice.isRead ? 'bg-border' : 'bg-primary'" />
            <span class="min-w-0 flex-1"><span class="block truncate text-sm font-medium">{{ notice.noticeTitle }}</span><span class="mt-1 block text-xs text-muted-foreground">{{ formatDate(notice.createTime) }}</span></span>
            <Badge :variant="notice.isRead ? 'outline' : 'success'">{{ notice.isRead ? '已读' : '未读' }}</Badge>
          </button>
          <p v-if="!inbox.notices.length" class="px-4 py-10 text-center text-sm text-muted-foreground">{{ inbox.error || (inbox.loading ? '读取中…' : '暂无近期公告') }}</p>
        </div>
      </div>
      <div class="min-w-0">
        <h2 class="mb-3 py-0.5 font-display text-lg font-semibold">最近访问与快捷入口</h2>
        <div class="grid grid-cols-2 gap-px border border-border bg-border">
          <RouterLink v-for="link in links" :key="link.path" :to="link.path" class="flex items-center gap-2 bg-card p-3 text-sm hover:bg-muted"><component :is="link.icon" class="size-4 shrink-0 text-accent" /><span class="truncate">{{ link.label }}</span></RouterLink>
          <RouterLink v-if="!links.length" to="/user/profile" class="col-span-2 bg-card p-3 text-sm hover:underline">查看个人资料</RouterLink>
        </div>
        <div class="mb-3 mt-6 flex items-center justify-between"><h2 class="font-display text-lg font-semibold">数据任务</h2><Button variant="ghost" size="sm" @click="openTasks"><ListTodo />打开任务中心</Button></div>
        <div class="divide-y divide-border border-y border-border bg-card">
          <button v-for="item in tasks" :key="item.taskId" class="flex w-full items-center gap-3 p-3 text-sm hover:bg-muted" @click="openTasks">
            {{ taskNames[item.taskType] || item.taskType }}
            <span class="ml-auto text-xs text-muted-foreground">{{ states[item.status] || `进行中 ${item.progress}%` }}</span>
            <ChevronRight class="size-4" />
          </button>
          <p v-if="!tasks.length" class="p-5 text-center text-sm text-muted-foreground">{{ taskError || (loading ? '读取中…' : '暂无导入导出记录') }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
